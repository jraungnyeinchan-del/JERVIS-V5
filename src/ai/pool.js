/**
 * JERVIS'S FREE POOL — its own provider layer over other people's free tiers.
 *
 * "Build your own provider" cannot mean hosting a model: a Cloudflare Worker
 * has nowhere to run one, and an infinite free allowance does not exist. What
 * CAN be JERVIS's own is the layer that pools the free allowances it is given,
 * remembers how much of each was used today, and says plainly when a pool is
 * nearly spent — so learning can spend free requests first and Workers AI
 * neurons only when the free pools are empty or unconfigured.
 *
 * The caps below were read 2026-12-25 (docs/PROVIDERS.md has the sources) and
 * free tiers change them without notice, which is why every cap is labelled
 * with where it came from and the scan warns when one is nearly reached
 * rather than trusting the number forever. `null` means "no published daily
 * cap we could verify" — requests are still counted, honestly, as unknown.
 *
 * The ledger counts calls made through ask() in the lab and the learning
 * shifts (src/lab/make.js). Companion talk is not counted here: it already has
 * the per-isolate usage tracker, and counting it twice would invent precision.
 * A missing database makes the pool stateless, never broken: recording is
 * best-effort and must never fail a request.
 */

const ready = new WeakSet();

async function ensureSchema(db) {
  if (!db || ready.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS ai_pool_usage (
         day TEXT NOT NULL, provider TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0,
         tokens INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, provider))`
    )
    .run();
  ready.add(db);
}

const truthy = (v) => v === true || v === "true" || v === "1" || v === 1;

/** The free pools JERVIS knows, with the caps as researched. Order is preference order. */
export const FREE_POOL = [
  {
    id: "openrouter",
    label: "OpenRouter :free (Gemma 4 26B)",
    configured: (env) => Boolean(env.OPENROUTER_API_KEY),
    requestsPerDay: 50,
    tokensPerDay: null,
    capsNote: "50 requests/day free (1000 after a one-time $10 credit purchase), reset 00:00 UTC. Read 2026-12-25.",
  },
  {
    id: "groq",
    label: "Groq free tier",
    configured: (env) => Boolean(env.GROQ_API_KEY),
    requestsPerDay: 1000,
    tokensPerDay: 200_000,
    capsNote: "1,000 requests/day and 200,000 tokens/day on the current free models, reset daily. Read 2026-12-25.",
  },
  {
    id: "llm7",
    label: "LLM7 anonymous gateway",
    configured: (env) => truthy(env.LLM7_ENABLED) || truthy(env.TEACH_LLM7_ENABLED),
    requestsPerDay: null,
    tokensPerDay: null,
    capsNote: "Anonymous tier; no published daily cap found. Counted, limit unknown.",
  },
];

/** Is there any keyed free pool configured? (LLM7 alone does not count: see learnChain.) */
export const keyedPoolConfigured = (env = {}) => Boolean(env.OPENROUTER_API_KEY || env.GROQ_API_KEY);

/** Has one pool row reached a known cap today? A pool with no known cap is never "spent". */
export const freePoolSpent = (pool) =>
  Boolean(
    pool &&
      ((pool.requestsPerDay && pool.requestsToday >= pool.requestsPerDay) ||
        (pool.tokensPerDay && pool.tokensToday >= pool.tokensPerDay))
  );

/**
 * The learning timetable's rest rule (owner, 2026-12-26): work until the free
 * pools are used up, then rest. `rest` is true only when at least one keyed
 * pool (OpenRouter/Groq) is configured AND every configured keyed pool is
 * spent for today, per the ledger. With no keyed pool configured there is no
 * free quota to exhaust, so learning keeps its Workers AI fallback instead of
 * resting forever. The ledger is per UTC day, so rest ends at the 00:00 UTC
 * reset by itself. LLM7 never gates: it has no published cap and learning
 * already treats it as a last resort for chat, never a trigger.
 */
export async function freePoolGate(db, env = {}, now = new Date()) {
  const pools = (await poolStatus(db, env, now)).filter((p) => p.id !== "llm7" && p.configured);
  return { rest: pools.length > 0 && pools.every(freePoolSpent), pools };
}

const dayOf = (now) => now.toISOString().slice(0, 10);

/** Writes one counted call down. Never throws. */
export async function recordPoolUse(db, provider, usage = {}, now = new Date()) {
  if (!db || !provider) return;
  const tokens = Math.max(0, Number(usage?.totalTokens) || 0);
  try {
    await ensureSchema(db);
    await db
      .prepare(
        `INSERT INTO ai_pool_usage (day, provider, requests, tokens) VALUES (?, ?, 1, ?)
         ON CONFLICT(day, provider) DO UPDATE SET requests = requests + 1, tokens = tokens + excluded.tokens`
      )
      .bind(dayOf(now), String(provider), tokens)
      .run();
  } catch { /* bookkeeping must never break the work it counts */ }
}

/**
 * Today's standing with every free pool: configured or not, used or not, and
 * how close to a known cap. `state` is pass / warn (near cap, or a pool that
 * could be giving free capacity but has no key) / fail is never used here —
 * an unconfigured pool is an opportunity missed, not an error.
 */
export async function poolStatus(db, env = {}, now = new Date()) {
  const day = dayOf(now);
  let used = new Map();
  if (db) {
    try {
      await ensureSchema(db);
      const { results = [] } = await db.prepare("SELECT provider, requests, tokens FROM ai_pool_usage WHERE day = ?").bind(day).all();
      used = new Map(results.map((r) => [r.provider, r]));
    } catch { /* unread ledger reads as zero used, said in the detail */ }
  }
  return FREE_POOL.map((pool) => {
    const configured = pool.configured(env);
    const mine = used.get(pool.id) || { requests: 0, tokens: 0 };
    const nearRequests = pool.requestsPerDay ? mine.requests >= pool.requestsPerDay * 0.9 : false;
    const nearTokens = pool.tokensPerDay ? mine.tokens >= pool.tokensPerDay * 0.9 : false;
    return {
      id: pool.id,
      label: pool.label,
      configured,
      requestsToday: mine.requests,
      tokensToday: mine.tokens,
      requestsPerDay: pool.requestsPerDay,
      tokensPerDay: pool.tokensPerDay,
      capsNote: pool.capsNote,
      state: !configured ? "warn" : nearRequests || nearTokens ? "warn" : "pass",
    };
  });
}
