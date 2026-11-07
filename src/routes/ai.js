import { json, fail } from "../http/response.js";
import { readJsonBody } from "../http/body.js";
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

function errorResponse(error, env) {
  const aiError = isAiError(error)
    ? error
    : new AiError(AiErrorCode.UPSTREAM, "AI request failed", { cause: error });

  const secrets = [env?.GEMINI_API_KEY, env?.GROQ_API_KEY, env?.TAVILY_API_KEY].filter(Boolean);
  const message = redactSecrets(aiError.message, secrets);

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
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event, data) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      try {
        for await (const chunk of router.stream(normalized, { signal: options.signal })) {
          if (chunk.type === "delta") send("delta", { text: chunk.delta });
          else if (chunk.type === "meta") send("meta", chunk);
          else if (chunk.type === "usage") send("usage", chunk);
          else if (chunk.type === "done") send("done", chunk);
          else if (chunk.type === "error") send("error", { code: chunk.code, message: chunk.message });
        }
      } catch (error) {
        const aiError = isAiError(error)
          ? error
          : new AiError(AiErrorCode.UPSTREAM, "AI stream failed", { cause: error });
        send("error", { code: aiError.code, message: aiError.message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      connection: "keep-alive",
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

/** GET /api/ai/usage */
export function usageHandler(request, { env, options = {} }) {
  const blocked = guard(request, env);
  if (blocked) return blocked;
  const { usage } = createAi(env, options);
  return json({ ok: true, ...usage.summary() });
}
