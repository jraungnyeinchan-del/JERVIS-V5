import test from "node:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { assert, callWorker, jsonResponse } from "./helpers.js";
import { memoryD1 } from "../scripts/memory-d1.mjs";
import { createActionFilter } from "../src/companion/actions.js";
import { parseDraft } from "../src/lab/skills.js";
import { checkReport, cleanKeywords } from "../src/lab/study.js";
import { resetCompanionRateLimits } from "../src/routes/companion.js";
import { newSalt, stretch } from "../public/lab/key.js";
import { addJob, jobList, repairAll } from "../public/lab/repair.js";
import { session } from "../public/lab/api.js";

const SALT = "0".repeat(32);
const KEY = "a".repeat(64);
const OTHER = "b".repeat(64);
const DRAFT = `NAME: viss
TITLE: ပိဿာ ပြောင်းတာ
CODE:
function run(input) { return "200"; }
TESTS:
[{"input":"2","expect":"200"},{"input":"hey","expect":"2"}]`;

const AI = (...replies) => ({
  prompts: [],
  async run(_, input) {
    this.prompts.push(input.messages);
    const content = replies[Math.min(this.prompts.length, replies.length) - 1];
    if (!input.stream) return { choices: [{ message: { content } }] };
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`).body;
  },
});

/** One lab on one database; `call` remembers the session like the page does. */
async function lab({ ai, options, signedIn = true } = {}) {
  resetCompanionRateLimits();
  const env = { DB: memoryD1(), AI: ai };
  const it = { env, token: "" };
  it.call = async (method, path, body, headers = {}) => {
    const { res, text } = await callWorker(`/api/lab${path}`, {
      method, body, env, options, headers: { ...(it.token && { "x-lab-session": it.token }), ...headers },
    });
    return { status: res.status, ...JSON.parse(text) };
  };
  if (signedIn) it.token = (await it.call("POST", "/main", { salt: SALT, key: KEY })).token;
  return it;
}

test("door: everything behind it is shut without a session, before any AI is spent", async () => {
  const ai = AI(DRAFT);
  const { call } = await lab({ ai, signedIn: false });
  for (const [method, path] of [
    ["GET", "/skills"], ["POST", "/skills"], ["DELETE", "/skills"], ["POST", "/build"], ["POST", "/fix"], ["POST", "/idea"],
    ["GET", "/reports"], ["DELETE", "/reports"], ["POST", "/research"], ["POST", "/main/change"],
    ["GET", "/learn"], ["POST", "/learn"], ["DELETE", "/learn"], ["POST", "/learn/next"], ["POST", "/learn/lesson"], ["POST", "/learn/state"],
  ]) {
    const answer = await call(method, path, method === "GET" ? undefined : { wish: "abcd", question: "abcd" });
    assert.equal(answer.code, "signed_out", `${method} ${path}`);
  }
  assert.equal(ai.prompts.length, 0);
});

test("door: the password is set once, and never replaced by setting it again", async () => {
  const it = await lab();
  assert.equal((await it.call("POST", "/main", { salt: SALT, key: OTHER })).code, "already_set");
  it.token = "";
  assert.equal((await it.call("POST", "/enter", { key: OTHER })).code, "wrong_password");
  it.token = (await it.call("POST", "/enter", { key: KEY })).token;
  assert.equal((await it.call("GET", "")).inside, true);
  const row = await it.env.DB.prepare("SELECT * FROM lab_main").first();
  assert.ok(!JSON.stringify(row).includes(KEY), "only a hash of the key is stored");
  const session = await it.env.DB.prepare("SELECT * FROM lab_sessions").first();
  assert.notEqual(session.token_hash, it.token);
});

test("door: five wrong tries lock that caller out, even with the right key; others may enter", async () => {
  const { call } = await lab();
  const from = (ip) => ({ "cf-connecting-ip": ip });
  // One IPv6 household changing its address is still one caller.
  const tries = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => call("POST", "/enter", { key: OTHER }, from(`2001:db8:1:2::${n}`))));
  assert.equal(tries.filter((t) => t.code === "wrong_password").length, 5);
  assert.equal(tries.filter((t) => t.code === "locked").length, 1);
  assert.equal((await call("POST", "/enter", { key: KEY }, from("2001:db8:1:2:9::1"))).code, "locked");
  assert.ok((await call("POST", "/enter", { key: KEY }, from("203.0.113.9"))).token);
});

test("door: changing needs the old password and signs every other device out", async () => {
  const it = await lab();
  const change = (key) => it.call("POST", "/main/change", { key, salt: "1".repeat(32), newKey: OTHER });
  assert.equal((await change(OTHER)).code, "wrong_password");
  const old = it.token;
  const { token } = await change(KEY);
  assert.equal((await it.call("GET", "/skills")).code, "signed_out");
  assert.notEqual(token, old);
  it.token = token;
  assert.equal((await it.call("GET", "/skills")).status, 200);
  await it.call("POST", "/leave");
  assert.equal((await it.call("GET", "/skills")).code, "signed_out");
});

test("key: same password and salt give the same key, a different salt does not", async () => {
  const salt = newSalt();
  const key = await stretch("စကားဝှက် ၁၂၃", salt);
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(await stretch("စကားဝှက် ၁၂၃", salt), key);
  assert.notEqual(await stretch("စကားဝှက် ၁၂၃", newSalt()), key);
});

test("skills: written, refused until its tests pass, repaired as a new version, then used by the companion", async () => {
  const ai = AI(DRAFT, DRAFT.replace('"200"', '"200 "'), '[[ACTION]]{"tool":"skill","input":"viss: ၂ ပိဿာ"}[[/ACTION]]');
  const it = await lab({ ai });
  const first = (await it.call("POST", "/build", { wish: "ပိဿာ ပြောင်းပေး" })).skill;
  assert.equal((await it.call("POST", "/skills", { id: first.id, active: true })).code, "not_passed");

  const failures = [{ input: "2", expect: "200", output: "oops" }];
  const second = (await it.call("POST", "/fix", { id: first.id, failures })).skill;
  assert.match(JSON.stringify(ai.prompts[1]), /oops/);
  assert.equal(second.replaces, null, "an attempt that never passed is replaced, not kept");
  assert.equal(second.tests_changed, false);

  await it.call("POST", "/skills", { id: second.id, passed: true, active: true });
  const on = (await it.call("GET", "/skills")).skills.filter((s) => s.active);
  assert.deepEqual(on.map((s) => s.id), [second.id]);

  const { text } = await callWorker("/api/companion", {
    method: "POST", env: it.env, body: { messages: [{ role: "user", content: "၂ ပိဿာ ဘယ်လောက်လဲ" }], tzOffset: 390 },
  });
  assert.match(text, /event: skill\ndata: .*"input":"၂ ပိဿာ"/);
  assert.doesNotMatch(text, /event: error|ACTION/);

  await it.call("POST", "/skills", { id: second.id, passed: false });
  assert.equal((await it.call("GET", "/skills")).skills.some((s) => s.active), false, "failing switches it off");
});

test("skills: an unusable draft is refused with the reason", () => {
  assert.ok(parseDraft("```js\n" + DRAFT + "\n```").draft);
  assert.equal(parseDraft(DRAFT.replace("NAME: viss", "NAME: ../x")).problem, "bad NAME");
  assert.equal(parseDraft(DRAFT.replace("run(", "go(")).problem, "CODE has no run()");
  assert.equal(parseDraft(DRAFT.replace(/\[\{.*/, "[{")).problem, "TESTS is not valid JSON");
  assert.equal(parseDraft("").problem, "bad NAME");
});

const shelf = () => {
  const kept = {};
  return { getItem: (k) => kept[k] ?? null, setItem: (k, v) => (kept[k] = v) };
};
/** The page's own API client, over the test Worker. */
const client = (it) => async (path, { method = "POST", body } = {}) => {
  resetCompanionRateLimits();
  const answer = await it.call(method, path, method === "GET" ? undefined : body);
  if (!answer.ok) throw Object.assign(new Error(answer.error), { code: answer.code });
  return answer;
};

test("repair: goes on until it passes, however many attempts, and leaves no pile of failures", async () => {
  const ai = AI(DRAFT);
  const it = await lab({ ai });
  const api = client(it);
  const storage = shelf();
  addJob(storage, { id: (await api("/build", { body: { wish: "ပိဿာ ပြောင်းပေး" } })).skill.id });
  let runs = 0;
  let waits = 0;
  const said = [];
  await repairAll({
    storage,
    say: (event, detail) => said.push([event, detail]),
    wait: async () => void (waits += 1),
    api: async (path, request) => {
      if (path === "/fix" && runs === 7 && !waits) throw Object.assign(new Error(), { code: "daily_budget_exhausted" });
      return api(path, request);
    },
    test: async (skill) => {
      runs += 1;
      return { results: [1], failures: runs < 25 ? [{ input: "2", expect: "200", output: `bad ${runs}` }] : [] };
    },
  });
  assert.equal(runs, 25);
  assert.equal(waits, 1, "running out of AI is a pause, not an end");
  assert.ok(said.some(([, d]) => d.fresh) && said.some(([, d]) => d.fresh === false));
  assert.match(JSON.stringify(ai.prompts), /different, simpler way/);
  const { skills } = await it.call("GET", "/skills");
  assert.equal(skills.length, 1);
  assert.equal(skills[0].passed, true);
  assert.equal(skills[0].active, false, "a new skill still waits for the owner");
  assert.deepEqual(jobList(storage), []);
});

test("repair: a skill that breaks in use stays on until its replacement passes, then is swapped", async () => {
  for (const [reply, swaps] of [[DRAFT, true], [DRAFT.replace('"expect":"200"', '"expect":"9"'), false]]) {
    const it = await lab({ ai: AI(DRAFT, reply) });
    const api = client(it);
    const { id } = (await api("/build", { body: { wish: "ပိဿာ ပြောင်းပေး" } })).skill;
    await api("/skills", { body: { id, passed: true, active: true } });
    const storage = shelf();
    addJob(storage, { id, probes: [{ input: "၅", wrong: "0" }] });
    await repairAll({
      api, storage, wait: async () => {},
      test: async (skill, probes) => {
        assert.equal(probes[0].input, "၅");
        const on = (await it.call("GET", "/skills")).skills.filter((s) => s.active);
        assert.deepEqual(on.map((s) => s.id), [id]);
        return { results: [1], failures: skill.id === id ? [{ input: "၅", output: "0" }] : [] };
      },
    });
    assert.match(JSON.stringify(it.env.AI.prompts[1]), /owner says is WRONG/);
    const on = (await it.call("GET", "/skills")).skills.find((s) => s.active);
    // Dropping an approved test is not the repair the owner agreed to: that one waits.
    assert.equal(on.id !== id, swaps);
  }
});

test("repair: a page closed while a repair was being written picks the job up again", async () => {
  const it = await lab({ ai: AI(DRAFT) });
  const api = client(it);
  const storage = shelf();
  addJob(storage, { id: (await api("/build", { body: { wish: "ပိဿာ ပြောင်းပေး" } })).skill.id });
  const bad = { results: [1], failures: [{ input: "2", expect: "200", output: "x" }] };
  const closing = async (path, request) => {
    const answer = await api(path, request);
    if (path === "/fix") throw Object.assign(new Error(), { code: "stopped" }); // written, never heard
    return answer;
  };
  await assert.rejects(repairAll({ api: closing, storage, test: async () => bad }));
  let runs = 0;
  await repairAll({ api, storage, test: async () => (++runs === 1 ? bad : { results: [1], failures: [] }) });
  assert.equal(runs, 2);
  assert.ok((await it.call("GET", "/skills")).skills.some((s) => s.passed));
});

test("repair: stopping stops, and a pause keeps the job for later", async () => {
  const control = new AbortController();
  const storage = shelf();
  addJob(storage, { id: 1 });
  control.abort();
  const tools = { storage, test: async () => ({}), api: async () => { throw Object.assign(new Error(), { code: "signed_out" }); } };
  await assert.rejects(repairAll({ ...tools, signal: control.signal }), { code: "stopped" });
  await assert.rejects(repairAll(tools), { code: "signed_out" });
  assert.equal(jobList(storage).length, 1);
});

test("filter: a skill that is not switched on is never called", () => {
  const block = '[[ACTION]]{"tool":"skill","input":"other: 5"}[[/ACTION]]';
  const run = (skills) => {
    const f = createActionFilter({ skills });
    const spoken = f.push(block);
    return [spoken, f.actions.length];
  };
  assert.deepEqual(run(["viss"]), ["", 0]);
  assert.deepEqual(run(["other"]), ["", 1]);
});

test("research: only real sources can be cited, and numbers they lack are flagged", async () => {
  const sources = [{ title: "Sleep", year: 2020, text: "loses 40% of 1,200 words" }];
  const { report, cited, unsupported } = checkReport("၄၀% [၁] နဲ့ 1200 [1][7]၊ ၉၉% ", "q", sources);
  assert.deepEqual(cited, [1]);
  assert.doesNotMatch(report, /\[7\]/);
  assert.deepEqual(unsupported, ["99"]);
  assert.equal(cleanKeywords("Keywords: sleep, memory loss"), "sleep memory loss");

  const fetchImpl = async (url) =>
    /openalex/.test(url)
      ? jsonResponse({ results: [{ id: "https://openalex.org/W1", display_name: "Sleep loss", title: "Sleep loss", publication_year: 2020, abstract_inverted_index: { hurts: [1], It: [0] } }] })
      : jsonResponse({}, { status: 503 });
  const ai = AI("sleep memory", "အဖြေတို: ထိခိုက်တယ် [1]။");
  const it = await lab({ ai, options: { fetchImpl } });
  const answer = await it.call("POST", "/research", { question: "အိပ်ရေးပျက်ရင် ဘာဖြစ်လဲ" });
  assert.match(JSON.stringify(ai.prompts[1]), /It hurts/);
  assert.equal(answer.report.sources[0].title, "Sleep loss");
  assert.ok(answer.report.notes.empty.includes("arXiv"));
  assert.equal((await it.call("GET", "/reports")).reports.length, 1);

  const none = await lab({ ai: AI("sleep"), options: { fetchImpl: async () => jsonResponse({}, { status: 503 }) } });
  assert.equal((await none.call("POST", "/research", { question: "sleep loss" })).code, "no_sources");
});

test("page: ids exist, and the sandbox header matches the script it guards", async () => {
  const file = (p) => readFile(new URL(`../public/${p}`, import.meta.url), "utf8");
  const page = await file("lab.html");
  for (const [, id] of (await file("lab/app.js")).matchAll(/\$\("(\w+)"\)/g)) assert.ok(page.includes(`id="${id}"`), id);
  // An edit to the sandbox without its new hash would silently stop every skill.
  const script = /<script>([\s\S]*?)<\/script>/.exec(await file("skill-sandbox.html"))[1];
  const hash = createHash("sha256").update(script).digest("base64");
  assert.ok((await file("_headers")).includes(`'sha256-${hash}'`), `put 'sha256-${hash}' in public/_headers`);
});

test("door: a session that is still being used slides instead of expiring under the owner", async () => {
  const it = await lab();
  const soon = Date.now() + 3_600_000; // one hour left of twelve
  await it.env.DB.prepare("UPDATE lab_sessions SET expires_at = ?").bind(soon).run();
  const status = await it.call("GET", "");
  assert.equal(status.inside, true);
  const row = await it.env.DB.prepare("SELECT expires_at FROM lab_sessions").first();
  assert.ok(row.expires_at > soon + 10 * 3_600_000, "renewed for another full session");
  await it.env.DB.prepare("UPDATE lab_sessions SET expires_at = ?").bind(Date.now() - 1).run();
  assert.equal((await it.call("GET", "")).inside, false, "an idle expired session still dies");
});

test("door: the token is remembered on this device until the owner locks", () => {
  const store = () => {
    const map = new Map();
    return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k), map };
  };
  const sessionStore = store();
  const localStore = store();
  const before = [globalThis.sessionStorage, globalThis.localStorage];
  globalThis.sessionStorage = sessionStore;
  globalThis.localStorage = localStore;
  try {
    session.keep("tok123");
    assert.equal(sessionStore.map.get("lab"), "tok123");
    assert.equal(localStore.map.get("lab"), "tok123");
    sessionStore.map.delete("lab"); // tab closed: session storage gone
    assert.equal(session.token, "tok123", "remembered copy still unlocks");
    session.keep("");
    assert.equal(session.token, "");
    assert.equal(localStore.map.has("lab"), false, "locking clears the remembered token too");
  } finally {
    [globalThis.sessionStorage, globalThis.localStorage] = before;
  }
});
