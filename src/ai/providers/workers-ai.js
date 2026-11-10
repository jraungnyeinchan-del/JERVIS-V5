import { AiError, AiErrorCode } from "../errors.js";
import { toOpenAIMessages } from "../contract.js";

/**
 * Cloudflare Workers AI adapter — the no-key provider.
 *
 * WHY THIS EXISTS
 * Gemini and Groq both require an API key, and Gemini is not available in every
 * country: a key cannot be created from Myanmar, so the primary provider is
 * simply unreachable there. Groq is likewise a separate account with its own
 * signup. That leaves an owner whose Worker deploys fine but answers nothing.
 *
 * Workers AI has no such problem. The model runs inside the same Cloudflare
 * account that already hosts this Worker, reached through a BINDING (`env.AI`),
 * not a key:
 *   - nothing to sign up for beyond the account they already have,
 *   - no secret to paste, store, rotate or leak,
 *   - no per-country availability question,
 *   - free tier of 10,000 neurons/day, roughly 80 medium answers on Llama 3.3.
 *
 * TRANSPORT
 * `env.AI.run()` is an in-account RPC, not HTTP: there is no fetch, no URL, no
 * Authorization header. That is why this adapter does not use requestJson() and
 * does not appear in the SSRF surface at all — there is no URL a caller could
 * influence even in principle.
 *
 * STREAMING SHAPE
 * With `stream: true` the binding returns a ReadableStream of SSE frames shaped
 * `data: {"response":"..."}`. Some models emit a bare JSON object instead of a
 * stream (notably when they ignore `stream`), so both shapes are handled.
 *
 * NO VISION, DECLARED HONESTLY
 * The text models bound here are text-only. Declaring `vision: false` is what
 * makes the router refuse an image instead of silently dropping it — the exact
 * failure mode guarded in src/ai/router.js. An image request therefore still
 * requires Gemini, and says so clearly.
 */

export const WORKERS_AI_DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export function createWorkersAiProvider(options = {}) {
  const {
    binding,
    model = WORKERS_AI_DEFAULT_MODEL,
    timeoutMs = 30_000,
    now = Date.now,
  } = options;

  const capabilities = {
    provider: "workers-ai",
    model,
    generate: true,
    stream: true,
    // Text-only model. See file header: this flag is a safety constraint, not a
    // detail — it is what stops an image being answered from its caption.
    vision: false,
    classify: true,
    summarize: true,
  };

  function assertConfigured() {
    if (!binding || typeof binding.run !== "function") {
      throw new AiError(
        AiErrorCode.NOT_CONFIGURED,
        "Workers AI is not bound (add an `ai` binding named AI)",
        { provider: "workers-ai", model }
      );
    }
  }

  /**
   * Translates a normalized request into env.AI.run() inputs.
   *
   * The contract allows `content` to be a part array; Workers AI text models
   * take plain strings, so parts are flattened. An image part reaching here
   * would be a router bug, and it is rejected loudly rather than dropped —
   * silently answering from the caption is the failure this project must not
   * have.
   */
  function buildInputs(request, { stream = false } = {}) {
    const messages = toOpenAIMessages(request.messages);
    const flattened = messages.map((message) => {
      if (typeof message.content !== "string") {
        throw new AiError(
          AiErrorCode.UNSUPPORTED,
          "Workers AI text models do not accept image input",
          { provider: "workers-ai", model }
        );
      }
      return { role: message.role, content: message.content };
    });

    if (request.system) {
      flattened.unshift({ role: "system", content: request.system });
    }

    const inputs = {
      messages: flattened,
      max_tokens: Math.min(request.maxTokens || 1024, 4096),
      temperature: request.temperature === undefined ? 0.7 : request.temperature,
    };
    if (request.topP !== undefined) inputs.top_p = request.topP;
    if (stream) inputs.stream = true;
    return inputs;
  }

  /**
   * Turns a binding failure into a sentence someone can act on.
   *
   * `wrangler dev --local` reports the AI binding as "not supported": the model
   * only exists on Cloudflare's network. That is a fact about where the code is
   * running, not a fault, and telling the owner "request failed" would send them
   * hunting for a bug that is not there. Measured in local dev: the binding
   * object exists, `run()` rejects within milliseconds.
   */
  function describeError(error) {
    const message = String(error?.message || "");
    // The exact string workerd produces locally: "Binding AI needs to be run
    // remotely". Observed, not guessed.
    if (/needs to be run remotely|not supported|unsupported|not implemented/i.test(message)) {
      return "Workers AI runs only on Cloudflare, not in local dev (wrangler dev)";
    }
    if (/quota|neuron|limit exceeded/i.test(message)) {
      return "Workers AI daily free quota reached (10,000 neurons)";
    }
    if (/no such model|model not found|unknown model/i.test(message)) {
      return "Workers AI does not know this model name";
    }
    if (/socket|TLS|ECONN|ENOTFOUND|network|fetch failed/i.test(message)) {
      // Measured under `wrangler dev` with no outbound TLS: the binding proxy
      // needs a real connection to Cloudflare. Accurate wording matters here,
      // because "request failed" sends the owner looking for a bug in their
      // configuration when the problem is the network path.
      return "Workers AI could not be reached from this environment";
    }
    // Last resort: carry the underlying reason through. There is no key in this
    // provider, so nothing secret can leak, and an opaque "request failed" is
    // the message that costs someone an hour. Truncated because it reaches a
    // phone screen.
    const detail = message.replace(/\s+/g, " ").trim().slice(0, 120);
    return detail ? `Workers AI request failed: ${detail}` : "Workers AI request failed";
  }

  function classifyError(error) {
    const text = String(error?.message || "");
    if (/not supported|unsupported|not implemented/i.test(text)) return AiErrorCode.NOT_CONFIGURED;
    if (/quota|neuron/i.test(text)) return AiErrorCode.RATE_LIMITED;
    const message = String(error?.message || "");
    const status = Number(error?.status || error?.statusCode || 0);
    if (status === 429 || /rate limit|429/i.test(message)) {
      return AiErrorCode.RATE_LIMITED;
    }
    if (/not found|no such model|model/i.test(message) && /invalid|unknown|not/i.test(message)) {
      return AiErrorCode.UPSTREAM;
    }
    if (/timeout|timed out/i.test(message)) return AiErrorCode.TIMEOUT;
    return AiErrorCode.NETWORK;
  }

  async function generate(request, ctx = {}) {
    assertConfigured();
    const startedAt = now();
    try {
      const result = await withTimeout(binding.run(model, buildInputs(request)), timeoutMs, ctx);
      const text = extractText(result);
      if (!text) {
        throw new AiError(AiErrorCode.EMPTY_RESPONSE, "Workers AI returned an empty response", {
          provider: "workers-ai",
          model,
        });
      }
      return {
        text,
        provider: "workers-ai",
        model,
        finishReason: result?.finish_reason,
        usage: {
          inputTokens: result?.usage?.prompt_tokens ?? null,
          outputTokens: result?.usage?.completion_tokens ?? null,
          totalTokens: result?.usage?.total_tokens ?? null,
        },
        latencyMs: now() - startedAt,
        attempts: 1,
      };
    } catch (error) {
      if (error instanceof AiError) throw error;
      throw new AiError(classifyError(error), describeError(error), {
        provider: "workers-ai",
        model,
        cause: error,
      });
    }
  }

  async function* stream(request, ctx = {}) {
    assertConfigured();

    let result;
    try {
      result = await withTimeout(
        binding.run(model, buildInputs(request, { stream: true })),
        Math.max(timeoutMs, 60_000),
        ctx
      );
    } catch (error) {
      if (error instanceof AiError) throw error;
      throw new AiError(classifyError(error), describeError(error), {
        provider: "workers-ai",
        model,
        cause: error,
      });
    }

    // A model that ignored `stream: true` returns a finished object.
    if (result && typeof result.getReader !== "function") {
      const text = extractText(result);
      if (text) yield { delta: text, provider: "workers-ai", model };
      return;
    }

    const reader = result.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    // Same ceiling as the HTTP providers, for the same reason: a stream that
    // never sends a frame boundary must not grow a string without limit inside
    // a Worker isolate.
    const MAX_EVENT_BYTES = 1_048_576;

    const onAbort = () => {
      try {
        reader.cancel();
      } catch {
        /* already released */
      }
    };
    ctx.signal?.addEventListener?.("abort", onAbort);

    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        if (buffer.length > MAX_EVENT_BYTES) {
          throw new AiError(
            AiErrorCode.UPSTREAM,
            "Workers AI sent an oversized stream event",
            { provider: "workers-ai", model }
          );
        }

        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const raw = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const delta = parseFrame(raw);
          if (delta) yield { delta, provider: "workers-ai", model };
          boundary = buffer.indexOf("\n\n");
        }
      }

      const trailing = parseFrame(buffer);
      if (trailing) yield { delta: trailing, provider: "workers-ai", model };
    } catch (error) {
      if (error instanceof AiError) throw error;
      throw new AiError(
        ctx.signal?.aborted ? AiErrorCode.ABORTED : AiErrorCode.NETWORK,
        ctx.signal?.aborted ? "Request was aborted" : "Workers AI stream failed",
        { provider: "workers-ai", model, cause: error }
      );
    } finally {
      ctx.signal?.removeEventListener?.("abort", onAbort);
      try {
        await reader.cancel();
      } catch {
        /* released */
      }
    }
  }

  async function vision() {
    throw new AiError(AiErrorCode.UNSUPPORTED, "Workers AI text models do not support image input", {
      provider: "workers-ai",
      model,
    });
  }

  const classify = (request, ctx = {}) =>
    generate(
      {
        ...request,
        temperature: request.explicit?.temperature ? request.temperature : 0,
        maxTokens: request.explicit?.maxTokens ? Math.min(request.maxTokens, 1024) : 1024,
      },
      ctx
    );

  const summarize = (request, ctx = {}) =>
    generate(
      {
        ...request,
        system:
          request.system ||
          "Summarize the user's content faithfully. Preserve key facts, names, numbers and decisions. Do not invent details.",
        temperature: request.explicit?.temperature ? request.temperature : 0.2,
      },
      ctx
    );

  async function health(ctx = {}) {
    if (!binding || typeof binding.run !== "function") {
      return { provider: "workers-ai", ok: false, reason: "not_configured" };
    }
    const startedAt = now();
    try {
      // One tiny real inference: an unbound or unentitled account fails here,
      // which is exactly what this check is for. A model-listing call would
      // prove less.
      await withTimeout(
        binding.run(model, { messages: [{ role: "user", content: "ok" }], max_tokens: 1 }),
        Math.min(timeoutMs, 8_000),
        ctx
      );
      return { provider: "workers-ai", ok: true, latencyMs: now() - startedAt };
    } catch (error) {
      return {
        provider: "workers-ai",
        ok: false,
        latencyMs: now() - startedAt,
        reason: error?.code || classifyError(error),
      };
    }
  }

  return {
    name: "workers-ai",
    model,
    capabilities,
    // "Configured" here means "bound to this Worker", which requires no secret.
    configured: Boolean(binding && typeof binding.run === "function"),
    generate,
    stream,
    vision,
    classify,
    summarize,
    health,
  };
}

/** Pulls text out of either response shape the binding can produce. */
function extractText(result) {
  if (!result) return "";
  if (typeof result === "string") return result;
  if (typeof result.response === "string") return result.response;
  if (Array.isArray(result.response)) return result.response.join("");
  if (typeof result.text === "string") return result.text;
  return "";
}

/** Parses one `data: {...}` SSE frame emitted by the binding. */
function parseFrame(raw) {
  const line = raw.trim();
  if (!line || line.startsWith(":")) return "";
  const payload = line.startsWith("data:") ? line.slice(5).trim() : line;
  if (!payload || payload === "[DONE]") return "";
  try {
    const parsed = JSON.parse(payload);
    if (typeof parsed?.response === "string") return parsed.response;
    if (typeof parsed?.delta === "string") return parsed.delta;
    return "";
  } catch {
    return "";
  }
}

/**
 * Applies a deadline to a binding promise.
 *
 * The AbortSignal cannot be threaded into env.AI.run(), so the only way to bound
 * it is to stop waiting. The inference may still finish on Cloudflare's side;
 * the point here is that the request does not hang past the deadline.
 */
function withTimeout(promise, ms, ctx = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(
        new AiError(AiErrorCode.TIMEOUT, `Workers AI timed out after ${ms}ms`, {
          provider: "workers-ai",
        })
      );
    }, ms);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new AiError(AiErrorCode.ABORTED, "Request was aborted", { provider: "workers-ai" }));
    };
    ctx.signal?.addEventListener?.("abort", onAbort);

    Promise.resolve(promise).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ctx.signal?.removeEventListener?.("abort", onAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ctx.signal?.removeEventListener?.("abort", onAbort);
        reject(error);
      }
    );
  });
}
