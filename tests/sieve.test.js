// SV-* : the error sieve (ဇကာ). Server layer: AI failures are counted in
// /api/health so the production probe can see them with no secret. The client
// sieve list lived in the old page's check panel and was deleted with that
// page (2026-12-27); failures on the clean page are persistent notes in the
// log itself (see tests/fail-retry.test.js).
import { test } from "node:test";
import assert from "node:assert/strict";

import { healthHandler } from "../src/routes/system.js";
import { createAiRouter } from "../src/ai/router.js";
import { recordSieveEvent, sieveSnapshot, resetSieve } from "../src/observability/sieve.js";

test("SV-3: the server sieve counts and lists what failed", () => {
  resetSieve();
  recordSieveEvent("ai", "workers-ai · UPSTREAM");
  recordSieveEvent("ai", "workers-ai · UPSTREAM");
  recordSieveEvent("chat", "stream cut");
  const snap = sieveSnapshot();
  assert.strictEqual(snap.counts.ai, 2);
  assert.strictEqual(snap.counts.chat, 1);
  assert.strictEqual(snap.recent.length, 3);
  assert.strictEqual(snap.scope, "per_isolate", "the payload must not imply global totals");
  resetSieve();
  assert.strictEqual(sieveSnapshot().counts.ai, undefined);
});

test("SV-4: health carries the server sieve for the probe to read", async () => {
  resetSieve();
  recordSieveEvent("ai", "x · Y");
  const res = await healthHandler({}, {
    config: { name: "JERVIS V5", version: "5.0.0", environment: "production" },
    capabilities: {}, routes: [], startedAt: Date.now(), env: {},
  });
  const body = await res.json();
  assert.strictEqual(body.sieve.counts.ai, 1);
  assert.ok(Array.isArray(body.sieve.recent));
  resetSieve();
});

test("SV-5: an AI provider failure lands in the server sieve", async () => {
  resetSieve();
  const failing = {
    name: "stub", model: "m", configured: true,
    capabilities: { generate: true, stream: true },
    generate() { return Promise.reject(new Error("boom")); },
  };
  const router = createAiRouter({ providers: [failing] });
  await assert.rejects(() => router.generate({ messages: [] }));
  assert.strictEqual(sieveSnapshot().counts.ai, 1);
  resetSieve();
});
