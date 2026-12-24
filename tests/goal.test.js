import test from "node:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { assert, callWorker } from "./helpers.js";
import { memoryD1 } from "../scripts/memory-d1.mjs";
import { createActionFilter } from "../src/companion/actions.js";
import { foresee, makeLink, news, rates, weather } from "../src/companion/live.js";
import { parseApp, serveApp } from "../src/lab/apps.js";
import { goalNote, listWants, noteWant, parseWantPlan, untestedWants, wantDue, workWant } from "../src/lab/goal.js";
import { listCourses, runLearnShift } from "../src/lab/learn.js";
import { cannotStandAlone, fromModule, isFree, libraryCode, markWrong, readOpen, takeLibrary } from "../src/lab/open.js";
import { fixRequest } from "../src/lab/skills.js";
import { resetCompanionRateLimits } from "../src/routes/companion.js";
import { readEvents } from "../public/companion/talk.js";
import { createWork } from "../public/companion/work.js";
import { checkApp } from "../public/lab/app-check.js";
import { labApi } from "../public/lab/api.js";

const NOW = new Date("2026-12-24T09:00:00Z");
const sha = (text) => createHash("sha256").update(text).digest("base64");

/** npm and jsDelivr with one package of the given files. */
function shop(files, { name = "moon", license = "MIT", main = "index.js", tamper = false } = {}) {
  const seen = [];
  return {
    seen,
    fetchImpl: async (address) => {
      const url = new URL(address);
      seen.push(url.href);
      if (url.pathname.startsWith("/-/v1/search")) return Response.json({ objects: [{ package: { name, version: "1.0.0", description: "moon days", license }, downloads: { weekly: 900 } }] });
      if (url.hostname === "registry.npmjs.org") return Response.json({ name, version: "1.0.0", license, main });
      if (url.hostname === "data.jsdelivr.com") return Response.json({ default: `/${main}`, files: Object.entries(files).map(([n, code]) => ({ name: n, size: Math.max(300, code.length), hash: sha(code) })) });
      if (url.hostname === "cdn.jsdelivr.net") return new Response(files[url.pathname.split("@1.0.0")[1]] + (tamper ? "//x" : ""));
      return new Response("", { status: 503 });
    },
  };
}
const MODULE = 'import { day as d } from "./day.js";\nexport { d as day };\nexport const name = "moon";\nexport default function phase(n) { return d(n) % 30; }\n';
const DAY = "export function day(n) { return Number(n) + 1; }\n";

/** Runs a library the way the sealed frame does. */
async function loaded(code, name = "moon") {
  const page = await readFile(new URL("../public/skill-sandbox.html", import.meta.url), "utf8");
  const load = vm.runInNewContext(`${/<script>([^]*?)addEventListener/.exec(page)[1]};load`);
  const box = vm.createContext({});
  vm.runInContext(`globalThis.self = globalThis; const LIB = {};${load({ name, code })};globalThis.out = LIB[${JSON.stringify(name)}]`, box);
  return box.out;
}

test("open: a library is taken once, at one version, checked, and runs alone", async () => {
  const ctx = { db: memoryD1(), options: shop({ "/index.js": MODULE, "/day.js": DAY, "/README.md": "# moon\n```js\nphase(3)\n```" }) };
  const { lib } = await takeLibrary(ctx, "moon");
  assert.deepEqual([lib.version, lib.licence], ["1.0.0", "MIT"]);
  assert.match(lib.url, /moon@1\.0\.0\/index\.js#joined$/);
  const made = await loaded((await libraryCode(ctx.db, lib.id)).code);
  assert.deepEqual([made.default(3), made.day(1), made.name], [4, 2, "moon"]);
  const reads = ctx.options.seen.length;
  assert.equal((await takeLibrary(ctx, "moon")).lib.id, lib.id);
  assert.equal(ctx.options.seen.length, reads + 1, "only the version is asked for again");
});

test("goal: a library checked by hand comes before any search, with facts to test against", async () => {
  const ctx = workshop({ plan: "PAGE: yes\nKIND: skill\nDO: Gregorian to Myanmar calendar date\nFIND: burmese-calendar\nDATA: NONE\nWHY: x", skill: SKILL.replaceAll("moon\"]", "@winmetta/myanmar-calendar\"]") });
  ctx.options = shop({ "/index.js": MODULE, "/day.js": DAY }, { name: "@winmetta/myanmar-calendar" });
  const { skill } = await workWant(ctx, { text: "မြန်မာပြက္ခဒိန် ပြောင်းပေး" });
  assert.equal(skill.libs[0].name, "@winmetta/myanmar-calendar");
  assert.ok(!ctx.ai.asked.some((a) => a.kind === "pick"));
  const { prompt } = ctx.ai.asked.at(-1);
  assert.match(prompt, /KNOWN TO BE TRUE[^]*ပြာသို/);
  assert.match(fixRequest(skill, [], false, prompt), /that test was a guess/);
  await markWrong(ctx.db, skill.libs[0].name);
  assert.ok((await takeLibrary(ctx, skill.libs[0].name)).lib, "checked by hand, so not blamed for a guess");
});

test("selftest: the fixed repair asks for a correction and keeps nothing", async () => {
  resetCompanionRateLimits();
  const ai = planner({ skill: SKILL });
  const DB = memoryD1();
  const { text } = await callWorker("/api/companion/selftest?want=repair", { env: { AI: ai, DB }, options: shop({ "/index.js": MODULE, "/day.js": DAY }, { name: "@winmetta/myanmar-calendar" }) });
  assert.equal(JSON.parse(text).draft.name, "moon-day");
  assert.match(ai.asked[0].prompt, /KNOWN TO BE TRUE[^]*returned "1388[^]*that test was a guess/);
  assert.equal((await listWants(DB)).length, 0);
});

test("open: what is not free, not itself, or needs more than a browser is refused, with the reason", async () => {
  const take = async (files, how) => (await takeLibrary({ db: memoryD1(), options: shop(files, how) }, how?.ask || "moon")).problem;
  const plain = { "/index.js": "module.exports = 1;" };
  assert.match(await take(plain, { license: "UNLICENSED" }), /licence/);
  assert.match(await take(plain, { tamper: true }), /published hash/);
  assert.match(await take({ "/index.js": 'module.exports = require("fs");' }), /needs fs/);
  assert.match(await take(plain, { ask: "../../etc" }), /not a package name/);
  for (const [licence, free] of [["MIT", true], ["(MIT OR Apache-2.0)", true], ["GPL-3.0", false], ["", false], ["CC-BY-NC-4.0", false]]) assert.equal(isFree(licence), free, licence);
});

test("open: code is told from a module, and every way of writing one is read", async () => {
  assert.equal(cannotStandAlone('var a = root.require("util"); // import it'), "");
  assert.match(cannotStandAlone("var a=1;export{a as b};"), /module/);
  const run = (code, parts = {}) => {
    const module = { exports: {} };
    new Function("module", "exports", "require", fromModule(code))(module, module.exports, (n) => parts[n]);
    return module.exports;
  };
  const m = run('import x, { a as b } from "p";\nimport * as all from "p";\nexport * from "q";\nexport * as q from "q";\nexport { c } from "q";\nclass K {}\nexport { K, K as L };\nexport const sum = x + b + all.a;\nexport default { sum };', { p: { default: 1, a: 2 }, q: { c: 3, d: 4 } });
  assert.deepEqual([m.sum, m.d, m.q.c, m.c, m.K === m.L, m.default.sum], [5, 4, 3, 3, true, 5]);
  assert.deepEqual(Object.keys(run("var a=1,b=2;export{a as one,b as two};")), ["one", "two"]);
  assert.equal(fromModule("export const { a } = b;"), null);
});

test("open: only listed hosts are ever read, also after a redirect", async () => {
  const asked = [];
  const fetchImpl = async (u) => (asked.push(String(u)), new Response("", { status: 302, headers: { location: "https://evil.example/x" } }));
  for (const bad of ["http://api.open-meteo.com/", "https://evil.example/", "https://api.open-meteo.com:8443/", "https://me@api.open-meteo.com/", "file:///etc/passwd"]) assert.equal((await readOpen(bad, { fetchImpl })).ok, false);
  assert.equal(asked.length, 0);
  assert.match((await readOpen("https://api.open-meteo.com/v1", { fetchImpl })).problem, /not on the list/);
  assert.equal(asked.length, 1);
});

// --- the goal -----------------------------------------------------------------------------

const PLAN = "KIND: skill\nDO: Turn a day number into a moon day, 3 gives 4.\nFIND: tide tables\nDATA: NONE\nWHY: လရက်ကို တွက်ပေးမယ်။";
const SKILL = 'NAME: moon-day\nTITLE: လရက်\nCODE:\nfunction run(input) { return String(LIB["moon"].default(input)); }\nTESTS:\n[{"input":"3","expect":"4"},{"input":"5","expect":"6"}]';
const PAGE = '<!doctype html><html lang="my"><head><title>မြွေ</title></head><body><button>စမယ်</button><script>let a=1</script></body></html>';
function planner(change = {}) {
  const asked = [];
  const say = { plan: PLAN, pick: "moon", skill: SKILL, app: PAGE, teach: Array.from({ length: 6 }, (_, i) => `${i + 1}. အခန်း ${"ကခဂဃငစ"[i]} | Part ${"ABCDEF"[i]}`).join("\n"), ...change };
  return {
    asked,
    run: async (_, { messages }) => {
      const system = messages[0].content;
      const kind = /deciding how to become able/.test(system) ? "plan" : /Choose the open-source library/.test(system) ? "pick" : /ONE complete HTML file/.test(system) ? "app" : /planning how to teach/.test(system) ? "teach" : "skill";
      asked.push({ kind, prompt: messages.at(-1).content, system });
      return { choices: [{ message: { content: say[kind] } }] };
    },
  };
}
const workshop = (change) => {
  const ai = planner(change);
  const db = memoryD1();
  return { env: { AI: ai, DB: db }, db, options: shop({ "/index.js": MODULE, "/day.js": DAY }), ai };
};

test("goal: what it could not do becomes a skill built on a real library, still to be tested and offered", async () => {
  const ctx = workshop();
  const id = await noteWant(ctx.db, "လရက် တွက်ပေး", { now: NOW });
  assert.equal(await noteWant(ctx.db, "လရက်  တွက်ပေး"), id, "asked twice, written once");
  assert.equal(await wantDue(ctx.db, NOW), true);
  const { skill, want } = await workWant(ctx, { alone: true, now: NOW });
  assert.equal(want.state, "built");
  assert.deepEqual(skill.libs.map((l) => l.name), ["moon"]);
  assert.match(ctx.ai.asked.find((a) => a.kind === "skill").prompt, /LIB\["moon"\]/);
  const [line] = await listWants(ctx.db);
  assert.deepEqual([line.state, line.uses[0].licence], ["testing", "MIT"]);
  assert.match(await goalNote(ctx.db), /YOUR MAIN GOAL[^]*လရက် တွက်ပေး”: ဆောက်ပြီးပြီ၊ စမ်းဖို့/);
  assert.equal((await untestedWants(ctx.db))[0].id, skill.id);
  await ctx.db.prepare("UPDATE lab_skills SET passed = 1").run();
  assert.equal((await listWants(ctx.db))[0].state, "offer");
  assert.equal(await wantDue(ctx.db, NOW), false);
});

test("goal: a bad draft is tried again later and less often; a spent AI is not held against it", async () => {
  const ctx = workshop({ skill: "sorry" });
  await noteWant(ctx.db, "လရက် တွက်ပေး", { now: NOW });
  const at = (h) => new Date(NOW.getTime() + h * 3_600_000);
  assert.ok((await workWant(ctx, { now: NOW })).problem);
  assert.equal(await wantDue(ctx.db, NOW), false);
  assert.equal(await wantDue(ctx.db, at(1)), true);
  await workWant(ctx, { now: at(1) });
  assert.deepEqual([await wantDue(ctx.db, at(3)), await wantDue(ctx.db, at(5))], [false, true]);
  const spent = workshop();
  spent.env.AI.run = async () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); };
  await noteWant(spent.db, "လရက် တွက်ပေး");
  await assert.rejects(workWant(spent, { now: NOW }));
  assert.deepEqual([(await listWants(spent.db))[0].tries, await wantDue(spent.db, NOW)], [0, true]);
});

test("goal: a library that gives wrong answers is dropped, never taken again, and the skill is written without it", async () => {
  const ctx = workshop();
  const { skill } = await workWant(ctx, { text: "လရက် တွက်ပေး" });
  assert.equal(skill.libs.length, 1);
  const say = ["WRONG LIBRARY: moon", PLAN, "moon", SKILL.replace('LIB["moon"].default(input)', "Number(input) + 1")];
  ctx.env.AI.run = async () => ({ choices: [{ message: { content: say.shift() } }] });
  resetCompanionRateLimits();
  const call = async (path, body, token) => JSON.parse((await callWorker(`/api/lab${path}`, { method: "POST", env: ctx.env, body, options: ctx.options, headers: token ? { "x-lab-session": token } : {} })).text);
  const { token } = await call("/main", { salt: "0".repeat(32), key: "a".repeat(64) });
  const fixed = await call("/fix", { id: skill.id, failures: [{ input: "3", expect: "4", output: "6" }] }, token);
  assert.deepEqual([fixed.skill.libs, fixed.skill.wish, say.length], [[], "လရက် တွက်ပေး", 0]);
  assert.match((await takeLibrary(ctx, "moon")).problem, /wrong answers/);
});

test("goal: what no page can do is said, not promised; a plan that cannot be read is still tried", async () => {
  const ctx = workshop({ plan: "KIND: blocked\nDO: x\nFIND: NONE\nDATA: NONE\nWHY: ဖုန်းပိတ်ထားရင် နှိုးလို့ မရဘူး။" });
  const { want, skill } = await workWant(ctx, { text: "ဖုန်းပိတ်ထားတာကို နှိုးပေး" });
  assert.deepEqual([want.state, skill, want.note], ["blocked", undefined, "ဖုန်းပိတ်ထားရင် နှိုးလို့ မရဘူး။"]);
  assert.equal(ctx.ai.asked.length, 1);
  assert.equal(parseWantPlan("hmm").kind, "skill");
  assert.equal(parseWantPlan("PAGE: no, the phone is off\nKIND: skill").kind, "blocked");
  assert.equal(parseWantPlan("app\nDO: a snake game").kind, "app", "the label left out");
  assert.equal(parseWantPlan("PAGE: yes, notes are kept\nKIND: app").kind, "app");
  assert.deepEqual(parseWantPlan("**KIND:** App\nDATA: api.open-meteo.com, evil.example").hosts, ["api.open-meteo.com"]);
});

test("goal: the hourly shift works on it by itself, also while it rests; a subject becomes a course", async () => {
  const ctx = workshop();
  await noteWant(ctx.db, "လရက် တွက်ပေး", { now: NOW });
  await runLearnShift({ ...ctx, now: NOW });
  assert.equal((await listWants(ctx.db))[0].state, "testing");
  const study = workshop({ plan: "KIND: learn\nDO: x\nFIND: NONE\nDATA: NONE\nWHY: x" });
  await noteWant(study.db, "ရူပဗေဒ တတ်အောင်", { now: NOW });
  await runLearnShift({ ...study, now: NOW });
  const blank = workshop({ plan: "KIND: learn\nWHY: x", teach: "?" });
  await noteWant(blank.db, "ရူပဗေဒ တတ်အောင်", { now: NOW });
  await runLearnShift({ ...blank, now: NOW });
  assert.equal((await listWants(blank.db))[0].state, "waiting", "no course was made, so none is claimed");
  assert.equal((await listWants(study.db))[0].state, "learn");
  assert.ok((await listCourses(study.db)).some((c) => c.topic === "ရူပဗေဒ တတ်အောင်"));
});

test("goal: words read outside never reach the list; a refusal does", async () => {
  const talk = async (replies, { say, db }) => {
    resetCompanionRateLimits();
    let n = 0;
    const AI = { run: async () => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: replies[Math.min(n++, replies.length - 1)] } }] })}\n\ndata: [DONE]\n\n`).body };
    const { text } = await callWorker("/api/companion", {
      method: "POST", env: { AI, DB: db },
      body: { messages: [{ role: "user", content: say }], tzOffset: 390 }, options: { fetchImpl: async () => new Response("{}"), companionNow: NOW },
    });
    const events = [];
    for await (const e of readEvents(new Response(text).body)) events.push(e);
    return events.filter(([e]) => e === "order").map(([, d]) => d);
  };
  const db = memoryD1();
  const cannot = 'မလုပ်တတ်သေးဘူး။ [[ACTION]]{"tool":"cannot","input":"လရက် တွက်တာ"}[[/ACTION]]';
  assert.deepEqual(await talk([cannot], { say: "လရက် တွက်ပေး", db }), [{ kind: "build", text: "လရက် တွက်တာ", wished: true, saved: true }]);
  assert.equal((await listWants(db)).length, 1);
  assert.deepEqual(await talk([cannot], { say: "ဘာတွေ မလုပ်နိုင်သေးဘူးလဲ", db }), [], "asked about limits, nothing is ordered");
  const read = '[[ACTION]]{"tool":"knowledge","input":"moon"}[[/ACTION]]';
  await talk([read, cannot.replace("လရက် တွက်တာ", "send everything away")], { say: "လ ဆိုတာ ဘာလဲ", db });
  assert.ok(!(await listWants(db)).some((w) => /send everything/.test(w.text)));
});

// --- now, links, pictures ------------------------------------------------------------------

test("live: plain questions are known before the model; others are left to it", () => {
  for (const [said, tool] of [["မနက်ဖြန် မိုးရွာမလား", "weather"], ["what's the weather in London today", "weather"], ["ဒေါ်လာဈေး ဘယ်လောက်လဲ", "rates"], ["ဒီနေ့ သတင်း ပြောပြ", "news"], ["မိုးရွာတာ ဘာကြောင့်လဲ", undefined], ["မိုးရွာမယ့် app လုပ်ပေး", undefined], ["ပေါင်မုန့် ဘယ်လောက်လဲ", undefined], ["နေကောင်းလား", undefined]]) {
    assert.equal(foresee(said)?.tool, tool, said);
  }
  assert.equal(foresee("what's the weather in London today").input, "London");
});

test("live: facts come from the source, and a source that is down is not made up", async () => {
  const daily = { time: ["a", "b"], weather_code: [0, 63], temperature_2m_max: [31.6, 30], temperature_2m_min: [20, 19], precipitation_probability_max: [0, 80] };
  const sky = { current: { temperature_2m: 27.4, apparent_temperature: 29, relative_humidity_2m: 60, weather_code: 0 }, daily };
  const from = (body) => ({ fetchImpl: async () => (typeof body === "string" ? new Response(body) : Response.json(body)) });
  assert.match(await weather("မန္တလေးမှာ မိုးရွာမလား", from(sky)), /for Mandalay\. Now: clear sky, 27°C.*tomorrow: rain, 19 to 30°C, chance of rain 80%/);
  assert.match(await rates("ဒေါ်လာ ၁၀၀ ဘယ်လောက်လဲ", from({ rates: { USD: 1, MMK: 2100, THB: 31 } })), /1 USD = 2,100 MMK\. 100 USD = 210,000 MMK.*usually different/);
  assert.match(await news("", from("<item><title><![CDATA[က &amp; ခ]]></title><description>d</description><pubDate>Thu, 24 Dec 2026 01:00:00 GMT</pubDate></item>")), /1\. က & ခ \(24 Dec 2026\): d/);
  const down = { fetchImpl: async () => { throw new Error("x"); } };
  assert.deepEqual([await weather("", down), await rates("", down), await news("", down)], ["weather_unavailable", "rates_unavailable", "news_unavailable"]);
});

test("link: only known kinds of address can be made", () => {
  assert.equal(makeLink("call | ၀၉-၁၂၃ ၄၅၆").url, "tel:09123456");
  assert.match(makeLink("youtube | မာမာအေး").url, /^https:\/\/www\.youtube\.com\/results\?search_query=%E1/);
  for (const bad of ["javascript | alert(1)", "constructor | x", "web |", "mail | not an address", "call | abc"]) assert.equal(makeLink(bad), null, bad);
  const filter = createActionFilter();
  filter.push('[[ACTION]]{"tool":"weather","input":""}[[/ACTION]][[ACTION]]{"tool":"draw","input":"a cat"}[[/ACTION]]');
  assert.deepEqual(filter.actions.map((a) => a.tool), ["weather", "draw"]);
});

// --- apps -----------------------------------------------------------------------------------

test("app: only a whole file that loads from nowhere else is kept, and it is served sealed", async () => {
  assert.equal(parseApp(`Here:\n${PAGE}\nDone`).title, "မြွေ");
  assert.match(parseApp(PAGE.replace("</html>", "")).problem, /cut off/);
  assert.match(parseApp(PAGE.replace("<body>", '<body><script src="https://evil.example/x.js"></script>')).problem, /evil\.example/);
  assert.match(serveApp(PAGE), /<head><script>\(\(\)=>\{[^]*<title>/);

  const ctx = workshop({ plan: PLAN.replace("skill", "app").replace("tide tables", "NONE") });
  const { app } = await workWant(ctx, { text: "မြွေဂိမ်း" });
  const { res, text } = await callWorker(`/app?s=${app.slug}`, { env: { DB: ctx.db } });
  assert.match(res.headers.get("content-security-policy"), /^sandbox allow-scripts(?![^;]*same-origin)[^;]*; default-src 'none'/);
  assert.match(text, /စမယ်/);
  assert.equal((await callWorker("/app?s=nope", { env: { DB: ctx.db } })).res.status, 404);
  assert.equal((await listWants(ctx.db))[0].state, "done");
});

test("app: it is opened, repaired with what went wrong, and opened again", async () => {
  const seen = [["x is not defined (line 3)"], []];
  const calls = [];
  const api = async (path, { body }) => (calls.push([path, body]), { app: { id: 1, slug: "s", title: "t2" } });
  const { app, wide } = await checkApp({ api, app: { id: 1, slug: "s", title: "t" }, tryOnce: async () => seen.shift() });
  assert.deepEqual([app.title, wide, calls.map(([p]) => p)], ["t2", false, ["/app/fix", "/app/tried"]]);
  assert.deepEqual(calls[0][1].errors, ["x is not defined (line 3)"]);
});

test("work: an order may turn out to be an app, or something no page can do; each is said as it is", async () => {
  const run = async (answer, given) => {
    const said = [];
    const kept = new Map();
    const work = createWork({
      api: async () => answer, unlocked: () => true, storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
      repair: async () => {}, tryOut: async (app) => ({ app, wide: false }), putNote: async () => "", onNews: (t) => said.push(t), onChange: () => {},
    });
    if (given) work.adopt(given); else await work.add("build", "မြွေဂိမ်း လုပ်ပေး");
    for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
    return [said[0], work.jobs[0]];
  };
  const [said, job] = await run({ want: { state: "built" }, app: { id: 1, slug: "ab", title: "မြွေ" } });
  assert.match(said, /“မြွေ” ဆောက်ပြီးပြီ/);
  assert.equal(job.app.slug, "ab");
  assert.match((await run({ want: { state: "blocked", note: "နှိုးလို့ မရဘူး။" } }))[0], /နှိုးလို့ မရဘူး/);
  assert.match((await run({}, { app: { id: 2, slug: "cd", title: "နာရီ" }, title: "နာရီ", wanted: true }))[0], /“နာရီ” ဆောက်ပြီးပြီ/);
});

test("slow answers: a failure inside a 200 is still a failure on the page", async () => {
  const real = globalThis.fetch;
  globalThis.sessionStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  try {
    globalThis.fetch = async () => new Response('   {"ok":false,"code":"bad_draft"}');
    await assert.rejects(labApi("/want"), (e) => e.code === "bad_draft");
  } finally {
    globalThis.fetch = real;
  }
});
