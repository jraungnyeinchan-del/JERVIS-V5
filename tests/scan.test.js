import test from "node:test";
import { createHash } from "node:crypto";
import { assert, callWorker } from "./helpers.js";
import { memoryD1 } from "../scripts/memory-d1.mjs";
import { scanJervis, applyScanFixes } from "../src/lab/scan.js";
import { withoutGuesses } from "../src/lab/make.js";
import { isKnownFact, takeLibrary } from "../src/lab/open.js";
import { saveSkill, getSkill, MAX_ACTIVE } from "../src/lab/skills.js";
import { noteWant, listWants } from "../src/lab/goal.js";
import { insist } from "../public/lab/repair.js";

const NOW = new Date("2026-12-25T09:00:00Z");
const env = { AI: { run: async () => ({}) }, DAILY_AI_CAP: "1000" };
const byId = (report) => Object.fromEntries(report.checks.map((c) => [c.id, c]));

test("scan: every engine is named, and a bare deployment says so plainly", async () => {
  const bare = await scanJervis({ env: {}, db: null, now: NOW });
  assert.deepEqual(new Set(bare.engines.map((e) => e.id)), new Set(["brain", "ears", "mouth", "veins", "hands"]));
  assert.equal(byId(bare)["ears-whisper"].state, "warn");
  assert.equal(byId(bare)["veins-database"].state, "warn");
  assert.equal(byId(bare)["brain-daily-cap"].state, "fail");
  assert.equal(bare.state, "fail");

  const db = memoryD1();
  const report = await scanJervis({ env, db, now: NOW });
  assert.deepEqual(new Set(report.engines.map((e) => e.id)), new Set(["brain", "ears", "mouth", "veins", "hands", "goal", "learn"]));
  assert.equal(byId(report)["brain-chain"].state, "pass");
  assert.equal(byId(report)["veins-database"].state, "pass");
  assert.equal(byId(report)["hands-tools"].state, "pass");
  assert.equal(byId(report)["learn-shifts"].state, "warn", "no shift recorded yet on a fresh database");
  assert.match(report.headline, /warning/);
});

test("scan: a stale learning shift and a stuck goal line are warnings with the numbers", async () => {
  const db = memoryD1();
  await noteWant(db, "လုပ်နိုင်သေးတာ တစ်ခုခု", { now: NOW });
  await db.prepare("UPDATE goal_wants SET tries = 6").run();
  const report = await scanJervis({ env, db, now: NOW });
  assert.equal(byId(report)["goal-waiting"].state, "warn");
  assert.match(byId(report)["goal-waiting"].detail, /1 have been tried|6/);
});

test("scan fix: expired locks cleared, skills past the cap switched off, nothing deleted", async () => {
  const db = memoryD1();
  await noteWant(db, "စောင့်နေတဲ့ လိုင်း", { now: NOW });
  await db.prepare("UPDATE goal_wants SET busy_until = ?").bind(NOW.getTime() - 1000).run();
  for (let i = 0; i <= MAX_ACTIVE; i += 1) {
    await saveSkill(db, { name: `s-${i}`, title: `t${i}`, wish: "w", code: "function run(x){return x;}", tests: [{ input: "a", expect: "a" }] });
  }
  await db.prepare("UPDATE lab_skills SET passed = 1, active = 1").run();
  const before = await scanJervis({ env, db, now: NOW });
  assert.equal(byId(before)["hands-skills"].state, "fail");

  const { applied } = await applyScanFixes({ db, options: { fetchImpl: async () => new Response("", { status: 503 }) }, now: NOW });
  assert.ok(applied.some((a) => a.action === "cleared_expired_locks"));
  assert.equal(applied.filter((a) => a.action === "switched_off_extra_skill").length, 1);
  const locked = await db.prepare("SELECT busy_until FROM goal_wants").first();
  assert.equal(locked.busy_until, 0);
  const after = await scanJervis({ env, db, now: NOW });
  assert.notEqual(byId(after)["hands-skills"].state, "fail");
});

const sha = (text) => createHash("sha256").update(text).digest("base64");

test("scan fix: a hand-checked library is refreshed when a newer version is published", async () => {
  const db = memoryD1();
  const code = "module.exports = { fromGregorian: () => ({}) };\n// padding so the fake file looks like a real one....................";
  let version = "1.0.0";
  const fetchImpl = async (address) => {
    const url = new URL(address);
    if (url.hostname === "registry.npmjs.org") return Response.json({ name: "@winmetta/myanmar-calendar", version, license: "MIT", main: "index.js" });
    if (url.hostname === "data.jsdelivr.com") return Response.json({ default: "/index.js", files: [{ name: "/index.js", size: Math.max(300, code.length), hash: sha(code) }] });
    if (url.hostname === "cdn.jsdelivr.net") return new Response(code);
    return new Response("", { status: 503 });
  };
  const first = await takeLibrary({ db, options: { fetchImpl } }, "@winmetta/myanmar-calendar");
  assert.equal(first.lib.version, "1.0.0");
  version = "1.1.0";
  const { applied } = await applyScanFixes({ db, options: { fetchImpl }, now: NOW });
  const refreshed = applied.find((a) => a.action === "library_updated" && a.name === "@winmetta/myanmar-calendar");
  assert.deepEqual([refreshed.from, refreshed.to], ["1.0.0", "1.1.0"]);
  assert.equal((await takeLibrary({ db, options: { fetchImpl } }, "@winmetta/myanmar-calendar")).lib.version, "1.1.0", "the old version stays kept alongside");
});

test("scan routes: the lab needs its password; the selftest scan reports counts only", async () => {
  const db = memoryD1();
  await noteWant(db, "လျှို့ဝှက် လိုင်းစာ", { now: NOW });
  const locked = await callWorker("/api/lab/scan", { method: "GET", env: { ...env, DB: db } });
  assert.equal(locked.res.status, 401);
  const main = await callWorker("/api/lab/main", { method: "POST", env: { ...env, DB: db }, body: { salt: "0".repeat(32), key: "a".repeat(64) } });
  const token = main.body.token;
  const probe = { fetchImpl: async () => new Response("", { status: 200 }) };
  const scanned = await callWorker("/api/lab/scan", { env: { ...env, DB: db }, options: probe, headers: { "x-lab-session": token } });
  assert.equal(scanned.res.status, 200, scanned.text);
  assert.equal(byId(scanned.body.report)["mouth-voice-model"].state, "pass");

  const pub = await callWorker("/api/companion/selftest?scan=1", { env: { ...env, DB: db } });
  assert.equal(pub.res.status, 200, pub.text);
  assert.ok(pub.body.report.checks.length);
  assert.ok(!pub.text.includes("လျှို့ဝှက်"), "no waiting-line text leaves through the public scan");
});

test("repair loop: a busy answer stops the loop instead of retrying for ever", async () => {
  let calls = 0;
  await assert.rejects(
    insist(async () => { calls += 1; throw Object.assign(new Error("busy"), { code: "busy" }); }, { wait: async () => {} }),
    /busy/
  );
  assert.equal(calls, 1);
});

test("guesses: a failed guess is taken out in code when a known fact passes; a known fact is never taken out", async () => {
  const db = memoryD1();
  const calendar = [{ id: 1, name: "@winmetta/myanmar-calendar", version: "0.1.1", licence: "MIT" }];
  assert.equal(isKnownFact(calendar, "2026-04-17"), true);
  assert.equal(isKnownFact(calendar, "2026-12-25"), false);
  assert.equal(isKnownFact([{ name: "moon" }], "2026-04-17"), false);
  const previous = await saveSkill(db, {
    name: "myanmar-date", title: "မြန်မာရက်စွဲ", wish: "ပြောင်း",
    code: 'function run(input) { return "x"; }',
    tests: [
      { input: "1948-01-04", expect: "ပြာသို" },
      { input: "2026-12-25", expect: "ပြာသို" },
      { input: "hello", expect: "ရက်စွဲ ပြောပေးပါဦး" },
    ],
    libs: calendar,
  });
  await db.prepare("UPDATE lab_skills SET passed = 1").run();
  const passed = await getSkill(db, previous.id);
  const noAi = { env: { AI: { run: async () => { throw new Error("the AI must not be asked"); } } }, db };
  const guess = [{ input: "2026-12-25", expect: "ပြာသို", output: "၁၃၈၈ ခုနှစ်၊ နတ်တော်၊ လဆုတ် ၁ ရက်" }];
  const trimmed = await withoutGuesses(noAi, passed, guess);
  assert.deepEqual(trimmed.tests.map((t) => t.input), ["1948-01-04", "hello"]);
  assert.equal(trimmed.tests_changed, true);
  assert.equal(trimmed.replaces, previous.id);
  // The known-fact date with a wrong expectation stays for the AI to put right.
  const knownWrong = [{ input: "2026-04-17", expect: "တန်ခူး", output: "ကဆုန်" }];
  assert.equal(await withoutGuesses(noAi, { ...passed, tests: [...passed.tests, { input: "2026-04-17", expect: "တန်ခူး" }] }, knownWrong), null);
  // A real-use probe (no expect) is never a guess.
  assert.equal(await withoutGuesses(noAi, passed, [{ input: "2026-12-25", output: "မှား" }]), null);
});
