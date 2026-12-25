/**
 * Work the companion does while the talk goes on: research, the first lessons of a
 * subject, building a skill or an app, putting a note away. One thing at a time, written down on this device, so a closed page or a lost
 * line only pauses it. The real work is the lab's own (public/lab): this places the order,
 * waits, and says what came of it. Nothing here claims a result it did not receive.
 *
 * A job: { id, kind, text, state, note, result, sources, skill, app, course }
 *   locked   needs the Main password     working  going on now
 *   waiting  queued                      offer    a tested skill, waiting for the owner's yes
 *   done / failed                        `note` says how, in words to show and speak; `why` a failure
 */
const KEPT = "companion-work";
const REFUSED = "companion-work-refused";
const KEEP = 8;
const LEARN_NOW = 3; // lessons while they wait; the rest go on by themselves every day
const LIVE = new Set(["locked", "waiting", "working", "offer"]);

export const WHY = {
  daily_budget_exhausted: "ဒီနေ့အတွက် AI သုံးခွင့် ကုန်သွားလို့ပါ။ မနက် ၆ နာရီခွဲမှာ ပြန်ရမယ်။",
  ai_rate_limited: "AI သုံးခွင့် ကုန်သွားတာ ဒါမှမဟုတ် အလုပ်များနေတာ ဖြစ်နိုင်တယ်။ ခဏနေ ထပ်ခိုင်းပါ။",
  ai_timeout: "AI အဖြေ ကြာလွန်းလို့ ရပ်လိုက်ရတယ်။",
  rate_limited: "နည်းနည်း မြန်သွားလို့ပါ။ တစ်မိနစ်နေရင် ထပ်ခိုင်းပါ။",
  no_sources: "ဒီအကြောင်း ရင်းမြစ် ရှာမတွေ့ဘူး။ တခြား စကားလုံးနဲ့ ခိုင်းကြည့်ပါ။",
  bad_draft: "AI ပြန်ပေးတဲ့ အဖြေ မပြည့်စုံလို့ပါ။",
  bad_request: "ခိုင်းတာ တိုလွန်းလို့ နားမလည်လိုက်ဘူး။ နည်းနည်း ပိုပြောပေးပါ။",
  too_many_courses: "ဘာသာရပ် ၆ ခု လေ့လာနေပြီးသားပါ။ ဓာတ်ခွဲခန်းရဲ့ သင်ယူခန်းမှာ တစ်ခု အရင်ရပ်ပါ။",
  no_lesson: "ဖတ်စရာ ရင်းမြစ်ကောင်း မတွေ့သေးလို့ပါ။ စီစဉ်ထားတာ ရှိနေလို့ နောက်နေ့တွေမှာ ဆက်ကြိုးစားမယ်။",
  busy: "ဒါကို တခြားနေရာမှာ ဆောက်နေတုန်းပဲ။ ခဏနေ ထပ်ခိုင်းပါ။",
  too_many: "စွမ်းရည် ၂၄ ခု ဖွင့်ထားပြီးပြီ။ ဓာတ်ခွဲခန်းမှာ တစ်ခု အရင်ပိတ်ပါ။",
  offline: "အင်တာနက် မရလို့ပါ။",
  other: "အကြောင်းရင်း အတိအကျ မသိရဘူး။",
};
const why = (error) => WHY[error?.code] || WHY.other;
// A whole project ("AI brain တစ်ခု ဆောက်မယ်") is not one skill: it goes to the
// lab's project builder, which plans it milestone by milestone (src/lab/project.js).
const PROJECT = /(brain|chatbot|backend|server|ဦးနှောက်|ချက်ဘော့|ဉာဏ်တု)/iu;
const ONCE_MORE = new Set(["offline", "ai_timeout", "bad_draft", "ai_network_error", "ai_upstream_error", "ai_empty_response", "ai_all_providers_failed"]);

/** The first part of a report, without its source marks: short enough to say aloud. */
export function shortAnswer(report) {
  const m = /အဖြေတို\s*[:：]\s*([^]*?)(?=\n\s*(?:တွေ့ရှိချက်|မသေချာတာ)\s*[:：]|$)/u.exec(report);
  return (m ? m[1] : report).replace(/\s*\[\d+\]/g, "").replace(/\s+/g, " ").trim().slice(0, 500);
}

/**
 * @param {{api: Function, unlocked: () => boolean, storage: Storage, repair: Function, putNote: Function, runAgent?: Function,
 *          tryOut: Function,
 *          onChange: Function, onNews: (text: string, job: object) => void, wait?: Function}} tools
 *   `tryOut(app, {signal, onStep})` opens an app and repairs it until it works (public/lab/app-check.js).
 *   `repair(id, {signal, onStep})` tests and repairs until the skill passes (public/lab/repair.js).
 */
export function createWork({ api, unlocked, storage, repair, tryOut, putNote, runAgent, onChange, onNews, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let jobs = [];
  try {
    const kept = JSON.parse(storage.getItem(KEPT));
    if (Array.isArray(kept)) jobs = kept.map((j) => (["working", "waiting"].includes(j.state) ? { ...j, state: unlocked() ? "waiting" : "locked", note: "" } : j));
  } catch { /* nothing kept */ }
  let nextId = Math.max(0, ...jobs.map((j) => j.id)) + 1;
  let running = null;

  function changed() {
    // Finished ones fall off first; nothing unfinished is ever dropped.
    while (jobs.length > KEEP) {
      const old = jobs.findIndex((j) => !LIVE.has(j.state));
      if (old < 0) break;
      jobs.splice(old, 1);
    }
    try { storage.setItem(KEPT, JSON.stringify(jobs)); } catch { /* private mode: it still runs */ }
    onChange(jobs);
  }
  const set = (job, change) => (Object.assign(job, change), changed());
  const news = (job, note, change) => {
    if (!jobs.includes(job)) return; // stopped and taken away meanwhile
    set(job, { ...change, note, at: Date.now() });
    onNews(note, job);
  };

  async function research(job) {
    const { report } = await patiently(job, () => api("/research", { body: { question: job.text } }));
    const doubts = [
      !report.notes.cited.length && "ဒါပေမဲ့ ရင်းမြစ် မညွှန်းထားလို့ အတည် မယူသေးနဲ့။",
      report.notes.unsupported.length && "ဂဏန်း တချို့ကို ရင်းမြစ်ထဲ မတွေ့လို့ ပြန်စစ်ပါ။",
    ].filter(Boolean);
    news(job, [`“${job.text}” အကြောင်း ရှာပြီးပြီ။`, shortAnswer(report.report), ...doubts].join(" "), {
      state: "done", result: report.report, sources: report.sources.map(({ title, url, from, year }) => ({ title, url, from, year })),
    });
  }

  /** Plans the subject on the server, studies the first lessons now, and says how far it got. */
  async function learn(job, signal) {
    if (!job.course) {
      set(job, { note: "သင်ခန်းစာတွေ စီစဉ်နေတယ်" });
      const { course } = await patiently(job, () => api("/learn", { body: { topic: job.text } }));
      set(job, { course: course.id });
    }
    const learned = [];
    let course = null;
    for (let n = 1; n <= LEARN_NOW && !signal.aborted; n += 1) {
      set(job, { note: `သင်ခန်းစာ ${LEARN_NOW} ခုမှာ ${n} ခုမြောက်ကို လေ့လာနေတယ်` });
      try {
        const step = await patiently(job, () => api("/learn/next", { body: { course: job.course } }));
        course = step.course || course;
        if (!step.lesson) break;
        if (step.lesson.state === "done") learned.push(step.lesson.title);
      } catch (error) {
        if (!learned.length) throw error;
        break; // what was learned stays learned; the daily shifts go on from there
      }
    }
    if (signal.aborted) return;
    const finished = course?.state === "finished";
    if (!learned.length && !finished) throw Object.assign(new Error("nothing learned"), { code: "no_lesson" });
    const { done, total, lessons } = course;
    const next = lessons.filter((l) => l.state === "waiting");
    news(job, [
      learned.length ? `“${job.text}” အကြောင်း ${learned.join("၊ ")} ကို လေ့လာပြီးပြီ။` : `“${job.text}” အတွက် လေ့လာစရာ အသစ် မကျန်တော့ဘူး။`,
      `သင်ခန်းစာ ${total} ခုမှာ ${done} ခု ပြီးပြီ။`,
      finished ? "" : "ကျန်တာကို နေ့တိုင်း ငါ့ဘာသာ ဆက်လေ့လာမယ်။",
      "ဒီအကြောင်း မေးကြည့်လို့ ရပြီ။",
    ].filter(Boolean).join(" "), {
      state: "done", sources: [], more: !finished,
      result: [
        ...lessons.filter((l) => l.state === "done").map((l) => `✓ ${l.title}\n${l.gist}`),
        next.length && `ရှေ့ဆက် လေ့လာမှာ:\n${next.map((l) => `· ${l.title}`).join("\n")}`,
      ].filter(Boolean).join("\n\n"),
    });
  }

  /** Works out what kind of thing it is, finds open source for it, builds it and tries it out. */
  async function build(job, signal) {
    if (!job.skill && !job.app) {
      set(job, { note: "လိုတာတွေ ရှာပြီး ဆောက်နေတယ်" });
      if (PROJECT.test(job.text)) {
        const { project } = await patiently(job, () => api("/project", { body: { text: job.text } }));
        if (signal.aborted) return;
        const plan = project.plan || {};
        return news(
          job,
          `“${plan.title || project.title}” စီမံကိန်း အစီအစဉ် ချပြီးပြီ။ ရည်မှန်း: ${plan.goal || job.text} မေးခွန်းများ: ${(plan.questions || []).join(" ")} stack: ${(plan.stack || []).join(" ")} ဓာတ်ခွဲခန်းမှာ milestone တစ်ခုချင်း ခွင့်ပြုပေး၊ ပြီးရင် handoff pack ကို VS Code မှာ ဖွင့်ပြီး ဆက်လုပ်မယ်။`,
          { state: "done", project }
        );
      }
      const { want, skill, app } = await patiently(job, () => api("/want", { body: { text: job.text } }));
      if (signal.aborted) return;
      if (want.state === "learn") return set(job, { kind: "learn" }), learn(job, signal);
      if (!skill && !app) return news(job, want.note || "ဒါကို လုပ်လို့ မရသေးဘူး။", { state: "done" });
      set(job, { skill, app });
    }
    if (job.app) {
      const { app, wide } = await tryOut(job.app, { signal, onStep: (note) => set(job, { note }) });
      if (signal.aborted) return;
      return news(job, `“${app.title}” ဆောက်ပြီးပြီ၊ ဖွင့်ကြည့်ပြီး စမ်းထားတယ်။${wide ? " ဖုန်းမျက်နှာပြင်ထက် နည်းနည်း ကျယ်နေသေးတယ်။" : ""} အောက်က “ဖွင့်မယ်” ကို နှိပ်လိုက်။`, { state: "done", app });
    }
    const { id, name, wish } = job.skill;
    if (signal.aborted) return;
    await repair(id, { signal, onStep: (note) => set(job, { note }) });
    if (signal.aborted) return;
    // A repair replaces the skill by a new version with the same name and wish.
    const { skills } = await api("/skills", { method: "GET" });
    const good = skills.filter((s) => s.name === name && s.wish === wish && s.passed).sort((a, b) => b.id - a.id)[0];
    if (!good) throw Object.assign(new Error("gone"), { code: "other" });
    const changedTests = good.tests_changed ? " စမ်းသပ်ချက်တွေကိုပါ ပြင်ခဲ့လို့ အဖြေတွေကို တစ်ခါ စစ်ကြည့်ပါ။" : "";
    const from = good.libs?.length ? ` open source “${good.libs.map((l) => l.name).join("”၊ “")}” ကို ယူသုံးထားတယ်။` : "";
    const why = job.wanted ? "အရင်က မလုပ်နိုင်ခဲ့တဲ့ " : job.own ? "ငါ့ဘာသာ စဉ်းစားပြီး " : "";
    news(job, `${why}“${good.title}” စွမ်းရည် ဆောက်ပြီးပြီ။${from} စမ်းသပ်ချက် ${good.tests.length} ခုလုံး အောင်တယ်။${changedTests} ဖွင့်လိုက်ရမလား။`, {
      state: "offer", skill: { id: good.id, name, wish, title: good.title, example: good.tests[0]?.input || "" },
    });
  }

  /** A small task done by the agent loop itself: it may search, open pages and
   * use its tools, then answers. The page only hands over the words and reports
   * the steps it really took — nothing is claimed that the route did not return. */
  async function agent(job, signal) {
    if (typeof runAgent !== "function") throw Object.assign(new Error("no agent"), { code: "other" });
    set(job, { note: "web ဖွင့်ပြီး လုပ်နေတယ်" });
    const out = await patiently(job, () => runAgent(job.text, { signal }));
    if (signal.aborted) return;
    const answer = String(out?.answer || "").trim();
    if (!answer) throw Object.assign(new Error("no answer"), { code: out?.failed ? "ai_upstream_error" : "other" });
    const steps = (Array.isArray(out.steps) ? out.steps : [])
      .map((st) => `${st.tool}: ${String(st.result || "").slice(0, 300)}`)
      .join("\n");
    news(job, [`“${job.text}” လုပ်ပြီးပြီ။`, answer].join(" "), {
      state: "done",
      result: [answer, steps && `လုပ်ခဲ့တာတွေ:\n${steps}`].filter(Boolean).join("\n\n"),
    });
  }

  /** One more try for what may come right by itself; not for what cannot. */
  async function patiently(job, call) {
    try {
      return await call();
    } catch (error) {
      if (!ONCE_MORE.has(error.code) || job.state !== "working") throw error;
      set(job, { note: "မရသေးလို့ နောက်တစ်ခါ ထပ်လုပ်နေတယ်။" });
      await wait(5_000);
      return call();
    }
  }

  async function run() {
    if (running) return;
    for (let job; (job = jobs.find((j) => j.state === "waiting")); ) {
      if (!unlocked()) {
        set(job, { state: "locked" });
        continue;
      }
      const control = new AbortController();
      running = { job, control };
      set(job, { state: "working", note: "" });
      try {
        await { research, learn, build, agent }[job.kind](job, control.signal);
      } catch (error) {
        if (error.code === "signed_out") set(job, { state: "locked", note: "" });
        else if (!control.signal.aborted) news(job, `“${job.text}” ကို မလုပ်နိုင်လိုက်ဘူး။ ${why(error)}`, { state: "failed", why: why(error) });
      }
      running = null;
    }
  }

  const refused = () => {
    try { return JSON.parse(storage.getItem(REFUSED)) || []; } catch { return []; }
  };

  return {
    get jobs() {
      return jobs;
    },
    get offer() {
      return jobs.findLast((j) => j.state === "offer") || null;
    },
    /** @returns {Promise<string>} what to say right now */
    async add(kind, text) {
      const said = text.replace(/\s+/g, " ").trim().slice(0, 500);
      if (kind === "store") {
        try {
          const { isNew } = await putNote(text);
          return isNew ? "သိုလှောင်ခန်းထဲ သိမ်းပြီးပြီ။" : "ဒါ သိုလှောင်ခန်းထဲမှာ ရှိပြီးသားပါ။";
        } catch {
          return "မသိမ်းနိုင်လိုက်ဘူး။ browser က ဒီဖုန်းထဲ သိမ်းခွင့် မပေးဘူး။";
        }
      }
      const same = jobs.find((j) => j.kind === kind && j.text === said && LIVE.has(j.state));
      if (same) return same.state === "locked" ? "" : "ဒါကို လုပ်နေတုန်းပဲ။ ပြီးရင် ပြောမယ်။";
      const busy = Boolean(running);
      jobs.push({ id: nextId++, kind, text: said, state: unlocked() ? "waiting" : "locked", note: "" });
      changed();
      if (!unlocked()) return "";
      run();
      const start = {
        research: `“${said}” အကြောင်း ရင်းမြစ်တွေ ရှာနေပြီ။`,
        learn: `“${said}” ကို သင်ခန်းစာတွေ ခွဲပြီး စလေ့လာနေပြီ။`,
        build: "လိုတဲ့ open source တွေ ရှာပြီး ဆောက်နေပြီ။",
        agent: `“${said}” အတွက် web ဖွင့်ပြီး လုပ်နေပြီ။`,
      }[kind];
      return busy ? "ရတယ်၊ အခုဟာ ပြီးရင် ဒါကို ဆက်လုပ်မယ်။" : `${start} တစ်မိနစ် နှစ်မိနစ်လောက် ကြာမယ်။ ပြီးရင် ပြောမယ်၊ စကား ဆက်ပြောလို့ရတယ်။`;
    },
    /** The next few lessons of a subject right now, instead of tomorrow. */
    more(job) {
      set(job, { state: unlocked() ? "waiting" : "locked", note: "" });
      run();
    },
    /** A skill it wrote by itself overnight: this device tests it, then the owner is asked. */
    adopt({ app, wanted, ...skill }) {
      const mark = app?.slug || skill.id;
      if (refused().includes(mark) || jobs.some((j) => (app ? j.app?.slug === mark : j.skill && (j.skill.id === mark || (j.skill.name === skill.name && j.skill.wish === skill.wish))))) return;
      jobs.push({ id: nextId++, kind: "build", text: skill.title, ...(app ? { app } : { skill }), own: true, wanted, state: "waiting", note: "" });
      changed();
      run();
    },
    /** The password was given, or the page was opened with the lab already open. */
    resume() {
      if (!unlocked()) return;
      for (const job of jobs) if (job.state === "locked") job.state = "waiting";
      changed();
      run();
    },
    /** The owner's yes. Only this switches a new skill on. */
    async open(job) {
      try {
        await api("/skills", { body: { id: job.skill.id, active: true } });
      } catch (error) {
        if (error.code === "signed_out") return "";
        return `ဖွင့်လို့ မရသေးဘူး။ ${why(error)}`;
      }
      set(job, { state: "done", note: `“${job.skill.title}” ကို ဖွင့်ထားတယ်။ “${job.skill.example}” လို့ ပြောကြည့်ပါ။` });
      return `ဖွင့်ပြီးပြီ။ “${job.skill.example}” လို့ ပြောကြည့်ပါ။`;
    },
    /** Kept in the lab, switched off. */
    decline: (job) => set(job, { state: "done", note: `“${job.skill.title}” ကို မဖွင့်ဘဲ ဓာတ်ခွဲခန်းမှာ ထားထားတယ်။` }),
    /** Stops it if it is going on, and takes it off the list. */
    drop(job) {
      if (running?.job === job) running.control.abort();
      if (job.own) try { storage.setItem(REFUSED, JSON.stringify([...refused(), job.app?.slug || job.skill.id].slice(-50))); } catch { /* asked again next time */ }
      jobs = jobs.filter((j) => j !== job);
      changed();
    },
  };
}
