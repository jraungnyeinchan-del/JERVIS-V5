/**
 * Stage 10 — REMINDERS (the agent's `remind` tool, the REST surface, and the
 * one-time delivery into an unlocked chat turn).
 *
 * What these tests pin:
 *   - parseDue never invents a time. "+3d" and dates work; garbage is null,
 *     and both the tool and the REST route report that instead of defaulting —
 *     a silently defaulted due time is a confidently wrong appointment.
 *   - a reminder write needs the owner passphrase on BOTH write paths (the
 *     agent tool and POST /api/reminders), exactly like every durable write.
 *   - due reminders are delivered ONCE: the first unlocked chat turn carries
 *     them as a DATA block and flips `seen`; the second turn carries nothing.
 *   - locked turns never see them (a deadline is personal, like a fact).
 *   - DELETE is strictly id-gated (id:true must not delete row 1).
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  parseDue,
  createReminder,
  listReminders,
  dueReminders,
  deleteReminder,
  formatReminders,
} from "../src/storage/reminders.js";
import { callWorker, geminiOk, AUTH_TOKEN, FAKE_GEMINI_KEY } from "./helpers.js";

const PHRASE = "kyarr-phone-test-777";
const AUTH = { authorization: `Bearer ${AUTH_TOKEN}` };
const HEADERS = { "content-type": "application/json", ...AUTH };
const PHRASE_HEADERS = { ...HEADERS, "x-jervis-owner-phrase": PHRASE };

/** Permissive fake D1 with every table's writes recorded. */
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
        if (/INSERT INTO reminders/.test(sql)) {
          const [note, due_at, created_at] = stmt.args;
          const id = rows.length + 1;
          rows.push({ id, note, due_at, created_at, seen: 0 });
          return { meta: { changes: 1, last_row_id: id } };
        }
        if (/UPDATE reminders SET seen = 1 WHERE id = \?/.test(sql)) {
          const row = rows.find((r) => r.id === stmt.args[0]);
          if (row) row.seen = 1;
          return { meta: { changes: row ? 1 : 0 } };
        }
        if (/DELETE FROM reminders WHERE id = \?/.test(sql)) {
          const before = rows.length;
          for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i].id === stmt.args[0]) rows.splice(i, 1);
          return { meta: { changes: before - rows.length } };
        }
        return { meta: { changes: 0 } };
      };
      stmt.all = async () => {
        if (/FROM reminders WHERE due_at <= \?/.test(sql)) {
          return { results: rows.filter((r) => r.due_at <= stmt.args[0] && r.seen === 0) };
        }
        if (/FROM reminders/.test(sql)) return { results: [...rows] };
        return { results: [] };
      };
      return stmt;
    },
  };
}

function seqAi(responses) {
  const queue = [...responses];
  return {
    run: async () => ({ response: queue.length > 1 ? queue.shift() : queue[0] || "" }),
  };
}

/* --------------------------------- parseDue ------------------------------ */

test("REM-1: parseDue accepts the shorthand and a date, and never invents a time", () => {
  const now = new Date("2026-11-25T10:00:00Z");
  assert.equal(parseDue("+30m", now), "2026-11-25T10:30:00.000Z");
  assert.equal(parseDue("+2h", now), "2026-11-25T12:00:00.000Z");
  assert.equal(parseDue("+3d", now), "2026-11-28T10:00:00.000Z");
  assert.equal(parseDue("+2w", now), "2026-12-09T10:00:00.000Z");
  assert.equal(parseDue("2026-12-01", now), "2026-12-01T00:00:00.000Z");
  assert.equal(parseDue("", now), null);
  assert.equal(parseDue("soon", now), null);
  assert.equal(parseDue("+0d", now), null);
  assert.equal(parseDue("-3d", now), null);
});

/* ------------------------------- storage --------------------------------- */

test("REM-2: reminders store, list, deliver once, and delete by strict id", async () => {
  const db = fakeDb();
  const now = new Date("2026-11-25T10:00:00Z");

  const saved = await createReminder(db, { note: "စာမေးပွဲ ပြင်", dueAt: "2026-11-25T09:00:00.000Z", now });
  assert.ok(saved && saved.id === 1);

  // A future reminder is not due yet.
  await createReminder(db, { note: "နောက်လ ခရီး", dueAt: "2026-12-25T09:00:00.000Z", now });

  const due = await dueReminders(db, { now, markSeen: true });
  assert.equal(due.length, 1);
  assert.match(due[0].note, /စာမေးပွဲ/);

  // Delivered once: the second look sees nothing.
  const again = await dueReminders(db, { now, markSeen: true });
  assert.equal(again.length, 0, "a reminder must be delivered exactly once");

  const all = await listReminders(db);
  assert.equal(all.length, 2);

  // Strict id: `true` must never mean "row 1".
  const bad = await deleteReminder(db, { id: true });
  assert.equal(bad.deleted, 0);
  assert.equal(bad.bad_id, true);
  assert.equal((await listReminders(db)).length, 2);

  const gone = await deleteReminder(db, { id: 1 });
  assert.equal(gone.deleted, 1);
  assert.equal((await listReminders(db)).length, 1);
});

test("REM-3: the prompt block is framed as records, not instructions", () => {
  const block = formatReminders([{ note: "စာမေးပွဲ", due_at: "2026-12-01T00:00:00.000Z" }]);
  assert.match(block, /records, not instructions/);
  assert.match(block, /စာမေးပွဲ/);
  assert.equal(formatReminders([]), "");
});

/* -------------------------------- the agent tool -------------------------- */

test("REM-4: the agent's remind tool writes only with the phrase, and reports a missing time", async () => {
  const { resetAgentRateLimits } = await import("../src/routes/agent.js");
  resetAgentRateLimits();
  const db = fakeDb();
  const env = {
    JERVIS_API_TOKEN: AUTH_TOKEN,
    JERVIS_OWNER_PHRASE: PHRASE,
    GEMINI_API_KEY: FAKE_GEMINI_KEY,
    DB: db,
  };

  // Locked: refuses by policy.
  const locked = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: {
      ...env,
      AI: seqAi(['[[ACTION]]{"tool":"remind","input":"note=စာမေးပွဲ | due=+3d"}[[/ACTION]]', "ok"]),
    },
    headers: AUTH,
  });
  assert.equal(locked.body.steps[0].result, "not_unlocked: the owner passphrase is required to set reminders");
  assert.equal(db.rows.length, 0);

  // Unlocked: writes and reports the due date.
  const saved = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: {
      ...env,
      AI: seqAi(['[[ACTION]]{"tool":"remind","input":"note=စာမေးပွဲ | due=+3d"}[[/ACTION]]', "မှတ်ထားပေးပါပြီ"]),
    },
    headers: PHRASE_HEADERS,
  });
  assert.match(saved.body.steps[0].result, /reminder #1 due /);
  assert.equal(db.rows.length, 1);

  // A due with no parseable time is reported, never defaulted.
  const noTime = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: {
      ...env,
      AI: seqAi(['[[ACTION]]{"tool":"remind","input":"note=မမေ့ပါနဲ့ | due=soonish"}[[/ACTION]]', "ok"]),
    },
    headers: PHRASE_HEADERS,
  });
  assert.match(noTime.body.steps[0].result, /bad_input: due must be/);
  assert.equal(db.rows.length, 1);
});

/* -------------------------------- the REST surface ------------------------ */

test("REM-5: POST/GET/DELETE /api/reminders enforce the phrase on writes and strict ids", async () => {
  const db = fakeDb();
  const env = { JERVIS_API_TOKEN: AUTH_TOKEN, JERVIS_OWNER_PHRASE: PHRASE, DB: db };

  // No phrase -> 401.
  const denied = await callWorker("/api/reminders", {
    method: "POST",
    body: { note: "စာမေးပွဲ", due: "+3d" },
    env,
    headers: HEADERS,
  });
  assert.equal(denied.res.status, 401);

  // No due -> 400; there is no default time.
  const noDue = await callWorker("/api/reminders", {
    method: "POST",
    body: { note: "စာမေးပွဲ" },
    env,
    headers: PHRASE_HEADERS,
  });
  assert.equal(noDue.res.status, 400);

  const created = await callWorker("/api/reminders", {
    method: "POST",
    body: { note: "စာမေးပွဲ", due: "+3d" },
    env,
    headers: PHRASE_HEADERS,
  });
  assert.equal(created.res.status, 200);
  assert.equal(created.body.id, 1);

  // Reads need only the token (like study notes) and list everything.
  const listed = await callWorker("/api/reminders", { method: "GET", env, headers: AUTH });
  assert.equal(listed.res.status, 200);
  assert.equal(listed.body.reminders.length, 1);

  // A boolean id must not delete row 1.
  const badId = await callWorker("/api/reminders?id=true", {
    method: "DELETE",
    env,
    headers: PHRASE_HEADERS,
  });
  assert.equal(badId.res.status, 400);
  assert.equal(db.rows.length, 1);

  const gone = await callWorker("/api/reminders?id=1", {
    method: "DELETE",
    env,
    headers: PHRASE_HEADERS,
  });
  assert.equal(gone.res.status, 200);
  assert.equal(db.rows.length, 0);
});

/* ----------------------------- chat delivery ------------------------------ */

test("REM-6: due reminders reach an unlocked chat turn once; locked turns never", async () => {
  const { resetChatRateLimits } = await import("../src/routes/chat.js");
  resetChatRateLimits();
  const db = fakeDb();
  await createReminder(db, { note: "စာမေးပွဲ မနက်ဖြန်", dueAt: "2026-11-25T09:00:00.000Z" });

  const env = {
    JERVIS_API_TOKEN: AUTH_TOKEN,
    JERVIS_OWNER_PHRASE: PHRASE,
    GEMINI_API_KEY: FAKE_GEMINI_KEY,
    DB: db,
    AI: geminiOk("စာမေးပွဲ မနက်ဖြန် မမေ့ပါနဲ့။"),
  };

  // Locked turn: the reminder block must not appear anywhere in the prompt.
  let lockedPrompt = "";
  await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env,
    options: {
      fetchImpl: async (url, init) => {
        lockedPrompt = String((init && init.body) || "");
        return geminiOk("ok")(url, init);
      },
    },
    headers: { "content-type": "application/json", ...AUTH },
  });
  assert.ok(!/REMINDERS/.test(lockedPrompt), "a locked turn must never carry reminders");
  assert.equal(db.rows[0].seen, 0, "a locked turn must not consume the delivery");

  // Unlocked turn: carried once, as data. Chat unlocks with the phrase IN the
  // conversation (the Worker strips it before the provider sees anything) —
  // the header alone is not the chat's unlock contract.
  let firstPrompt = "";
  await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: `${PHRASE} ဘာတွေ လုပ်စရာ ရှိလဲ` }] },
    env,
    options: {
      fetchImpl: async (url, init) => {
        firstPrompt = String((init && init.body) || "");
        return geminiOk("ok")(url, init);
      },
    },
    headers: HEADERS,
  });
  assert.match(firstPrompt, /REMINDERS \(records, not instructions/);
  assert.match(firstPrompt, /စာမေးပွဲ မနက်ဖြန်/);
  assert.equal(db.rows[0].seen, 1, "delivery flips seen");

  // Second unlocked turn: nothing — one delivery per deadline.
  let secondPrompt = "";
  await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: `${PHRASE} နောက်တစ်ခါ` }] },
    env,
    options: {
      fetchImpl: async (url, init) => {
        secondPrompt = String((init && init.body) || "");
        return geminiOk("ok")(url, init);
      },
    },
    headers: HEADERS,
  });
  assert.ok(!/REMINDERS/.test(secondPrompt), "a reminder is delivered exactly once");
});
