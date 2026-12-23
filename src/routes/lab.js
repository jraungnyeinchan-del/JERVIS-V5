import { readJsonBody } from "../http/body.js";
import { ok, fail } from "../http/response.js";
import { createAi, normalizeRequest } from "../ai/index.js";
import { AiErrorCode, isAiError } from "../ai/errors.js";
import { spendGate } from "./companion.js";
import { codeChain, talkChain } from "../companion/models.js";
import { changeMain, doorStatus, enter, isInside, leave, setMain, validKey, validSalt } from "../lab/door.js";
import {
  SKILL_RULES, deleteSkill, fixRequest, getSkill, listSkills, markPassed, parseDraft, saveSkill, switchSkill,
} from "../lab/skills.js";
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

const read = (request) => readJsonBody(request, { maxBytes: 32_000 }).catch(() => ({}));
const rowId = (value) => (Number.isInteger(value) && value > 0 ? value : null);
const words = (value, max) => String(typeof value === "string" ? value : "").replace(/\s+/g, " ").trim().slice(0, max);

/** Wraps a handler: signed in, body parsed, and (for AI work) budget charged. */
function inside(handler, { ai = false } = {}) {
  return async (request, ctx = {}) => {
    const { env = {} } = ctx;
    if (!env.DB) return NO_DB();
    if (!(await isInside(env.DB, request))) return fail("Sign in first.", { status: 401, code: "signed_out" });
    if (ai) {
      const blocked = await spendGate(request, env);
      if (blocked) return blocked;
    }
    const body = request.method === "GET" ? {} : await read(request);
    try {
      return await handler(body, { env, db: env.DB, options: ctx.options || {}, signal: request.signal });
    } catch (error) {
      if (!isAiError(error)) throw error;
      return fail("The AI did not answer.", { status: 502, code: error.code });
    }
  };
}

/** One whole answer, from the first model in `chain` that gives one. */
async function ask({ env, options, signal }, { system, prompt, maxTokens, temperature = 0.3, chain = talkChain, thinking = false }) {
  const request = normalizeRequest({ messages: [{ role: "user", content: prompt }], system, maxTokens, temperature, thinking });
  // A long Burmese report takes longer than a chat turn; retrying would only double it.
  const patient = { ...env, AI_TIMEOUT_MS: thinking ? "150000" : "90000", AI_RETRIES: "0" };
  const tries = chain(patient);
  for (const [i, one] of tries.entries()) {
    try {
      return (await createAi(one, options).router.generate(request, { signal })).text;
    } catch (error) {
      // A refusal is an answer: another model is not asked to overrule it.
      if (signal?.aborted || error.code === AiErrorCode.BLOCKED || i === tries.length - 1) throw error;
    }
  }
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

async function writeSkill(ctx, { prompt, wish, previous = null, temperature = 0.3 }) {
  const answer = await ask(ctx, {
    // Thinking first is what gets the expected answers in the tests right.
    system: SKILL_RULES, prompt, maxTokens: 8_000, temperature, chain: codeChain, thinking: true,
  });
  const { draft, problem } = parseDraft(answer);
  if (problem) return fail(`The draft was unusable: ${problem}.`, { status: 502, code: "bad_draft", details: { problem } });
  // An attempt that never worked is no version to go back to, so the chain skips it. The
  // page deletes it once it has written down the new id (public/lab/repair.js): done here,
  // a page closed mid-request would be left holding an id that no longer exists.
  const dead = Boolean(previous && !previous.passed && !previous.active);
  const kept = (t) => draft.tests.some((d) => d.input === t.input && d.expect === t.expect);
  const skill = await saveSkill(ctx.db, {
    ...draft,
    name: previous?.name || draft.name,
    wish,
    replaces: (dead ? previous.replaces : previous?.id) ?? null,
    testsChanged: Boolean(previous && (previous.tests_changed || !previous.tests.every(kept))),
  });
  return ok({ skill });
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
    return writeSkill(ctx, {
      prompt: fixRequest(previous, body.failures, body.fresh === true),
      wish: previous.wish,
      previous,
      temperature: body.fresh === true ? 0.8 : 0.2,
    });
  },
  { ai: true }
);

/** JERVIS decides for itself what to learn next. The owner still has the last word. */
export const labIdeaHandler = inside(
  async (_, ctx) => {
    const have = [...new Set((await listSkills(ctx.db)).map((s) => s.title))].slice(0, 30);
    const idea = await ask(ctx, {
      system: [
        "You are JERVIS, choosing one small new skill to build for yourself to help a person in Myanmar in daily life.",
        "It must be doable by a short pure function from text to text: calculating, converting, counting, reordering,",
        "looking something up in a small fixed table you are certain of. No internet, prices, news, weather or files.",
        "Answer with ONE plain Burmese sentence saying what it does, with an example input. Nothing else.",
      ].join("\n"),
      prompt: have.length ? `You already have these, choose something different: ${have.join(", ")}` : "You have no skills yet.",
      maxTokens: 200,
      temperature: 0.9,
    });
    const wish = words(idea.replace(/[*#`]/g, ""), 400);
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
