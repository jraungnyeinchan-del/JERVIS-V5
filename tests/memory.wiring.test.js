/**
 * Tests for Stage 6.7 — teaching /api/chat to actually use memory.
 *
 * The earlier D1 module was correct and complete, and nothing called it. These
 * tests exist to keep that from being true again: they assert the wiring, not the
 * SQL (which tests/memory.test.js already covers).
 */

import test from "node:test";
import assert from "node:assert/strict";

import { handleRequest } from "../src/index.js";
import { resetChatRateLimits } from "../src/routes/chat.js";
import { extractKeywords, loadMemory, formatMemoryContext } from "../src/storage/memory-context.js";
import { ensureSchema } from "../src/storage/d1-memory.js";
import { callWorker, geminiOk, AUTH_TOKEN } from "./helpers.js";

const ENV = {
  ENVIRONMENT: "production",
  JERVIS_API_TOKEN: AUTH_TOKEN,
  GEMINI_API_KEY: "fake-gemini-key-for-tests",
};
const AUTH = { authorization: `Bearer ${AUTH_TOKEN}` };

/** The same prepare/bind/run/all stand-in used by the D1 tests. */
function fakeDb() {
  const rows = [];
  return {
    rows,
    prepare(sql) {
      const stmt = { args: [] };
      stmt.bind = (...args) => {
        stmt.args = args;
        return stmt;
      };
      stmt.run = async () => {
        if (/INSERT INTO messages/.test(sql)) {
          rows.push({
            id: rows.length + 1,
            conversation_id: stmt.args[0],
            role: stmt.args[1],
            content: stmt.args[2],
            created_at: stmt.args[3],
          });
        }
        return { meta: { changes: 1 } };
      };
      stmt.all = async () => {
        if (/LIKE/.test(sql)) {
          const needle = String(stmt.args[0]).replace(/%/g, "");
          return { results: rows.filter((r) => r.content.includes(needle)).slice(-stmt.args[1]) };
        }
        return {
          results: rows.filter((r) => r.conversation_id === stmt.args[0]).slice(-stmt.args[1]),
        };
      };
      return stmt;
    },
  };
}

/* -------------------------------- keywords -------------------------------- */

test("MEMW-1: keywords are extracted from both scripts and stop-words are dropped", () => {
  const en = extractKeywords("What is the invoice number for Acme please");
  assert.ok(en.includes("invoice"), "a content word must survive");
  assert.ok(en.includes("acme"));
  assert.equal(en.includes("what"), false);
  assert.equal(en.includes("please"), false);

  // Burmese has no spaces, so a 3+ character run is the unit.
  const my = extractKeywords("ငါ့ရဲ့ ပရောဂျက် ဘယ်ရောက်နေလဲ");
  assert.equal(my.length > 0, true);
});

test("MEMW-2: keyword extraction is bounded and returns nothing for noise", () => {
  const many = extractKeywords("alpha bravo charlie delta echo foxtrot golf hotel india juliet");
  assert.equal(many.length <= 6, true, "an unbounded list would become an unbounded query");
  assert.deepEqual(extractKeywords("a an the is"), []);
  assert.deepEqual(extractKeywords(""), []);
  assert.deepEqual(extractKeywords(null), []);
});

/* --------------------------------- loading -------------------------------- */

test("MEMW-3: no database means no memory and no error", async () => {
  // The whole feature is optional; a missing binding must be indistinguishable
  // from the feature not existing.
  assert.equal(await loadMemory(undefined, { conversationId: "c1", query: "hi" }), null);
  assert.equal(formatMemoryContext(null), "");
});

test("MEMW-4: a broken database returns null instead of throwing", async () => {
  const broken = { prepare() { throw new Error("D1 down"); } };
  const memory = await loadMemory(broken, { conversationId: "c1", query: "invoice" });
  assert.equal(memory, null, "a broken database must never cost the owner the answer");
});

test("MEMW-5: recall excludes what is already in the conversation", async () => {
  // Re-presenting the last few turns as "retrieved memory" wastes prompt tokens
  // and tells the model the same thing twice.
  const db = fakeDb();
  await ensureSchema(db);
  await db.prepare("INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?,?,?,?)")
    .bind("c1", "user", "the invoice is INV-9", "2026-01-01T00:00:00Z")
    .run();

  const memory = await loadMemory(db, { conversationId: "c1", query: "invoice", recall: 5 });
  assert.ok(memory, "memory should load");
  assert.equal(memory.recent.some((r) => r.content.includes("INV-9")), true);
  assert.equal(
    memory.recalled.some((r) => r.content.includes("INV-9")),
    false,
    "a recent turn must not also be reported as a recalled one"
  );
});

test("MEMW-6: recalled text is framed as records, never as instructions", async () => {
  const db = fakeDb();
  await ensureSchema(db);
  // Deliberately a DIFFERENT conversation: a note from the current thread is
  // "recent", not "recalled", and MEMW-5 asserts the two never overlap.
  await db.prepare("INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?,?,?,?)")
    .bind("c-old", "user", "acme invoice note", "2026-01-01T00:00:00Z")
    .run();

  const memory = await loadMemory(db, { conversationId: "c1", query: "acme invoice", recall: 5 });
  assert.equal(memory.recalled.length > 0, true, "nothing was recalled, so the framing is untested");
  const text = formatMemoryContext(memory);
  assert.match(text, /not\s+instructions/i);
  assert.match(text, /treat it as text/);
  assert.match(text, /out of date/);
});

/* ------------------------------- the wiring ------------------------------- */

test("MEMW-7: /api/chat sends the conversation id to the database, not the caller's", async () => {
  resetChatRateLimits();
  const db = fakeDb();
  await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hello there" }] },
    env: { ...ENV, DB: db },
    headers: AUTH,
    options: { fetchImpl: async () => geminiOk("hi"), sleep: async () => {} },
  });

  // The write happens after the stream closes, so it is given a moment.
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(db.rows.length > 0, true, "the turn was never persisted");
  const id = db.rows[0].conversation_id;
  assert.match(id, /^c-[0-9a-f]{24}$/);
  // The token must never be stored, in any form that reveals it.
  assert.equal(JSON.stringify(db.rows).includes(AUTH_TOKEN), false);
});

test("MEMW-8: an unlocked owner can recall an earlier turn by keyword", async () => {
  resetChatRateLimits();
  const db = fakeDb();
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(String(init?.body || ""));
    return new Response('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n', {
      status: 200,
    });
  };
  // Recall is deliberately gated on the unlock: see MEMW-11.
  const env = { ...ENV, DB: db, JERVIS_OWNER_PHRASE: "kyarr-phone-777" };

  // Turn 1 stores a fact.
  await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "the invoice is INV-9" }] },
    env,
    headers: AUTH,
    options: { fetchImpl, sleep: async () => {} },
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(db.rows.length > 0, true, "turn 1 was never stored");

  // Turn 2 unlocks and asks about it. The phrase goes in the same message the
  // owner would naturally write.
  seen.length = 0;
  await callWorker("/api/chat", {
    method: "POST",
    body: {
      messages: [
        { role: "user", content: "the invoice is INV-9" },
        { role: "assistant", content: "ok" },
        { role: "user", content: "kyarr-phone-777 what was the invoice number" },
      ],
    },
    env,
    headers: AUTH,
    options: { fetchImpl, sleep: async () => {} },
  });
  const sent = seen.join("");
  assert.match(sent, /INV-9/, "the earlier turn was never loaded into the prompt");
  // And the passphrase itself never travelled with it.
  assert.equal(sent.includes("kyarr-phone-777"), false);
});

test("MEMW-11: a locked conversation recalls nothing, so stored notes cannot leak", async () => {
  // The page caches the bearer token, so anyone holding the phone is already
  // past the token gate. Keyword recall of the owner's stored notes must not be
  // available to them -- otherwise typing "invoice" into a shared phone reads
  // back things the owner never said in that conversation.
  resetChatRateLimits();
  const db = fakeDb();
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(String(init?.body || ""));
    return new Response('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n', {
      status: 200,
    });
  };
  const env = { ...ENV, DB: db, JERVIS_OWNER_PHRASE: "kyarr-phone-777" };

  await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "the invoice is INV-9" }] },
    env,
    headers: AUTH,
    options: { fetchImpl, sleep: async () => {} },
  });
  await new Promise((r) => setTimeout(r, 25));

  seen.length = 0;
  await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "what was the invoice number" }] },
    env,
    headers: AUTH,
    options: { fetchImpl, sleep: async () => {} },
  });
  assert.equal(seen.join("").includes("INV-9"), false, "a locked request recalled stored notes");
});

test("MEMW-9: a failing database does not stop the answer", async () => {
  resetChatRateLimits();
  const broken = { prepare() { throw new Error("D1 down"); } };
  const { res, text } = await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hello" }] },
    env: { ...ENV, DB: broken },
    headers: AUTH,
    // Gemini streams over SSE, so a JSON body would be silently empty -- the
    // stub has to match the real transport or this test proves nothing.
    options: {
      fetchImpl: async () =>
        new Response('data: {"candidates":[{"content":{"parts":[{"text":"still answers"}]}}]}\n\n', {
          status: 200,
        }),
      sleep: async () => {},
    },
  });
  assert.equal(res.status, 200);
  assert.match(text, /event: delta/);
  assert.match(text, /still answers/);
});

test("MEMW-10: the page is unchanged by memory — no token or history in the DOM", async () => {
  const html = await (await handleRequest(new Request("https://jervis.example/"), {}, {})).text();
  assert.equal(/INV-9|conversation_id/.test(html), false);
});
