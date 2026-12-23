import { createAi, normalizeRequest } from "../ai/index.js";
import { AiErrorCode } from "../ai/errors.js";
import { codeChain, talkChain } from "../companion/models.js";
import { SKILL_RULES, listSkills, parseDraft, saveSkill } from "./skills.js";

/**
 * What JERVIS makes with an AI, for whoever asks: the owner in the lab (src/routes/lab.js)
 * or its own scheduled shifts (./learn.js). `ctx` is { env, db, options, signal }.
 */

/** One whole answer, from the first model in `chain` that gives one. */
export async function ask({ env, options, signal }, { system, prompt, maxTokens, temperature = 0.3, chain = talkChain, thinking = false }) {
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

/** Writes one skill, or the next version of `previous`. @returns {{skill} | {problem}} */
export async function makeSkill(ctx, { prompt, wish, previous = null, temperature = 0.3 }) {
  const answer = await ask(ctx, {
    // Thinking first is what gets the expected answers in the tests right.
    system: SKILL_RULES, prompt, maxTokens: 8_000, temperature, chain: codeChain, thinking: true,
  });
  const { draft, problem } = parseDraft(answer);
  if (problem) return { problem };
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
  return { skill };
}

/** One sentence saying what to build next. The owner still has the last word on using it. */
export async function thinkOfSkill(ctx) {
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
  return idea.replace(/[*#`]/g, "").replace(/\s+/g, " ").trim().slice(0, 400);
}
