/**
 * CORS policy.
 *
 * WHY THIS IS NEEDED NOW, NOT "AT FRONTEND STAGE"
 * The final architecture puts the UI on Cloudflare Pages — a different origin
 * from this Worker. Every browser call would be blocked without these headers.
 * Stage 6 shipped no CORS handling at all, so the API was unreachable from any
 * browser frontend, including localhost during development.
 *
 * WHY IT IS AN ALLOWLIST, NOT "*"
 * These endpoints spend provider credits and are guarded by a bearer token. A
 * wildcard origin would let any website run requests against the owner's agent
 * from a victim's browser. Explicit origins only.
 *
 * Preflight note: the browser sends OPTIONS *without* the Authorization header,
 * so preflight must be answered before auth runs. Auth is still enforced on the
 * actual request. Answering preflight is not a bypass — it grants no data.
 */

const DEFAULT_ORIGINS = ["http://localhost:8787", "http://127.0.0.1:8787"];

/**
 * DELETE was added with lifelong memory, and the owner passphrase travels in a
 * header. Both have to be advertised or the preflight succeeds and the actual
 * request is then blocked by the browser -- a failure that looks like a bug in
 * the page rather than in this list.
 *
 * The phrase is a header and never a query parameter on purpose: a query string
 * ends up in browser history, in server logs, and in a screenshot of the address
 * bar.
 */
const ALLOWED_METHODS = "GET, POST, PATCH, DELETE, OPTIONS";
const ALLOWED_HEADERS = "authorization, content-type, x-jervis-owner-phrase";

export function getAllowedOrigins(env = {}) {
  const raw = env.ALLOWED_ORIGINS;
  if (!raw || typeof raw !== "string") return DEFAULT_ORIGINS;
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function resolveOrigin(request, env = {}) {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  return getAllowedOrigins(env).includes(origin) ? origin : null;
}

/** Headers to attach to every response for an allowed origin. */
export function corsHeaders(request, env = {}) {
  const origin = resolveOrigin(request, env);
  if (!origin) return {};

  return {
    "access-control-allow-origin": origin,
    // Required when the response varies by origin, otherwise a cache or proxy
    // can serve one origin's response to another.
    vary: "origin",
    "access-control-allow-headers": ALLOWED_HEADERS,
    "access-control-allow-methods": ALLOWED_METHODS,
    "access-control-max-age": "600",
  };
}

/**
 * Handles a CORS preflight.
 * @returns {Response|null} a 204 to short-circuit, null to continue routing
 */
export function handlePreflight(request, env = {}) {
  if (request.method.toUpperCase() !== "OPTIONS") return null;

  const origin = request.headers.get("origin");
  const isApi = new URL(request.url).pathname.startsWith("/api/");

  if (!isApi) return null;

  // A preflight from an origin we do not allow gets an explicit 403 rather than
  // a confusing 404, so a misconfigured ALLOWED_ORIGINS is obvious in DevTools.
  if (origin && !resolveOrigin(request, env)) {
    return new Response(null, { status: 403, headers: { vary: "origin" } });
  }

  return new Response(null, {
    status: 204,
    headers: {
      ...corsHeaders(request, env),
      "access-control-allow-headers": ALLOWED_HEADERS,
      "access-control-allow-methods": ALLOWED_METHODS,
      "access-control-max-age": "600",
      "cache-control": "no-store",
    },
  });
}

/**
 * Applies CORS headers to a Response without disturbing its body.
 * Returning `new Response(response.body, ...)` keeps streaming responses
 * streaming — the body is piped, not buffered.
 */
export function withCors(response, request, env = {}) {
  const headers = corsHeaders(request, env);
  if (Object.keys(headers).length === 0) return response;

  const merged = new Headers(response.headers);
  for (const [key, value] of Object.entries(headers)) {
    // `vary` may already exist; merge rather than overwrite.
    if (key === "vary" && merged.has("vary")) {
      const existing = merged.get("vary");
      if (!existing.toLowerCase().split(",").map((v) => v.trim()).includes("origin")) {
        merged.set("vary", `${existing}, origin`);
      }
      continue;
    }
    merged.set(key, value);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: merged,
  });
}
