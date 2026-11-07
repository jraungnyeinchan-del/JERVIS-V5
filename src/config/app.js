/**
 * Central app configuration.
 * Only non-secret values live here. Secrets (API keys) are read from `env`
 * bindings set through `wrangler secret put` and must never be hardcoded.
 */

export function getConfig(env = {}) {
  return {
    name: env.APP_NAME || "JERVIS V5",
    version: env.APP_VERSION || "5.0.0",
    environment: env.ENVIRONMENT || "development",
  };
}

/**
 * Reports which capabilities are wired up, without revealing any secret value.
 * Shows only whether the secret exists (boolean).
 */
export function getCapabilities(env = {}) {
  return {
    ai_primary: {
      provider: "gemini",
      configured: Boolean(env.GEMINI_API_KEY),
    },
    ai_fallback: {
      provider: "groq",
      configured: Boolean(env.GROQ_API_KEY),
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
