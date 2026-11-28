// SV-* : the error sieve (ဇကာ) the owner asked for — "သူ့ဘာသူ error ကို
// စစ်ထုတ်နိုင်တဲ့ ဇကာလေး". Client layer: every persistent failure pours into a
// visible list. Server layer: AI failures are counted in /api/health so the
// production probe can see them with no secret.
import { test } from "node:test";
import assert from "node:assert/strict";

import { htmlPage } from "../src/ui/page.js";
import { healthHandler } from "../src/routes/system.js";
import { createAiRouter } from "../src/ai/router.js";
import { recordSieveEvent, sieveSnapshot, resetSieve } from "../src/observability/sieve.js";

function js() {
  return /<script>([\s\S]*?)<\/script>/i.exec(htmlPage())[1];
}

test("SV-1: the client sieve catches every persistent failure automatically", () => {
  const page = htmlPage();
  const s = js();
  assert.match(s, /function sieve\(kind, message\)/);
  assert.match(s, /failNote[\s\S]{0,160}sieve\(/);
  assert.match(s, /if \(!good\) sieve\(/);
  assert.ok(page.includes("sieveList"), "the sieve list must exist in the markup");
  assert.ok(page.includes("sieveClear"), "the sieve clear button must exist in the markup");
  assert.match(s, /SIEVE_MAX = 40/);
});

test("SV-2: the sieve shows which build is live", () => {
  const page = htmlPage();
  const s = js();
  assert.match(s, /buildHash = \(h\.build && h\.build\.ui_hash\)/);
  assert.match(s, /"error ဇကာ · build " \+ buildHash/);
  assert.ok(page.includes("buildFoot"), "a permanent build chip sits on the page");
  assert.match(s, /buildFoot[\s\S]{0,120}build " \+ buildHash/);
});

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
