import { createGeminiProvider, GEMINI_DEFAULT_MODEL } from "./providers/gemini.js";
import { createGroqProvider, GROQ_DEFAULT_MODEL } from "./providers/groq.js";
import { createAiRouter } from "./router.js";
import { createUsageTracker } from "./usage.js";

/**
 * AI layer entry point.
 *
 * Builds one router per request. Provider objects are cheap (they hold a key
 * string and a model name, no sockets), so constructing them per request is
 * safer than caching across requests — a cached client would pin a stale
 * `env` if bindings were ever rotated.
 */

export function getAiConfig(env = {}) {
  return {
    gemini: {
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL,
      timeoutMs: numberOr(env.AI_TIMEOUT_MS, 30_000),
      retries: numberOr(env.AI_RETRIES, 1),
    },
    groq: {
      apiKey: env.GROQ_API_KEY,
      model: env.GROQ_MODEL || GROQ_DEFAULT_MODEL,
      timeoutMs: numberOr(env.AI_TIMEOUT_MS, 30_000),
      retries: numberOr(env.AI_RETRIES, 1),
    },
  };
}

function numberOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * Per-isolate usage trackers, keyed by date.
 *
 * WHY A MODULE-LEVEL CACHE EXISTS
 * `createAi()` runs once per request (providers are cheap and rebuilding them
 * avoids pinning a stale env). If the usage tracker were built the same way,
 * every request would start from zero and `/api/ai/usage` would always report
 * 0 — which is exactly the contradiction the Stage 6 audit flagged.
 *
 * A Worker isolate serves many requests, so a tracker created once per isolate
 * accumulates real numbers across those requests. It is still NOT durable: it
 * resets when the isolate recycles, and different isolates keep separate
 * counters. The KV mirror in usage.js is the only cross-isolate trace, and it
 * requires a CACHE binding that does not exist yet. The API says so explicitly
 * in its `scope` and `note` fields rather than implying global totals.
 */
const usageTrackers = new Map();

function getUsageTracker(env = {}, now = Date.now) {
  const dateKey = new Date(now()).toISOString().slice(0, 10);
  if (!usageTrackers.has(dateKey)) {
    // Keep at most two days so the Map cannot grow without bound in a long-lived
    // isolate (same reasoning as the rate limiter's key cap).
    if (usageTrackers.size >= 2) {
      const oldest = usageTrackers.keys().next().value;
      if (oldest !== undefined) usageTrackers.delete(oldest);
    }
    usageTrackers.set(dateKey, createUsageTracker({ kv: env.CACHE, now }));
  }
  return usageTrackers.get(dateKey);
}

/** Test/diagnostic hook. */
export function resetUsageTrackers() {
  usageTrackers.clear();
}

/**
 * @param {object} env Cloudflare env bindings
 * @param {object} [options] test seams: fetchImpl, sleep, now, logger
 */
export function createAi(env = {}, options = {}) {
  const config = getAiConfig(env);
  const { fetchImpl, sleep, now, logger } = options;

  const primary = createGeminiProvider({ ...config.gemini, fetchImpl, sleep, now });
  const fallback = createGroqProvider({ ...config.groq, fetchImpl, sleep, now });

  const usage = options.usage || getUsageTracker(env, now);

  const router = createAiRouter({ primary, fallback, usage, logger, now });

  return { router, usage, providers: { primary, fallback } };
}

/** Secret-free capability snapshot for /api/health. */
export function getAiCapabilities(env = {}) {
  const config = getAiConfig(env);
  return {
    primary: {
      provider: "gemini",
      model: config.gemini.model,
      configured: Boolean(config.gemini.apiKey),
      vision: true,
      stream: true,
    },
    fallback: {
      provider: "groq",
      model: config.groq.model,
      configured: Boolean(config.groq.apiKey),
      vision: false,
      stream: true,
    },
  };
}

export { AiError, AiErrorCode } from "./errors.js";
export { normalizeRequest } from "./contract.js";
export { createUsageTracker } from "./usage.js";
export { getUsageTracker };
