import { readJsonBody } from "../http/body.js";
import { ok, fail } from "../http/response.js";
import { slowly } from "../http/slow.js";
import { isAiError } from "../ai/errors.js";
import { spendGate } from "./companion.js";
import { changeMain, doorStatus, enter, isInside, leave, setMain, validKey, validSalt } from "../lab/door.js";
import { deleteSkill, fixRequest, getSkill, listSkills, markPassed, switchSkill } from "../lab/skills.js";
import { ask, makeSkill, thinkOfSkill, withoutGuesses } from "../lab/make.js";
import { deleteApp, getApp, listApps, makeApp } from "../lab/apps.js";
import { appTried, listWants, mainGoal, removeWant, setMainGoal, untestedWants, withoutLibrary, workWant } from "../lab/goal.js";
import { approveProject, getProject, listProjects, renderProjectPack, workProject } from "../lab/project.js";
import { collectBackup, latestBackupMeta, latestStoredBackup, restoreBackup, saveStoredBackup } from "../lab/backup.js";
import { hostsIn, materialNote } from "../lab/open.js";
import { applyScanFixes, scanJervis } from "../lab/scan.js";
import {
  MAX_COURSES, getLesson, learnNext, learnedBetween, listCourses, removeCourse, setCourseState, shiftRecord, startCourse, untestedOwn,
} from "../lab/learn.js";
import {
  KEYWORD_RULES, REPORT_RULES, checkReport, cleanKeywords, deleteReport, gatherSources, listReports, reportRequest, saveReport,
} from "../lab/study.js";

/**
 * THE LAB AND THE RESEARCH ROOM (/lab), behind one Main password.
 *
 * The rest of JERVIS stays open by the owner's no-secrets policy; this is the one
 * place the owner asked to lock (2026-12-22), because what is made here becomes
 * part of what JERVIS can do. Every handler below except the door itself goes
 * through `inside()`.
 */

const NO_DB = () => fail("The database is not configured.", { status: 503, code: "no_database" });
const BAD = (message) => fail(message, { status: 400, code: "bad_request" });
const REFUSED = {
  locked: () => fail("Too many tries. Wait 15 minutes.", { status: 429, code: "locked" }),
  wrong: () => fail("Wrong password.", { status: 401, code: "wrong_password" }),
  unset: () => fail("No password has been set.", { status: 409, code: "not_set" }),
};

const read = (request, maxBytes = 32_000) => readJsonBody(request, { maxBytes }).catch(() => ({}));
const rowId = (value) => (Number.isInteger(value) && value > 0 ? value : null);
const words = (value, max) => String(typeof value === "string" ? value : "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Wraps a handler: signed in, body parsed, and (for AI work) budget charged. `slow` work
 * keeps the line open while it goes on (src/http/slow.js).
 */
function inside(handler, { ai = false, slow = false, bodyBytes = 32_000 } = {}) {
  return async (request, ctx = {}) => {
    const { env = {} } = ctx;
    if (!env.DB) return NO_DB();
    if (!(await isInside(env.DB, request))) return fail("Sign in first.", { status: 401, code: "signed_out" });
    if (ai) {
      const blocked = await spendGate(request, env);
      if (blocked) return blocked;
    }
    const body = request.method === "GET" ? {} : await read(request, bodyBytes);
    const run = async (signal) => {
      try {
        return await handler(body, { env, db: env.DB, options: ctx.options || {}, signal });
      } catch (error) {
        if (!isAiError(error)) throw error;
        return fail("The AI did not answer.", { status: 502, code: error.code });
      }
    };
    return slow ? slowly(run) : run(request.signal);
  };
}

// --- the door --------------------------------------------------------------------

export async function labStatusHandler(request, { env = {} } = {}) {
  return env.DB ? ok(await doorStatus(env.DB, request)) : NO_DB();
}

export async function labSetMainHandler(request, { env = {} } = {}) {
  if (!env.DB) return NO_DB();
  const { salt, key } = await read(request);
  if (!validSalt(salt) || !validKey(key)) return BAD("Malformed key.");
  const token = await setMain(env.DB, { salt, key });
  return token ? ok({ token }) : fail("A password is already set.", { status: 409, code: "already_set" });
}

export async function labEnterHandler(request, { env = {} } = {}) {
  if (!env.DB) return NO_DB();
  const { key } = await read(request);
  if (!validKey(key)) return BAD("Malformed key.");
  const { token, reason } = await enter(env.DB, request, key);
  return token ? ok({ token }) : REFUSED[reason]();
}

export async function labChangeMainHandler(request, { env = {} } = {}) {
  if (!env.DB) return NO_DB();
  if (!(await isInside(env.DB, request))) return fail("Sign in first.", { status: 401, code: "signed_out" });
  const { key, salt, newKey } = await read(request);
  if (!validKey(key) || !validKey(newKey) || !validSalt(salt)) return BAD("Malformed key.");
  const { token, reason } = await changeMain(env.DB, request, { key, salt, newKey });
  return token ? ok({ token }) : REFUSED[reason]();
}

export async function labLeaveHandler(request, { env = {} } = {}) {
  if (!env.DB) return NO_DB();
  await leave(env.DB, request);
  return ok();
}

// --- the lab -----------------------------------------------------------------------

export const labSkillsHandler = inside(async (_, { db }) => ok({ skills: await listSkills(db) }));

async function writeSkill(ctx, order) {
  let { skill, problem, wrong } = await makeSkill(ctx, order);
  if (wrong) ({ skill, problem } = await withoutLibrary(ctx, order.previous, wrong));
  return skill ? ok({ skill }) : fail(`The draft was unusable: ${problem}.`, { status: 502, code: "bad_draft", details: { problem } });
}

export const labBuildHandler = inside(
  async (body, ctx) => {
    const wish = words(body.wish, 600);
    if (wish.length < 4) return BAD("Say what the skill should do.");
    return writeSkill(ctx, { prompt: `Write a skill that does this: ${wish}`, wish });
  },
  { ai: true }
);

export const labFixHandler = inside(
  async (body, ctx) => {
    const previous = rowId(body.id) && (await getSkill(ctx.db, body.id));
    if (!previous) return fail("No such skill.", { status: 404, code: "not_found" });
    // A failed guess is taken out in code, without spending an AI call repeating it.
    if (body.fresh !== true) {
      const trimmed = await withoutGuesses(ctx, previous, body.failures);
      if (trimmed) return ok({ skill: trimmed });
    }
    return writeSkill(ctx, {
      prompt: fixRequest(previous, body.failures, body.fresh === true, await materialNote(ctx.db, { libs: previous.libs, hosts: hostsIn(previous.code) })),
      wish: previous.wish,
      libs: previous.libs,
      previous,
      temperature: body.fresh === true ? 0.8 : 0.2,
      hard: body.fresh === true,
    });
  },
  { ai: true, slow: true }
);

// --- the main goal: what it cannot do yet, it learns to do ------------------------------------

export const labGoalHandler = inside(async (_, { db }) => ok({ goal: await mainGoal(db), wants: await listWants(db), apps: await listApps(db), projects: await listProjects(db), backup: await latestBackupMeta(db) }));

/** The engine scan, voice included: brains, ears, mouth, veins, hands, goal, learning. */
export const labScanHandler = inside(async (_, ctx) =>
  ok({ report: await scanJervis({ env: ctx.env, db: ctx.db, options: ctx.options, now: new Date(), probeVoice: true }) })
);

/** Only the mechanical repairs: expired locks, skills past the cap, newer checked libraries. */
export const labScanFixHandler = inside(async (_, ctx) =>
  ok({ ...(await applyScanFixes({ db: ctx.db, options: ctx.options })), report: await scanJervis({ env: ctx.env, db: ctx.db, options: ctx.options }) })
);
export const labGoalSetHandler = inside(async (body, { db }) => ok({ goal: await setMainGoal(db, words(body.goal, 600)) }));

/** One thing it cannot do, worked on now: a new order in `text`, or a line of the list by `id`. */
export const labWantHandler = inside(
  async (body, ctx) => {
    const id = rowId(body.id);
    const text = words(body.text, 400);
    if (!id && text.length < 4) return BAD("Say what it should be able to do.");
    const { want, skill, app, plan, problem } = await workWant(ctx, id ? { id } : { text });
    if (problem) return fail(`The draft was unusable: ${problem}.`, { status: 502, code: "bad_draft", details: { problem } });
    return want ? ok({ want, skill, app, task: plan.task }) : fail("It is being worked on already.", { status: 409, code: "busy" });
  },
  { ai: true, slow: true }
);

export const labWantDeleteHandler = inside(async (body, { db }) => {
  const id = rowId(body.id);
  return id ? ok({ removed: await removeWant(db, id) }) : BAD("Name the line.");
});

// --- projects: the whole-job builder (src/lab/project.js) -------------------------------

export const labProjectsHandler = inside(async (_, { db }) => ok({ projects: await listProjects(db) }));

/** Plan a whole project from one ask. Planning only — nothing is built or deployed here. */
export const labProjectHandler = inside(
  async (body, ctx) => {
    const text = words(body.text, 400);
    if (text.length < 4) return BAD("Say what the project is.");
    const { project } = await workProject(ctx, { text });
    return ok({ project });
  },
  { ai: true, slow: true }
);

/** The owner's yes on the current milestone. Nothing advances without it. */
export const labProjectApproveHandler = inside(async (body, { db }) => {
  const id = rowId(body.id);
  if (!id) return BAD("Name the project.");
  const project = await approveProject(db, id);
  return project ? ok({ project }) : fail("No such project.", { status: 404, code: "not_found" });
});

/** The handoff pack as one text bundle, for the owner to open in VS Code. */
export const labProjectPackHandler = inside(async (body, { db }) => {
  const id = rowId(body.id);
  if (!id) return BAD("Name the project.");
  const project = await getProject(db, id);
  return project ? ok({ pack: renderProjectPack(project), project }) : fail("No such project.", { status: 404, code: "not_found" });
});

// --- backup & restore: the owner's own copy of everything (src/lab/backup.js) -----------

const BIG_BODY = 24_000_000; // a sealed bundle is bigger than a sentence; the door still gates it

/** The whole memory as one plaintext bundle — for the phone to seal with the owner's secret key. */
export const labBackupHandler = inside(async (_, { db }) => ok({ bundle: await collectBackup(db) }));

/** Stores one sealed envelope (ciphertext only; the key never reaches this Worker). */
export const labBackupStoreHandler = inside(
  async (body, { db }) => {
    const { backup, problem } = await saveStoredBackup(db, body.envelope);
    return backup ? ok({ backup }) : BAD(problem || "That backup could not be read.");
  },
  { bodyBytes: BIG_BODY }
);

/** The newest sealed envelope, for the phone to open with the typed secret key. */
export const labBackupLatestHandler = inside(async (_, { db }) => {
  const latest = await latestStoredBackup(db);
  return latest ? ok(latest) : fail("No backup is stored yet.", { status: 404, code: "no_backup" });
});

/** Writes an opened bundle back, table by table. The page confirms twice first. */
export const labBackupImportHandler = inside(
  async (body, { db }) => {
    const { counts, problem } = await restoreBackup(db, body.bundle);
    return counts ? ok({ counts }) : BAD(problem || "That backup could not be read.");
  },
  { bodyBytes: BIG_BODY }
);

export const labAppFixHandler = inside(
  async (body, ctx) => {
    const previous = rowId(body.id) && (await getApp(ctx.db, { id: body.id }));
    if (!previous) return fail("No such app.", { status: 404, code: "not_found" });
    const errors = (Array.isArray(body.errors) ? body.errors : []).map((e) => words(e, 300)).filter(Boolean);
    if (!errors.length) return BAD("Say what is wrong.");
    const { app, problem } = await makeApp(ctx, { wish: previous.wish, previous, errors });
    return app ? ok({ app }) : fail(`The draft was unusable: ${problem}.`, { status: 502, code: "bad_draft", details: { problem } });
  },
  { ai: true, slow: true }
);

export const labAppTriedHandler = inside(async (body, { db }) => (await appTried(db, words(body.slug, 40)), ok()));

export const labAppDeleteHandler = inside(async (body, { db }) => {
  const id = rowId(body.id);
  return id ? ok({ removed: await deleteApp(db, id) }) : BAD("Name the app.");
});

/** JERVIS decides for itself what to learn next. The owner still has the last word. */
export const labIdeaHandler = inside(
  async (_, ctx) => {
    const wish = await thinkOfSkill(ctx);
    return wish.length < 4 ? fail("No idea came back.", { status: 502, code: "bad_draft" }) : ok({ wish });
  },
  { ai: true }
);

/** The phone reports the test run; the owner switches a skill on or off. */
export const labSkillStateHandler = inside(async (body, { db }) => {
  const id = rowId(body.id);
  if (!id || !(await getSkill(db, id))) return fail("No such skill.", { status: 404, code: "not_found" });
  if (typeof body.passed === "boolean") await markPassed(db, id, body.passed);
  if (typeof body.active === "boolean") {
    const result = await switchSkill(db, await getSkill(db, id), body.active);
    if (result !== "ok") return fail("It cannot be switched on.", { status: 409, code: result });
  }
  return ok({ skill: await getSkill(db, id) });
});

export const labSkillDeleteHandler = inside(async (body, { db }) => {
  const id = rowId(body.id);
  return id ? ok({ removed: await deleteSkill(db, id) }) : BAD("Name the skill.");
});

// --- the research room ---------------------------------------------------------------

export const labReportsHandler = inside(async (_, { db }) => ok({ reports: await listReports(db) }));

export const labResearchHandler = inside(
  async (body, ctx) => {
    const question = words(body.question, 500);
    if (question.length < 2) return BAD("Ask a question.");
    const keywords = cleanKeywords(
      /[\u1000-\u109f]/.test(question)
        ? await ask(ctx, { system: KEYWORD_RULES, prompt: question, maxTokens: 60, temperature: 0 })
        : question
    );
    if (!keywords) return fail("No search words came back.", { status: 502, code: "bad_draft" });

    const { sources, empty } = await gatherSources(keywords, ctx.options);
    if (!sources.length) return fail("Nothing was found.", { status: 404, code: "no_sources", details: { keywords } });

    const answer = await ask(ctx, {
      system: REPORT_RULES, prompt: reportRequest(question, sources), maxTokens: 2_000,
    });
    const { report, cited, unsupported } = checkReport(answer, question, sources);
    if (!report) return fail("No report came back.", { status: 502, code: "bad_draft" });
    return ok({
      report: await saveReport(ctx.db, { question, keywords, report, sources, notes: { cited, unsupported, empty } }),
    });
  },
  { ai: true }
);

export const labReportDeleteHandler = inside(async (body, { db }) => {
  const id = rowId(body.id);
  return id ? ok({ removed: await deleteReport(db, id) }) : BAD("Name the report.");
});

// --- learning a whole subject ------------------------------------------------------------

export const labLearnListHandler = inside(async (_, { db }) => {
  const week = new Date(Date.now() - 7 * 86_400_000);
  return ok({ courses: await listCourses(db), week: await learnedBetween(db, week), untested: [...(await untestedOwn(db)), ...(await untestedWants(db))], work: await shiftRecord(db) });
});

export const labLearnHandler = inside(
  async (body, ctx) => {
    const topic = words(body.topic, 160);
    if (topic.length < 2) return BAD("Say what to learn.");
    const { course, reason } = await startCourse(ctx, topic);
    if (reason === "too_many") return fail(`${MAX_COURSES} subjects are open already.`, { status: 409, code: "too_many_courses" });
    return course ? ok({ course }) : fail("No plan came back.", { status: 502, code: "bad_draft" });
  },
  { ai: true }
);

export const labLearnNextHandler = inside(
  async (body, ctx) => ok(await learnNext(ctx, { course: rowId(body.course) })),
  { ai: true }
);

export const labLessonHandler = inside(async (body, { db }) => {
  const lesson = rowId(body.id) && (await getLesson(db, body.id));
  return lesson ? ok({ lesson }) : fail("No such lesson.", { status: 404, code: "not_found" });
});

export const labLearnStateHandler = inside(async (body, { db }) => {
  const id = rowId(body.id);
  if (!id || typeof body.active !== "boolean") return BAD("Name the subject.");
  return ok({ changed: await setCourseState(db, id, body.active) });
});

export const labLearnDeleteHandler = inside(async (body, { db }) => {
  const id = rowId(body.id);
  return id ? ok({ removed: await removeCourse(db, id) }) : BAD("Name the subject.");
});
