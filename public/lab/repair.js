/**
 * JERVIS repairing itself. There is no limit on attempts: a job ends when the skill
 * passes or the owner stops it. Jobs are written down on this device, so closing the
 * page, losing the line or running out of AI for the day only pauses the work.
 *
 * Shared by the lab and the companion. Everything it touches is handed in, so the
 * tests can run the same loop without a browser.
 */
const JOBS = "lab-repairs";

/**
 * A job: { id, probes, from }. `probes` are inputs that went wrong in real use:
 * { input, wrong } where `wrong` is the bad answer, or null when it crashed.
 * `from` is the switched-on version this job set out to repair.
 */
export function jobList(storage) {
  try {
    const jobs = JSON.parse(storage.getItem(JOBS));
    return Array.isArray(jobs) ? jobs : [];
  } catch {
    return [];
  }
}
const write = (storage, jobs) => storage.setItem(JOBS, JSON.stringify(jobs.slice(0, 20)));

export function addJob(storage, { id, probes = [] }) {
  const jobs = jobList(storage);
  const same = jobs.find((j) => j.id === id || j.from === id);
  if (same) same.probes = [...same.probes, ...probes].slice(-4);
  else jobs.push({ id, probes, from: id });
  write(storage, jobs);
}
const replaceJob = (storage, id, next) =>
  write(storage, jobList(storage).flatMap((j) => (j.id !== id ? [j] : next ? [{ ...j, id: next }] : [])));
export const dropJob = (storage, id) => replaceJob(storage, id, null);

// Waiting cannot help with these; anything else can come right by itself.
const HOPELESS = new Set(["signed_out", "not_found", "bad_request", "no_database", "ai_not_configured", "ai_blocked", "stopped", "busy"]);
const stopped = () => Object.assign(new Error("stopped"), { code: "stopped" });

const pause = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(stopped());
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), reject(stopped())), { once: true });
  });

/** Keeps asking until there is an answer, waiting longer each time it fails. */
export async function insist(call, { signal, onWait = () => {}, wait = pause } = {}) {
  for (let n = 0; ; n += 1) {
    if (signal?.aborted) throw stopped();
    try {
      return await call();
    } catch (error) {
      if (HOPELESS.has(error.code)) throw error;
      const spent = error.code === "daily_budget_exhausted" || error.code === "ai_rate_limited";
      const seconds = spent ? 900 : error.code === "rate_limited" ? 60 : Math.min(300, 5 * 2 ** n);
      onWait(error, seconds);
      await wait(seconds * 1000, signal);
    }
  }
}

const sameTest = (a) => (b) => a.input === b.input && a.expect === b.expect;

/**
 * Works through every job. `say` receives what happened, for whoever shows it.
 * @param {{api: Function, test: Function, storage: Storage, say?: Function, signal?: AbortSignal, wait?: Function}} tools
 */
export async function repairAll({ api, test, storage, say = () => {}, signal, wait }) {
  const ask = (path, body) =>
    insist(() => api(path, { body }), { signal, wait, onWait: (error, seconds) => say("wait", { error, seconds }) });

  for (let job; (job = jobList(storage)[0]); ) {
    const { skills } = await insist(() => api("/skills", { method: "GET" }), { signal, wait });
    let skill = skills.find((s) => s.id === job.id);
    const origin = skills.find((s) => s.id === job.from);
    if (!skill) {
      dropJob(storage, job.id); // deleted meanwhile
      continue;
    }

    let before = "";
    for (let round = 1; ; round += 1) {
      if (signal?.aborted) throw stopped();
      say("testing", { skill });
      job = jobList(storage).find((j) => j.id === skill.id) || job; // more may have gone wrong meanwhile
      const { results, failures } = await insist(() => test(skill, job.probes), {
        signal, wait, onWait: (error, seconds) => say("wait", { error, seconds }),
      });
      // The version in use stays on until its replacement is ready.
      if (!skill.active) await ask("/skills", { id: skill.id, passed: !failures.length });
      if (!failures.length) {
        // Swap by itself only for a skill the owner already switched on, and only if
        // every test it was approved with is still there.
        const swap = Boolean(origin?.active && origin.id !== skill.id && origin.tests.every((t) => skill.tests.some(sameTest(t))));
        if (swap) await ask("/skills", { id: skill.id, active: true });
        dropJob(storage, skill.id);
        say("passed", { skill, count: results.length, swapped: swap });
        break;
      }
      // Failing the same way twice, or four times at all: the idea is wrong, not a line.
      const now = JSON.stringify(failures.map((f) => [f.input, f.output, f.error]));
      const fresh = now === before || round % 4 === 0;
      before = now;
      say("failed", { failures, count: results.length, round, fresh });
      const next = (await ask("/fix", { id: skill.id, failures, fresh })).skill;
      replaceJob(storage, skill.id, next.id);
      if (!skill.active) await api("/skills", { method: "DELETE", body: { id: skill.id } }).catch(() => {});
      skill = next;
    }
  }
}
