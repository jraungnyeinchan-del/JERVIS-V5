import { workLine } from "../lab/alive.js";
import { PERSONA, TONES, dayPart, normalizeProfile } from "./persona.js";
import { createEars } from "./ears.js";
import { createMouth } from "./mouth.js";
import { nextCheckin, readEvents, wantsRest } from "./talk.js";
import { runSkill, testSkill } from "./skill-runner.js";
import { ASK, agrees, dropsIt, readOrder } from "./orders.js";
import { WHY, createWork } from "./work.js";
import { addJob, dropJob, jobList, repairAll } from "../lab/repair.js";
import { checkApp } from "../lab/app-check.js";
import { putNote, recall } from "../lab/store.js";
import { labApi, oneAtATime, session } from "../lab/api.js";
import { stretch } from "../lab/key.js";
import { stripForSpeech, takeSentences } from "./speech-text.js";
import {
  SETTINGS_STORE_KEY,
  loadCompanionSettings,
  normalizeCompanionSettings,
  normalizeRate,
  rateValueText,
  saveCompanionSettings,
  voiceStatusText,
  voiceTestLine,
} from "./settings.js";
import { WHATS_NEW, markWhatsNewSeen, readSeenWhatsNew, unseenWhatsNew } from "./whatsnew.js";

/**
 * One loop: listen -> think -> speak -> listen, until the person rests.
 *
 *   resting    nothing is running, the microphone is off
 *   listening  waiting for words; after a silence it speaks first
 *   thinking   the Worker is answering
 *   speaking   the microphone is off so it cannot hear itself
 *
 * `turnId` is what keeps old work from touching the present: every interruption
 * bumps it, and anything that comes back with an older number is ignored.
 */

const $ = (id) => document.getElementById(id);
const STATUS = {
  resting: "နားနေတယ်",
  listening: "နားထောင်နေတယ်",
  thinking: "စဉ်းစားနေတယ်",
  speaking: "ပြောနေတယ်။ ဖြတ်ပြောချင်ရင် မီးကို နှိပ်",
};
const TROUBLE = {
  daily_budget_exhausted: "ဒီနေ့အတွက် AI သုံးခွင့် ကုန်သွားပြီ။ မြန်မာစံတော်ချိန် မနက် ၆ နာရီခွဲမှာ ပြန်ရမယ်။",
  rate_limited: "ခဏလေး၊ နည်းနည်း မြန်သွားလို့။ တစ်မိနစ်လောက်နေရင် ပြန်ပြောလို့ရမယ်။",
  offline: "အင်တာနက် မရဘူး။ လိုင်းပြန်ကောင်းရင် ထပ်ပြောပေးနော်။",
  ai_rate_limited: "AI သုံးခွင့် ကုန်သွားတာ ဒါမှမဟုတ် အလုပ်များနေတာ ဖြစ်နိုင်တယ်။ ကုန်တာဆိုရင် မနက် ၆ နာရီခွဲမှာ ပြန်ရမယ်။",
  ai_timeout: "AI က အကြာကြီး မဖြေလို့ ရပ်လိုက်တယ်။ ထပ်ပြောပေးပါဦး။",
  ai_not_configured: "AI ကို ဒီစာမျက်နှာနဲ့ မချိတ်ရသေးဘူး။",
  ai_empty_response: "AI က စာအလွတ်ပဲ ပြန်ပို့တယ်။ နှစ်ခါ ကြိုးစားပြီးပြီ။",
  ai_network_error: "AI ဆီကို လိုင်း မဝင်ဘူး။",
  ai_upstream_error: "AI ဘက်မှာ ခဏ ချို့ယွင်းနေတယ်။",
  ai_all_providers_failed: "AI အားလုံး အခု မဖြေနိုင်ကြဘူး။",
  ai_auth_failed: "AI က ဒီစာမျက်နှာကို ခွင့်မပြုဘူး။ ဒါက မင်းအမှား မဟုတ်ဘူး၊ ပြင်ဖို့ လိုတယ်။",
  ai_truncated: "AI အဖြေ တစ်ဝက်တစ်ပျက် ဖြစ်သွားတယ်။",
  ai_blocked: "AI က ဒါကို မဖြေဘူးတဲ့။ တခြားပုံစံနဲ့ မေးကြည့်ပါ။",
  ai_bad_request: "ပို့လိုက်တဲ့စာကို AI က လက်မခံဘူး။ တိုတိုနဲ့ ထပ်ပြောကြည့်ပါ။",
  other: "ဆာဗာဘက်မှာ မထင်မှတ်တဲ့ အမှား ဖြစ်သွားတယ်။",
};

// May come right by itself in a second. The rest needs time, or a person.
const PASSING = new Set(["offline", "ai_empty_response", "ai_network_error", "ai_upstream_error", "ai_truncated", "ai_all_providers_failed", "other"]);

// Settings live in settings.js: one place defines the defaults and repairs
// whatever a previous version (or a damaged phone) left in storage.
let me;
try {
  me = loadCompanionSettings(globalThis.localStorage, SETTINGS_STORE_KEY);
} catch { /* blocked storage: start fresh, in memory only */ }
me ||= normalizeCompanionSettings();
const save = () => {
  try {
    saveCompanionSettings(globalThis.localStorage, me, SETTINGS_STORE_KEY);
  } catch { /* private mode: the session still works, it just is not kept */ }
};
const profile = () => normalizeProfile(me);

let phase = "resting";
let running = false;
let turnId = 0;
let request = null;
let unanswered = 0;
let lastSound = 0;
let clock = 0;
let screenLock = null;

const level = (value) => $("flame").style.setProperty("--level", value.toFixed(2));
const mouth = createMouth({
  onLevel: level,
  onProgress: (percent) => { $("status").textContent = `မြန်မာအသံ ဒေါင်းနေတယ် ${percent}%`; },
});
const ears = createEars({
  onPartial(text) {
    lastSound = Date.now();
    $("heard").textContent = text;
  },
  onLevel(value, speaking) {
    if (speaking) lastSound = Date.now();
    level(value);
  },
  onText: (text) => hear(text),
  onProblem(kind) {
    if (kind === "mic") {
      stopAll();
      show("မိုက်ကို သုံးခွင့် မရသေးဘူး။ browser မှာ မိုက်ခွင့်ပေးပြီး ပြန်နှိပ်ပါ။ စာနဲ့လည်း ပြောလို့ရတယ်။");
    } else if (kind === "switch") {
      if (running) ears.start(); // browser recognition failed; use our own from here on
    } else {
      $("heard").textContent = kind === "unclear" ? "သေချာ မကြားလိုက်ဘူး၊ ထပ်ပြောပေး။" : "အသံကို စာပြောင်းလို့ မရလိုက်ဘူး၊ ထပ်ပြောပေး။";
    }
  },
});

function setPhase(next) {
  phase = next;
  document.body.dataset.phase = next;
  $("status").textContent = STATUS[next];
  $("toggle").textContent = running ? "နားမယ်" : "စကားပြောမယ်";
  $("flame").setAttribute("aria-label", next === "speaking" ? "ဖြတ်ပြောရန်" : running ? "နားရန်" : "စကားပြောရန်");
}
const show = (text) => {
  const said = $("said");
  if (!text.startsWith(said.textContent)) said.scrollTop = 0; // a new reply starts at its first line
  said.textContent = text;
  document.body.toggleAttribute("data-long", text.length > 130);
};

function remember(role, content) {
  me.history.push({ role, content: content.slice(0, 700) });
  me.history = me.history.slice(-24);
  save();
}

function listen() {
  if (!running) {
    setPhase("resting");
    return tellNews();
  }
  setPhase("listening");
  lastSound = Date.now();
  ears.start();
}

/** Speaks something the page already knows, then listens again. */
async function announce(text, { keep = true } = {}) {
  const mine = ++turnId;
  $("retry").hidden = true;
  ears.stop();
  mouth.stop();
  request?.abort();
  setPhase("speaking");
  show(text);
  if (keep) remember("assistant", text);
  for (const sentence of takeSentences(text, true).ready) mouth.say(sentence);
  await mouth.finished();
  if (mine === turnId) listen();
}

let asked = null; // the kind of order whose subject was just asked for

function hear(text) {
  $("heard").textContent = text;
  unanswered = 0;
  const wanted = asked;
  asked = null;
  if (running && wantsRest(text)) return rest();

  const last = me.history.at(-1)?.role === "assistant" ? me.history.at(-1).content : "";
  const order = readOrder(text, { last: inFull(last) });
  const { offer } = work;
  remember("user", text);
  if (order) return obey(order);
  if (offer && (last.endsWith("ဖွင့်လိုက်ရမလား။") || text.includes("ဖွင့်"))) {
    if (agrees(text)) return openSkill(offer);
    if (dropsIt(text)) return work.decline(offer), announce("ရတယ်၊ ဓာတ်ခွဲခန်းမှာပဲ ထားထားမယ်။");
  }
  if (wanted) return dropsIt(text) ? announce("ရတယ်၊ ထားလိုက်မယ်။") : obey({ kind: wanted, text });
  return answer("chat");
}

// --- orders: work done in the background --------------------------------------------

const work = createWork({
  api: labApi,
  // An agent job: one bounded turn on the agent route (search / knowledge /
  // open / note / remind), returning its answer and the steps it really took.
  // The route's own auth policy decides; a refusal comes back as a coded error
  // and the job reports it plainly instead of pretending to have worked.
  runAgent: async (text, { signal } = {}) => {
    const res = await fetch("/api/agent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: text }] }),
      ...(signal && { signal }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(body.code || "agent failed"), {
        code: body.code || (res.status === 429 ? "rate_limited" : "other"),
      });
    }
    return body;
  },
  unlocked: () => Boolean(session.token),
  storage: localStorage,
  putNote,
  repair: repairUntilGood,
  tryOut: (app, { signal, onStep }) => checkApp({ api: labApi, app, signal, onStep }),
  onChange: () => drawWork(),
  onNews(text) {
    me.seenAt = new Date().toISOString(); // told now, so not again next time
    save();
    news.push(text);
    tellNews();
  },
});
const news = [];

/** A result is told in a pause, never over someone; and silently when they are resting. */
function tellNews() {
  if (!news.length || $("door").open) return;
  if (phase === "listening" && Date.now() - lastSound > 1_500) announce(news.shift());
  else if (phase === "resting") {
    const text = news.at(-1);
    for (const one of news.splice(0)) remember("assistant", one);
    show(text);
  }
}

/** What JERVIS said last; when that was the short form of a report, the whole report. */
function inFull(last) {
  const job = last && work.jobs.find((j) => j.result && j.note.slice(0, 700) === last);
  return job ? `${job.text}\n\n${job.result}\n\n${job.sources.map((s, i) => `[${i + 1}] ${s.title} ${s.url}`).join("\n")}` : last;
}

async function obey({ kind, text }) {
  if (!text) {
    asked = kind;
    return announce(ASK[kind]);
  }
  const reply = await work.add(kind, text);
  return reply ? announce(reply) : needKey();
}

async function openSkill(job) {
  const reply = await work.open(job);
  return reply ? announce(reply) : needKey(() => openSkill(job));
}

async function repairUntilGood(id, { signal, onStep }) {
  addJob(localStorage, { id });
  const say = (event, { failures, count, round, seconds }) => {
    if (event === "failed") onStep(`${count} ခုမှာ ${failures.length} ခု မမှန်သေးလို့ ကိုယ်တိုင် ပြင်နေတယ် (${round} ခါမြောက်)`);
    if (event === "wait") onStep(`မရသေးလို့ ${seconds < 60 ? `${seconds} စက္ကန့်` : `${Math.round(seconds / 60)} မိနစ်`}နေရင် ထပ်လုပ်မယ်`);
  };
  try {
    while (!(await oneAtATime(() => repairAll({ api: labApi, test: testSkill, storage: localStorage, say, signal })))) {
      if (signal.aborted) break;
      onStep("တခြား စာမျက်နှာမှာ ပြင်နေတာ ပြီးအောင် စောင့်နေတယ်");
      await new Promise((r) => setTimeout(r, 10_000));
    }
  } catch (error) {
    if (error.code !== "stopped") throw error;
    for (const job of jobList(localStorage)) if (job.from === id) dropJob(localStorage, job.id);
  }
}

const KINDS = { research: "သုတေသန", learn: "လေ့လာမှု", build: "ဆောက်တာ" };
const STATES = { locked: "စကားဝှက် စောင့်နေတယ်", waiting: "အလှည့်စောင့်နေတယ်", working: "လုပ်နေတယ်", offer: "စမ်းသပ်ချက် အောင်ပြီ၊ မဖွင့်ရသေးဘူး", done: "ပြီးပြီ", failed: "မရလိုက်ဘူး" };

function drawWork() {
  const button = (label, act, main) => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: main ? "main" : "quiet", textContent: label });
    b.onclick = act;
    return b;
  };
  $("work").replaceChildren(...work.jobs.filter((j) => j.state !== "done" || j.result || j.app).slice(-2).reverse().map((job) => {
    const line = document.createElement("li");
    const title = Object.assign(document.createElement("b"), { textContent: `${KINDS[job.kind]}: ${job.app?.title || job.skill?.title || job.text}` });
    const state = Object.assign(document.createElement("span"), { textContent: (job.state === "working" && job.note) || (job.state === "failed" && `${STATES.failed}။ ${job.why || ""}`) || STATES[job.state] });
    const act = {
      locked: () => [button("စကားဝှက် ထည့်မယ်", () => needKey(), true)],
      offer: () => [button("ဖွင့်မယ်", () => openSkill(job), true)],
      done: () => [
        ...(job.app ? [Object.assign(document.createElement("a"), { className: "main", href: `/app?s=${job.app.slug}`, target: "_blank", rel: "noopener", textContent: "ဖွင့်မယ်" })] : []),
        ...(job.result ? [button("ဖတ်မယ်", () => readReport(job), true)] : []),
        ...(job.more ? [button("ဆက်လေ့လာ", () => work.more(job))] : []),
      ],
      failed: () => [button("ထပ်လုပ်မယ်", () => (work.drop(job), obey(job)), true)],
    }[job.state]?.() || [];
    const away = button("✕", () => work.drop(job));
    away.setAttribute("aria-label", job.state === "working" ? "ရပ်မယ်" : "ဖယ်မယ်");
    line.append(title, state, ...act, away);
    return line;
  }));
}

function readReport(job) {
  $("reportTitle").textContent = job.text;
  $("reportText").textContent = job.result;
  $("reportSources").replaceChildren(...job.sources.map((s) => {
    const link = Object.assign(document.createElement("a"), { href: s.url, target: "_blank", rel: "noopener noreferrer", textContent: s.title });
    const line = document.createElement("li");
    line.append(link, ` (${s.from}${s.year ? `၊ ${s.year}` : ""})`);
    return line;
  }));
  $("reportBox").showModal();
}
$("closeReport").onclick = () => $("reportBox").close();

// --- the Main password, asked for here so that nobody has to leave the conversation ----

/** Skills it wrote overnight are untested until a phone runs them. */
function adoptOwn() {
  if (!session.token) return;
  labApi("/learn", { method: "GET" }).then(({ untested }) => untested.forEach((s) => work.adopt(s))).catch(() => {});
}

let afterKey = null;
function needKey(then = null) {
  afterKey = then;
  $("doorNote").textContent = "";
  announce("ဒါလုပ်ဖို့ Main စကားဝှက် လိုတယ်။ ဒီမှာ ရိုက်ပေးပါ။", { keep: false });
  $("door").showModal();
}
const NO_ENTRY = {
  wrong_password: "စကားဝှက် မမှန်ဘူး။",
  locked: "ခဏခဏ မှားနေလို့ ပိတ်ထားတယ်။ ၁၅ မိနစ်နေမှ ထပ်စမ်းပါ။",
  not_set: "စကားဝှက် မသတ်မှတ်ရသေးဘူး။ ဓာတ်ခွဲခန်းကို ဖွင့်ပြီး အရင် သတ်မှတ်ပါ။",
};
$("doorForm").onsubmit = async (event) => {
  event.preventDefault();
  $("doorGo").disabled = true;
  $("doorNote").textContent = "စစ်နေတယ်";
  try {
    const { salt } = await labApi("", { method: "GET" });
    if (!salt) throw Object.assign(new Error("not set"), { code: "not_set" });
    session.keep((await labApi("/enter", { body: { key: await stretch($("pass").value, salt) } })).token);
    $("door").close();
    work.resume();
    adoptOwn();
    if (jobList(localStorage).length) oneAtATime(() => repairAll({ api: labApi, test: testSkill, storage: localStorage })).catch(() => {});
    if (afterKey) afterKey();
    else announce("ဖွင့်ပြီးပြီ။ အခု လုပ်နေပြီ၊ ပြီးရင် ပြောမယ်။");
  } catch (error) {
    $("doorNote").textContent = NO_ENTRY[error.code] || WHY[error.code] || WHY.other;
  } finally {
    $("doorGo").disabled = false;
    $("doorForm").reset();
  }
};
$("doorNo").onclick = () => $("door").close();
$("door").onclose = tellNews;

/**
 * A skill of its own broke. It repairs that by itself: right now if the lab is unlocked
 * in this tab, otherwise as soon as it next is. Returns what to say about it.
 */
function repairSoon({ id, input }, { output }) {
  addJob(localStorage, { id, probes: [{ input, wrong: output ?? null }] });
  if (!session.token) return "ဒါကို တွက်တာ မှားသွားတယ်။ ဓာတ်ခွဲခန်း ဖွင့်ပေးရင် ငါ့ဘာသာ ပြန်ပြင်လိုက်မယ်။";
  oneAtATime(() => repairAll({ api: labApi, test: testSkill, storage: localStorage })).catch(() => {}); // the job stays written down
  return "ဒါကို တွက်တာ မှားသွားတယ်။ ငါ့ဘာသာ ပြန်ပြင်နေပြီ၊ ခဏနေ ထပ်မေးပါ။";
}

/**
 * What the storeroom holds about this, when they ask it to look there. Behind the same
 * lock as the storeroom itself; at most three short pieces go to the AI, only then.
 */
async function fromStoreroom() {
  const said = me.history.at(-1)?.content || "";
  if (!/သိုလှောင်|သိမ်းထား|storeroom/i.test(said)) return undefined;
  if (!session.token) return "locked";
  return recall(said).catch(() => "locked");
}

async function answer(mode, { again = false } = {}) {
  const mine = ++turnId;
  $("retry").hidden = true;
  ears.stop();
  mouth.stop();
  request?.abort();
  request = new AbortController();
  setPhase("thinking");

  let full = "";
  let pending = "";
  let trouble = "";
  let skill = null;
  let order = null;
  let drawing = null;
  showLink(null);
  const speakReady = (final) => {
    const { ready, rest: left } = takeSentences(pending, final);
    pending = left;
    for (const sentence of ready) {
      if (phase !== "speaking") setPhase("speaking");
      mouth.say(sentence);
    }
  };
  try {
    const stored = mode === "chat" ? await fromStoreroom() : undefined;
    if (mine !== turnId) return;
    if (stored === "locked" && !session.token && /သိုလှောင်|storeroom/i.test(me.history.at(-1).content)) return needKey(() => answer(mode));
    const res = await fetch("/api/companion", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: request.signal,
      body: JSON.stringify({ mode, stored, work: workNow(), photo: mode === "chat" && photo ? photo : undefined, messages: me.history, profile: profile(), tzOffset: -new Date().getTimezoneOffset() }),
    });
    if (!res.ok) trouble = (await res.json().catch(() => ({}))).code || "other";
    else {
      for await (const [event, data] of readEvents(res.body)) {
        if (mine !== turnId) return;
        if (event === "delta") {
          full += data.text;
          pending += data.text;
          show(stripForSpeech(full));
          speakReady(false);
        } else if (event === "skill") skill = data;
        else if (event === "order") order = data;
        else if (event === "draw") drawing = data;
        else if (event === "link") showLink(data);
        else if (event === "error") trouble = data.code || "other";
      }
      // A skill it built in the lab: the answer comes from the code, not the model.
      if (skill) {
        const [result] = await runSkill(skill, [skill.input]);
        if (mine !== turnId) return;
        const text = ` ${result.output || (result.phone ? "ဖုန်းက ဒါကို အခု မတွက်နိုင်သေးဘူး။ ခဏနေ ထပ်မေးပါ။" : repairSoon(skill, result))}`;
        full += text;
        pending += text;
        show(stripForSpeech(full).trim());
      }
      // An order the model understood: the page starts it, and says what is really happening.
      const extra = order
        ? order.wished && !session.token
          ? order.saved ? "လုပ်နိုင်အောင် လုပ်ရမယ့် စာရင်းထဲ ထည့်ထားပြီ။ အလှည့်ကျရင် ငါ့ဘာသာ ဆောက်မယ်။ ဓာတ်ခွဲခန်း စကားဝှက် ဖွင့်ပေးရင် အခုပဲ စမယ်။" : ""
          : (await work.add(order.kind, order.text)) || "ဒါလုပ်ဖို့ Main စကားဝှက် လိုတယ်။"
        : drawing ? "ပုံ ဆွဲနေပြီ။ ခဏလေး စောင့်ပါ။"
          : link && !full.trim() ? "အောက်က ခလုတ်ကို နှိပ်လိုက်ပါ။" : "";
      if (drawing) draw(drawing.prompt);
      if (extra) {
        const text = ` ${extra}`;
        if (mine !== turnId) return;
        full += text;
        pending += text;
        show(stripForSpeech(full).trim());
      }
      speakReady(true);
    }
  } catch {
    trouble = "offline";
  }
  if (mine !== turnId) return;
  if (!full.trim() && mode === "chat" && !again && PASSING.has(trouble || "other")) {
    $("status").textContent = "မရလိုက်လို့ ထပ်ကြိုးစားနေတယ်";
    await new Promise((r) => setTimeout(r, 1_200));
    return mine === turnId ? answer(mode, { again: true }) : undefined;
  }

  if (full.trim()) remember("assistant", stripForSpeech(full).trim());
  else {
    // A failed check-in is nobody's problem but ours; stay quiet and listen.
    if (mode === "chat" || trouble === "daily_budget_exhausted") {
      const text = TROUBLE[trouble] || TROUBLE.other;
      setPhase("speaking");
      show(text);
      mouth.say(text);
      $("retry").hidden = false;
    }
    if (trouble === "daily_budget_exhausted") running = false;
  }
  if (order && !order.wished && !session.token && work.jobs.some((j) => j.state === "locked")) $("door").showModal();
  await mouth.finished();
  if (mine === turnId) listen();
}

// --- pictures and links ------------------------------------------------------------

let link = null;
/** A button that opens another app. It takes the owner's tap, always. */
function showLink(next) {
  link = next;
  $("link").hidden = !link;
  if (link) Object.assign($("link"), { href: link.url, textContent: link.label });
}

let photo = null; // the photo being talked about, sent along until it is put away
let picture = "";
function showPicture(blob, name) {
  URL.revokeObjectURL(picture);
  picture = blob ? URL.createObjectURL(blob) : "";
  $("picture").hidden = !blob;
  if (blob) $("pictureImg").src = $("pictureSave").href = picture;
  $("pictureSave").hidden = !name;
  $("pictureSave").download = name || "";
  document.body.toggleAttribute("data-picture", Boolean(blob));
}
$("pictureAway").onclick = () => {
  photo = null;
  showPicture(null);
};

async function draw(prompt) {
  const trouble = (code) => news.push(code === "rate_limited" ? TROUBLE.rate_limited : /limited|budget/.test(code) ? TROUBLE.daily_budget_exhausted : "ပုံ မဆွဲနိုင်လိုက်ဘူး။ နောက်တစ်ခါ ထပ်ခိုင်းကြည့်ပါ။");
  try {
    const res = await fetch("/api/companion/draw", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt }) });
    const { image, code } = await res.json();
    if (!image) return trouble(code), tellNews();
    photo = null;
    showPicture(new Blob([Uint8Array.from(atob(image), (c) => c.charCodeAt(0))], { type: "image/jpeg" }), "jervis.jpg");
    news.push("ပုံ ဆွဲပြီးပြီ။ ကြည့်ပါဦး။");
  } catch {
    trouble("offline");
  }
  tellNews();
}

/** Made small on the phone first: 1,024 pixels is enough to read a page, and quick to send. */
$("photo").onchange = async () => {
  const [file] = $("photo").files;
  $("photo").value = "";
  if (!file) return;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1_024 / Math.max(bitmap.width, bitmap.height));
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.82));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8_192) binary += String.fromCharCode(...bytes.subarray(i, i + 8_192));
    photo = { type: "image/jpeg", data: btoa(binary) };
    showPicture(blob, "");
  } catch {
    return show("ဒီပုံကို ဖွင့်လို့ မရဘူး။ JPG ဒါမှမဟုတ် PNG ပုံ ရွေးကြည့်ပါ။");
  }
  const said = $("text").value.trim();
  $("text").value = "";
  mouth.wake();
  hear(said || "ဒီပုံထဲမှာ ဘာပါလဲ ပြောပြပါ။");
};

/** The last few jobs, with a report's text while it is fresh, so it can be talked about. */
const workNow = () =>
  work.jobs.slice(-3).map(({ kind, text, state, result, at }) => ({
    kind, text, state, result: Date.now() - at < 30 * 60_000 ? result?.slice(0, 1_600) : undefined,
  }));

// --- starting, resting ----------------------------------------------------------

async function start() {
  mouth.wake();
  mouth.setRate(normalizeRate(me.rate));
  mouth.setProfile(me.voiceProfile);
  ears.setLanguage(me.lang);
  const status = await mouth.burmeseStatus();
  if (status === "missing" && !me.textOnly) {
    $("voiceOffer").hidden = false;
    $("getVoice").focus();
    return;
  }
  if (status === "cached") {
    $("status").textContent = "အသံ ဖွင့်နေတယ်";
    await mouth.loadBurmese();
  }
  begin();
}

function begin() {
  $("voiceOffer").hidden = true;
  running = true;
  unanswered = 0;
  $("heard").textContent = "";
  keepAwake();
  clearInterval(clock);
  clock = setInterval(tick, 1_000);
  checkReminders();
  announce([TONES[profile().tone].greet[dayPart(new Date().getHours())], grown].filter(Boolean).join(" "));
  grown = "";
}

function stopAll() {
  turnId += 1;
  running = false;
  request?.abort();
  mouth.stop();
  ears.stop({ release: true });
  clearInterval(clock);
  screenLock?.release().catch(() => {});
  screenLock = null;
  setPhase("resting");
}

async function rest() {
  stopAll();
  const text = TONES[profile().tone].rest;
  show(text);
  mouth.say(text);
}

async function keepAwake() {
  try { screenLock = await navigator.wakeLock.request("screen"); } catch { /* not supported */ }
}

// --- things that happen by themselves --------------------------------------------

let due = [];
let nextLook = 0;

function tick() {
  if (Date.now() >= nextLook) checkReminders();
  if (news.length) tellNews();
  if (phase !== "listening" || document.hidden || $("door").open) return;
  const silence = (Date.now() - lastSound) / 1_000;
  if (due.length && silence > 2) {
    const { id, note } = due.shift();
    fetch("/api/companion/reminder-seen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    }).catch(() => {});
    announce(`${TONES[profile().tone].reminder} ${note}။`);
    return;
  }
  const wait = nextCheckin(PERSONA.checkin[me.checkin], unanswered);
  if (wait !== null && silence >= wait) {
    unanswered += 1;
    answer("checkin");
  }
}

/** What it learned by itself since this page was last open, told once. Only what the record says. */
let grown = "";
async function lookBack() {
  const since = me.seenAt;
  try {
    const { lessons, titles, skills, work: shifts } = await (await fetch(`/api/companion/learned?since=${encodeURIComponent(since || "")}`)).json();
    $("alive").textContent = `သူ့ဘာသာ လေ့လာတဲ့ အလုပ်: ${workLine(shifts)}။`;
    if (since && lessons) grown = `အရင်တစ်ခါ တွေ့ပြီးကတည်းက “${titles[0]}”${lessons > 1 ? ` အပါအဝင် သင်ခန်းစာ ${lessons} ခု` : " ကို"} လေ့လာပြီးပြီ။`;
    if (since && skills?.length) grown += ` “${skills[0]}” စွမ်းရည်လည်း ရထားတယ်။`;
    me.seenAt = new Date().toISOString();
    save();
    if (grown && phase === "resting" && !running && !$("heard").textContent) show(grown.trim());
  } catch { /* nothing to tell */ }
}

async function checkReminders() {
  nextLook = Date.now() + 60_000;
  try {
    const { reminders = [] } = await (await fetch("/api/reminders")).json();
    const now = new Date().toISOString();
    due = reminders.filter((r) => !r.seen && r.due_at <= now);
  } catch { /* no database or no network: try again in a minute */ }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && running) keepAwake();
});

// --- controls ---------------------------------------------------------------------

$("toggle").onclick = () => (running ? rest() : start());
$("flame").onclick = () => {
  if (!running) return start();
  if (phase === "listening") return rest();
  turnId += 1;
  request?.abort();
  mouth.stop();
  listen();
};
$("getVoice").onclick = async () => {
  $("getVoice").disabled = true;
  $("status").textContent = "မြန်မာအသံ ဒေါင်းနေတယ်";
  const good = await mouth.loadBurmese();
  $("getVoice").disabled = false;
  if (good) return begin();
  $("status").textContent = "အသံ ဒေါင်းလို့ မရသေးဘူး။ ထပ်နှိပ်ကြည့်ပါ၊ ဒါမှမဟုတ် စာပဲ ပြခိုင်းပါ။";
};
$("noVoice").onclick = () => {
  me.textOnly = true;
  save();
  begin();
};
$("typed").onsubmit = (event) => {
  event.preventDefault();
  const text = $("text").value.trim();
  if (!text) return;
  $("text").value = "";
  mouth.wake();
  hear(text);
};
$("retry").onclick = () => answer("chat");
$("lang").onclick = () => {
  me.lang = me.lang === "my" ? "en" : "my";
  save();
  drawProfile();
  ears.setLanguage(me.lang);
  if (phase === "listening") {
    ears.stop();
    listen();
  }
};

// What's new: unseen entries badge the settings button until he opens it.
// Opening the settings shows the badges once, then marks everything seen.
function renderWhatsNew(seenIds) {
  const seen = new Set(seenIds);
  $("whatsNew").replaceChildren(
    ...WHATS_NEW.map((entry) => {
      const wrap = document.createElement("div");
      const head = document.createElement("p");
      head.textContent = `${entry.date} — ${entry.title}${seen.has(entry.id) ? "" : " ✨ အသစ်"}`;
      const list = document.createElement("ul");
      for (const line of entry.lines) {
        const item = document.createElement("li");
        item.textContent = line;
        list.append(item);
      }
      wrap.append(head, list);
      return wrap;
    })
  );
}
try {
  renderWhatsNew(readSeenWhatsNew(localStorage));
  const unseen = unseenWhatsNew(readSeenWhatsNew(localStorage));
  if (unseen.length) $("openSettings").textContent = `ပြင်ဆင်ရန် (အသစ် ${unseen.length})`;
} catch { /* no storage: no badge, the list still renders when settings open */ }

const form = $("settings").querySelector("form");
$("openSettings").onclick = () => {
  renderWhatsNew(readSeenWhatsNew(localStorage));
  markWhatsNewSeen(localStorage);
  $("openSettings").textContent = "ပြင်ဆင်ရန်";
  for (const key of ["name", "callMe", "tone", "checkin", "rate", "voiceProfile"]) if (form.elements[key]) form.elements[key].value = String(me[key] ?? (key === "voiceProfile" ? "balanced" : ""));
  $("rateValue").textContent = rateValueText(me.rate);
  $("voiceStatus").textContent = "မြန်မာအသံ အခြေအနေ စစ်နေတယ်…";
  mouth.burmeseStatus().then((status) => {
    $("voiceStatus").textContent = voiceStatusText(status);
    $("wantVoice").hidden = status !== "missing";
  }).catch(() => {
    $("voiceStatus").textContent = voiceStatusText("missing");
    $("wantVoice").hidden = false;
  });
  $("settings").showModal();
};
// The slider shows its value as it moves, so the speed is never a mystery number.
form.elements.rate?.addEventListener("input", () => {
  $("rateValue").textContent = rateValueText(form.elements.rate.value);
});
// Hear the mood and speed currently picked, before saving anything.
$("testVoice").onclick = async () => {
  const button = $("testVoice");
  button.disabled = true;
  try {
    mouth.wake();
    mouth.setRate(normalizeRate(form.elements.rate.value));
    mouth.setProfile(form.elements.voiceProfile?.value);
    const status = await mouth.burmeseStatus();
    $("voiceStatus").textContent = voiceStatusText(status);
    $("wantVoice").hidden = status !== "missing";
    if (me.lang === "my" && status === "missing") {
      $("voiceStatus").textContent = `${voiceStatusText(status)} အရင် “မြန်မာအသံ ဒေါင်းမယ်” ကို နှိပ်ပါ။`;
      return;
    }
    if (me.lang === "my" && status === "cached" && !(await mouth.loadBurmese())) {
      $("voiceStatus").textContent = "သိမ်းထားတဲ့ မြန်မာအသံဖိုင်ကို ဖွင့်လို့ မရဘူး။ “မြန်မာအသံ ဒေါင်းမယ်” ကနေ ပြန်ဒေါင်းကြည့်ပါ။";
      return;
    }
    mouth.stop();
    await mouth.say(voiceTestLine(me.lang));
  } catch {
    $("voiceStatus").textContent = "အသံ စမ်းလို့ မရဘူး။ ဖုန်းရဲ့ အသံ အဖွင့်အပိတ်နဲ့ အသံအတိုးကို စစ်ပြီး ထပ်နှိပ်ကြည့်ပါ။";
  } finally {
    button.disabled = false;
    mouth.setRate(me.rate);
    mouth.setProfile(me.voiceProfile);
  }
};
$("wantVoice").onclick = () => {
  stopAll();
  me.textOnly = false;
  save();
  $("settings").close();
  $("voiceOffer").hidden = false;
};
form.onsubmit = () => {
  // One normalization for everything the form can produce, history included.
  me = normalizeCompanionSettings({
    ...me,
    name: form.elements.name.value,
    callMe: form.elements.callMe.value,
    tone: form.elements.tone.value,
    checkin: form.elements.checkin.value,
    rate: form.elements.rate.value,
    voiceProfile: form.elements.voiceProfile?.value,
  });
  mouth.setRate(me.rate);
  mouth.setProfile(me.voiceProfile);
  save();
  drawProfile();
};
$("forget").onclick = () => {
  me.history = [];
  save();
  $("heard").textContent = "";
  show("ဒီဖုန်းထဲက ပြောခဲ့တာတွေ ဖျက်လိုက်ပြီ။");
  $("settings").close();
};

function drawProfile() {
  $("name").textContent = profile().name;
  $("lang").textContent = me.lang === "my" ? "မြန်မာ" : "English";
}
for (const [value, { label }] of Object.entries(TONES)) form.elements.tone.add(new Option(label, value));
document.body.dataset.part = dayPart(new Date().getHours());
drawProfile();
drawWork();
work.resume();
adoptOwn();
lookBack();
// Opening the kept voice takes a few seconds, so do it before the first tap.
mouth.burmeseStatus().then((status) => { if (status === "cached") mouth.loadBurmese(); });
