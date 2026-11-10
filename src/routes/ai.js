import { json, fail } from "../http/response.js";
import { readJsonBody } from "../http/body.js";
import { createSseResponse } from "../http/sse-stream.js";
import { createAi, normalizeRequest } from "../ai/index.js";
import { AiError, AiErrorCode, isAiError, redactSecrets } from "../ai/errors.js";
import { requireAuth, createRateLimiter, clientKey } from "../http/auth.js";

/**
 * AI endpoints (Stage 6).
 *
 *   POST /api/ai/generate   non-streaming completion
 *   POST /api/ai/stream     SSE completion
 *   POST /api/ai/vision     image + text completion
 *   POST /api/ai/classify   strict JSON classification
 *   POST /api/ai/summarize  faithful summarization
 *   GET  /api/ai/providers  secret-free provider/capability snapshot
 *   GET  /api/ai/usage      per-isolate usage counters
 *
 * Every handler funnels failures through `handleAiError`, so status codes and
 * error shapes are consistent and never leak a key or a stack trace.
 */

const MAX_BODY_BYTES = 750_000; // base64 images make 1 MB too tight for vision

/**
 * Per-isolate limiters, one per configured limit (default 30/min per client).
 * Isolate scope is a known limitation — see src/http/auth.js.
 */
const DEFAULT_RATE_LIMIT = 30;
const limiters = new Map();

function getLimiter(env = {}) {
  const parsed = Number(env.AI_RATE_LIMIT);
  const limit = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_RATE_LIMIT;
  if (!limiters.has(limit)) {
    limiters.set(limit, createRateLimiter({ limit, windowMs: 60_000 }));
  }
  return limiters.get(limit);
}

/** Test/diagnostic hook: clears every limiter bucket. */
export function resetRateLimits() {
  limiters.clear();
}

/**
 * Guard applied to every AI route: auth first (cheap), then rate limit.
 * Returns a Response to short-circuit, or null to proceed.
 */
function guard(request, env) {
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  const verdict = getLimiter(env).check(clientKey(request));
  if (!verdict.allowed) {
    return fail("Rate limit exceeded. Try again shortly.", {
      status: 429,
      code: "rate_limited",
      details: { retry_after: verdict.retryAfterSec },
    });
  }
  return null;
}

/**
 * Every secret that must never appear in a client-facing string.
 *
 * `JERVIS_API_TOKEN` is included deliberately: it is a bearer credential, and a
 * message that echoed it would be as damaging as one echoing a provider key.
 */
function secretList(env = {}) {
  return [
    env?.GEMINI_API_KEY,
    env?.GROQ_API_KEY,
    env?.TAVILY_API_KEY,
    env?.JERVIS_API_TOKEN,
  ].filter(Boolean);
}

/**
 * Single chokepoint for turning an internal error message into client text.
 *
 * JSON responses and SSE `error` events BOTH go through here. They previously
 * did not: the SSE path emitted `aiError.message` raw while the JSON path
 * redacted it. No leak was reproducible from that (upstream bodies never reach
 * `AiError.message`), but two paths with different secrecy rules is a defect
 * waiting for the first exception that interpolates a body.
 *
 * Non-string values are replaced rather than coerced: `String(undefined)` would
 * put "undefined" in front of a user, and a thrown object could serialise a
 * stack trace.
 */
export function redactForClient(value, env = {}) {
  if (typeof value !== "string" || value.length === 0) return "AI request failed";
  // Collapse newlines so a multi-line value cannot forge extra SSE frames.
  const singleLine = value.replace(/[\r\n]+/g, " ");
  return redactSecrets(singleLine, secretList(env));
}

function errorResponse(error, env) {
  const aiError = isAiError(error)
    ? error
    : new AiError(AiErrorCode.UPSTREAM, "AI request failed", { cause: error });

  const message = redactForClient(aiError.message, env);

  return fail(message, {
    status: aiError.httpStatus,
    code: aiError.code,
    details: aiError.toJSON().attempts ? { attempts: aiError.toJSON().attempts } : undefined,
  });
}

async function runCompletion(request, ctx, operation) {
  const { env, options = {} } = ctx;
  const body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  const normalized = normalizeRequest(body);

  const { router } = createAi(env, options);

  if (operation === "vision" && !normalizedHasImages(normalized)) {
    throw new AiError(AiErrorCode.BAD_REQUEST, "vision requires at least one image part");
  }

  const result = await router[operation](normalized, { signal: options.signal });

  return {
    text: result.text,
    provider: result.provider,
    model: result.model,
    failover: result.failover,
    finish_reason: result.finishReason ?? null,
    usage: result.usage,
  };
}

function normalizedHasImages(normalized) {
  return normalized.messages.some(
    (m) => Array.isArray(m.content) && m.content.some((p) => p.type === "image")
  );
}

/** Wraps a completion handler with uniform error handling. */
function completion(operation) {
  return async (request, ctx) => {
    const blocked = guard(request, ctx.env);
    if (blocked) return blocked;
    try {
      const payload = await runCompletion(request, ctx, operation);
      return json({ ok: true, ...payload });
    } catch (error) {
      return errorResponse(error, ctx.env);
    }
  };
}

export const generateHandler = completion("generate");
export const visionHandler = completion("vision");
export const classifyHandler = completion("classify");
export const summarizeHandler = completion("summarize");

/**
 * POST /api/ai/stream
 * Emits Server-Sent Events:
 *   event: meta  → provider actually serving the stream
 *   event: delta → incremental text
 *   event: done  → terminal success
 *   event: error → terminal failure (stream already started, cannot 5xx)
 */
export async function streamHandler(request, ctx) {
  const { env, options = {} } = ctx;

  const blocked = guard(request, env);
  if (blocked) return blocked;

  let normalized;
  try {
    const body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
    normalized = normalizeRequest(body);
  } catch (error) {
    return errorResponse(error, env);
  }

  const { router } = createAi(env, options);

  // Same lifetime guarantee as /api/chat: a disconnected client aborts the
  // provider request instead of leaving it generating unbilled-into-the-void
  // tokens. See src/http/sse-stream.js.
  return createSseResponse({
    request,
    externalSignal: options.signal,
    run: async (send, signal) => {
      for await (const chunk of router.stream(normalized, { signal })) {
        if (chunk.type === "delta") send("delta", { text: chunk.delta });
        else if (chunk.type === "meta") send("meta", chunk);
        else if (chunk.type === "usage") send("usage", chunk);
        else if (chunk.type === "done") send("done", chunk);
        else if (chunk.type === "error")
          send("error", { code: chunk.code, message: redactForClient(chunk.message, env) });
      }
    },
    onError: (send, error) => {
      const aiError = isAiError(error)
        ? error
        : new AiError(AiErrorCode.UPSTREAM, "AI stream failed", { cause: error });
      // Same redaction as errorResponse: the stream is already committed to a
      // 200 status, so this string is the only thing the client sees.
      send("error", { code: aiError.code, message: redactForClient(aiError.message, env) });
    },
  });
}

/** GET /api/ai/providers */
export function providersHandler(request, { env }) {
  const blocked = guard(request, env);
  if (blocked) return blocked;
  const { router } = createAi(env);
  return json({ ok: true, providers: router.describe() });
}

/**
 * GET /api/ai/selftest
 *
 * Answers the only question that matters after a deploy: does the key actually
 * work? `/api/health` can only say whether a key is *present*, and
 * `/api/ai/providers` reports configuration without spending a token. Neither
 * can tell a key that was pasted with a trailing space from one that was
 * revoked, and the owner - on a phone, in Burmese, at 6am - cannot read a
 * provider's JSON error to find out.
 *
 * So this makes ONE real generation call of a fixed, trivial prompt and reports
 * what happened. It is authenticated and rate limited like every other AI route,
 * costs a handful of tokens, and is never called automatically.
 */
export async function selftestHandler(request, ctx) {
  const { env, options = {} } = ctx;
  const blocked = guard(request, env);
  if (blocked) return blocked;

  const { router } = createAi(env, options);
  const startedAt = Date.now();

  // ONE generate() call, not one per provider.
  //
  // The router already fails over internally, so looping over providers here
  // made each provider get tried twice and doubled the spend on a failing
  // key -- measured: a single selftest produced four upstream attempts. The
  // router also records exactly what it tried, which is what this endpoint is
  // for, so report that instead of re-deriving it.
  let attempts = [];
  let good = null;

  const configured = router.describe().filter((p) => p.configured);
  if (configured.length === 0) {
    attempts = router.describe().map((p) => ({
      provider: p.provider,
      ok: false,
      reason: "not_configured",
    }));
  } else {
    try {
      const result = await router.generate(
        normalizeRequest({
          messages: [{ role: "user", content: "Reply with the single word: ok" }],
          maxTokens: 16,
          temperature: 0,
        }),
        { signal: options.signal }
      );
      good = {
        provider: result.provider,
        model: result.model,
        ok: true,
        latency_ms: result.latencyMs ?? null,
        // Truncated and redacted: this string reaches a phone screen and must
        // never be able to carry key material.
        sample: redactForClient(String(result.text || "").slice(0, 40), env),
      };
      attempts = [good];
    } catch (error) {
      const aiError = isAiError(error)
        ? error
        : new AiError(AiErrorCode.UPSTREAM, "AI request failed", { cause: error });
      const recorded = Array.isArray(aiError.attempts) ? aiError.attempts : [];
      attempts = recorded.length
        ? recorded.map((a) => ({
            provider: a.provider,
            model: a.model,
            ok: false,
            code: a.code,
            upstream_status: a.upstreamStatus,
            message: redactForClient(String(a.message || aiError.message), env),
          }))
        : [
            {
              provider: aiError.provider,
              model: aiError.model,
              ok: false,
              code: aiError.code,
              message: redactForClient(aiError.message, env),
            },
          ];
    }
  }

  return json({
    ok: Boolean(good),
    verdict: good
      ? "working"
      : attempts.every((a) => a.reason === "not_configured")
        ? "no_provider_configured"
        : "provider_failed",
    total_ms: Date.now() - startedAt,
    attempts,
  }, { status: good ? 200 : 503 });
}

/** GET /api/ai/usage */
export function usageHandler(request, { env, options = {} }) {
  const blocked = guard(request, env);
  if (blocked) return blocked;
  const { usage } = createAi(env, options);
  return json({ ok: true, ...usage.summary() });
}
