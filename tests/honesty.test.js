/**
 * Tests for the MEMORY-CLAIM HONESTY GUARD — the answer to the 2026-11-25
 * incident where the model said "မှတ်ထားပေးပါပြီ" and nothing was saved.
 *
 * Two layers are tested here:
 *   - the pure guard (detect + correct against measured reality), and
 *   - the live /api/chat stream, where the correction must arrive BEFORE done
 *     and only when the Worker actually saved nothing.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { handleRequest } from "../src/index.js";
import { resetChatRateLimits } from "../src/routes/chat.js";
import { detectMemoryClaim, guardMemoryClaims, MEMORY_CLAIM_RULES } from "../src/ai/honesty.js";
import { callWorker, AUTH_TOKEN, FAKE_GEMINI_KEY } from "./helpers.js";

const NOW = new Date("2026-11-25T04:00:00Z");

/* ------------------------------ the pure guard ---------------------------- */

test("HON-1: a completed save-claim is detected; its honest negation is not", () => {
  assert.equal(detectMemoryClaim("ကောင်းပါပြီ။ ဒါကို မှတ်ထားပေးပါပြီ။").claimed, true);
  assert.equal(detectMemoryClaim("ငါ့မှာ မှတ်ထားပါတယ်").claimed, true);
  assert.equal(detectMemoryClaim("I have saved that for you").claimed, true);

  // The honest sentence this guard exists to PROTECT must never be "corrected".
  assert.equal(detectMemoryClaim("ကျွန်တော် မမှတ်ထားနိုင်သေးပါ").claimed, false);
  assert.equal(detectMemoryClaim("မမှတ်ထားနိုင်ပါ၊ တောင်းပန်ပါတယ်").claimed, false);
  assert.equal(detectMemoryClaim("I could not save it, sorry").claimed, false);

  // Clause-granular: one negated clause must not mask a claim in another.
  const mixed = detectMemoryClaim("ဟိုတစ်ခု မမှတ်ထားနိုင်ပါ။ ဒါကတော့ မှတ်ထားပေးပါပြီ။");
  assert.equal(mixed.claimed, true);
});

test("HON-2: a claim with nothing saved is answered with the honest phrase, append-only", () => {
  const answer = "ကောင်းပါပြီ၊ သင့် မွေးနေ့ကို မှတ်ထားပေးပါပြီ။";
  const g = guardMemoryClaims(answer, { saved: false, reason: "no_fact" });

  assert.equal(g.corrected, true);
  assert.equal(g.claimed, true);
  // Append-only: the model's sentence is visible next to the truth.
  assert.ok(g.text.startsWith(answer), "the original answer must be preserved");
  assert.match(g.footer, /မမှတ်ထားနိုင်သေးပါ/);
  assert.match(g.footer, /ပြင်ဆင်ချက်/);
  assert.ok(g.text.endsWith(g.footer));
});

test("HON-3: a claim that is TRUE is left alone; no claim needs no correction", () => {
  const answer = "မှတ်ထားပေးပါပြီ။";
  const ok = guardMemoryClaims(answer, { saved: true });
  assert.equal(ok.corrected, false);
  assert.equal(ok.footer, "");
  assert.equal(ok.text, answer);

  const quiet = guardMemoryClaimsWithoutClaim();
  assert.equal(quiet.corrected, false);
});

function guardMemoryClaimsWithoutClaim() {
  return guardMemoryClaims("မနက်ဖြန် ရာသီဥတုက ပူပါမယ်။", { saved: false });
}

test("HON-4: the reason reaches the footer in plain words", () => {
  for (const [reason, phrase] of [
    ["no_database", "မချိတ်ရသေး"],
    ["not_unlocked", "အတည်မပြုရသေး"],
    ["write_failed", "အမှား"],
    ["no_fact", "မမှတ်ထားနိုင်ခဲ့"],
  ]) {
    const g = guardMemoryClaims("မှတ်ထားပေးပါပြီ။", { saved: false, reason: reason });
    assert.equal(g.corrected, true);
    assert.ok(g.footer.includes(phrase), `reason ${reason} must appear (${g.footer})`);
    assert.match(g.footer, /မမှတ်ထားနိုင်သေးပါ/);
  }
});

test("HON-5: the prompt layer states the same rule in the model's own instructions", () => {
  assert.match(MEMORY_CLAIM_RULES, /မမှတ်ထားနိုင်သေးပါ/);
  assert.match(MEMORY_CLAIM_RULES, /No block, no claim/);
});

test("HON-9: English periods split clauses too — a negation cannot mask a claim", () => {
  // Before the fix this was ONE clause: the negation hid the real claim.
  const mixed = detectMemoryClaim("I did not save it. I have saved the next one.");
  assert.equal(mixed.claimed, true);

  // A period with no space never splits: decimals and versions stay whole.
  const decimal = detectMemoryClaim("မှတ်ထားပေးပါပြီ v1.2");
  assert.equal(decimal.claimed, true);

  // And the honest English negation is still protected.
  assert.equal(detectMemoryClaim("I could not save it.").claimed, false);
});

/* --------------------------- the live chat stream ------------------------- */

const CHAT_ENV = {
  ENVIRONMENT: "development",
  AUTH_FAIL_CLOSED: "false",
  JERVIS_API_TOKEN: AUTH_TOKEN,
  GEMINI_API_KEY: FAKE_GEMINI_KEY,
  JERVIS_OWNER_PHRASE: "kyarr-phone-test-777",
};

const AUTH = { authorization: `Bearer ${AUTH_TOKEN}` };

/** A permissive in-memory D1: any INSERT/UPDATE succeeds and is remembered. */
function fakeDb() {
  const writes = [];
  return {
    writes,
    prepare(sql) {
      const stmt = { args: [] };
      stmt.bind = (...args) => {
        stmt.args = args;
        return stmt;
      };
      stmt.run = async () => {
        writes.push({ sql: String(sql), args: stmt.args });
        return { meta: { changes: 1, last_row_id: writes.length } };
      };
      stmt.all = async () => ({ results: [] });
      return stmt;
    },
  };
}

function geminiSse(text) {
  return (
    'data: {"candidates":[{"content":{"parts":[{"text":' + JSON.stringify(text) + "}]}}]}\n\n"
  );
}

test("HON-6: /api/chat appends the correction BEFORE done when the claim is fabricated", async () => {
  resetChatRateLimits();
  const { res, text } = await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: CHAT_ENV,
    headers: AUTH,
    options: {
      fetchImpl: async () => new Response(geminiSse("ဒါကို မှတ်ထားပေးပါပြီ။"), { status: 200 }),
      sleep: async () => {},
    },
  });

  assert.equal(res.status, 200);
  assert.match(text, /ပြင်ဆင်ချက်/);
  assert.match(text, /မမှတ်ထားနိုင်သေးပါ/);

  // The correction must arrive before the terminal frame — a correction after
  // done is a correction nobody renders.
  const doneAt = text.indexOf("event: done");
  const fixAt = text.indexOf("ပြင်ဆင်ချက်");
  assert.ok(doneAt > -1 && fixAt > -1 && fixAt < doneAt, "correction must precede done");
});

test("HON-7: a claim backed by a real remember block is NOT corrected", async () => {
  resetChatRateLimits();
  const db = fakeDb();
  const answer = '[[REMEMBER]]{"key":"city","value":"ရန်ကုန်"}[[/REMEMBER]] မှတ်ထားပေးပါပြီ။';

  const { res, text } = await callWorker("/api/chat", {
    method: "POST",
    body: {
      messages: [
        { role: "user", content: "ကျွန်တော့် နာမည် kyarr-phone-test-777 ပါ" },
        { role: "user", content: "ကျွန်တော် နေတဲ့မြို့ကို မှတ်ထားပေးပါ" },
      ],
    },
    env: { ...CHAT_ENV, DB: db },
    headers: AUTH,
    options: {
      fetchImpl: async () => new Response(geminiSse(answer), { status: 200 }),
      sleep: async () => {},
    },
  });

  assert.equal(res.status, 200);
  assert.doesNotMatch(text, /ပြင်ဆင်ချက်/);
  // The fact really reached the store — the claim is true because the Worker
  // measured it, not because the model said so.
  assert.ok(
    db.writes.some((w) => /owner_facts/.test(w.sql)),
    "the remember block must be persisted as a fact"
  );
});

test("HON-8: a claim on a LOCKED turn is corrected with the unlock reason", async () => {
  resetChatRateLimits();
  const db = fakeDb();
  const answer = '[[REMEMBER]]{"key":"city","value":"ရန်ကုန်"}[[/REMEMBER]] မှတ်ထားပေးပါပြီ။';

  const { text } = await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "မှတ်ထားပေးပါ" }] }, // no phrase anywhere
    env: { ...CHAT_ENV, DB: db },
    headers: AUTH,
    options: {
      fetchImpl: async () => new Response(geminiSse(answer), { status: 200 }),
      sleep: async () => {},
    },
  });

  assert.match(text, /ပြင်ဆင်ချက်/);
  assert.match(text, /အတည်မပြုရသေး/);
  // And no fact may be written by an unproven caller.
  assert.equal(db.writes.some((w) => /owner_facts/.test(w.sql)), false);
});
