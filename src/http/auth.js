import { fail } from "./response.js";

/**
 * Access control for expensive endpoints.
 *
 * THREAT
 * `/api/ai/*` spends the owner's provider credits on every call. Left open, a
 * single leaked URL is an unlimited bill. That is a real risk, not a theoretical
 * one.
 *
 * MODEL
 * A single shared bearer token (`JERVIS_API_TOKEN`), appropriate for a personal
 * agent with one owner:
 *
 *     npx wrangler secret put JERVIS_API_TOKEN
 *
 * FAIL-CLOSED (default, everywhere)
 * If the token is missing, every /api/ai/* request is refused with 503 and an
 * actionable message. A missing secret is a misconfiguration, and a
 * misconfiguration must not open a wallet. Earlier revisions failed OPEN in
 * every non-production environment; the Stage 6 audit flagged that as an
 * unacceptable default, and the approved staging security design closed it.
 *
 * POLICY — `AUTH_FAIL_CLOSED`
 * The setting is explicit and defaults to TRUE. An UNSET variable never
 * disables authentication; only the literal string "false" can, and only in an
 * explicitly local environment (ENVIRONMENT = "development" or "local").
 *
 *   ENVIRONMENT        AUTH_FAIL_CLOSED   Result
 *   -----------------  -----------------   -------------------------------
 *   production         anything            FAIL CLOSED (no override exists)
 *   staging            anything            FAIL CLOSED (no override exists)
 *   development/local  "false"             open (documented local exception)
 *   development/local  unset/true/junk     FAIL CLOSED
 *   unset / anything   anything            FAIL CLOSED
 *
 * Production and staging are a hard floor: no variable, typo, or future edit
 * can open them. That is deliberate — a mis-set variable must fail toward
 * "locked", never toward "public".
 *
 * /api/health and / always remain public: they expose no credits and no secrets.
 */

/** Constant-time string comparison to avoid leaking the token by timing. */
export function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function extractBearer(request) {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

/**
 * Environments that may ever run with authentication disabled, and only when
 * `AUTH_FAIL_CLOSED` is explicitly "false". Anything else — including an unset
 * ENVIRONMENT — fails closed.
 */
const LOCAL_ENVIRONMENTS = new Set(["development", "local"]);

/**
 * Hard floor: environments that can NEVER be opened by a variable.
 * A misconfiguration must fail toward locked, never toward public.
 */
const PROTECTED_ENVIRONMENTS = new Set(["production", "staging"]);

/** @returns {string} lowercased ENVIRONMENT, or "" when unset. */
export function getEnvironment(env = {}) {
  return String(env.ENVIRONMENT || "").toLowerCase().trim();
}

/**
 * @returns {null} when the request may proceed
 * @returns {Response} when it must be rejected
 */
export function isProduction(env = {}) {
  return getEnvironment(env) === "production";
}

export function isStaging(env = {}) {
  return getEnvironment(env) === "staging";
}

/**
 * Resolves the fail-closed policy for this deployment.
 *
 * Rule order matters: the protected-environment floor is evaluated FIRST, so
 * `ENVIRONMENT=production` + `AUTH_FAIL_CLOSED=false` still fails closed. The
 * only way to reach "open" is an explicit `AUTH_FAIL_CLOSED=false` in a local
 * environment. An unset variable yields TRUE.
 *
 * @returns {{failClosed:boolean, openAllowed:boolean, environment:string, source:string}}
 */
export function resolveAuthPolicy(env = {}) {
  const environment = getEnvironment(env);
  const flag = typeof env.AUTH_FAIL_CLOSED === "string" ? env.AUTH_FAIL_CLOSED.toLowerCase().trim() : "";
  const explicitOpen = flag === "false";

  if (PROTECTED_ENVIRONMENTS.has(environment)) {
    return {
      failClosed: true,
      openAllowed: false,
      environment: environment || "unset",
      source: "protected_environment",
    };
  }

  if (environment === "") {
    return {
      failClosed: true,
      openAllowed: false,
      environment: "unset",
      source: "environment_unset",
    };
  }

  if (!LOCAL_ENVIRONMENTS.has(environment)) {
    return {
      failClosed: true,
      openAllowed: false,
      environment,
      source: "unknown_environment_fails_closed",
    };
  }

  if (explicitOpen) {
    return {
      failClosed: false,
      openAllowed: true,
      environment,
      source: "explicit_local_opt_out",
    };
  }

  return {
    failClosed: true,
    openAllowed: false,
    environment,
    source: flag === "true" ? "explicit_true" : "default_true",
  };
}

/**
 * @returns {null} when the request may proceed
 * @returns {Response} when it must be rejected
 */
export function requireAuth(request, env = {}) {
  const expected = env.JERVIS_API_TOKEN;

  if (!expected) {
    // FAIL CLOSED unless this is an explicitly-authorized local environment.
    if (resolveAuthPolicy(env).failClosed) {
      return fail(
        "This deployment has no JERVIS_API_TOKEN configured, so AI endpoints are disabled. " +
          "Set the JERVIS_API_TOKEN secret in the Cloudflare dashboard to enable them.",
        { status: 503, code: "auth_not_configured" }
      );
    }
    return null; // explicit local-only exception — see header note
  }

  const provided = extractBearer(request);
  if (!provided || !timingSafeEqual(provided, expected)) {
    return fail("Authentication required", {
      status: 401,
      code: "unauthorized",
      details: undefined,
    });
  }
  return null;
}

export function authStatus(env = {}) {
  const configured = Boolean(env.JERVIS_API_TOKEN);
  const policy = resolveAuthPolicy(env);

  let note;
  if (configured) {
    note = "AI endpoints require an Authorization: Bearer token.";
  } else if (policy.openAllowed) {
    note =
      "AI endpoints are OPEN because AUTH_FAIL_CLOSED=false was set explicitly in a " +
      "local environment. This is a local-only exception; production and staging " +
      "always fail closed.";
  } else {
    note =
      "AI endpoints are DISABLED (fail-closed): JERVIS_API_TOKEN is not set. " +
      "All /api/ai/* requests return 503 until it is configured.";
  }

  return {
    scheme: "bearer",
    required: configured,
    fail_closed: policy.failClosed,
    state: configured ? "enforced" : policy.openAllowed ? "open" : "disabled",
    environment: policy.environment,
    policy_source: policy.source,
    note,
  };
}

/**
 * Fixed-window rate limiter, per isolate.
 *
 * Scope is deliberately modest: it stops accidental loops and casual abuse, not
 * a distributed attacker. Durable rate limiting belongs in Durable Objects or
 * KV-backed counters (Stage 11); this is the cheap first line of defence and is
 * documented as such rather than overstated.
 */
export function createRateLimiter({
  limit = 30,
  windowMs = 60_000,
  now = Date.now,
  // A Worker isolate is long-lived. Tracking an unbounded number of client
  // keys is a memory leak an attacker can drive: send one request from many
  // spoofed IPs and the Map grows without limit. When the cap is hit we evict
  // already-expired windows first, then the oldest entry, so the limiter can
  // never grow the isolate's heap.
  maxKeys = 10_000,
} = {}) {
  /** @type {Map<string, {count:number, resetAt:number}>} */
  const buckets = new Map();

  function evict(nowMs) {
    if (buckets.size < maxKeys) return;
    for (const [key, bucket] of buckets) {
      if (nowMs >= bucket.resetAt) buckets.delete(key);
    }
    // Still full: Map iterates in insertion order, so this drops the oldest.
    while (buckets.size >= maxKeys) {
      const oldest = buckets.keys().next().value;
      if (oldest === undefined) break;
      buckets.delete(oldest);
    }
  }

  return {
    /**
     * @returns {{allowed:boolean, remaining:number, resetAt:number, retryAfterSec:number}}
     */
    check(key) {
      const current = now();
      const bucket = buckets.get(key);

      if (!bucket || current >= bucket.resetAt) {
        evict(current);
        const fresh = { count: 1, resetAt: current + windowMs };
        buckets.set(key, fresh);
        return {
          allowed: true,
          remaining: limit - 1,
          resetAt: fresh.resetAt,
          retryAfterSec: 0,
        };
      }

      bucket.count += 1;
      const remaining = Math.max(0, limit - bucket.count);
      return {
        allowed: bucket.count <= limit,
        remaining,
        resetAt: bucket.resetAt,
        retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - current) / 1000)),
      };
    },

    reset() {
      buckets.clear();
    },

    get size() {
      return buckets.size;
    },
  };
}

/**
 * Identifies the caller for rate limiting.
 *
 * WHY THIS IS CAREFUL RATHER THAN ONE LINE
 * Two failure modes were measured here:
 *
 * 1. Everyone shares one bucket. Cloudflare always sets `cf-connecting-ip`, but
 *    in a plain Node run (tests, `wrangler dev` behind nothing) it is absent and
 *    every caller collapsed to the literal key "unknown". One noisy client then
 *    spent the whole budget and every other client got 429 -- a self-inflicted
 *    outage that looks like a provider problem.
 *
 * 2. The header is caller-controlled. `x-forwarded-for` is a normal request
 *    header, so a request can send a different value each time and never hit a
 *    limit. On Cloudflare it is not consulted at all (cf-connecting-ip wins),
 *    but relying on that ordering silently is fragile.
 *
 * The result is therefore: a stable, bounded key per caller, and an explicitly
 * shared key only when the platform genuinely cannot identify the caller.
 */
export function clientKey(request) {
  // Set by Cloudflare's edge; not spoofable from the client on the Workers
  // runtime, which is the only place this runs in production.
  const cf = request.headers.get("cf-connecting-ip");
  if (cf && cf.trim()) return `ip:${cf.trim().slice(0, 64)}`;

  // Fallback for local runs. Clearly marked so it can never be confused with a
  // real address in a log, and capped so a long header cannot grow the map.
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return `xff:${forwarded.slice(0, 64)}`;

  // No address at all: one shared bucket, named for what it is.
  return "shared:unidentified";
}
