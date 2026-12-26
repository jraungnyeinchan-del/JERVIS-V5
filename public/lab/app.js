import { workLine } from "./alive.js";
import { dayPart } from "../companion/persona.js";
import { runSkill, testSkill } from "../companion/skill-runner.js";
import { labApi, oneAtATime, session } from "./api.js";
import { newSalt, stretch } from "./key.js";
import { checkApp } from "./app-check.js";
import { addJob, dropJob, insist, jobList, repairAll } from "./repair.js";
import { setUpStoreroom } from "./storeroom.js";
import { decryptBackup, encryptBackup } from "./backup-crypto.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const MIN_PASSWORD = 8;
const TROUBLE = {
  locked: "ခဏခဏ မှားနေလို့ ပိတ်ထားတယ်။ ၁၅ မိနစ်နေမှ ထပ်စမ်းပါ။",
  wrong_password: "စကားဝှက် မမှန်ဘူး။",
  already_set: "စကားဝှက် သတ်မှတ်ပြီးသား ဖြစ်နေတယ်။ စာမျက်နှာကို ပြန်ဖွင့်ကြည့်ပါ။",
  no_database: "Database မချိတ်ရသေးလို့ ဓာတ်ခွဲခန်း ဖွင့်လို့ မရဘူး။",
  rate_limited: "နည်းနည်း မြန်သွားတယ်။ တစ်မိနစ်နေရင် ထပ်နှိပ်ပါ။",
  daily_budget_exhausted: "ဒီနေ့အတွက် AI သုံးခွင့် ကုန်သွားပြီ။ မနက် ၆ နာရီခွဲမှာ ပြန်ရမယ်။",
  bad_draft: "AI ပြန်ပေးတဲ့ အဖြေ မပြည့်စုံဘူး။ ထပ်နှိပ်ကြည့်ပါ။",
  no_sources: "ဒီအကြောင်း ရင်းမြစ် မတွေ့ဘူး။ မေးခွန်းကို တခြားစကားလုံးနဲ့ ပြောင်းမေးကြည့်ပါ။",
  busy: "ဒါကို တခြားနေရာမှာ ဆောက်နေတုန်းပဲ။",
  too_many: "စွမ်းရည် ၂၄ ခု ဖွင့်ထားပြီးပြီ။ တစ်ခု အရင်ပိတ်ပါ။",
  too_many_courses: "ဘာသာရပ် ၆ ခု လေ့လာနေပြီးသားပါ။ တစ်ခု အရင်ရပ်ပါ။",
  not_passed: "စမ်းသပ်မှု မအောင်သေးလို့ ဖွင့်လို့ မရဘူး။",
  ai_rate_limited: "AI သုံးခွင့် ကုန်သွားတာ ဒါမှမဟုတ် အလုပ်များနေတာ ဖြစ်နိုင်တယ်။ နောက်မှ ထပ်နှိပ်ပါ။",
  ai_timeout: "AI အဖြေ ကြာလွန်းလို့ ရပ်လိုက်တယ်။ ထပ်နှိပ်ကြည့်ပါ။",
  sandbox: "ဖုန်းက စမ်းသပ်တဲ့နေရာကို မဖွင့်နိုင်သေးဘူး။",
  offline: "အင်တာနက် မရဘူး။ လိုင်းကောင်းမှ ထပ်နှိပ်ပါ။",
  other: "မအောင်မြင်လိုက်ဘူး။ ထပ်နှိပ်ကြည့်ပါ။",
};
const why = (error) => TROUBLE[error.code] || TROUBLE.other;

let salt = null;
const keep = session.keep;

async function api(path, request) {
  try {
    return await labApi(path, request);
  } catch (error) {
    if (error.code === "signed_out") openDoor();
    throw error;
  }
}

/** Disables a button and says what is happening until the work ends. */
async function busy(button, label, work) {
  const before = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    return await work();
  } finally {
    button.disabled = false;
    button.textContent = before;
  }
}

// --- the door ---------------------------------------------------------------------

// The lock at the top of the lab: 🔒 takes you to the password, 🔓 locks when
// pressed twice. Unlocking is remembered on this device until then.
let lockArmed = null;
function showLockState(inside) {
  if (lockArmed) clearTimeout(lockArmed);
  lockArmed = null;
  $("lockToggle").textContent = inside ? "🔓 သော့ပိတ်မယ်" : "🔒 သော့ဖွင့်မယ်";
}
$("lockToggle").onclick = async () => {
  if (!session.token) {
    await openDoor();
    $("pass").focus();
    return;
  }
  if (!lockArmed) {
    $("lockToggle").textContent = "🔓 သေချာလား — သော့ပိတ်ဖို့ ထပ်နှိပ်ပါ";
    lockArmed = setTimeout(() => showLockState(true), 3_000);
    return;
  }
  clearTimeout(lockArmed);
  lockArmed = null;
  await api("/leave").catch(() => {});
  keep("");
  showLockState(false);
  openDoor();
};

async function openDoor() {
  $("rooms").hidden = true;
  $("doorNote").textContent = "";
  let status;
  try {
    status = await api("", { method: "GET" });
  } catch (error) {
    showLockState(false);
    $("door").hidden = false;
    $("doorForm").hidden = true;
    $("doorTitle").textContent = "ဓာတ်ခွဲခန်း";
    $("doorNote").textContent = why(error);
    return;
  }
  if (status.inside) return goInside();
  $("doorForm").hidden = false;
  salt = status.salt;
  const fresh = !status.configured;
  $("doorTitle").textContent = fresh ? "Main စကားဝှက် သတ်မှတ်ပါ" : "ဓာတ်ခွဲခန်း";
  $("doorText").textContent = fresh
    ? `ဒီစကားဝှက်က ဓာတ်ခွဲခန်းနဲ့ သုတေသနခန်းကို ဖွင့်မယ့် သော့ပါ။ အနည်းဆုံး ${MIN_PASSWORD} လုံး ထားပါ။ မေ့သွားရင် ပြန်ပြပေးလို့ မရလို့ စာအုပ်ထဲ ရေးထားပါ။`
    : "ဝင်ဖို့ မင်း သတ်မှတ်ထားတဲ့ Main စကားဝှက် ရိုက်ပါ။ ဝင်ပြီးရင် အပေါ်က သော့ခလုတ်နဲ့ ပိတ်တဲ့အထိ ဒီဖုန်းမှာ ဖွင့်ထားပါလိမ့်မယ်။";
  $("againRow").hidden = !fresh;
  $("again").required = fresh;
  $("pass").autocomplete = fresh ? "new-password" : "current-password";
  $("doorGo").textContent = fresh ? "သတ်မှတ်ပြီး ဝင်မယ်" : "ဝင်မယ်";
  $("door").hidden = false;
  showLockState(false);
}

const weak = (password, again) =>
  [...password].length < MIN_PASSWORD
    ? `စကားဝှက် အနည်းဆုံး ${MIN_PASSWORD} လုံး ရှိရမယ်။`
    : password !== again
      ? "နှစ်ခါ ရိုက်တာ မတူဘူး။"
      : "";

$("doorForm").onsubmit = async (event) => {
  event.preventDefault();
  const password = $("pass").value;
  const fresh = salt === null;
  const problem = fresh && weak(password, $("again").value);
  $("doorNote").textContent = problem || "";
  if (problem) return;
  await busy($("doorGo"), "ခဏစောင့်ပါ", async () => {
    try {
      const useSalt = salt || newSalt();
      const key = await stretch(password, useSalt);
      keep((await api(fresh ? "/main" : "/enter", { body: { salt: useSalt, key } })).token);
      $("doorForm").reset();
      $("pass").type = $("again").type = "password";
      goInside();
    } catch (error) {
      $("doorNote").textContent = why(error);
    }
  });
};
$("showPass").onchange = () => {
  $("pass").type = $("again").type = $("showPass").checked ? "text" : "password";
};
// Secret keys are text inputs masked by CSS dots (lab.css), so the Burmese IME
// works in them; the tick simply drops the dots.
$("showKeys").onchange = () => {
  for (const id of ["backupKey", "backupKey2"]) $(id).classList.toggle("shown", $("showKeys").checked);
};
$("showRestoreKey").onchange = () => $("restoreKey").classList.toggle("shown", $("showRestoreKey").checked);

$("lockForm").onsubmit = async (event) => {
  event.preventDefault();
  const problem = weak($("newPass").value, $("newAgain").value);
  $("lockNote").textContent = problem;
  if (problem) return;
  await busy($("lockGo"), "ခဏစောင့်ပါ", async () => {
    try {
      const now = (await api("", { method: "GET" })).salt;
      const next = newSalt();
      const key = await stretch($("oldPass").value, now);
      const newKey = await stretch($("newPass").value, next);
      keep((await api("/main/change", { body: { key, salt: next, newKey } })).token);
      $("lockForm").reset();
      $("lockNote").textContent = "စကားဝှက် ပြောင်းပြီးပြီ။";
    } catch (error) {
      $("lockNote").textContent = why(error);
    }
  });
};
$("leave").onclick = async () => {
  await api("/leave").catch(() => {});
  keep("");
  openDoor();
};

// --- moving around ------------------------------------------------------------------

function goInside() {
  $("door").hidden = true;
  $("rooms").hidden = false;
  showLockState(true);
  loadSkills().catch(() => {});
  loadReports().catch(() => {});
  loadCourses().catch(() => {});
  loadGoal().catch(() => {});
  work(); // whatever was left broken, here or while talking to the companion
}
const tabs = [...document.querySelectorAll("nav button")];
for (const tab of tabs) {
  tab.onclick = () => {
    for (const t of tabs) {
      $(t.dataset.room).hidden = t !== tab;
      if (t === tab) t.setAttribute("aria-current", "page");
      else t.removeAttribute("aria-current");
    }
  };
}

// Deep links from the companion (and bookmarks): /lab#backup lands in the goal
// room at the backup section, once signed in — the secret key stays findable.
if (location.hash === "#backup" || location.hash === "#goal") {
  tabs.find((t) => t.dataset.room === "goal")?.click();
  $("backup")?.scrollIntoView({ block: "start" });
}

/** Deleting takes two taps on the same button. */
function deleteButton(remove, label = "ဖျက်မယ်") {
  const button = el("button", { type: "button", className: "quiet", textContent: label });
  button.onclick = async () => {
    if (!button.dataset.sure) {
      button.dataset.sure = "1";
      button.textContent = "သေချာလား၊ ထပ်နှိပ်ပါ";
      setTimeout(() => {
        delete button.dataset.sure;
        button.textContent = label;
      }, 4_000);
      return;
    }
    button.disabled = true;
    try {
      await remove();
    } catch (error) {
      button.disabled = false;
      button.textContent = why(error);
    }
  };
  return button;
}

const storeroom = setUpStoreroom({ $, el, deleteButton });

// --- the lab --------------------------------------------------------------------------

function step(text) {
  $("steps").append(el("li", { textContent: text }));
  while ($("steps").children.length > 30) $("steps").firstChild.remove();
}

function skillCard(skill) {
  const state = el("p", {
    className: `state${skill.active ? " on" : ""}`,
    textContent: skill.active ? "ဖွင့်ထားတယ်၊ အဖော်က သုံးနေတယ်" : skill.passed ? "စမ်းသပ်မှု အောင်တယ်၊ မဖွင့်ရသေးဘူး" : "စမ်းသပ်မှု မအောင်သေးဘူး",
  });
  const input = el("input", { value: skill.tests[0]?.input || "", maxLength: 300, autocomplete: "off" });
  input.setAttribute("aria-label", "စမ်းကြည့်မယ့် စာ");
  const out = el("p", { className: "out" });
  out.setAttribute("role", "status");
  const tryIt = el("form", { className: "try" }, input, el("button", { type: "submit", className: "quiet", textContent: "စမ်းမယ်" }), out);
  tryIt.onsubmit = async (event) => {
    event.preventDefault();
    const [result] = await runSkill(skill, [input.value]);
    out.textContent = result.output ?? `အမှား: ${result.error}`;
    probe = { input: input.value, wrong: result.output ?? null };
    wrong.hidden = Boolean(result.phone);
  };
  let probe = null;
  const wrong = el("button", { type: "button", className: "quiet", hidden: true, textContent: "ဒီအဖြေ မှားတယ်၊ ပြင်ခိုင်းမယ်" });
  wrong.onclick = () => {
    wrong.hidden = true;
    repair({ id: skill.id, probes: [probe] });
  };
  tryIt.append(wrong);

  const note = el("p", { className: "state" });
  const toggle = el("button", { type: "button", className: skill.active ? "quiet" : "main", textContent: skill.active ? "ပိတ်မယ်" : "ဖွင့်ပေးမယ်" });
  toggle.hidden = !skill.passed && !skill.active;
  toggle.onclick = async () => {
    try {
      await api("/skills", { body: { id: skill.id, active: !skill.active } });
      await loadSkills();
    } catch (error) {
      note.textContent = why(error);
    }
  };
  const buttons = el("div", { className: "row" }, toggle, deleteButton(async () => {
    await api("/skills", { method: "DELETE", body: { id: skill.id } });
    await loadSkills();
  }));
  if (!skill.passed) {
    const again = el("button", { type: "button", className: "quiet", textContent: "ဆက်ပြင်ခိုင်းမယ်" });
    again.onclick = () => repair({ id: skill.id });
    buttons.prepend(again);
  }

  return el(
    "article",
    { className: "item" },
    el("h3", { textContent: skill.title }),
    state,
    tryIt,
    buttons,
    note,
    el(
      "details",
      {},
      el("summary", { textContent: "စမ်းသပ်ချက်နဲ့ ကုဒ်" }),
      el("p", { textContent: `ခိုင်းထားတာ: ${skill.wish}` }),
      skill.tests_changed ? el("p", { textContent: "သတိ: ပြင်တဲ့အခါ စမ်းသပ်ချက်ကိုပါ ပြောင်းထားတယ်။ အောက်က အဖြေတွေ မှန်မမှန် ကိုယ်တိုင် ကြည့်ပါ။" }) : "",
      el("ul", { className: "sources" }, ...skill.tests.map((t) => el("li", { textContent: `“${t.input}” ပေးရင် “${t.expect}” ပါရမယ်` }))),
      ...skill.libs.map((l) => el("p", {}, "ယူသုံးထားတဲ့ open source: ", el("a", { href: `https://www.npmjs.com/package/${l.name}/v/${l.version}`, target: "_blank", rel: "noopener noreferrer", textContent: `${l.name} ${l.version}` }), ` (${l.licence})`)),
      el("pre", { textContent: skill.code })
    )
  );
}

async function loadSkills() {
  const { skills } = await api("/skills", { method: "GET" });
  storeroom.keepWork(skills.filter((s) => s.passed).map((s) => ({
    origin: `skill:${s.id}`, title: s.title, shelf: "skill", at: s.created_at, text: `${s.title}\n${s.wish}\n\n${s.code}\n\n${JSON.stringify(s.tests)}`,
  })));
  // A version that was repaired steps aside, but stays reachable: switching it on is the undo.
  const replaced = new Set(skills.map((s) => s.replaces));
  const older = skills.filter((s) => replaced.has(s.id) && !s.active);
  const current = skills.filter((s) => !older.includes(s));
  $("skills").replaceChildren(
    ...(skills.length ? current.map((s) => skillCard(s)) : [el("p", { className: "note", textContent: "မရှိသေးဘူး။ အပေါ်မှာ ပထမဆုံး စွမ်းရည်ကို ဆောက်ခိုင်းပါ။" })]),
    ...(older.length ? [el("details", {}, el("summary", { textContent: `အရင်ဗားရှင်းများ (${older.length})` }), ...older.map((s) => skillCard(s)))] : [])
  );
}

const minutes = (seconds) => (seconds < 60 ? `${seconds} စက္ကန့်` : `${Math.round(seconds / 60)} မိနစ်`);
const EVENTS = {
  testing: ({ skill }) => `စမ်းနေတယ်: ${skill.title}`,
  failed: ({ failures: [f], count, round, fresh, failures }) => {
    const what = f.error ? `“${f.error}” ဆိုပြီး ရပ်သွားတယ်` : `“${f.output}” လို့ ဖြေတယ်`;
    return `${count} ခုမှာ ${failures.length} ခု မမှန်ဘူး။ “${f.input}” ကို ${what}။ ${fresh ? "နည်းလမ်းပြောင်းပြီး အစကနေ ပြန်ရေးနေတယ်" : "ကိုယ်တိုင် ပြင်နေတယ်"} (${round} ခါမြောက်)`;
  },
  wait: ({ error, seconds }) => `${error.code === "bad_draft" ? "ရေးတာ မပြည့်စုံဘူး။" : why(error)} ${minutes(seconds)}နေရင် ကိုယ်တိုင် ထပ်လုပ်မယ်။`,
  passed: ({ count, swapped }) =>
    swapped
      ? `${count} ခုလုံး မှန်သွားပြီ။ အဖော်က ပြင်ပြီးသားကို စသုံးနေပြီ။`
      : `${count} ခုလုံး အောင်တယ်။ အောက်မှာ ကိုယ်တိုင် စမ်းကြည့်ပြီး စိတ်ကြိုက်ဆိုရင် ဖွင့်ပေးပါ။`,
};
const say = (event, detail) => {
  step(EVENTS[event](detail));
  if (event === "passed") loadSkills().catch(() => {});
};

let working = null;

/**
 * Builds something new if asked, then repairs until everything passes. Only the owner's
 * stop button gives up on a job; any other ending leaves it to be picked up again.
 */
async function work(begin) {
  if (working || (!begin && !jobList(localStorage).length)) return;
  const control = (working = new AbortController());
  for (const id of ["buildGo", "ideaGo"]) $(id).disabled = true;
  $("stop").hidden = false;
  $("steps").replaceChildren();
  if (begin) $("steps").scrollIntoView({ block: "center", behavior: "smooth" });
  const { signal } = control;
  try {
    const ran = await oneAtATime(async () => {
      if (begin) {
        // A skill has tests to pass; anything else was finished on the way.
        const skill = await begin((call) => insist(call, { signal, onWait: (error, seconds) => say("wait", { error, seconds }) }), signal);
        if (skill) addJob(localStorage, { id: skill.id });
      }
      else step("မှားနေတာကို ပြင်နေတယ်");
      await repairAll({ api, test: testSkill, storage: localStorage, say, signal });
    });
    if (!ran) step("တခြား စာမျက်နှာတစ်ခုမှာ ပြင်နေတုန်းပဲ။ အဲဒါ ပြီးမှ ထပ်နှိပ်ပါ။");
  } catch (error) {
    if (error.code === "stopped") {
      for (const job of jobList(localStorage)) dropJob(localStorage, job.id);
      step("ရပ်လိုက်ပြီ။");
    } else step(why(error));
  } finally {
    working = null;
    for (const id of ["buildGo", "ideaGo"]) $(id).disabled = false;
    $("stop").hidden = true;
    await Promise.all([loadSkills(), loadGoal()]).catch(() => {});
  }
}
$("stop").onclick = () => working?.abort();

function repair(job) {
  addJob(localStorage, job);
  $("steps").scrollIntoView({ block: "center", behavior: "smooth" });
  if (working) step("ဒါကိုလည်း အခုဟာပြီးရင် ပြင်မယ်။");
  else work();
}

/** @param {{text: string} | {id: number}} order something new, or a line of the goal's list */
const build = async (keepAsking, signal, order) => {
  step("လိုတဲ့ open source တွေ ရှာပြီး ရေးနေတယ်။ တစ်မိနစ် နှစ်မိနစ် ကြာနိုင်တယ်");
  const { want, skill, app: made } = await keepAsking(() => api("/want", { body: order }));
  if (skill) {
    if (skill.libs.length) step(`ယူသုံးတဲ့ open source: ${skill.libs.map((l) => `${l.name} (${l.licence})`).join("၊ ")}`);
    return skill;
  }
  if (made) {
    const { app } = await checkApp({ api, app: made, signal, onStep: step });
    step(`“${app.title}” ရပြီ။ `);
    $("steps").lastChild.append(openApp(app));
  } else if (want.state === "learn") {
    await keepAsking(() => api("/learn", { body: { topic: want.text.slice(0, 160) } }));
    step("ဒါက လေ့လာရမယ့် ဘာသာရပ်ပါ။ သင်ယူခန်းမှာ သင်ခန်းစာတွေ စီစဉ်ပြီးပြီ၊ နေ့တိုင်း ဆက်လေ့လာမယ်။");
    loadCourses().catch(() => {});
  } else step(want.note || "ဒါကို လုပ်လို့ မရသေးဘူး။");
  return null;
};
const openApp = (app) => el("a", { href: `/app?s=${app.slug}`, target: "_blank", rel: "noopener", textContent: "ဖွင့်မယ်" });
$("buildForm").onsubmit = (event) => {
  event.preventDefault();
  const wish = $("wish").value.trim();
  if (wish.length < 4) return $("wish").focus();
  work((keepAsking, signal) => build(keepAsking, signal, { text: wish }));
};
$("ideaGo").onclick = () =>
  work(async (keepAsking, signal) => {
    step("ဘာဆောက်ရင် ကောင်းမလဲ စဉ်းစားနေတယ်");
    const { wish } = await keepAsking(() => api("/idea"));
    $("wish").value = wish;
    step(`ရွေးလိုက်တာ: ${wish}`);
    return build(keepAsking, signal, { text: wish });
  });

// --- the main goal ----------------------------------------------------------------------

const WANT = {
  waiting: "ဆောက်ဖို့ စောင့်နေတယ်", testing: "ဆောက်ပြီးပြီ၊ မစမ်းရသေးဘူး", offer: "စမ်းသပ်မှု အောင်ပြီ၊ ဓာတ်ခွဲခန်းမှာ ဖွင့်ပေးပါ", done: "လုပ်နိုင်သွားပြီ",
  blocked: "ဖုန်းပေါ်က စာမျက်နှာနဲ့ မရဘူး", have: "လုပ်နိုင်ပြီးသားပါ", learn: "လေ့လာရမယ့် ဘာသာရပ်ပါ", gone: "ဆောက်ခဲ့ပေမဲ့ ဖျက်လိုက်ပြီ",
};

function wantCard(want) {
  const tries = want.state === "waiting" && want.tries ? `၊ ${want.tries} ခါ ကြိုးစားပြီးပြီ၊ ဆက်ကြိုးစားမယ်` : "";
  const again = el("button", { type: "button", className: "quiet", textContent: "အခု ဆောက်မယ်" });
  again.hidden = !["waiting", "gone", "blocked"].includes(want.state);
  again.onclick = () => {
    if (working) return step("အခုဟာ ပြီးမှ ထပ်နှိပ်ပါ။");
    tabs.find((t) => t.dataset.room === "build").click();
    work((keepAsking, signal) => build(keepAsking, signal, { id: want.id }));
  };
  return el(
    "article",
    { className: "item" },
    el("h3", { textContent: want.text }),
    el("p", { className: `state${want.state === "done" ? " on" : ""}`, textContent: `${WANT[want.state]}${tries}` }),
    ["blocked", "have"].includes(want.state) && want.note ? el("p", { textContent: want.note }) : "",
    want.uses.length ? el("p", { className: "note", textContent: `ယူသုံးတာ: ${want.uses.map((u) => (u.licence ? `${u.name} (${u.licence})` : u.name)).join("၊ ")}` }) : "",
    el("div", { className: "row" }, again, deleteButton(async () => {
      await api("/want", { method: "DELETE", body: { id: want.id } });
      await loadGoal();
    }, "စာရင်းက ဖယ်မယ်"))
  );
}

function projectCard(project) {
  const plan = project.plan || {};
  const milestones = Array.isArray(plan.milestones) ? plan.milestones : [];
  const approve = el("button", { type: "button", className: "main", textContent: project.current ? `ခွင့်ပြုမယ်: ${project.current.title}` : "အားလုံး ပြီးပြီ" });
  approve.hidden = project.state === "done";
  approve.onclick = () =>
    busy(approve, "ခွင့်ပြုနေတယ်", async () => {
      try {
        await api("/project/approve", { body: { id: project.id } });
        await loadGoal();
      } catch (error) {
        $("projectNote").textContent = why(error);
      }
    });
  const pack = el("button", { type: "button", className: "quiet", textContent: "Handoff pack ဒေါင်းမယ်" });
  pack.onclick = () =>
    busy(pack, "ထုတ်နေတယ်", async () => {
      try {
        const { pack: bundle } = await api("/project/pack", { body: { id: project.id } });
        const url = URL.createObjectURL(new Blob([bundle], { type: "text/markdown" }));
        const link = el("a", { href: url, download: `jervis-project-${project.id}.md` });
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } catch (error) {
        $("projectNote").textContent = why(error);
      }
    });
  const list = (items) =>
    (items || []).length ? el("ul", {}, ...(items || []).map((x) => el("li", { textContent: x }))) : "";
  return el(
    "article",
    { className: "item" },
    el("h3", { textContent: plan.title || project.title || project.text }),
    el("p", { className: "state", textContent: plan.goal || project.text }),
    project.note ? el("p", { className: "note", textContent: project.note }) : "",
    plan.questions?.length ? el("p", {}, el("strong", { textContent: "အရင်ဖြေရမှာ: " }), plan.questions.join(" · ")) : "",
    list(plan.stack),
    el("ul", {}, ...milestones.map((m, i) => el("li", { textContent: `${i < project.approved ? "☑" : "☐"} ${m.title} — ${m.detail}` }))),
    el("div", { className: "row" }, approve, pack)
  );
}

$("projectForm").onsubmit = (event) => {
  event.preventDefault();
  const text = $("projectText").value.trim();
  if (text.length < 4) return $("projectText").focus();
  busy($("projectGo"), "အစီအစဉ် ချတယ်", async () => {
    try {
      $("projectNote").textContent = "ရည်မှန်း၊ မေးခွန်း၊ stack၊ milestone တွေ စဉ်းစားနေတယ်…";
      const { project } = await api("/project", { body: { text } });
      $("projectNote").textContent = `“${project.plan?.title || project.title}” အစီအစဉ် ရပြီ။ အဆင့်တစ်ခုချင်း ခွင့်ပြုပေးပါ။`;
      await loadGoal();
    } catch (error) {
      $("projectNote").textContent = why(error);
    }
  });
};

// --- backup & restore: seal everything with the owner's own secret key -------------------

function downloadText(name, text, type = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = el("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

$("backupForm").onsubmit = (event) => {
  event.preventDefault();
  const secret = $("backupKey").value;
  const note = $("backupMeta");
  if (secret.length < 8) return (note.textContent = "Secret key က စာလုံး ၈ လုံး အနည်းဆုံး ဖြစ်ရမယ်။"), $("backupKey").focus();
  if (secret !== $("backupKey2").value) return (note.textContent = "Secret key နှစ်ခု မတူဘူး။"), $("backupKey2").focus();
  busy($("backupGo"), "သိမ်းနေတယ်", async () => {
    try {
      note.textContent = "မှတ်ဉာဏ်အားလုံး စုနေတယ်…";
      const { bundle } = await api("/backup", { body: {} });
      note.textContent = "Secret key နဲ့ သော့ခတ်နေတယ်…";
      const envelope = await encryptBackup(secret, JSON.stringify(bundle));
      await api("/backup/store", { body: { envelope } });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
      downloadText(`jervis-backup-${stamp}.json`, JSON.stringify(envelope));
      $("backupKey").value = "";
      $("backupKey2").value = "";
      note.textContent = "Backup သိမ်းပြီးပြီ။ Server မှာရော ဖိုင်အဖြစ်ပါ ရှိတယ် — key နဲ့ ဘယ် Chrome ကမဆို ပြန်ယူလို့ရတယ်။";
      await loadGoal();
    } catch (error) {
      note.textContent = why(error);
    }
  });
};

let restoreArmed = null;
async function restoreFrom(envelope, secret) {
  const text = await decryptBackup(secret, envelope); // wrong key throws here, on this device
  const { counts } = await api("/backup/import", { body: { bundle: JSON.parse(text) } });
  const total = Object.values(counts || {}).reduce((a, n) => a + n, 0);
  return total;
}

$("restoreGo").onclick = () => {
  const button = $("restoreGo");
  const note = $("restoreNote");
  if (!restoreArmed) {
    if ($("restoreKey").value.length < 8) return (note.textContent = "Secret key ရိုက်ထည့်ပါ။"), $("restoreKey").focus();
    button.textContent = "သေချာလား — လက်ရှိ ဒေတာတွေ အစားထိုးမယ်၊ ထပ်နှိပ်ပါ";
    restoreArmed = setTimeout(() => {
      restoreArmed = null;
      button.textContent = "Key နဲ့ ပြန်ယူမယ်";
    }, 5_000);
    return;
  }
  clearTimeout(restoreArmed);
  restoreArmed = null;
  busy(button, "ပြန်ယူနေတယ်", async () => {
    const secret = $("restoreKey").value;
    try {
      note.textContent = "သိမ်းထားတဲ့ backup ကို ယူနေတယ်…";
      const { envelope } = await api("/backup/latest", { body: {} });
      note.textContent = "Key နဲ့ ဖွင့်နေတယ်…";
      const total = await restoreFrom(envelope, secret);
      $("restoreKey").value = "";
      note.textContent = `ပြန်ရပြီ — မှတ်တမ်း ${total} ခု ပြန်ရေးပြီးပြီ။ စာမျက်နှာကို ပြန်ဖွင့်ကြည့်ပါ။`;
      await Promise.all([loadSkills(), loadGoal()]);
    } catch (error) {
      note.textContent =
        error.code === "no_backup"
          ? "Server မှာ backup မသိမ်းရသေးဘူး။ Backup ဖိုင်ကနေ ပြန်ယူပါ။"
          : error.name === "OperationError"
            ? "Secret key မမှန်ဘူး — backup ကို ဖွင့်လို့ မရဘူး။ တစ်ခုမှ မပြောင်းလဲသေးဘူး။"
            : error instanceof SyntaxError || /JERVIS backup/.test(error.message || "")
              ? "Backup ဖိုင် မမှန်ဘူး။"
              : why(error);
    }
  }).finally(() => setTimeout(() => (button.textContent = "Key နဲ့ ပြန်ယူမယ်"), 0));
};

$("restoreFile").onchange = async () => {
  const file = $("restoreFile").files?.[0];
  const note = $("restoreNote");
  if (!file) return;
  const secret = $("restoreKey").value;
  if (secret.length < 8) {
    note.textContent = "အရင် Secret key ရိုက်ထည့်ပါ။";
    return $("restoreKey").focus();
  }
  try {
    note.textContent = "Backup ဖိုင်ကို ဖွင့်နေတယ်…";
    const envelope = JSON.parse(await file.text());
    const total = await restoreFrom(envelope, secret);
    $("restoreKey").value = "";
    note.textContent = `ဖိုင်ကနေ ပြန်ရပြီ — မှတ်တမ်း ${total} ခု ပြန်ရေးပြီးပြီ။`;
    await Promise.all([loadSkills(), loadGoal()]);
  } catch (error) {
    note.textContent =
      error.name === "OperationError"
        ? "Secret key မမှန်ဘူး — backup ကို ဖွင့်လို့ မရဘူး။ တစ်ခုမှ မပြောင်းလဲသေးဘူး။"
        : "Backup ဖိုင် မမှန်ဘူး။";
  }
  $("restoreFile").value = "";
};

async function loadGoal() {
  const { goal, wants, apps, projects = [], backup = null } = await api("/goal", { method: "GET" });
  if ($("backupMeta")) $("backupMeta").textContent = backup ? `နောက်ဆုံး backup: ${backup.createdAt.replace("T", " ").slice(0, 16)} UTC — secret key နဲ့ ဘယ် Chrome ကမဆို ပြန်ယူလို့ရတယ်။` : "Backup မသိမ်းရသေးဘူး — အပေါ်မှာ secret key သတ်မှတ်ပြီး သိမ်းပါ။";
  if (document.activeElement !== $("goalText")) $("goalText").value = goal;
  $("wants").replaceChildren(...(wants.length ? wants.map(wantCard) : [el("p", { className: "note", textContent: "မရှိသေးဘူး။" })]));
  $("projects")?.replaceChildren(...(projects.length ? projects.map(projectCard) : [el("p", { className: "note", textContent: "စီမံကိန်းကြီး မရှိသေးဘူး။ “AI brain တစ်ခု ဆောက်မယ်” လို့ ရိုက်ကြည့်ပါ။" })]));
  $("apps").replaceChildren(...(apps.length ? apps.map((app) => el(
    "article",
    { className: "item" },
    el("h3", { textContent: app.title }),
    el("p", { className: "state", textContent: app.wish.split("\n")[0] }),
    el("div", { className: "row" }, Object.assign(openApp(app), { className: "main" }), deleteButton(async () => {
      await api("/app", { method: "DELETE", body: { id: app.id } });
      await loadGoal();
    }))
  )) : [el("p", { className: "note", textContent: "မရှိသေးဘူး။ အဖော်ကို “ဂိမ်းလေး လုပ်ပေး” လို့ ခိုင်းကြည့်ပါ။" })]));
}

// --- the engine scan ---------------------------------------------------------------------

const ENGINE_LABEL = { brain: "ဦးနှောက်", ears: "နား (အသံဖမ်း)", mouth: "အသံ (Athena)", veins: "သွေးကြော (သိုလှောင်ခန်း)", hands: "လက်တွေ (engine)", goal: "ပန်းတိုင်", learn: "လေ့လာမှု" };
const SCAN_STATE = { pass: "ကောင်းတယ်", warn: "သတိထားရန်", fail: "ပြင်ရန် လိုတယ်" };

function showScan(report) {
  $("scans").replaceChildren(...(report.checks.length ? report.checks.map((c) => el(
    "article",
    { className: "item" },
    el("h3", { textContent: `${ENGINE_LABEL[c.engine] || c.engine}: ${SCAN_STATE[c.state] || c.state}` }),
    el("p", { className: `state${c.state === "pass" ? " on" : ""}`, textContent: c.detail }),
    c.fix ? el("p", { className: "note", textContent: c.fix }) : ""
  )) : [el("p", { className: "note", textContent: "စစ်စရာ မရှိသေးဘူး။" })]));
  $("scanNote").textContent = report.headline;
  $("scanFixGo").hidden = !report.checks.some((c) => c.state !== "pass");
}

$("scanGo").onclick = () => busy($("scanGo"), "စစ်နေတယ်", async () => {
  try {
    showScan((await api("/scan", { method: "GET" })).report);
  } catch (error) {
    $("scanNote").textContent = why(error);
  }
});

$("scanFixGo").onclick = () => busy($("scanFixGo"), "ပြင်နေတယ်", async () => {
  try {
    const { applied, skipped, note, report } = await api("/scan/fix", { body: {} });
    showScan(report);
    $("scanNote").textContent = `${note}${applied.length ? ` ပြင်ခဲ့တာတွေ: ${applied.map((a) => a.action).join("၊ ")}` : ""}${skipped.length ? ` မလုပ်နိုင်ခဲ့တာ: ${skipped.map((s) => s.name).join("၊ ")}` : ""}`;
  } catch (error) {
    $("scanNote").textContent = why(error);
  }
});

$("goalForm").onsubmit = async (event) => {
  event.preventDefault();
  try {
    $("goalText").value = (await api("/goal", { body: { goal: $("goalText").value } })).goal;
    $("goalNote").textContent = "သိမ်းပြီးပြီ။ အဖော်က အခုကစပြီး ဒါကို လိုက်နာမယ်။";
  } catch (error) {
    $("goalNote").textContent = why(error);
  }
};

// --- the research room ------------------------------------------------------------------

function reportCard(r, open) {
  const { unsupported, cited, empty } = r.notes;
  const cautions = [
    !cited.length && "သတိ: ဒီစာမှာ ရင်းမြစ် ညွှန်းမထားဘူး။ အတည်မယူသေးပါနဲ့။",
    unsupported.length && `သတိ: ရင်းမြစ်ထဲ မတွေ့တဲ့ ဂဏန်းတွေ ပါတယ် (${unsupported.join("၊ ")})။ ကိုယ်တိုင် စစ်ပါ။`,
    empty.length && `${empty.join("၊ ")} မှာ ဘာမှ မရခဲ့ဘူး။`,
  ].filter(Boolean);
  return el(
    "article",
    { className: "item" },
    el("h3", { textContent: r.question }),
    el("p", { className: "state", textContent: `${new Date(r.created_at).toLocaleDateString("my-MM", { dateStyle: "medium" })}၊ ရှာတဲ့စကားလုံး: ${r.keywords}` }),
    el(
      "details",
      { open },
      el("summary", { textContent: "ဖတ်မယ်" }),
      el("p", { className: "report", textContent: r.report }),
      ...cautions.map((text) => el("p", { className: "note", textContent: text })),
      el("ol", { className: "sources" }, ...r.sources.map((s) =>
        el("li", {}, el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", textContent: s.title }), ` (${s.from}${s.year ? `၊ ${s.year}` : ""}${s.title_only ? "၊ ခေါင်းစဉ်ပဲ ဖတ်ရတယ်" : ""})`)))
    ),
    el("div", { className: "row" }, deleteButton(async () => {
      await api("/reports", { method: "DELETE", body: { id: r.id } });
      await loadReports();
    }))
  );
}

async function loadReports(openId) {
  const { reports } = await api("/reports", { method: "GET" });
  storeroom.keepWork(reports.map((r) => ({
    origin: `report:${r.id}`, title: r.question, shelf: "study", at: r.created_at,
    text: `${r.question}\n\n${r.report}\n\n${r.sources.map((s, i) => `[${i + 1}] ${s.title} ${s.url}`).join("\n")}`,
  })));
  $("reports").replaceChildren(
    ...(reports.length ? reports.map((r) => reportCard(r, r.id === openId)) : [el("p", { className: "note", textContent: "မရှိသေးဘူး။ အပေါ်မှာ မေးခွန်းတစ်ခု မေးကြည့်ပါ။" })])
  );
}

$("studyForm").onsubmit = async (event) => {
  event.preventDefault();
  const question = $("question").value.trim();
  if (question.length < 4) return $("question").focus();
  $("studyNote").textContent = "ရင်းမြစ်တွေ ရှာပြီး ဖတ်နေတယ်။ တစ်မိနစ်လောက် ကြာနိုင်တယ်။";
  await busy($("studyGo"), "ရှာနေတယ်", async () => {
    try {
      const { report } = await api("/research", { body: { question } });
      $("studyNote").textContent = `ရင်းမြစ် ${report.sources.length} ခုနဲ့ ရေးပြီးပြီ။`;
      $("question").value = "";
      await loadReports(report.id);
    } catch (error) {
      $("studyNote").textContent = why(error);
    }
  });
};

// --- the learning room --------------------------------------------------------------------

const LESSON = { done: "✓", waiting: "·", skipped: "✕" };
const COURSE = { active: "နေ့တိုင်း ဆက်လေ့လာနေတယ်", paused: "ရပ်ထားတယ်", finished: "လေ့လာစရာ ကုန်ပြီ" };
const sourceLinks = (sources) => el("ol", { className: "sources" }, ...sources.map((s) =>
  el("li", {}, el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", textContent: s.title }), ` (${s.from})`)));

/** One learned lesson: its notes are fetched when it is opened. */
function lessonItem(lesson) {
  if (lesson.state !== "done") return el("p", { className: "note", textContent: `${LESSON[lesson.state]} ${lesson.title}${lesson.state === "skipped" ? " (ရင်းမြစ်ကောင်း မတွေ့ဘူး)" : ""}` });
  const box = el("details", {}, el("summary", { textContent: `✓ ${lesson.title}` }), el("p", { textContent: lesson.gist }));
  box.ontoggle = async () => {
    if (!box.open || box.dataset.read) return;
    box.dataset.read = "1";
    try {
      const { lesson: full } = await api("/learn/lesson", { body: { id: lesson.id } });
      box.lastChild.replaceWith(
        el("p", { className: "report", textContent: full.report }),
        full.unsupported.length ? el("p", { className: "note", textContent: `သတိ: ရင်းမြစ်ထဲ မတွေ့တဲ့ ဂဏန်းတွေ ပါတယ် (${full.unsupported.join("၊ ")})။ ကိုယ်တိုင် စစ်ပါ။` }) : "",
        sourceLinks(full.sources)
      );
    } catch (error) {
      delete box.dataset.read;
      box.lastChild.textContent = why(error);
    }
  };
  return box;
}

function courseCard(course, open) {
  const note = el("p", { className: "state" });
  const button = (label, act) => {
    const b = el("button", { type: "button", className: "quiet", textContent: label });
    b.onclick = () => busy(b, "ခဏစောင့်ပါ", act).catch((error) => { note.textContent = why(error); });
    return b;
  };
  return el(
    "article",
    { className: "item" },
    el("h3", { textContent: course.topic }),
    el("p", { className: `state${course.state === "active" ? " on" : ""}`, textContent: `သင်ခန်းစာ ${course.total} ခုမှာ ${course.done} ခု ပြီးပြီ၊ ${COURSE[course.state]}` }),
    el("details", { open }, el("summary", { textContent: "သင်ခန်းစာများ" }), ...course.lessons.map(lessonItem)),
    el("div", { className: "row" },
      ...(course.state === "active" ? [button("အခု တစ်ခု လေ့လာမယ်", async () => {
        const { lesson } = await api("/learn/next", { body: { course: course.id } });
        await loadCourses(course.id);
        $("learnNote").textContent = lesson?.state === "done" ? `“${lesson.title}” ကို လေ့လာပြီးပြီ။` : "ဒီတစ်ခါ မှတ်စု မရလိုက်ဘူး။ နောက်မှ ဆက်ကြိုးစားမယ်။";
      })] : []),
      button(course.state === "active" ? "ရပ်ထားမယ်" : "ဆက်လေ့လာခိုင်းမယ်", async () => {
        await api("/learn/state", { body: { id: course.id, active: course.state !== "active" } });
        await loadCourses(course.id);
      }),
      deleteButton(async () => {
        await api("/learn", { method: "DELETE", body: { id: course.id } });
        await loadCourses();
      })),
    note
  );
}

async function loadCourses(openId) {
  const { courses, week, work: shifts } = await api("/learn", { method: "GET" });
  $("alive").textContent = `သူ့ဘာသာ လေ့လာတဲ့ အလုပ်: ${workLine(shifts)}။`;
  $("week").textContent = `ဒီ ၇ ရက်အတွင်း: သင်ခန်းစာ ${week.lessons} ခု လေ့လာပြီး၊ စွမ်းရည်အသစ် ${week.skills.length} ခု ဖွင့်ထားတယ်။`;
  $("courses").replaceChildren(
    ...(courses.length ? courses.map((c) => courseCard(c, c.id === openId)) : [el("p", { className: "note", textContent: "မရှိသေးဘူး။ အပေါ်မှာ ဘာသာရပ်တစ်ခု ပေးကြည့်ပါ။" })])
  );
}

$("learnForm").onsubmit = async (event) => {
  event.preventDefault();
  const topic = $("topic").value.trim();
  if (topic.length < 2) return $("topic").focus();
  $("learnNote").textContent = "သင်ခန်းစာတွေ စီစဉ်ပြီး ပထမဆုံးတစ်ခုကို လေ့လာနေတယ်။ တစ်မိနစ်လောက် ကြာနိုင်တယ်။";
  await busy($("learnGo"), "လေ့လာနေတယ်", async () => {
    try {
      const { course } = await api("/learn", { body: { topic } });
      $("topic").value = "";
      await loadCourses(course.id);
      await api("/learn/next", { body: { course: course.id } });
      $("learnNote").textContent = "စပြီးပြီ။ ကျန်တာကို နေ့တိုင်း သူ့ဘာသာ ဆက်လေ့လာမယ်။";
      await loadCourses(course.id);
    } catch (error) {
      $("learnNote").textContent = why(error);
    }
  });
};

document.body.dataset.part = dayPart(new Date().getHours());
openDoor();
