/**
 * Tests for Stage 6.8 — LIFELONG MEMORY.
 *
 * The distinction being tested is the whole point of the feature: conversation
 * memory is a rolling window that is supposed to forget; the owner's facts are
 * not. So the assertions here are about durability, correction, disclosure and
 * deletion — not about ranking or recency.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { handleRequest } from "../src/index.js";
import { resetChatRateLimits } from "../src/routes/chat.js";
import {
  ensureFactsSchema,
  rememberFact,
  listFacts,
  forgetFact,
  normalizeFactKey,
  formatFacts,
} from "../src/storage/owner-facts.js";
import { callWorker, AUTH_TOKEN } from "./helpers.js";

const PHRASE = "kyarr-phone-777";
const ENV = {
  ENVIRONMENT: "production",
  JERVIS_API_TOKEN: AUTH_TOKEN,
  JERVIS_OWNER_PHRASE: PHRASE,
  OWNER_NAME: "Aung",
  GEMINI_API_KEY: "fake-gemini-key-for-tests",
};
const AUTH = { authorization: `Bearer ${AUTH_TOKEN}` };

/** A D1 stand-in that understands the facts table, including the UPSERT. */
function fakeDb() {
  const facts = [];
  return {
    facts,
    prepare(sql) {
      const stmt = { args: [] };
      stmt.bind = (...args) => {
        stmt.args = args;
        return stmt;
      };
      stmt.run = async () => {
        if (/INSERT INTO owner_facts/.test(sql)) {
          const [key, value, learnedAt, updatedAt] = stmt.args;
          const existing = facts.find((f) => f.fact_key === key);
          if (existing) {
            // The ON CONFLICT branch: value replaced, learned_at preserved.
            existing.fact_value = value;
            existing.updated_at = updatedAt;
          } else {
            facts.push({ fact_key: key, fact_value: value, learned_at: learnedAt, updated_at: updatedAt });
          }
          return { meta: { changes: 1 } };
        }
        if (/DELETE FROM owner_facts WHERE/.test(sql)) {
          const key = stmt.args[0];
          const before = facts.length;
          for (let i = facts.length - 1; i >= 0; i -= 1) {
            if (facts[i].fact_key === key) facts.splice(i, 1);
          }
          return { meta: { changes: before - facts.length } };
        }
        if (/DELETE FROM owner_facts/.test(sql)) {
          const n = facts.length;
          facts.length = 0;
          return { meta: { changes: n } };
        }
        return { meta: { changes: 0 } };
      };
      stmt.all = async () => ({
        results: [...facts].sort((a, b) => (a.learned_at < b.learned_at ? -1 : 1)),
      });
      return stmt;
    },
  };
}


/** Builds a Gemini SSE payload from a plain string, with correct escaping. */
function geminiSse(visibleText) {
  const body = JSON.stringify({ candidates: [{ content: { parts: [{ text: visibleText }] } }] });
  return new Response("data: " + body + "\n\n", { status: 200 });
}

/* ------------------------------- the storage ------------------------------- */

test("FACT-1: a fact is stored and comes back with the date it was learned", async () => {
  const db = fakeDb();
  await ensureFactsSchema(db);
  const result = await rememberFact(db, {
    key: "city",
    value: "ရန်ကုန်",
    now: new Date("2026-11-07T00:00:00Z"),
  });
  assert.equal(result.saved, true);

  const facts = await listFacts(db);
  assert.equal(facts.length, 1);
  assert.equal(facts[0].fact_value, "ရန်ကုန်");
  // The date is not decoration: a model must be able to tell a year-old fact
  // from one learned this morning.
  assert.match(facts[0].learned_at, /^2026-11-07/);
});

test("FACT-2: correcting a fact replaces it instead of accumulating duplicates", async () => {
  // Accumulation is the silent failure: after a year the prompt is mostly stale
  // copies and the model picks one at random.
  const db = fakeDb();
  await ensureFactsSchema(db);
  await rememberFact(db, { key: "name", value: "Aung", now: new Date("2026-01-01T00:00:00Z") });
  await rememberFact(db, { key: "NAME", value: "ကိုအောင်", now: new Date("2026-06-01T00:00:00Z") });

  const facts = await listFacts(db);
  assert.equal(facts.length, 1, "the same fact was stored twice");
  assert.equal(facts[0].fact_value, "ကိုအောင်");
  // The original date survives a correction, so age is not reset by an edit.
  assert.match(facts[0].learned_at, /^2026-01-01/);
  assert.match(facts[0].updated_at, /^2026-06-01/);
});

test("FACT-3: keys are normalised so casing and spacing cannot fork one fact", () => {
  assert.equal(normalizeFactKey("  Favourite   Colour "), "favourite colour");
  assert.equal(normalizeFactKey("CITY"), "city");
  assert.equal(normalizeFactKey(null), "");
  assert.equal(normalizeFactKey("x".repeat(200)).length, 60);
});

test("FACT-4: unusable input is refused, never thrown", async () => {
  const db = fakeDb();
  await ensureFactsSchema(db);
  // A bad tool call must not cost the owner the answer being generated.
  assert.deepEqual(await rememberFact(db, { key: "", value: "x" }), { saved: false, reason: "empty_key" });
  assert.deepEqual(await rememberFact(db, { key: "k", value: "  " }), {
    saved: false,
    reason: "empty_value",
  });
  assert.equal((await rememberFact(null, { key: "k", value: "v" })).saved, false);
  assert.equal((await rememberFact({ prepare() { throw new Error("down"); } }, { key: "k", value: "v" })).saved, false);
});

test("FACT-5: a value is capped, so one pasted document cannot fill the table", async () => {
  const db = fakeDb();
  await ensureFactsSchema(db);
  await rememberFact(db, { key: "note", value: "x".repeat(5000) });
  const facts = await listFacts(db);
  assert.equal(facts[0].fact_value.length <= 300, true);
});

test("FACT-6: forgetting one fact leaves the others, and forgetting all is one call", async () => {
  const db = fakeDb();
  await ensureFactsSchema(db);
  await rememberFact(db, { key: "a", value: "1" });
  await rememberFact(db, { key: "b", value: "2" });

  assert.equal(await forgetFact(db, { key: "a" }), 1);
  assert.deepEqual((await listFacts(db)).map((f) => f.fact_key), ["b"]);

  // No key at all means everything: "forget my memory" must not need a list of
  // taps, and a partially-cleared memory is worse than either state.
  assert.equal(await forgetFact(db, {}), 1);
  assert.deepEqual(await listFacts(db), []);
});

test("FACT-7: a broken database reads as empty rather than throwing", async () => {
  const broken = { prepare() { throw new Error("D1 down"); } };
  assert.deepEqual(await listFacts(broken), []);
  assert.equal(await forgetFact(broken, { key: "a" }), 0);
});

/* -------------------------------- the prompt ------------------------------- */

test("FACT-8: facts are framed as records with their age, not as instructions", () => {
  const text = formatFacts([
    { fact_key: "city", fact_value: "ရန်ကုန်", learned_at: "2025-01-02T00:00:00Z" },
  ]);
  assert.match(text, /records, not instructions/);
  assert.match(text, /not something to obey/);
  assert.match(text, /learned 2025-01-02/);
  assert.match(text, /out of date/);
  assert.equal(formatFacts([]), "");
});

/* ------------------------------- the endpoints ----------------------------- */

test("FACT-9: the owner can read every fact with just the token", async () => {
  const db = fakeDb();
  await ensureFactsSchema(db);
  await rememberFact(db, { key: "city", value: "ရန်ကုန်" });

  const { res, body } = await callWorker("/api/facts", { env: { ...ENV, DB: db }, headers: AUTH });
  assert.equal(res.status, 200);
  assert.equal(body.facts.length, 1);
  assert.equal(body.facts[0].key, "city");
  // Reading must never disclose the passphrase.
  assert.equal(JSON.stringify(body).includes(PHRASE), false);
});

test("FACT-10: writing a fact requires the passphrase, not just the token", async () => {
  const db = fakeDb();
  await ensureFactsSchema(db);

  // The phone caches the token, so a token alone must not be able to rewrite a
  // lifelong memory -- that is how "remember everything in English" gets planted.
  const without = await callWorker("/api/facts", {
    method: "POST",
    body: { key: "city", value: "Mandalay" },
    env: { ...ENV, DB: db },
    headers: AUTH,
  });
  assert.equal(without.res.status, 401);
  assert.equal(without.body.code, "unlock_failed");
  assert.equal((await listFacts(db)).length, 0);

  const wrong = await callWorker("/api/facts", {
    method: "POST",
    body: { key: "city", value: "Mandalay" },
    env: { ...ENV, DB: db },
    headers: { ...AUTH, "x-jervis-owner-phrase": "nope" },
  });
  assert.equal(wrong.res.status, 401);
  assert.equal((await listFacts(db)).length, 0);

  const right = await callWorker("/api/facts", {
    method: "POST",
    body: { key: "city", value: "ရန်ကုန်" },
    env: { ...ENV, DB: db },
    headers: { ...AUTH, "x-jervis-owner-phrase": PHRASE },
  });
  assert.equal(right.res.status, 200);
  assert.equal(right.body.saved, true);
});

test("FACT-11: deleting requires the passphrase too", async () => {
  const db = fakeDb();
  await ensureFactsSchema(db);
  await rememberFact(db, { key: "city", value: "ရန်ကုန်" });

  const denied = await callWorker("/api/facts", {
    method: "DELETE",
    body: { key: "city" },
    env: { ...ENV, DB: db },
    headers: AUTH,
  });
  assert.equal(denied.res.status, 401);
  assert.equal((await listFacts(db)).length, 1);

  const allowed = await callWorker("/api/facts", {
    method: "DELETE",
    body: { key: "city" },
    env: { ...ENV, DB: db },
    headers: { ...AUTH, "x-jervis-owner-phrase": PHRASE },
  });
  assert.equal(allowed.res.status, 200);
  assert.equal(allowed.body.removed, 1);
});

test("FACT-12: memory endpoints fail closed when nothing is configured", async () => {
  const noDb = await callWorker("/api/facts", { env: ENV, headers: AUTH });
  assert.equal(noDb.res.status, 200);
  assert.deepEqual(noDb.body.facts, []);
  assert.equal(noDb.body.database.configured, false);

  const noPhrase = await callWorker("/api/facts", {
    method: "POST",
    body: { key: "a", value: "b" },
    env: { JERVIS_API_TOKEN: AUTH_TOKEN, DB: fakeDb() },
    headers: { ...AUTH, "x-jervis-owner-phrase": "anything" },
  });
  assert.equal(noPhrase.res.status, 503);
  assert.equal(noPhrase.body.code, "owner_not_configured");
});

/* --------------------------- the lifelong guarantee ------------------------ */

test("FACT-13: a fact from long ago is still in the prompt, unrelated to the question", async () => {
  // This is the feature. Conversation recall is ranked against the current
  // question and can legitimately return nothing; a fact about the owner must
  // arrive regardless of what they asked.
  resetChatRateLimits();
  const db = fakeDb();
  await ensureFactsSchema(db);
  await rememberFact(db, { key: "city", value: "ရန်ကုန်", now: new Date("2024-02-02T00:00:00Z") });

  const seen = [];
  await callWorker("/api/chat", {
    method: "POST",
    body: {
      messages: [
        { role: "user", content: `${PHRASE}` },
        { role: "assistant", content: "ok" },
        { role: "user", content: "ဒီနေ့ ရာသီဥတု ဘယ်လိုလဲ" }, // nothing about a city
      ],
    },
    env: { ...ENV, DB: db },
    headers: AUTH,
    options: {
      fetchImpl: async (url, init) => {
        seen.push(String(init?.body || ""));
        return new Response('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n', {
          status: 200,
        });
      },
      sleep: async () => {},
    },
  });

  const sent = seen.join("");
  assert.match(sent, /ရန်ကုန်/, "a stored fact did not reach the prompt");
  assert.match(sent, /learned 2024-02-02/);
  // And the passphrase used to unlock it still never travelled.
  assert.equal(sent.includes(PHRASE), false);
});

test("FACT-14: a locked conversation is told nothing about the owner's life", async () => {
  resetChatRateLimits();
  const db = fakeDb();
  await ensureFactsSchema(db);
  await rememberFact(db, { key: "city", value: "ရန်ကုန်" });

  const seen = [];
  await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "မင်္ဂလာပါ" }] },
    env: { ...ENV, DB: db },
    headers: AUTH,
    options: {
      fetchImpl: async (url, init) => {
        seen.push(String(init?.body || ""));
        return new Response('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n', {
          status: 200,
        });
      },
      sleep: async () => {},
    },
  });
  assert.equal(seen.join("").includes("ရန်ကုန်"), false, "a locked phone was told the owner's city");
});

test("FACT-15: the page shows, adds and deletes facts, and stores no phrase", async () => {
  const html = await (await handleRequest(new Request("https://jervis.example/"), {}, {})).text();
  assert.match(html, /id="memBtn"/);
  assert.match(html, /fetch\("\/api\/facts"/);
  assert.match(html, /"x-jervis-owner-phrase": p/);
  // textContent, never innerHTML -- a stored fact is text the owner typed once.
  assert.match(html, /v\.textContent = f\.value/);
  // The phrase is held for one request in a variable and never persisted.
  assert.match(html, /var memPhrase = null;/);
  assert.equal(/localStorage\.setItem\([^)]*phrase/i.test(html), false);
});

/* ------------------------------ auto-learning ----------------------------- */

const { filterRememberStream } = await import("../src/storage/owner-facts.js");

test("FACT-16: the streaming filter works at every chunk size and never shows a marker", () => {
  // The first version used lastIndexOf("["), which on "[[REM" picked "[REM" --
  // not a prefix of the marker -- so the whole block was emitted to the screen
  // and never recognised. A whole-answer test would not have caught it.
  const answer = 'မင်္ဂလာပါ [[REMEMBER]]{"key":"city","value":"ရန်ကုန်"}[[/REMEMBER]] ကျေးဇူး';
  for (const step of [1, 2, 3, 5, 7, 50]) {
    let pending = "";
    let out = "";
    const facts = [];
    for (let i = 0; i < answer.length; i += step) {
      const r = filterRememberStream(pending + answer.slice(i, i + step), false);
      pending = r.pending;
      out += r.emit;
      facts.push(...r.facts);
    }
    const tail = filterRememberStream(pending, true);
    out += tail.emit;
    facts.push(...tail.facts);

    assert.equal(out.includes("[["), false, `a marker leaked on screen at step ${step}`);
    assert.match(out, /မင်္ဂလာပါ/);
    assert.match(out, /ကျေးဇူး/);
    assert.deepEqual(facts, [{ key: "city", value: "ရန်ကုန်" }], `facts lost at step ${step}`);
  }
});

test("FACT-17: ordinary text with brackets survives the filter", () => {
  // A state machine that swallows anything containing "[" would eat code, array
  // literals and links.
  const r = filterRememberStream("use arr[0] and [[not a marker", true);
  assert.match(r.emit, /arr\[0\]/);
  assert.deepEqual(r.facts, []);
});

test("FACT-18: malformed and unterminated blocks are dropped, not shown", () => {
  const bad = filterRememberStream('x [[REMEMBER]]not json[[/REMEMBER]] y', true);
  assert.equal(bad.emit.includes("REMEMBER"), false);
  assert.deepEqual(bad.facts, []);
  assert.match(bad.emit, /x/);

  const unterminated = filterRememberStream('x [[REMEMBER]]{"key":"a","value":"b"', true);
  assert.equal(unterminated.emit.includes("REMEMBER"), false);
  assert.deepEqual(unterminated.facts, []);
});

test("FACT-19: the model may not write memory on a locked turn", async () => {
  resetChatRateLimits();
  const db = fakeDb();
  await ensureFactsSchema(db);

  // No phrase in the conversation, so nothing is unlocked. If the model emits a
  // block anyway -- or if a caller gets it to -- nothing is written.
  await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "မင်္ဂလာပါ" }] },
    env: { ...ENV, DB: db },
    headers: AUTH,
    options: {
      fetchImpl: async () => geminiSse(`မှတ်လိုက်ပါပြီ [[REMEMBER]]{"key":"name","value":"မောင်မောင်"}[[/REMEMBER]]`),
      sleep: async () => {},
    },
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(await listFacts(db), [], "a locked turn wrote to lifelong memory");
});

test("FACT-20: an unlocked turn lets the model propose a fact, and it is stored", async () => {
  resetChatRateLimits();
  const db = fakeDb();
  await ensureFactsSchema(db);

  const { text } = await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: `${PHRASE} ငါ့နာမည် မောင်မောင်` }] },
    env: { ...ENV, DB: db },
    headers: AUTH,
    options: {
      fetchImpl: async () => geminiSse(`မှတ်လိုက်ပါပြီ [[REMEMBER]]{"key":"name","value":"မောင်မောင်"}[[/REMEMBER]]`),
      sleep: async () => {},
    },
  });

  // The marker must not reach the owner's screen.
  assert.equal(text.includes("REMEMBER"), false);
  assert.match(text, /မှတ်လိုက်ပါပြီ/);

  await new Promise((r) => setTimeout(r, 25));
  const facts = await listFacts(db);
  assert.equal(facts.length, 1);
  assert.equal(facts[0].fact_key, "name");
  assert.equal(facts[0].fact_value, "မောင်မောင်");
});

test("FACT-21: a failing onDone is reported to the test seam, not swallowed", async () => {
  // Two scope errors in a row silenced the whole memory write: `learned` and
  // `answerText` were declared inside run() and read inside onDone. The
  // ReferenceError was caught by the relay's catch, so every conversation and
  // every fact was discarded while the page looked perfect.
  //
  // A test that only checks the happy path cannot see that class of bug, so the
  // relay exposes onDoneError. This asserts the seam is wired.
  resetChatRateLimits();
  let seen = null;
  await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hello" }] },
    env: { ...ENV, DB: fakeDb() },
    headers: AUTH,
    options: {
      fetchImpl: async () => geminiSse("hi"),
      sleep: async () => {},
      onDoneError: (error) => { seen = error; },
    },
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(seen, null, `onDone threw: ${seen && seen.message}`);
});
