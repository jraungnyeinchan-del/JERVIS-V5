/**
 * SERVER ERROR SIEVE — the third layer of the owner's "ဇကာ" request.
 *
 * The client sieve shows the owner what failed on their screen; this one
 * records what failed INSIDE the Worker, so /api/health can report it and the
 * production probe can read it without any secret. Per-isolate like the usage
 * tracker: counters reset when an isolate recycles, and the payload says so
 * rather than implying global totals.
 */
const MAX_EVENTS = 20;
const events = [];
const counts = Object.create(null);

export function recordSieveEvent(category, detail) {
  try {
    counts[category] = (counts[category] || 0) + 1;
    events.push({
      t: new Date().toISOString().slice(11, 19),
      k: String(category).slice(0, 24),
      m: String(detail).slice(0, 120),
    });
    if (events.length > MAX_EVENTS) events.shift();
  } catch {
    /* observability must never break a request */
  }
}

export function sieveSnapshot() {
  return {
    scope: "per_isolate",
    counts: { ...counts },
    recent: events.slice(-10),
  };
}

export function resetSieve() {
  events.length = 0;
  for (const key of Object.keys(counts)) delete counts[key];
}
