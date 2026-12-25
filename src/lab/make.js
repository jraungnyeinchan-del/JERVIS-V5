import { createAi, normalizeRequest } from "../ai/index.js";
import { AiErrorCode } from "../ai/errors.js";
import { codeChain, learnChain, talkChain } from "../companion/models.js";
import { recordPoolUse } from "../ai/pool.js";
import { SKILL_RULES, listSkills, parseDraft, saveSkill, wrongLibrary } from "./skills.js";
import { DATA, isKnownFact } from "./open.js";

/**
 * What JERVIS makes with an AI, for whoever asks: the owner in the lab (src/routes/lab.js)
 * or its own scheduled shifts (./learn.js). `ctx` is { env, db, options, signal }.
 */

/** One whole answer, from the first model in `chain` that gives one. */
export async function ask({ env, db = null, options, signal }, { system, prompt, maxTokens, temperature = 0.3, chain = talkChain, thinking = false, long = false, learning = false }) {
  const request = normalizeRequest({ messages: [{ role: "user", content: prompt }], system, maxTokens, temperature, thinking, long });
  // A long Burmese report takes longer than a chat turn; retrying would only double it.
  const patient = { ...env, AI_TIMEOUT_MS: thinking || long ? "240000" : "90000", AI_RETRIES: "0" };
  // Learning spends the free pools first (src/ai/pool.js); Workers AI neurons
  // are the fallback, so a lesson never dies just because the free pool did.
  const tries = learning ? learnChain(patient) : chain(patient);
  for (const [i, one] of tries.entries()) {
    try {
      const result = await createAi(one, options).router.generate(request, { signal });
      await recordPoolUse(db, result.provider, result.usage);
      return result.text;
    } catch (error) {
      // A refusal is an answer: another model is not asked to overrule it.
      if (signal?.aborted || error.code === AiErrorCode.BLOCKED || i === tries.length - 1) throw error;
    }
  }
}

/** One skill, written but not kept. @returns {{draft} | {problem}} */
export async function draftSkill(ctx, { prompt, temperature = 0.3, previous = null, hard = false }) {
  const write = (thinking) => ask(ctx, { system: SKILL_RULES, prompt, maxTokens: 8_000, temperature, chain: codeChain, thinking });
  // Straight away takes about 12 seconds, thinking first about 160 (measured 2026-12-25). The
  // phone tests every draft anyway, so thinking is kept for what did not come right without it.
  let answer = await write(hard);
  const wrong = previous?.libs.length ? wrongLibrary(answer) : "";
  if (!hard && !wrong && parseDraft(answer).problem) answer = await write(true);
  return wrong ? { wrong, problem: `the library ${wrong} gives wrong answers` } : parseDraft(answer);
}

/**
 * Writes one skill, or the next version of `previous`. `libs` are open-source libraries it
 * was given (./open.js). `wrong` names a library a repair found broken.
 * @returns {{skill} | {problem, wrong?}}
 */
export async function makeSkill(ctx, { prompt, wish, libs = [], previous = null, temperature = 0.3, hard = false }) {
  const { draft, problem, wrong } = await draftSkill(ctx, { prompt, temperature, previous, hard });
  if (problem) return { problem, wrong };
  // An attempt that never worked is no version to go back to, so the chain skips it. The
  // page deletes it once it has written down the new id (public/lab/repair.js): done here,
  // a page closed mid-request would be left holding an id that no longer exists.
  const dead = Boolean(previous && !previous.passed && !previous.active);
  const kept = (t) => draft.tests.some((d) => d.input === t.input && d.expect === t.expect);
  const skill = await saveSkill(ctx.db, {
    ...draft,
    name: previous?.name || draft.name,
    wish,
    // What it does not use, the phone need not load.
    libs: libs.filter((l) => draft.code.includes(l.name)).map(({ id, name, version, licence }) => ({ id, name, version, licence })),
    replaces: (dead ? previous.replaces : previous?.id) ?? null,
    testsChanged: Boolean(previous && (previous.tests_changed || !previous.tests.every(kept))),
  });
  return { skill };
}

/**
 * A failed test whose expected answer was only ever a guess should not send the AI
 * round in circles repeating it (measured live, 2026-12-25: told three times, still
 * repeated). When the skill uses a hand-checked library, a known-fact test passes,
 * and EVERY failure is such a guess (never a real-use probe, never a known fact),
 * the guesses are taken out here in code, with no AI call, and the skill is saved as
 * the next version with tests_changed set for the owner to see.
 * @returns {Promise<object|null>} the new skill row, or null when the AI must repair
 */
export async function withoutGuesses(ctx, previous, failures = []) {
  const libs = previous?.libs || [];
  const isGuess = (f) => f && typeof f.expect === "string" && !isKnownFact(libs, f.input);
  const list = Array.isArray(failures) ? failures : [];
  if (!list.length || !list.every(isGuess)) return null;
  const failed = new Set(list.map((f) => JSON.stringify([f.input, f.expect])));
  const knownPassed = (previous.tests || []).some((t) => isKnownFact(libs, t.input) && !failed.has(JSON.stringify([t.input, t.expect])));
  if (!knownPassed) return null;
  const kept = (previous.tests || []).filter((t) => !failed.has(JSON.stringify([t.input, t.expect])));
  if (kept.length < 2 || kept.length === (previous.tests || []).length) return null;
  const dead = Boolean(previous && !previous.passed && !previous.active);
  return saveSkill(ctx.db, {
    name: previous.name,
    title: previous.title,
    wish: previous.wish,
    code: previous.code,
    tests: kept,
    libs: libs.map(({ id, name, version, licence }) => ({ id, name, version, licence })),
    replaces: (dead ? previous.replaces : previous.id) ?? null,
    testsChanged: true,
  });
}

/** One sentence saying what to build next. The owner still has the last word on using it. */
export async function thinkOfSkill(ctx) {
  const have = [...new Set((await listSkills(ctx.db)).map((s) => s.title))].slice(0, 30);
  const idea = await ask(ctx, {
    system: [
      "You are JERVIS, choosing one small new skill to build for yourself to help a person in Myanmar in daily life.",
      "It must be doable by a short pure function from text to text: calculating, converting, counting, reordering,",
      "looking something up in a small fixed table you are certain of, or in one of these open-data hosts",
      `(the fetching is done for the skill, never by it itself): ${Object.keys(DATA).join(", ")}.`,
      "No private accounts, keys, payments or files. Live values change, so prefer skills whose answer stays right.",
      "Answer with ONE plain Burmese sentence saying what it does, with an example input. Nothing else.",
    ].join("\n"),
    learning: true,
    prompt: have.length ? `You already have these, choose something different: ${have.join(", ")}` : "You have no skills yet.",
    maxTokens: 200,
    temperature: 0.9,
  });
  return idea.replace(/[*#`]/g, "").replace(/\s+/g, " ").trim().slice(0, 400);
}
