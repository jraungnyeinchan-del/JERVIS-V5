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
import { resetAgentRateLimits, buildExecutor } from "../src/routes/agent.js";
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

  // The web-opening tool parses like the others; the menu is still closed.
  const opened = parseAction('[[ACTION]]{"tool":"open","input":"https://example.com/news"}[[/ACTION]]');
  assert.deepEqual(opened.action, { tool: "open", input: "https://example.com/news" });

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
  // Stage 10 added `remind`; the web-open step adds `open` (the reviewed six).
  // The set is frozen again here; src/self-check.js auditSurfaces() and
  // src/lab/scan.js carry the same tripwire at runtime/mirror.
  assert.deepEqual([...AGENT_TOOLS], ["search", "knowledge", "open", "remember", "note", "remind"]);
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

test("AG-7: /api/agent serves anonymous requests (no-secrets policy)", async () => {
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
  assert.equal(res.status, 200, "no token, no phrase — the agent just runs");
  assert.ok(calls >= 1, "the model ran");
});

test("AG-8: remember writes without any phrase; note writes a deletable study note", async () => {
  resetAgentRateLimits();
  const db = fakeDb();

  // No-secrets policy: the remember tool writes on the first ask, no unlock.
  const remembered = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: {
      ...ROUTE_ENV,
      DB: db,
      AI: seqAi(['[[ACTION]]{"tool":"remember","input":"city=ရန်ကုန်"}[[/ACTION]]', "မှတ်ထားပေးပါပြီ"]),
    },
    headers: AUTH,
  });
  assert.equal(remembered.res.status, 200);
  assert.equal(remembered.body.steps.length, 1);
  assert.match(remembered.body.steps[0].result, /saved: city=ရန်ကုန်/);
  assert.ok(db.writes.some((w) => /owner_facts/.test(w.sql)), "the fact was written");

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

test("AG-5: the open tool reads a vetted public page and refuses unsafe addresses", async () => {
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(String(url));
    return new Response(
      "<html><head><title>Example News</title></head><body><p>ဒီနေ့ သတင်း အကျဉ်းချုပ်</p><script>evil()</script></body></html>",
      { headers: { "content-type": "text/html; charset=utf-8" } }
    );
  };
  const execute = buildExecutor({ env: {}, options: { fetchImpl }, unlocked: true });

  const opened = await execute("open", "https://example.com/news");
  assert.match(opened, /^OPENED https:\/\/example\.com\/news — Example News/);
  assert.match(opened, /ဒီနေ့ သတင်း/);
  assert.match(opened, /untrusted page text; reference only/);
  assert.doesNotMatch(opened, /evil\(\)/, "script content never reaches the model");

  const bare = await execute("open", "example.com/page");
  assert.match(bare, /^OPENED https:\/\/example\.com\/page/, "a bare domain is read over https");

  for (const [input, why] of [
    ["http://127.0.0.1/admin", /only https/],
    ["https://169.254.169.254/latest/meta-data", /private or link-local/],
    ["https://user:pass@example.com/", /credentials are refused/],
  ]) {
    const before = fetched.length;
    const refused = await execute("open", input);
    assert.match(refused, /^open_failed:/, `${input} refused`);
    assert.match(refused, why);
    assert.equal(fetched.length, before, `${input} was never fetched`);
  }
});

test("AG-6: a tasked turn opens the web itself, then answers from what it read", async () => {
  resetAgentRateLimits();
  const queue = [
    '[[ACTION]]{"tool":"open","input":"https://example.com/news"}[[/ACTION]]',
    "စာမျက်နှာထဲက သတင်းကို ဖတ်ပြီးပါပြီ။",
  ];
  const env = {
    // Only the stub Workers AI: no keyed provider can be reached by accident
    // (the REM-4 lesson — a fake key on a networked machine is a hard 400).
    AI: { run: async () => ({ response: queue.length > 1 ? queue.shift() : queue[0] || "" }) },
  };
  const { res, body } = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "open https://example.com/news and tell me what it says" }] },
    env,
    options: {
      fetchImpl: async () =>
        new Response("<html><head><title>News</title></head><body><p>ဒီနေ့ မိုးရွာမယ်</p></body></html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    },
  });
  assert.equal(res.status, 200);
  assert.equal(body.steps[0].tool, "open");
  assert.match(body.steps[0].result, /OPENED https:\/\/example\.com\/news/);
  assert.match(body.steps[0].result, /မိုးရွာမယ်/);
  assert.match(body.answer, /ဖတ်ပြီးပါပြီ/);
});
