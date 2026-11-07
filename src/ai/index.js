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
 * @param {object} env Cloudflare env bindings
 * @param {object} [options] test seams: fetchImpl, sleep, now, logger
 */
export function createAi(env = {}, options = {}) {
  const config = getAiConfig(env);
  const { fetchImpl, sleep, now, logger } = options;

  const primary = createGeminiProvider({ ...config.gemini, fetchImpl, sleep, now });
  const fallback = createGroqProvider({ ...config.groq, fetchImpl, sleep, now });

  const usage = options.usage || createUsageTracker({ kv: env.CACHE, now });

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
