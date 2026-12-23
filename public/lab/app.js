import { workLine } from "./alive.js";
import { dayPart } from "../companion/persona.js";
import { runSkill, testSkill } from "../companion/skill-runner.js";
import { labApi, oneAtATime, session } from "./api.js";
import { newSalt, stretch } from "./key.js";
import { addJob, dropJob, insist, jobList, repairAll } from "./repair.js";
import { setUpStoreroom } from "./storeroom.js";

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
  too_many: "စွမ်းရည် ၁၂ ခု ဖွင့်ထားပြီးပြီ။ တစ်ခု အရင်ပိတ်ပါ။",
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

async function openDoor() {
  $("rooms").hidden = true;
  $("doorNote").textContent = "";
  let status;
  try {
    status = await api("", { method: "GET" });
  } catch (error) {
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
    : "ဝင်ဖို့ မင်း သတ်မှတ်ထားတဲ့ Main စကားဝှက် ရိုက်ပါ။";
  $("againRow").hidden = !fresh;
  $("again").required = fresh;
  $("pass").autocomplete = fresh ? "new-password" : "current-password";
  $("doorGo").textContent = fresh ? "သတ်မှတ်ပြီး ဝင်မယ်" : "ဝင်မယ်";
  $("door").hidden = false;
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
  loadSkills().catch(() => {});
  loadReports().catch(() => {});
  loadCourses().catch(() => {});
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
    const [result] = await runSkill(skill.code, [input.value]);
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
      if (begin) addJob(localStorage, { id: (await begin((call) => insist(call, { signal, onWait: (error, seconds) => say("wait", { error, seconds }) }))).id });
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
    await loadSkills().catch(() => {});
  }
}
$("stop").onclick = () => working?.abort();

function repair(job) {
  addJob(localStorage, job);
  $("steps").scrollIntoView({ block: "center", behavior: "smooth" });
  if (working) step("ဒါကိုလည်း အခုဟာပြီးရင် ပြင်မယ်။");
  else work();
}

const build = async (keepAsking, wish) => {
  step("ကုဒ်နဲ့ စမ်းသပ်ချက် ရေးနေတယ်");
  return (await keepAsking(() => api("/build", { body: { wish } }))).skill;
};
$("buildForm").onsubmit = (event) => {
  event.preventDefault();
  const wish = $("wish").value.trim();
  if (wish.length < 4) return $("wish").focus();
  work((keepAsking) => build(keepAsking, wish));
};
$("ideaGo").onclick = () =>
  work(async (keepAsking) => {
    step("ဘာဆောက်ရင် ကောင်းမလဲ စဉ်းစားနေတယ်");
    const { wish } = await keepAsking(() => api("/idea"));
    $("wish").value = wish;
    step(`ရွေးလိုက်တာ: ${wish}`);
    return build(keepAsking, wish);
  });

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
