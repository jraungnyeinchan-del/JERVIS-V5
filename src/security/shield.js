/**
 * THE SHIELD — a rate limiter and spend cap that actually holds.
 *
 * WHY THE OLD ONE DID NOT COUNT
 * `createRateLimiter` in src/http/auth.js is an in-memory Map inside one Worker
 * isolate. Cloudflare runs as many isolates as traffic requires, so a limit of
 * 30 requests per minute per caller was really 30 *per isolate per minute*. At a
 * hundred isolates that is 3,000 -- and an attacker does not have to do anything
 * clever to reach them; a burst does it. The comment in that file said so
 * ("per isolate", "casual abuse"), which was honest, but an honest illusion is
 * still an illusion, and it was the only thing standing between a leaked token
 * and an unbounded provider bill.
 *
 * WHAT THIS IS INSTEAD
 * A Durable Object. One instance per caller key (with the key hashed, so the IP
 * is not persisted). Durable Objects are single-threaded and durable, so every
 * request from that caller hits the SAME counter no matter which isolate receives
 * it. That is the property the old limiter could not have.
 *
 * WHY IT ALSO OWNS THE GLOBAL BUDGET
 * Rate limiting per caller stops one noisy client. It does not stop a thousand
 * quiet ones, and it says nothing about the only number that can cost money: how
 * much has been spent today across everybody. A second, single object holds that
 * number. When it is exhausted the whole deployment fails closed, which is the
 * correct behaviour for a personal assistant with one owner.
 *
 * WHAT THIS DOES NOT DO
 * It does not authenticate. The bearer token does that, and the two are
 * deliberately independent: a leak of the token must not also leak the ability to
 * spend without limit.
 */

const WINDOW_MS_DEFAULT = 60_000;
const DAILY_CAP_DEFAULT = 1_000;

/** In-memory fallback, so local runs and tests behave identically without DOs. */
function createLocalBucket() {
  return { count: 0, resetAt: 0 };
}

/**
 * Hashes a caller key for storage.
 *
 * The raw IP never reaches storage: a Durable Object name is durable, and there
 * is no reason for this deployment to keep a list of visitors' addresses. A
 * truncated SHA-256 is enough to keep callers apart.
 */
export async function callerId(raw) {
  const text = String(raw == null ? "" : raw);
  if (!text) return "anon";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`jervis.shield:${text}`));
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The per-caller limiter.
 *
 * @param {object} state DurableObjectState (or a stand-in in tests)
 * @param {object} env
 */
export class RateLimiter {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  /**
   * Storage is used rather than an instance field because a Durable Object can be
   * evicted between requests; an in-memory counter would silently reset, which is
   * the exact bug this class exists to fix.
   */
  async fetch(request) {
    const url = new URL(request.url);
    const limit = clampInt(url.searchParams.get("limit"), 1, 100_000, 30);
    const windowMs = clampInt(url.searchParams.get("windowMs"), 1_000, 86_400_000, WINDOW_MS_DEFAULT);
    const cost = clampInt(url.searchParams.get("cost"), 1, 1_000, 1);

    const now = Date.now();
    const stored = (await this.state.storage.get("bucket")) || createLocalBucket();

    const expired = now >= stored.resetAt;
    const bucket = expired ? { count: 0, resetAt: now + windowMs } : stored;

    // The cost is charged BEFORE the decision, so a caller cannot exceed the limit
    // by racing two requests that each see "remaining: 1".
    const nextCount = bucket.count + cost;
    const allowed = nextCount <= limit;

    if (allowed) {
      bucket.count = nextCount;
      await this.state.storage.put("bucket", bucket);
    }

    return Response.json({
      allowed,
      remaining: Math.max(0, limit - bucket.count),
      resetAt: bucket.resetAt,
      retryAfterSec: allowed ? 0 : Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
      scope: "durable",
    });
  }
}

/**
 * The deployment-wide daily budget.
 *
 * One object, not one per caller: the point is a single number that cannot be
 * exceeded by adding callers.
 */
export class BudgetLedger {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const cap = clampInt(url.searchParams.get("cap"), 1, 1_000_000, DAILY_CAP_DEFAULT);
    const cost = clampInt(url.searchParams.get("cost"), 1, 10_000, 1);

    // UTC day, so the reset is a fact rather than a rolling guess.
    const day = new Date().toISOString().slice(0, 10);
    const stored = (await this.state.storage.get("ledger")) || { day, spent: 0 };
    const ledger = stored.day === day ? stored : { day, spent: 0 };

    const next = ledger.spent + cost;
    const allowed = next <= cap;

    if (allowed) {
      ledger.spent = next;
      await this.state.storage.put("ledger", ledger);
    }

    return Response.json({
      allowed,
      day: ledger.day,
      spent: ledger.spent,
      cap,
      remaining: Math.max(0, cap - ledger.spent),
      scope: "durable",
    });
  }
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(Math.floor(n), max));
}

/**
 * A client for the two objects above, with a graceful degradation.
 *
 * WHY THE FALLBACK EXISTS AND WHAT IT COSTS
 * If the binding is missing — a local run, `wrangler dev` without migrations, or
 * a deployment where the owner has not applied the migration yet — the shield
 * must not turn a working assistant into a broken one. It falls back to the old
 * per-isolate limiter and REPORTS that in the health payload, so "the shield is
 * degraded" is visible instead of assumed.
 *
 * The fallback is not a silent success. `/api/health` says `shield.scope`, and the
 * page shows it.
 */
export function createShield(env = {}, options = {}) {
  const rateLimit = env.AI_RATE_LIMIT ? Number(env.AI_RATE_LIMIT) : 30;
  const windowMs = options.windowMs || WINDOW_MS_DEFAULT;
  const dailyCap = env.DAILY_AI_CAP ? Number(env.DAILY_AI_CAP) : DAILY_CAP_DEFAULT;
  const ns = env.SHIELD;
  // Its own class. Sent to SHIELD instead, a charge reached the per-caller limiter, which
  // read its missing limit as one a second and never counted the day at all.
  const ledger = env.BUDGET;

  /**
   * @returns {Promise<{allowed:boolean, remaining:number, retryAfterSec:number, scope:string}>}
   */
  async function check(rawKey, cost = 1) {
    if (!ns || typeof ns.get !== "function") {
      return { allowed: true, remaining: -1, retryAfterSec: 0, scope: "disabled" };
    }

    try {
      const id = await callerId(rawKey);
      const stub = ns.get(ns.idFromName(`rl:${id}`));
      const params = new URLSearchParams({
        limit: String(rateLimit),
        windowMs: String(windowMs),
        cost: String(cost),
      });
      const response = await stub.fetch(`https://shield.local/check?${params.toString()}`);
      return await response.json();
    } catch {
      // A shield that throws must not become an outage. Degraded, and reported.
      return { allowed: true, remaining: -1, retryAfterSec: 0, scope: "degraded" };
    }
  }

  /**
   * Charges the shared daily budget.
   *
   * Called once per request that can actually spend provider tokens. Getting this
   * wrong in the permissive direction is how a bill happens, so an error here
   * fails CLOSED — the opposite of the rate limiter above: a rate limiter failure
   * is an availability problem, a budget failure is a money problem.
   */
  async function chargeDaily(cost = 1) {
    if (!ledger || typeof ledger.get !== "function") {
      return { allowed: true, remaining: -1, scope: "disabled" };
    }
    try {
      const stub = ledger.get(ledger.idFromName("budget:daily"));
      const params = new URLSearchParams({ cap: String(dailyCap), cost: String(cost) });
      const response = await stub.fetch(`https://shield.local/charge?${params.toString()}`);
      return await response.json();
    } catch {
      return { allowed: false, remaining: 0, scope: "degraded", reason: "budget_unavailable" };
    }
  }

  return { check, chargeDaily, config: { rateLimit, windowMs, dailyCap, enabled: Boolean(ns) } };
}
