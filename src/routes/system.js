import { ok } from "../http/response.js";
import { authStatus } from "../http/auth.js";
import { ownerStatus } from "../config/owner.js";
import { createShield } from "../security/shield.js";
import { createBrain } from "../brain/brain.js";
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
 * The companion is the home screen (owner directive, 2026-12-27): the root
 * JERVIS chat page was deleted at the owner's request — he did not want to
 * see it any more, and asked for the original home screen to be left as it
 * was. So the web root no longer serves a page of its own: `/` (and the
 * `/index.html` spelling people type) redirects straight to /companion,
 * whose installed home-screen app keeps its own manifest, icon and scope,
 * untouched by this. The chat backend (/api/chat) is unaffected; the embed
 * widget at /embed is a separate surface and also stays.
 */
const HOME_PATH = "/companion";

export function homeRedirectHandler(request) {
  const base = (request && request.url) || "https://jervis.example/";
  return new Response(null, {
    status: 302,
    headers: {
      location: new URL(HOME_PATH, base).toString(),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

/**
 * BUILD STAMP — a short content hash of what this Worker serves at the root.
 *
 * WHY THIS EXISTS
 * Two deploys can both answer "5.0.0" while serving different code, which made
 * the old-worker confusion undecidable from the outside. With this hash in
 * /api/health, the live build can be told apart from a stale one. It used to
 * hash the served page HTML; since the root page was deleted (2026-12-27) it
 * hashes the manifest, the icon and the redirect target instead.
 */
function uiHash() {
  if (uiHash.cache) return uiHash.cache;
  const source = JSON.stringify(webManifest()) + appIcon() + HOME_PATH;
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

/** Home-screen install manifest for the web root. start_url is the
 *  companion: the root has no page of its own any more (2026-12-27). */
function webManifest() {
  return {
    name: "JERVIS",
    short_name: "JERVIS",
    description: "JERVIS V5 — ကိုယ်ပိုင် AI",
    start_url: HOME_PATH,
    scope: "/",
    display: "standalone",
    background_color: "#0a0a0a",
    theme_color: "#0a0a0a",
    lang: "my",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}

/** App icon, inline as SVG — editable text instead of a binary blob nobody
 *  can re-cut, and crisp at every density. */
function appIcon() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192">
<rect width="192" height="192" rx="40" fill="#0a0a0a"/>
<rect x="24" y="24" width="144" height="144" rx="28" fill="#151515" stroke="#343434" stroke-width="2"/>
<text x="96" y="132" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="96" font-weight="700" fill="#ffffff" text-anchor="middle">J</text>
</svg>`;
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
