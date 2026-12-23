/**
 * Work the companion does while the talk goes on: research, building a skill, putting a
 * note away. One thing at a time, written down on this device, so a closed page or a lost
 * line only pauses it. The real work is the lab's own (public/lab): this places the order,
 * waits, and says what came of it. Nothing here claims a result it did not receive.
 *
 * A job: { id, kind, text, state, note, result, sources, skill }
 *   locked   needs the Main password     working  going on now
 *   waiting  queued                      offer    a tested skill, waiting for the owner's yes
 *   done / failed                        `note` says how, in words to show and speak; `why` a failure
 */
const KEPT = "companion-work";
const KEEP = 8;
const LIVE = new Set(["locked", "waiting", "working", "offer"]);

export const WHY = {
  daily_budget_exhausted: "ဒီနေ့အတွက် AI သုံးခွင့် ကုန်သွားလို့ပါ။ မနက် ၆ နာရီခွဲမှာ ပြန်ရမယ်။",
  ai_rate_limited: "AI သုံးခွင့် ကုန်သွားတာ ဒါမှမဟုတ် အလုပ်များနေတာ ဖြစ်နိုင်တယ်။ ခဏနေ ထပ်ခိုင်းပါ။",
  ai_timeout: "AI အဖြေ ကြာလွန်းလို့ ရပ်လိုက်ရတယ်။",
  rate_limited: "နည်းနည်း မြန်သွားလို့ပါ။ တစ်မိနစ်နေရင် ထပ်ခိုင်းပါ။",
  no_sources: "ဒီအကြောင်း ရင်းမြစ် ရှာမတွေ့ဘူး။ တခြား စကားလုံးနဲ့ ခိုင်းကြည့်ပါ။",
  bad_draft: "AI ပြန်ပေးတဲ့ အဖြေ မပြည့်စုံလို့ပါ။",
  bad_request: "ခိုင်းတာ တိုလွန်းလို့ နားမလည်လိုက်ဘူး။ နည်းနည်း ပိုပြောပေးပါ။",
  too_many: "စွမ်းရည် ၁၂ ခု ဖွင့်ထားပြီးပြီ။ ဓာတ်ခွဲခန်းမှာ တစ်ခု အရင်ပိတ်ပါ။",
  offline: "အင်တာနက် မရလို့ပါ။",
  other: "အကြောင်းရင်း အတိအကျ မသိရဘူး။",
};
const why = (error) => WHY[error?.code] || WHY.other;
const ONCE_MORE = new Set(["offline", "ai_timeout", "bad_draft", "ai_network_error", "ai_upstream_error", "ai_empty_response"]);

/** The first part of a report, without its source marks: short enough to say aloud. */
export function shortAnswer(report) {
  const m = /အဖြေတို\s*[:：]\s*([^]*?)(?=\n\s*(?:တွေ့ရှိချက်|မသေချာတာ)\s*[:：]|$)/u.exec(report);
  return (m ? m[1] : report).replace(/\s*\[\d+\]/g, "").replace(/\s+/g, " ").trim().slice(0, 500);
}

/**
 * @param {{api: Function, unlocked: () => boolean, storage: Storage, repair: Function, putNote: Function,
 *          onChange: Function, onNews: (text: string, job: object) => void, wait?: Function}} tools
 *   `repair(id, {signal, onStep})` tests and repairs until the skill passes (public/lab/repair.js).
 */
export function createWork({ api, unlocked, storage, repair, putNote, onChange, onNews, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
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

  async function build(job, signal) {
    if (!job.skill) set(job, { skill: (await patiently(job, () => api("/build", { body: { wish: job.text } }))).skill });
    const { id, name, wish } = job.skill;
    if (signal.aborted) return;
    await repair(id, { signal, onStep: (note) => set(job, { note }) });
    if (signal.aborted) return;
    // A repair replaces the skill by a new version with the same name and wish.
    const { skills } = await api("/skills", { method: "GET" });
    const good = skills.filter((s) => s.name === name && s.wish === wish && s.passed).sort((a, b) => b.id - a.id)[0];
    if (!good) throw Object.assign(new Error("gone"), { code: "other" });
    const changedTests = good.tests_changed ? " စမ်းသပ်ချက်တွေကိုပါ ပြင်ခဲ့လို့ အဖြေတွေကို တစ်ခါ စစ်ကြည့်ပါ။" : "";
    news(job, `“${good.title}” စွမ်းရည် ဆောက်ပြီးပြီ၊ စမ်းသပ်ချက် ${good.tests.length} ခုလုံး အောင်တယ်။${changedTests} ဖွင့်လိုက်ရမလား။`, {
      state: "offer", skill: { id: good.id, name, wish, title: good.title, example: good.tests[0]?.input || "" },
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
        await (job.kind === "research" ? research(job) : build(job, control.signal));
      } catch (error) {
        if (error.code === "signed_out") set(job, { state: "locked", note: "" });
        else if (!control.signal.aborted) news(job, `“${job.text}” ကို မလုပ်နိုင်လိုက်ဘူး။ ${why(error)}`, { state: "failed", why: why(error) });
      }
      running = null;
    }
  }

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
      const start = kind === "research" ? `“${said}” အကြောင်း ရင်းမြစ်တွေ ရှာနေပြီ။` : "စွမ်းရည်အသစ် ဆောက်နေပြီ။";
      return busy ? "ရတယ်၊ အခုဟာ ပြီးရင် ဒါကို ဆက်လုပ်မယ်။" : `${start} တစ်မိနစ် နှစ်မိနစ်လောက် ကြာမယ်။ ပြီးရင် ပြောမယ်၊ စကား ဆက်ပြောလို့ရတယ်။`;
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
      jobs = jobs.filter((j) => j !== job);
      changed();
    },
  };
}
