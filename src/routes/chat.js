import { readJsonBody } from "../http/body.js";
import { fail } from "../http/response.js";
import { createAi, normalizeRequest } from "../ai/index.js";
import { AiError, AiErrorCode, isAiError } from "../ai/errors.js";
import { requireAuth, createRateLimiter, clientKey } from "../http/auth.js";
import { redactForClient } from "./ai.js";

/**
 * POST /api/chat — the streaming endpoint the phone UI actually uses.
 *
 * WHY THIS EXISTS IN ADDITION TO /api/ai/stream
 * `/api/ai/stream` is the provider-oriented endpoint: it emits `meta`, `delta`,
 * `usage` and `done` frames straight from the router. That shape is convenient
 * for a programmatic client and awkward for a chat page, which needs the
 * conversation history applied server-side and a single, simple frame stream.
 *
 * This handler is a thin relay: it enforces auth and rate limiting exactly like
 * the other AI routes, streams the answer as SSE, and shares the same
 * `redactForClient` chokepoint so an error string can never carry key material.
 *
 * It deliberately does NOT accept a models list, a provider override, a system
 * prompt override or a URL. The provider, model and endpoint stay
 * deployment-controlled, so a caller cannot redirect spend or reach a new host.
 *
 * Per-isolate limiter, deliberately separate from the /api/ai/* bucket so that
 * using the chat page does not consume the budget the owner reserves for direct
 * API calls during an acceptance test.
 */
const MAX_BODY_BYTES = 750_000;
const DEFAULT_RATE_LIMIT = 20;

let limiter = null;
let limiterLimit = 0;

function getChatLimiter(env = {}) {
  const parsed = Number(env.AI_RATE_LIMIT);
  const limit = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_RATE_LIMIT;
  if (!limiter || limiterLimit !== limit) {
    limiter = createRateLimiter({ limit, windowMs: 60_000 });
    limiterLimit = limit;
  }
  return limiter;
}

/** Test/diagnostic hook, matching resetRateLimits() in routes/ai.js. */
export function resetChatRateLimits() {
  limiter = null;
  limiterLimit = 0;
}

function sse(encoder, event, data) {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function chatHandler(request, ctx = {}) {
  const { env = {}, options = {} } = ctx;

  // Auth and rate limiting come first: never spend a provider token before
  // establishing that the caller is allowed to ask.
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  const verdict = getChatLimiter(env).check(clientKey(request));
  if (!verdict.allowed) {
    return fail("Rate limit exceeded. Try again shortly.", {
      status: 429,
      code: "rate_limited",
      details: { retry_after: verdict.retryAfterSec },
    });
  }

  let normalized;
  try {
    const body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
    normalized = normalizeRequest(body);
  } catch (error) {
    const aiError = isAiError(error)
      ? error
      : new AiError(AiErrorCode.BAD_REQUEST, "Invalid request");
    return fail(redactForClient(aiError.message, env), {
      status: aiError.httpStatus,
      code: aiError.code,
    });
  }

  const { router } = createAi(env, options);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event, data) => controller.enqueue(sse(encoder, event, data));

      try {
        for await (const chunk of router.stream(normalized, { signal: options.signal })) {
          if (chunk.type === "delta") send("delta", { text: chunk.delta });
          else if (chunk.type === "meta") send("meta", chunk);
          else if (chunk.type === "usage") send("usage", chunk);
          else if (chunk.type === "done") send("done", chunk);
          else if (chunk.type === "error") {
            send("error", {
              code: chunk.code,
              message: redactForClient(chunk.message, env),
            });
          }
        }
      } catch (error) {
        const aiError = isAiError(error)
          ? error
          : new AiError(AiErrorCode.UPSTREAM, "AI request failed", { cause: error });
        // Headers are already sent (200), so the only way to report this is a frame.
        send("error", {
          code: aiError.code,
          message: redactForClient(aiError.message, env),
        });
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
