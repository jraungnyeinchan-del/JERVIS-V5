import { createGeminiProvider, GEMINI_DEFAULT_MODEL } from "./providers/gemini.js";
import { createGroqProvider, GROQ_DEFAULT_MODEL } from "./providers/groq.js";
import { createWorkersAiProvider, WORKERS_AI_DEFAULT_MODEL } from "./providers/workers-ai.js";
import { createLlm7Provider, LLM7_DEFAULT_MODEL } from "./providers/llm7.js";
import { createOpenRouterProvider, OPENROUTER_DEFAULT_MODEL } from "./providers/openrouter.js";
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
    // No key by design: this provider reaches the model through the `ai`
    // binding on the account that already runs this Worker. See the adapter
    // header for why that matters to an owner who cannot obtain a Gemini key.
    workersAi: {
      binding: env.AI,
      model: env.WORKERS_AI_MODEL || WORKERS_AI_DEFAULT_MODEL,
      timeoutMs: numberOr(env.AI_TIMEOUT_MS, 30_000),
    },
    // The zero-signup provider. `enabled` is the whole switch: without an
    // explicit opt-in this provider reports configured:false and the router
    // never picks it, so no conversation leaves the Cloudflare account unless
    // the owner said it may.
    // Free-pool gateway: only ever configured when the owner added a free
    // OpenRouter key. Its default model is the free variant of the companion's
    // own Gemma, so quality does not change when Workers AI neurons run out.
    openrouter: {
      apiKey: env.OPENROUTER_API_KEY,
      model: env.OPENROUTER_MODEL || OPENROUTER_DEFAULT_MODEL,
      timeoutMs: numberOr(env.AI_TIMEOUT_MS, 30_000),
      retries: numberOr(env.AI_RETRIES, 1),
    },
    llm7: {
      enabled: isTruthy(env.LLM7_ENABLED),
      apiToken: env.LLM7_API_TOKEN,
      model: env.LLM7_MODEL || LLM7_DEFAULT_MODEL,
      timeoutMs: numberOr(env.AI_TIMEOUT_MS, 30_000),
      retries: numberOr(env.AI_RETRIES, 1),
    },
  };
}

/** Only an explicit affirmative turns a provider on; "false" must not. */
function isTruthy(value) {
  return value === true || value === "true" || value === "1" || value === 1;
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

  const gemini = createGeminiProvider({ ...config.gemini, fetchImpl, sleep, now });
  const groq = createGroqProvider({ ...config.groq, fetchImpl, sleep, now });
  const workersAi = createWorkersAiProvider({ ...config.workersAi, now });
  const llm7 = createLlm7Provider({ ...config.llm7, fetchImpl, sleep, now });
  const openrouter = createOpenRouterProvider({ ...config.openrouter, fetchImpl, sleep, now });

  /**
   * ORDER DEPENDS ON WHAT IS CONFIGURED, DELIBERATELY.
   *
   * With a Gemini key present, Gemini stays first: it is the better model and
   * the image path requires it.
   *
   * With NO key at all, Workers AI goes first. That is the whole point of this
   * provider -- an owner who could not create a Gemini key must still get an
   * answer, and putting an unconfigured provider first would waste a failover
   * hop on every single message.
   *
   * Workers AI is always kept in the chain, last or first, because it needs no
   * secret: it is the one provider that cannot stop working because a key was
   * rotated, revoked or never obtainable.
   */
  //
  // LLM7 goes LAST, and only when opted in. It is the zero-signup provider, so
  // its job is to answer when everything else is out of quota or unconfigured —
  // which makes it the last resort by definition, not a headliner.
  const chain = config.gemini.apiKey
    ? [gemini, workersAi, groq, openrouter]
    : [workersAi, gemini, groq, openrouter];
  if (config.llm7.enabled) chain.push(llm7);

  const usage = options.usage || getUsageTracker(env, now);

  const router = createAiRouter({ providers: chain, usage, logger, now });

  return { router, usage, providers: { gemini, groq, workersAi, llm7, openrouter } };
}

/** Secret-free capability snapshot for /api/health. */
export function getAiCapabilities(env = {}) {
  const config = getAiConfig(env);
  return {
    workers_ai: {
      provider: "workers-ai",
      model: config.workersAi.model,
      configured: Boolean(env.AI && typeof env.AI.run === "function"),
      vision: false,
      stream: true,
      needs_key: false,
    },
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
    openrouter: {
      provider: "openrouter",
      model: config.openrouter.model,
      configured: Boolean(config.openrouter.apiKey),
      vision: false,
      stream: true,
      note: "Free-pool gateway (:free models). Configured only when OPENROUTER_API_KEY is set.",
    },
    zero_signup: {
      provider: "llm7",
      model: config.llm7.model,
      // Reports the opt-in, not the token: the anonymous tier works without
      // one, so a token is not what makes this provider usable.
      configured: config.llm7.enabled,
      needs_key: false,
      vision: false,
      stream: true,
      note: "Third-party gateway. Off unless LLM7_ENABLED=true.",
    },
  };
}

export { AiError, AiErrorCode } from "./errors.js";
export { normalizeRequest } from "./contract.js";
export { createUsageTracker } from "./usage.js";
export { getUsageTracker };
