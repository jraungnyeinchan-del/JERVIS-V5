import { ok } from "../http/response.js";
import { authStatus } from "../http/auth.js";
import { ownerStatus } from "../config/owner.js";
import { createShield } from "../security/shield.js";
import { createBrain } from "../brain/brain.js";
import { htmlPage, webManifest, appIcon } from "../ui/page.js";
import { sieveSnapshot } from "../observability/sieve.js";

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
 * BUILD STAMP — a short content hash of the served UI page.
 *
 * WHY THIS EXISTS
 * Two deploys can both answer "5.0.0" while serving different code, which made
 * the old-worker confusion undecidable from the outside. With this hash in
 * /api/health, anyone holding the repo can hash the same file locally and know
 * whether the live page is the code they are reading, or a stale build.
 */
function uiHash() {
  if (uiHash.cache) return uiHash.cache;
  const source = htmlPage();
  let h = 0x811c9dc5;
  for (let i = 0; i < source.length; i += 1) {
    h ^= source.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  uiHash.cache = h.toString(16).padStart(8, "0");
  return uiHash.cache;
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
    build: { ui_hash: uiHash() },
    // The server half of the error sieve: what failed inside the Worker since
    // this isolate started. The probe reads it; the owner sees the client half.
    sieve: sieveSnapshot(),
    runtime: {
      platform: "cloudflare-workers",
      // present on real Workers, absent in plain Node test runs
      colo: typeof globalThis.__cf_colo === "string" ? globalThis.__cf_colo : undefined,
    },
    capabilities,
    auth: authStatus(env),
    /**
     * Whether the real (shared) limiter is bound.
     *
     * Reported because a shield that silently degraded to the per-isolate version
     * is indistinguishable from a working one until it is tested under load, and
     * the owner cannot run a load test from a phone. This is the one number that
     * says "the protection you think you have is the protection you have".
     */
    shield: (() => {
      const s = createShield(env).config;
      return {
        scope: s.enabled ? "durable" : "per_isolate_fallback",
        rate_limit_per_min: s.rateLimit,
        daily_cap: s.dailyCap,
        durable_objects_bound: s.enabled,
      };
    })(),
    /**
     * MEMORY — the question the owner actually asked, answered as a fact.
     *
     * `brain` is a Durable Object, so it is present the moment the Worker deploys
     * and needs no setup. `database` is D1, which has to be created by hand. Keeping
     * the two separate is what stops "memory is on" from being true for one and
     * false for the other, which is exactly the confusion that made the first
     * deployed build look like it was remembering when it was not.
     */
    memory: {
      brain: createBrain(env).scope,
      database: env.DB ? "bound" : "absent",
    },
    // Boolean only: whether a passphrase exists, never what it is or how long.
    owner: ownerStatus(env),
    routes,
  });
}

/**
 * GET /manifest.webmanifest
 * Lets the owner install the page to an Android home screen as a standalone
 * app instead of a bookmark with a generic globe icon.
 */
export function manifestHandler() {
  return new Response(JSON.stringify(webManifest()), {
    status: 200,
    headers: {
      "content-type": "application/manifest+json; charset=utf-8",
      // Short and revalidatable: a stale manifest would pin an old name or
      // start_url on the home screen long after it changed.
      "cache-control": "public, max-age=3600",
      "x-content-type-options": "nosniff",
    },
  });
}

/** GET /icon.svg */
export function iconHandler() {
  return new Response(appIcon(), {
    status: 200,
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=86400",
      "x-content-type-options": "nosniff",
      // An SVG served from our own origin can run script if opened directly;
      // this header stops it. The page never embeds untrusted SVG.
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}
