import { ok } from "../http/response.js";
import { authStatus } from "../http/auth.js";
import { htmlPage } from "../ui/page.js";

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
 * GET /
 * The chat interface. Served by this same Worker so the page and the API share
 * one origin: no CORS preflight, no second deployment, no build step.
 *
 * The token is NEVER embedded here. It is entered on the device and kept in
 * localStorage, so serving this page to anyone reveals nothing.
 *
 * CSP is strict on purpose. 'unsafe-inline' is required for the single inline
 * <style>/<script> block; everything else is locked to this origin, so even a
 * mistake in the page could not load or connect to a third-party host.
 */
export function pageHandler() {
  return new Response(htmlPage(), {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "content-security-policy":
        "default-src 'none'; " +
        "style-src 'unsafe-inline'; " +
        "script-src 'unsafe-inline'; " +
        "connect-src 'self'; " +
        "img-src 'self' data:; " +
        "base-uri 'none'; " +
        "form-action 'none'; " +
        "frame-ancestors 'none'",
    },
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
