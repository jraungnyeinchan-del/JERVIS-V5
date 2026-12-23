import test from "node:test";
import assert from "node:assert/strict";
import { agrees, dropsIt, readOrder } from "../public/companion/orders.js";
import { createWork, shortAnswer } from "../public/companion/work.js";

test("orders: plain spoken orders are read by rule", () => {
  const LAST = "ကော်ဖီက အိပ်ရေးကို နှောင့်ယှက်တယ်။";
  for (const [said, kind, text] of [
    ["ကော်ဖီအကြောင်း သုတေသနလုပ်ပေး", "research", "ကော်ဖီ"],
    ["ဂျာဗစ်ရေ၊ မြန်မာ့သမိုင်းနဲ့ပတ်သက်ပြီး သုတေသန တစ်ခုလောက် လုပ်ပေးပါ။", "research", "မြန်မာ့သမိုင်း"],
    ["AI အကြောင်းကို သေချာ ရှာပေးစမ်း", "research", "AI"],
    ["ကော်ဖီအကြောင်း သုတေသန လုပ်ပေးလို့ရမလား", "research", "ကော်ဖီ"],
    ["သုတေသန လုပ်", "research", ""],
    ["research coffee and sleep", "research", "coffee and sleep"],
    ["ကျပ်သားကို ပိဿာ ပြောင်းတဲ့ စွမ်းရည် ဆောက်ပေး", "build", "ကျပ်သားကို ပိဿာ ပြောင်းတဲ့"],
    ["စွမ်းရည်အသစ် တစ်ခု ဆောက်ပေး", "build", ""],
    ["ဒါကို သိမ်းထားပေး", "store", LAST],
    ["သိုလှောင်ခန်းထဲ ဖုန်းနံပါတ် 09123 သိမ်းထားပေး", "store", "ဖုန်းနံပါတ် 09123"],
    ["ဆန် ဝယ်ရန် လို့ မှတ်စု သိမ်းပေး", "store", "ဆန် ဝယ်ရန်"],
  ]) assert.deepEqual(readOrder(said, { last: LAST }), { kind, text }, said);
});

test("orders: talk, questions and refusals are left to the model", () => {
  for (const said of [
    "မင်း ခိုင်းတာမလုပ်နိုင်သေးဘူးလား ဥပမာ သုတေသန လုပ်တာတို့ ဘာတို့", "သုတေသန လုပ်ပေးနိုင်မလား", "သုတေသန မလုပ်နဲ့",
    "ငါ ဒီနေ့ သုတေသန လုပ်ခဲ့တယ်", "ဒါကို သုတေသနလုပ်ပေး", "သိုလှောင်ခန်းထဲက ကော်ဖီအကြောင်း ရှာပေး", "ဘာတွေသိမ်းထားလဲ",
    "ငါ့မွေးနေ့ မေလ ၅ မှတ်ထားပေး", "ဒီနေ့ ဈေးသွားရမယ် မှတ်ထားပေး", "ရေသောက်ဖို့ သတိပေးပါ", "အိမ်စာ လုပ်ပေး", "ဒါကို သိမ်းပေး", "",
  ]) assert.equal(readOrder(said), null, said);
});

test("orders: yes and no to a finished skill", () => {
  for (const yes of ["အေး", "ဖွင့်လိုက်", "အေး ဖွင့်ပေးပါ။", "ok"]) assert.ok(agrees(yes), yes);
  for (const no of ["မဖွင့်နဲ့", "ဖွင့်ရမလား", "", " ", "အေး ဒါနဲ့ ဘာလဲ"]) assert.ok(!agrees(no), no);
  assert.ok(dropsIt("မဖွင့်နဲ့") && !dropsIt("အေး"));
});

const memory = (start = {}) => {
  const kept = new Map(Object.entries(start));
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) };
};
const problem = (code) => Object.assign(new Error(code), { code });
const settle = () => new Promise((r) => setTimeout(r, 5));
const REPORT = {
  report: "အဖြေတို: ကော်ဖီက အိပ်ချိန်ကို တိုစေတယ် [1]။\nတွေ့ရှိချက်: ၄၅ မိနစ် [1]။\nမသေချာတာ: -",
  sources: [{ title: "Coffee", url: "https://e.org", from: "Crossref", year: 2023 }], notes: { cited: [1], unsupported: [] },
};

function setup({ api, storage = memory(), open = true, repair = async () => {} }) {
  const news = [];
  const state = { open };
  const work = createWork({
    api, storage, repair, unlocked: () => state.open, putNote: async () => ({ isNew: true }),
    onChange() {}, onNews: (t) => news.push(t), wait: async () => {},
  });
  return { work, news, state, storage };
}

test("work: research runs in the background, then its short answer is told", async () => {
  assert.equal(shortAnswer(REPORT.report), "ကော်ဖီက အိပ်ချိန်ကို တိုစေတယ်။");
  const { work, news } = setup({ api: async () => ({ report: REPORT }) });
  assert.match(await work.add("research", "ကော်ဖီ"), /ရှာနေပြီ/);
  await settle();
  assert.equal(work.jobs[0].state, "done");
  assert.match(news[0], /ရှာပြီးပြီ။ ကော်ဖီက အိပ်ချိန်ကို တိုစေတယ်။$/);
});

test("work: without the password it waits, and starts once it is given", async () => {
  let calls = 0;
  const { work, state } = setup({ open: false, api: async () => (calls++, { report: REPORT }) });
  assert.equal(await work.add("research", "ကော်ဖီ"), "");
  await settle();
  assert.deepEqual([calls, work.jobs[0].state], [0, "locked"]);
  state.open = true;
  work.resume();
  await settle();
  assert.deepEqual([calls, work.jobs[0].state], [1, "done"]);
});

test("work: a failure names its reason; only what may come right is tried twice", async () => {
  for (const [code, tries, says] of [["daily_budget_exhausted", 1, /ကုန်သွား/], ["bad_draft", 2, /မပြည့်စုံ/], ["odd", 1, /အကြောင်းရင်း အတိအကျ မသိရ/]]) {
    let calls = 0;
    const { work, news } = setup({ api: async () => { calls++; throw problem(code); } });
    await work.add("research", "ကော်ဖီ");
    await settle();
    assert.deepEqual([calls, work.jobs[0].state], [tries, "failed"], code);
    assert.match(news[0], says);
  }
});

test("work: a new skill is offered after it passes, and only a yes switches it on", async () => {
  const skill = { id: 1, name: "viss", wish: "w", title: "ပိဿာ", tests: [{ input: "2 ပိဿာ" }], passed: true };
  const posts = [];
  const api = async (path, { method = "POST", body } = {}) => {
    posts.push([method, path, body]);
    if (path === "/build") return { skill };
    return { skills: [skill, { ...skill, id: 4, passed: false }, { ...skill, id: 3, tests_changed: true }] };
  };
  const { work, news } = setup({ api });
  await work.add("build", "ပိဿာ ပြောင်းတာ");
  await settle();
  assert.equal(work.offer.skill.id, 3, "the repaired version, not the first");
  assert.match(news[0], /စမ်းသပ်ချက်တွေကိုပါ ပြင်ခဲ့.*ဖွင့်လိုက်ရမလား။$/);
  assert.ok(!posts.some(([, , b]) => b?.active));
  assert.match(await work.open(work.offer), /ဖွင့်ပြီးပြီ/);
  assert.deepEqual(posts.at(-1), ["POST", "/skills", { id: 3, active: true }]);
  assert.equal(work.offer, null);
});

test("work: a closed page resumes what it was building without writing it again", async () => {
  const skill = { id: 9, name: "viss", wish: "w", title: "t" };
  const storage = memory({ "companion-work": JSON.stringify([{ id: 1, kind: "build", text: "x", state: "working", skill }]) });
  const paths = [];
  const { work } = setup({ storage, api: async (path) => (paths.push(path), { skills: [{ ...skill, passed: true, tests: [] }] }) });
  work.resume();
  await settle();
  assert.deepEqual(paths, ["/skills"]);
  assert.equal(work.offer.skill.id, 9);
});

test("work: stopping one takes it away and says nothing", async () => {
  let finish;
  const { work, news } = setup({ api: () => new Promise((r) => { finish = r; }) });
  await work.add("research", "ကော်ဖီ");
  work.drop(work.jobs[0]);
  finish({ report: REPORT });
  await settle();
  assert.deepEqual([work.jobs.length, news.length], [0, 0]);
});
