import { fail } from "./response.js";

/**
 * Access control for expensive endpoints.
 *
 * THREAT
 * `/api/ai/*` spends the owner's provider credits on every call. Left open, a
 * single leaked URL is an unlimited bill. That is a real risk, not a theoretical
 * one, so these routes are guarded from the first commit rather than "later".
 *
 * MODEL
 * A single shared bearer token (`JERVIS_API_TOKEN`), which is appropriate for a
 * personal agent with one owner. It is set with:
 *
 *     npx wrangler secret put JERVIS_API_TOKEN
 *
 * If the token is NOT configured, requests are allowed through so local
 * development and first-time setup work out of the box — but `/api/health`
 * reports `auth.required: false` so the exposure is visible, never silent.
 * A half-open deployment should be loud, not hidden.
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
 * @returns {null} when the request may proceed
 * @returns {Response} when it must be rejected
 */
export function requireAuth(request, env = {}) {
  const expected = env.JERVIS_API_TOKEN;
  if (!expected) return null; // auth not configured — see header note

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
  return {
    scheme: "bearer",
    required: Boolean(env.JERVIS_API_TOKEN),
    note: env.JERVIS_API_TOKEN
      ? "AI endpoints require an Authorization: Bearer token."
      : "AI endpoints are OPEN. Set JERVIS_API_TOKEN to lock them down.",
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

export function clientKey(request) {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}
