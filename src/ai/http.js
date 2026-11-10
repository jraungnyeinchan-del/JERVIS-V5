import { AiError, AiErrorCode, redactSecrets } from "./errors.js";

/**
 * HTTP plumbing shared by every provider: timeouts, bounded retries with
 * backoff, Retry-After support, and mapping of upstream failures onto AiError.
 *
 * No provider-specific knowledge lives here on purpose — Gemini and Groq differ
 * only in the shape of their bodies, not in how they fail.
 */

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 522, 524]);

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Parses a Retry-After header (delta-seconds or HTTP date) into milliseconds. */
export function parseRetryAfter(value, nowMs = Date.now()) {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const at = Date.parse(value);
  if (!Number.isNaN(at)) return Math.max(0, at - nowMs);
  return undefined;
}

/** Extracts a short, secret-free message from an upstream error body. */
export function extractUpstreamMessage(bodyText, secrets = []) {
  if (!bodyText) return undefined;
  let message;
  try {
    const parsed = JSON.parse(bodyText);
    message =
      parsed?.error?.message ||
      parsed?.error?.error?.message ||
      parsed?.message ||
      (typeof parsed?.error === "string" ? parsed.error : undefined);
  } catch {
    message = bodyText;
  }
  if (typeof message !== "string") return undefined;
  const clean = redactSecrets(message, secrets).replace(/\s+/g, " ").trim();
  return clean.length > 300 ? `${clean.slice(0, 300)}…` : clean;
}

function statusToCode(status) {
  if (status === 400 || status === 422) return AiErrorCode.BAD_REQUEST;
  if (status === 401 || status === 403) return AiErrorCode.AUTH;
  if (status === 404) return AiErrorCode.UPSTREAM;
  if (status === 429) return AiErrorCode.RATE_LIMITED;
  if (status === 408) return AiErrorCode.TIMEOUT;
  return AiErrorCode.UPSTREAM;
}

function providerLabel(ctx) {
  return ctx.provider ? `${ctx.provider} ${ctx.model || ""}`.trim() : "AI provider";
}

/**
 * Performs a JSON POST/GET with a hard timeout and bounded retries.
 *
 * @returns {Promise<{data:any,status:number,latencyMs:number,attempts:number,headers:Headers}>}
 * @throws {AiError} on timeout, network failure, non-2xx status, or invalid JSON
 */
export async function requestJson(url, options = {}) {
  const {
    method = "POST",
    headers = {},
    body,
    timeoutMs = 30_000,
    retries = 1,
    baseDelayMs = 250,
    maxDelayMs = 2_000,
    fetchImpl,
    sleep = defaultSleep,
    signal,
    random = Math.random,
    now = Date.now,
    secrets = [],
  } = options;

  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== "function") {
    throw new AiError(AiErrorCode.NETWORK, "No fetch implementation available");
  }

  const maxAttempts = Math.max(1, Math.floor(retries) + 1);
  const startedAt = now();
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (signal?.aborted) {
      throw new AiError(AiErrorCode.ABORTED, "Request was aborted");
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener?.("abort", onExternalAbort);

    try {
      const response = await doFetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });

      const text = await response.text();

      if (!response.ok) {
        const retryAfterMs = parseRetryAfter(response.headers?.get?.("retry-after"));
        const error = new AiError(
          statusToCode(response.status),
          `${providerLabel({ provider: options.provider, model: options.model })} rejected the request`,
          {
            provider: options.provider,
            model: options.model,
            upstreamStatus: response.status,
            retryAfterMs,
          }
        );
        error.upstreamMessage = extractUpstreamMessage(text, secrets);
        lastError = error;

        const retryable = RETRYABLE_STATUS.has(response.status);
        if (!retryable || attempt === maxAttempts) throw error;

        const backoff = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
        const jitter = Math.floor(backoff * 0.2 * random());
        await sleep(retryAfterMs ?? backoff + jitter);
        continue;
      }

      let data;
      try {
        data = text.length ? JSON.parse(text) : {};
      } catch {
        throw new AiError(AiErrorCode.UPSTREAM, `${providerLabel(options)} returned invalid JSON`, {
          provider: options.provider,
          model: options.model,
        });
      }

      return {
        data,
        status: response.status,
        headers: response.headers,
        durationMs: now() - startedAt,
        attempts: attempt,
      };
    } catch (error) {
      if (error instanceof AiError) {
        if (error.code === AiErrorCode.UPSTREAM && error.upstreamStatus === undefined) throw error;
        if (error === lastError) throw error;
        throw error;
      }

      const aborted = controller.signal.aborted;
      const external = signal?.aborted;
      const wrapped = new AiError(
        external ? AiErrorCode.ABORTED : aborted ? AiErrorCode.TIMEOUT : AiErrorCode.NETWORK,
        external
          ? "Request was aborted"
          : aborted
            ? `${providerLabel(options)} timed out after ${timeoutMs}ms`
            : `${providerLabel(options)} could not be reached`,
        {
          provider: options.provider,
          model: options.model,
          cause: error,
        }
      );
      lastError = wrapped;

      if (!wrapped.retryable || attempt === maxAttempts) throw wrapped;

      const backoff = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
      await sleep(backoff + Math.floor(backoff * 0.2 * random()));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onExternalAbort);
    }
  }

  throw lastError || new AiError(AiErrorCode.UPSTREAM, "AI provider request failed");
}

/**
 * Streams a fetch response body as Server-Sent Events, yielding each
 * `data:` payload already parsed from JSON.
 *
 * A single reader is used across the whole stream, which keeps memory flat
 * regardless of response length — important because Workers have a hard
 * memory ceiling.
 */
export async function* readSseJson(response, options = {}) {
  const { provider, model, signal } = options;
  if (!response.body) {
    throw new AiError(AiErrorCode.EMPTY_RESPONSE, `${provider || "AI provider"} returned no stream`, {
      provider,
      model,
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  /**
   * Ceiling on a single un-terminated SSE event.
   *
   * `buffer` only shrinks when a "\n\n" boundary arrives. A provider that sends
   * a very long line, or a stream that never sends a boundary at all, would grow
   * it without limit until the isolate is killed -- and a Worker has a hard
   * memory ceiling, so "without limit" means "until the request dies, taking the
   * whole isolate's other in-flight requests with it".
   *
   * 1 MB is far above any legitimate single event (a text delta is a few hundred
   * bytes; an image response is not streamed this way) and comfortably below the
   * isolate limit.
   */
  const MAX_EVENT_BYTES = 1_048_576;

  try {
    while (true) {
      if (signal?.aborted) throw new AiError(AiErrorCode.ABORTED, "Request was aborted");
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      if (buffer.length > MAX_EVENT_BYTES) {
        throw new AiError(
          AiErrorCode.UPSTREAM,
          `${provider || "AI provider"} sent an oversized stream event`,
          { provider, model }
        );
      }

      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const rawEvent = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const payload = parseSseEvent(rawEvent);
        if (payload !== undefined) yield payload;
        boundary = buffer.indexOf("\n\n");
      }
    }

    // Flush any trailing event that arrived without a final blank line.
    const trailing = parseSseEvent(buffer + decoder.decode());
    if (trailing !== undefined) yield trailing;
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* reader already released */
    }
  }
}

/** Parses one SSE event block. Returns undefined for comments/keep-alives. */
function parseSseEvent(rawEvent) {
  if (!rawEvent) return undefined;
  const dataLines = [];
  for (const line of rawEvent.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    dataLines.push(line.slice(5).replace(/^ /, ""));
  }
  if (dataLines.length === 0) return undefined;

  const payload = dataLines.join("\n").trim();
  if (!payload || payload === "[DONE]") return undefined;

  try {
    return JSON.parse(payload);
  } catch {
    return undefined;
  }
}
