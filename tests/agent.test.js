/**
 * Tests for AGENT MODE — the bounded tool loop (src/tools/agent.js +
 * src/routes/agent.js).
 *
 * What matters most here:
 *   - the model can pick a tool from a menu, never invent one;
 *   - steps are bounded and the bound is visible in the result;
 *   - effects live only in the route's execute seam — a hostile "input" is a
 *     short string handed to a vetted tool, never a URL that gets fetched;
 *   - writes (remember) require the owner phrase;
 *   - the step log is an honest record of what actually ran.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_TOOLS,
  MAX_AGENT_STEPS,
  MAX_ACTION_INPUT_CHARS,
  AGENT_PROTOCOL,
  parseAction,
  runAgentTurn,
} from "../src/tools/agent.js";
import { resetAgentRateLimits } from "../src/routes/agent.js";
import { callWorker, AUTH_TOKEN } from "./helpers.js";

const NOW = new Date("2026-11-27T02:00:00Z");

/** A scripted router: each generate() returns the next answer in the list. */
function fakeRouter(answers) {
  const queue = [...answers];
  const seen = [];
  return {
    seen,
    generate: async (request) => {
      seen.push(request);
      const text = queue.length > 1 ? queue.shift() : queue[0] || "";
      return { text, provider: "stub", model: "stub-1", latencyMs: 1 };
    },
  };
}

/* -------------------------------- protocol ------------------------------- */

test("AG-1: the action protocol parses strictly — bad blocks never become actions", () => {
  const good = parseAction('[[ACTION]]{"tool":"search","input":"python news"}[[/ACTION]] ဒါက အဖြေ');
  assert.deepEqual(good.action, { tool: "search", input: "python news" });
  assert.equal(good.text, "ဒါက အဖြေ");

  // Malformed JSON: the prose survives, no action.
  const bad = parseAction("[[ACTION]]{oops}[[/ACTION]] ကျန်တဲ့ စာ");
  assert.equal(bad.action, null);
  assert.match(bad.text, /ကျန်တဲ့ စာ/);

  // Unknown tool names are refused — the menu is the whole boundary.
  const wide = parseAction('[[ACTION]]{"tool":"fetch_url","input":"https://evil.example"}[[/ACTION]]');
  assert.equal(wide.action, null);

  // Empty input is refused.
  const empty = parseAction('[[ACTION]]{"tool":"search","input":"  "}[[/ACTION]]');
  assert.equal(empty.action, null);

  // Input is capped.
  const long = parseAction(
    '[[ACTION]]{"tool":"note","input":"' + "x".repeat(1000) + '"}[[/ACTION]]'
  );
  assert.ok(long.action.input.length <= MAX_ACTION_INPUT_CHARS);

  // An unterminated block is stripped rather than shown as protocol text.
  const open = parseAction("အဖြေ [[ACTION]]{\"tool\":\"search\"");
  assert.equal(open.action, null);
  assert.equal(open.text.includes("[[ACTION]]"), false);
});

test("AG-2: the tool set and the step budget are frozen", () => {
  // Stage 10 adds `remind` (the reviewed five). The set is frozen again here;
  // src/self-check.js auditSurfaces() carries the same tripwire at runtime.
  assert.deepEqual([...AGENT_TOOLS], ["search", "knowledge", "remember", "note", "remind"]);
  assert.ok(Object.isFrozen(AGENT_TOOLS));
  assert.equal(MAX_AGENT_STEPS, 3);
  assert.match(AGENT_PROTOCOL, /\[\[ACTION\]\]/);
});

/* --------------------------------- engine -------------------------------- */

test("AG-3: one action, then an answer — the step is recorded and the result feeds back", async () => {
  const executed = [];
  const ai = fakeRouter([
    '[[ACTION]]{"tool":"note","input":"python list comprehension"}[[/ACTION]]',
    "list comprehension က အတိုချုပ် ရေးတဲ့ နည်းလမ်း ဖြစ်ပါတယ်။",
  ]);
  const run = await runAgentTurn({
    ai,
    messages: [{ role: "user", content: "list comprehension က ဘာလဲ" }],
    execute: async (tool, input) => {
      executed.push({ tool, input });
      return "saved";
    },
    now: NOW,
  });

  assert.equal(run.steps.length, 1);
  assert.deepEqual({ tool: run.steps[0].tool, input: run.steps[0].input }, { tool: "note", input: "python list comprehension" });
  assert.equal(run.steps[0].result, "saved");
  assert.deepEqual(executed, [{ tool: "note", input: "python list comprehension" }]);
  assert.match(run.answer, /list comprehension/);
  assert.equal(run.exhausted, false);

  // The tool result must be in the second model call's transcript — that is
  // what makes this a loop and not a guessing game.
  const second = ai.seen[1];
  const flat = second.messages.map((m) => m.content).join("\n");
  assert.match(flat, /TOOL RESULT \(note\)/);
  assert.match(flat, /saved/);
});

test("AG-4: a model that never stops is cut off at the bound, visibly", async () => {
  const executeCalls = [];
  const ai = fakeRouter(['[[ACTION]]{"tool":"note","input":"step"}[[/ACTION]]']);
  const run = await runAgentTurn({
    ai,
    messages: [{ role: "user", content: "loop forever" }],
    execute: async (tool, input) => {
      executeCalls.push(input);
      return "ok";
    },
    now: NOW,
  });

  assert.equal(run.steps.length, MAX_AGENT_STEPS);
  assert.equal(executeCalls.length, MAX_AGENT_STEPS);
  assert.equal(run.exhausted, true);
  assert.match(run.answer, /ပြည့်သွားပါပြီ/, "an exhausted run must say so, not pretend");
});

test("AG-5: a tool that throws loses only its own step", async () => {
  const ai = fakeRouter([
    '[[ACTION]]{"tool":"search","input":"q"}[[/ACTION]]',
    "ရှာ၍ မရပါ — ကိုယ့် အသိနဲ့ ဖြေပါမယ်။",
  ]);
  const run = await runAgentTurn({
    ai,
    messages: [{ role: "user", content: "q?" }],
    execute: async () => {
      throw new Error("boom");
    },
    now: NOW,
  });
  assert.equal(run.steps.length, 1);
  assert.equal(run.steps[0].result, "tool_failed");
  assert.match(run.answer, /ဖြေပါမယ်/);
});

test("AG-6: with no router or no tools, the turn fails closed with plain words", async () => {
  const noAi = await runAgentTurn({ messages: [], execute: async () => "x", now: NOW });
  assert.equal(noAi.failed, "no_ai");
  assert.ok(noAi.answer.length > 0);

  const noTools = await runAgentTurn({ ai: fakeRouter(["hi"]), messages: [], now: NOW });
  assert.equal(noTools.failed, "no_tools");
});

/* --------------------------------- route --------------------------------- */

const ROUTE_ENV = {
  ENVIRONMENT: "development",
  AUTH_FAIL_CLOSED: "false",
  JERVIS_API_TOKEN: AUTH_TOKEN,
  JERVIS_OWNER_PHRASE: "kyarr-phone-test-777",
};
const AUTH = { authorization: `Bearer ${AUTH_TOKEN}` };
const PHRASE = { "x-jervis-owner-phrase": "kyarr-phone-test-777" };

/** A permissive fake D1: every write succeeds and is recorded. */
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

/**
 * A sequenced Workers-AI binding: each AI.run() call returns the next scripted
 * response (the last one repeats). The real binding answers differently per
 * call, so the fake must too — a single canned reply would loop an action
 * forever and test nothing real.
 */
function seqAi(responses) {
  const queue = [...responses];
  return {
    run: async () => ({
      response: queue.length > 1 ? queue.shift() : queue[0] || "",
    }),
  };
}

test("AG-7: /api/agent requires the token before anything runs", async () => {
  resetAgentRateLimits();
  let calls = 0;
  const env = {
    ...ROUTE_ENV,
    AI: { run: async () => { calls += 1; return { response: "hi" }; } },
  };
  const { res } = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hello" }] },
    env,
  });
  assert.equal(res.status, 401);
  assert.equal(calls, 0, "no model call before auth");
});

test("AG-8: remember writes only with the phrase; note writes a deletable study note", async () => {
  resetAgentRateLimits();
  const db = fakeDb();

  // Locked turn: the model asks to remember, the tool refuses by policy.
  const locked = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: {
      ...ROUTE_ENV,
      DB: db,
      AI: seqAi(['[[ACTION]]{"tool":"remember","input":"city=ရန်ကုန်"}[[/ACTION]]', "ok"]),
    },
    headers: AUTH,
  });
  assert.equal(locked.res.status, 200);
  assert.equal(locked.body.steps.length, 1);
  assert.match(locked.body.steps[0].result, /not_unlocked/);
  assert.equal(db.writes.some((w) => /owner_facts/.test(w.sql)), false, "no write without the phrase");

  // Unlocked turn: the fact is written and the step says exactly what happened.
  const unlocked = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: {
      ...ROUTE_ENV,
      DB: db,
      AI: seqAi(['[[ACTION]]{"tool":"remember","input":"city=ရန်ကုန်"}[[/ACTION]]', "မှတ်ထားပေးပါပြီ"]),
    },
    headers: { ...AUTH, ...PHRASE },
  });
  assert.equal(unlocked.res.status, 200);
  assert.equal(unlocked.body.steps.length, 1);
  assert.match(unlocked.body.steps[0].result, /saved: city=ရန်ကုန်/);
  assert.ok(db.writes.some((w) => /owner_facts/.test(w.sql)));

  // note -> a study note under topic "agent-notes", deletable like any note.
  const noted = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: {
      ...ROUTE_ENV,
      DB: db,
      AI: seqAi([
        '[[ACTION]]{"tool":"note","input":"Python list comprehension အကြောင်း"}[[/ACTION]]',
        "ပြီးပါပြီ",
      ]),
    },
    headers: { ...AUTH, ...PHRASE },
  });
  assert.equal(noted.body.steps.length, 1);
  assert.equal(noted.body.steps[0].result, "saved");
  assert.ok(db.writes.some((w) => /study_notes/.test(w.sql)));
});

test("AG-9: the step log never contains a tool that did not run", async () => {
  resetAgentRateLimits();
  // The model CLAIMS an action in prose but emits no action block: nothing runs.
  const executed = [];
  const ai = fakeRouter(["ကျွန်တော် search လုပ်ပြီးပါပြီ (လိမ်ပြောခြင်း)"]);
  const run = await runAgentTurn({
    ai,
    messages: [{ role: "user", content: "q" }],
    execute: async (tool, input) => {
      executed.push(tool);
      return "x";
    },
    now: NOW,
  });
  assert.equal(run.steps.length, 0);
  assert.deepEqual(executed, []);
  // And the honesty of the step log is stated in the route's own note field.
  assert.match(AGENT_PROTOCOL, /Never claim a tool ran/);
});
