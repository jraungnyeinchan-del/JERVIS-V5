/**
 * Usage accounting.
 *
 * WHY THIS EXISTS
 * A personal agent that calls paid APIs on the owner's behalf must be able to
 * answer "how much did today cost me?". Without that number, the only way to
 * find out is the provider bill — too late.
 *
 * Counters are kept per Worker isolate (in memory, cheap, no I/O on the hot
 * path) and optionally mirrored to KV so they survive isolate recycling. KV
 * writes are best-effort: usage accounting must never break a user request.
 */

const DAY_MS = 86_400_000;

export function usageDateKey(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function emptyBucket() {
  return {
    requests: 0,
    failures: 0,
    fallbacks: 0,
    input_tokens: 0,
    output_tokens: 0,
    latency_ms_total: 0,
    by_provider: {},
  };
}

function providerBucket(bucket, provider) {
  if (!bucket.by_provider[provider]) {
    bucket.by_provider[provider] = {
      requests: 0,
      failures: 0,
      input_tokens: 0,
      output_tokens: 0,
    };
  }
  return bucket.by_provider[provider];
}

export function createUsageTracker(options = {}) {
  const { kv, now = Date.now, prefix = "usage:" } = options;

  /** @type {Map<string, ReturnType<typeof emptyBucket>>} */
  const memory = new Map();

  function dayBucket(dateKey) {
    if (!memory.has(dateKey)) memory.set(dateKey, emptyBucket());
    return memory.get(dateKey);
  }

  /**
   * @param {object} event
   * @param {string} event.operation generate|stream|vision|classify|summarize
   * @param {string} [event.provider] provider that ultimately answered
   * @param {number} [event.fallbackCount] how many providers were skipped
   * @param {object} [event.usage] { inputTokens, outputTokens }
   * @param {number} [event.latencyMs]
   * @param {boolean} [event.failed]
   */
  function record(event = {}) {
    const dateKey = usageDateKey(now());
    const bucket = dayBucket(dateKey);

    bucket.requests += 1;
    bucket.latency_ms_total += Number(event.latencyMs) || 0;
    if (event.failed) bucket.failures += 1;
    if (event.fallbackCount > 0) bucket.fallbacks += 1;

    const inputTokens = Number(event.usage?.inputTokens) || 0;
    const outputTokens = Number(event.usage?.outputTokens) || 0;
    bucket.input_tokens += inputTokens;
    bucket.output_tokens += outputTokens;

    if (event.provider) {
      const byProvider = providerBucket(bucket, event.provider);
      byProvider.requests += 1;
      byProvider.input_tokens += inputTokens;
      byProvider.output_tokens += outputTokens;
      if (event.failed) byProvider.failures += 1;
    }

    if (event.failed && !event.provider) {
      bucket.failures += 0;
    }

    if (kv && typeof kv.put === "function") {
      // Fire and forget: do not await, do not fail the request.
      try {
        const promise = kv.put(`${prefix}${dateKey}`, JSON.stringify(bucket), {
          expirationTtl: 60 * 60 * 24 * 30,
        });
        if (promise && typeof promise.catch === "function") {
          promise.catch(() => {});
        }
      } catch {
        /* KV unavailable — memory counters still work */
      }
    }

    return bucket;
  }

  function summary(dateKey = usageDateKey(now())) {
    const bucket = memory.get(dateKey) || emptyBucket();
    const averageLatency =
      bucket.requests > 0 ? Math.round(bucket.latency_ms_total / bucket.requests) : 0;
    return {
      date: dateKey,
      scope: "worker_isolate",
      // Deliberately blunt: these numbers are real but narrow in scope. Stating
      // this in the payload prevents anyone treating them as a billing figure.
      durable: false,
      requests: bucket.requests,
      failures: bucket.failures,
      fallbacks: bucket.fallbacks,
      input_tokens: bucket.input_tokens,
      output_tokens: bucket.output_tokens,
      avg_latency_ms: averageLatency,
      by_provider: bucket.by_provider,
      note:
        "Counters accumulate across requests handled by THIS Worker isolate only. " +
        "They reset when the isolate recycles, are not shared between isolates or " +
        "locations, and are not a substitute for provider billing.",
    };
  }

  function reset() {
    memory.clear();
  }

  return { record, summary, reset };
}

/** Exposed so tests can build a tracker without touching KV. */
export { DAY_MS };
