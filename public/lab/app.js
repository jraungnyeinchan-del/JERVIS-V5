import { dayPart } from "../companion/persona.js";
import { runSkill, testSkill } from "../companion/skill-runner.js";
import { newSalt, stretch } from "./key.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const MIN_PASSWORD = 8;
const MAX_ROUNDS = 4; // one draft and up to three repairs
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
  not_passed: "စမ်းသပ်မှု မအောင်သေးလို့ ဖွင့်လို့ မရဘူး။",
  ai_rate_limited: "AI သုံးခွင့် ကုန်သွားတာ ဒါမှမဟုတ် အလုပ်များနေတာ ဖြစ်နိုင်တယ်။ နောက်မှ ထပ်နှိပ်ပါ။",
  ai_timeout: "AI အဖြေ ကြာလွန်းလို့ ရပ်လိုက်တယ်။ ထပ်နှိပ်ကြည့်ပါ။",
  offline: "အင်တာနက် မရဘူး။ လိုင်းကောင်းမှ ထပ်နှိပ်ပါ။",
  other: "မအောင်မြင်လိုက်ဘူး။ ထပ်နှိပ်ကြည့်ပါ။",
};
const why = (error) => TROUBLE[error.code] || TROUBLE.other;

// Kept for this tab only, so closing it locks the lab again.
let session = sessionStorage.getItem("lab") || "";
let salt = null;

function keep(token) {
  session = token;
  if (token) sessionStorage.setItem("lab", token);
  else sessionStorage.removeItem("lab");
}

async function api(path, { method = "POST", body = {} } = {}) {
  let res;
  let data;
  try {
    res = await fetch(`/api/lab${path}`, {
      method,
      headers: { "content-type": "application/json", ...(session && { "x-lab-session": session }) },
      ...(method !== "GET" && { body: JSON.stringify(body) }),
    });
    data = await res.json();
  } catch {
    throw Object.assign(new Error("offline"), { code: "offline" });
  }
  if (res.ok) return data;
  if (data.code === "signed_out") {
    keep("");
    openDoor();
  }
  throw Object.assign(new Error(data.error), { code: data.code, details: data.details });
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
function deleteButton(remove) {
  const button = el("button", { type: "button", className: "quiet", textContent: "ဖျက်မယ်" });
  button.onclick = async () => {
    if (!button.dataset.sure) {
      button.dataset.sure = "1";
      button.textContent = "သေချာလား၊ ထပ်နှိပ်ပါ";
      setTimeout(() => {
        delete button.dataset.sure;
        button.textContent = "ဖျက်မယ်";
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

// --- the lab --------------------------------------------------------------------------

const step = (text) => $("steps").append(el("li", { textContent: text }));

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
  };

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
    const repair = el("button", { type: "button", className: "quiet", textContent: "ထပ်ပြင်ခိုင်းမယ်" });
    repair.onclick = () => construct(async () => skill);
    buttons.prepend(repair);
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
  // A version that was repaired steps aside, but stays reachable: switching it on is the undo.
  const replaced = new Set(skills.map((s) => s.replaces));
  const older = skills.filter((s) => replaced.has(s.id) && !s.active);
  const current = skills.filter((s) => !older.includes(s));
  $("skills").replaceChildren(
    ...(skills.length ? current.map((s) => skillCard(s)) : [el("p", { className: "note", textContent: "မရှိသေးဘူး။ အပေါ်မှာ ပထမဆုံး စွမ်းရည်ကို ဆောက်ခိုင်းပါ။" })]),
    ...(older.length ? [el("details", {}, el("summary", { textContent: `အရင်ဗားရှင်းများ (${older.length})` }), ...older.map((s) => skillCard(s)))] : [])
  );
}

/**
 * The self-building loop. The Worker writes, this phone runs the tests, and every
 * failure goes back as the reason for the next repair.
 */
async function construct(begin) {
  const buttons = [$("buildGo"), $("ideaGo")];
  if (buttons[0].disabled) return;
  for (const b of buttons) b.disabled = true;
  $("steps").replaceChildren();
  $("steps").scrollIntoView({ block: "center", behavior: "smooth" });
  try {
    let skill = await begin();
    for (let round = 1; ; round += 1) {
      step(`စမ်းနေတယ်: ${skill.title}`);
      const results = await testSkill(skill);
      const failures = results.filter((r) => !r.ok);
      await api("/skills", { body: { id: skill.id, passed: !failures.length } });
      if (!failures.length) {
        step(`စမ်းသပ်ချက် ${results.length} ခုလုံး အောင်တယ်။ အောက်မှာ ကိုယ်တိုင် စမ်းကြည့်ပြီး စိတ်ကြိုက်ဆိုရင် ဖွင့်ပေးပါ။`);
        break;
      }
      const f = failures[0];
      step(`${results.length} ခုမှာ ${failures.length} ခု မအောင်ဘူး။ “${f.input}” ကို ${f.error ? `“${f.error}” ဆိုပြီး ရပ်သွားတယ်` : `“${f.output}” လို့ ဖြေတယ်`}။`);
      if (round === MAX_ROUNDS) {
        step("သုံးခါ ပြင်ပြီး မအောင်သေးဘူး။ ခိုင်းတာကို ပိုရှင်းအောင် ရေးပြီး ပြန်ဆောက်ခိုင်းကြည့်ပါ။");
        break;
      }
      step(`အမှားကို ပြင်နေတယ် (${round}/${MAX_ROUNDS - 1})`);
      skill = (await draft("/fix", { id: skill.id, failures })).skill;
    }
  } catch (error) {
    step(why(error));
  } finally {
    for (const b of buttons) b.disabled = false;
    await loadSkills().catch(() => {});
  }
}

/** Models sometimes ignore the layout; one more try is cheaper than giving up. */
async function draft(path, body) {
  try {
    return await api(path, { body });
  } catch (error) {
    if (error.code !== "bad_draft") throw error;
    step("အဖြေ မပြည့်စုံလို့ ထပ်ရေးခိုင်းနေတယ်");
    return api(path, { body });
  }
}

$("buildForm").onsubmit = (event) => {
  event.preventDefault();
  const wish = $("wish").value.trim();
  if (wish.length < 4) return $("wish").focus();
  construct(async () => {
    step("ကုဒ်နဲ့ စမ်းသပ်ချက် ရေးနေတယ်");
    return (await draft("/build", { wish })).skill;
  });
};
$("ideaGo").onclick = () =>
  construct(async () => {
    step("ဘာဆောက်ရင် ကောင်းမလဲ စဉ်းစားနေတယ်");
    const { wish } = await api("/idea");
    $("wish").value = wish;
    step(`ရွေးလိုက်တာ: ${wish}`);
    return (await draft("/build", { wish })).skill;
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

document.body.dataset.part = dayPart(new Date().getHours());
openDoor();
