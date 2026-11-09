import { getAiCapabilities } from "../ai/index.js";

/**
 * Central app configuration.
 * Only non-secret values live here. Secrets (API keys) are read from `env`
 * bindings set through `wrangler secret put` and must never be hardcoded.
 */

export function getConfig(env = {}) {
  return {
    name: env.APP_NAME || "JERVIS V5",
    version: env.APP_VERSION || "5.0.0",
    // `unset` rather than `development`: a deployment with no ENVIRONMENT must
    // not present itself as a local environment. Auth already fails closed in
    // that case (see resolveAuthPolicy); this keeps health consistent with it.
    environment: String(env.ENVIRONMENT || "").toLowerCase().trim() || "unset",
  };
}

/**
 * Reports which capabilities are wired up, without revealing any secret value.
 * Shows only whether the secret exists (boolean).
 */
export function getCapabilities(env = {}) {
  const ai = getAiCapabilities(env);
  return {
    // Primary/fallback keep their original shape for backward compatibility
    // with anything already consuming /api/health.
    ai_primary: {
      provider: ai.primary.provider,
      model: ai.primary.model,
      configured: ai.primary.configured,
      vision: ai.primary.vision,
      stream: ai.primary.stream,
    },
    ai_fallback: {
      provider: ai.fallback.provider,
      model: ai.fallback.model,
      configured: ai.fallback.configured,
      vision: ai.fallback.vision,
      stream: ai.fallback.stream,
    },
    // The keyless provider. Surfaced separately because it answers the only
    // question that matters to an owner who could not obtain a Gemini key:
    // "will JERVIS reply at all?" -- and the answer is yes if this is true.
    ai_keyless: {
      provider: ai.workers_ai.provider,
      model: ai.workers_ai.model,
      configured: ai.workers_ai.configured,
      vision: ai.workers_ai.vision,
      stream: ai.workers_ai.stream,
      needs_key: false,
    },
    web_search: {
      provider: "tavily",
      configured: Boolean(env.TAVILY_API_KEY),
    },
    database: {
      provider: "d1",
      configured: Boolean(env.DB),
    },
    cache: {
      provider: "kv",
      configured: Boolean(env.CACHE),
    },
    storage: {
      provider: "r2",
      configured: Boolean(env.BUCKET),
    },
  };
}
