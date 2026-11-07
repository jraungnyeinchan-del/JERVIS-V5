import { ok } from "../http/response.js";
import { authStatus } from "../http/auth.js";

/**
 * GET /
 * Public landing payload. Confirms the Worker is deployed and routing.
 */
export function rootHandler(request, { config }) {
  return ok({
    name: config.name,
    status: "online",
    version: config.version,
    message: "JERVIS Backend is running.",
    docs: "See /api/health for service status",
  });
}

/**
 * GET /api/health
 * Operational health check. Returns valid JSON and the registered routes.
 * Never returns secret values — only whether each secret is present.
 */
export function healthHandler(request, { config, capabilities, routes, startedAt, env }) {
  const now = Date.now();
  return ok({
    status: "healthy",
    service: "jervis-v5-api",
    name: config.name,
    version: config.version,
    environment: config.environment,
    uptime_ms: Number.isFinite(startedAt) ? now - startedAt : null,
    timestamp: new Date(now).toISOString(),
    runtime: {
      platform: "cloudflare-workers",
      // present on real Workers, absent in plain Node test runs
      colo: typeof globalThis.__cf_colo === "string" ? globalThis.__cf_colo : undefined,
    },
    capabilities,
    auth: authStatus(env),
    routes,
  });
}
