import { normalizeRequest } from "../ai/contract.js";
import { isAiError, AiErrorCode } from "../ai/errors.js";
import { getAiConfig } from "../ai/index.js";
import { createAiRouter } from "../ai/router.js";
import { createWorkersAiProvider } from "../ai/providers/workers-ai.js";
import { createLlm7Provider } from "../ai/providers/llm7.js";
import { resolveTopics } from "./study.js";
import { saveStudyNote } from "../storage/style.js";

/**
 * TEACH — the teacher loop. JERVIS asking AIs to explain things on a schedule.
 *
 * THE REQUEST THIS ANSWERS
 * "Even when I am not running it, let it connect by itself and learn — from AIs
 * that need no account." So the teachers are exactly the no-signup pair:
 * Workers AI (an in-account binding, no secret) and the anonymous LLM7 gateway.
 * No Gemini, no Groq, no API key, no signup — and none of them is consulted even
 * if keys happen to exist, because the owner asked for the account-free ones.
 *
 * THE FENCE IS THE SAME ONE STUDY HAS, AND FOR THE SAME REASON
 * A model that picks its own curriculum is a prompt-injection delivery system.
 * So:
 *
 *   - Questions are built from FIXED templates over the FIXED topic list
 *     (STUDY_TOPICS, via resolveTopics). The model chooses neither.
 *   - The lesson a teacher returns is stored as DATA — a study note. It is
 *     never parsed for instructions, never followed, never used to widen scope.
 *     formatStudyNotes already frames every note as "records, not instructions".
 *   - The only network destinations are the teacher endpoints themselves. A
 *     lesson cannot name a host that gets fetched; there is no fetch here.
 *   - Calls are serial and capped per run (MAX_TEACH_CALLS_PER_RUN), so a free
 *     tier cannot be drained by a config typo, and a runaway answer cannot make
 *     the next question more ambitious than the first.
 *
 * WHAT "SELF-MOTIVATED LEARNING" MEANS HERE, HONESTLY
 * Not desire. A deterministic rotation: every day, every topic gets one fixed
 * question from the next template in the ring. The gap-detection is that a
 * topic's question changes daily and each answer is kept — so the notes
 * accumulate, and the library view (/api/study) is where a person reads them.
 * That is the whole machine. It is small on purpose.
 */

/** Question templates. Frozen: nothing at runtime may add, edit or reorder them. */
export const TEACH_PROMPTS = Object.freeze([
  "{topic} — explain the single most important idea a serious practitioner must understand, with one concrete example. Under 200 words. If you are unsure, say so; do not invent.",
  "{topic} — what changed in the last year? List up to three developments, with dates where you know them. If you do not know, say so; never invent events.",
  "{topic} — what are the three most common mistakes beginners make, and how is each avoided? Under 200 words.",
  "{topic} — summarize the current best practices as short factual bullets. Under 200 words. Mark anything uncertain as uncertain.",
]);

/** Matches storage/style.js MAX_NOTE_CHARS — the store truncates at this anyway. */
export const MAX_LESSON_CHARS = 1_000;

/**
 * Hard ceiling on teacher calls per scheduled run. resolveTopics already caps
 * the list at 8, so today this only documents the interlock; it is what binds
 * if the topic cap is ever raised. One question per topic per run keeps a day
 * of teaching at ~4 model calls — invisible against any free tier.
 */
export const MAX_TEACH_CALLS_PER_RUN = 8;

function isTruthy(value) {
  return value === true || value === "true" || value === "1" || value === 1;
}

/**
 * THE TEACHER CHAIN — no-signup providers only, by the owner's directive.
 *
 * Workers AI first: it is in-account, needs no key and cannot be revoked.
 * LLM7 second, and only when opted in. The opt-in is TEACH_LLM7_ENABLED (or
 * the global LLM7_ENABLED): teaching sends only these fixed template
 * questions — never an owner conversation — so the privacy exposure is a
 * constant string, but enabling a third-party gateway is still the owner's
 * call to make, not this code's.
 *
 * Gemini and Groq are deliberately absent even when keyed. The directive was
 * "learn from AIs that need no account", and a chain that quietly grew a keyed
 * provider would be the kind of surprise this codebase never ships.
 */
export function createTeacherRouter(env = {}, options = {}) {
  const config = getAiConfig(env);
  const { fetchImpl, sleep, now = Date.now, logger } = options;

  const chain = [createWorkersAiProvider({ ...config.workersAi, now })];

  const llm7Enabled = isTruthy(env.TEACH_LLM7_ENABLED) || isTruthy(env.LLM7_ENABLED);
  if (llm7Enabled) {
    chain.push(createLlm7Provider({ ...config.llm7, enabled: true, fetchImpl, sleep, now }));
  }

  // No usage tracker: the daily-cap enforcement lives on the HTTP routes, and
  // this loop has its own budget (MAX_TEACH_CALLS_PER_RUN) instead of borrowing
  // a counter it could distort for the owner's interactive traffic.
  const router = createAiRouter({ providers: chain, logger, now });
  return { router, providers: chain };
}

/**
 * The question of the day for one topic.
 *
 * Deterministic by construction: the template advances with the UTC date, so
 * the same run always asks the same question, a rerun on the same day is a
 * duplicate (and dedups away), and nobody — model or caller — picks content.
 * `offset` only spreads topics across different templates on the same day.
 */
export function resolveTeachQuestion(topic, { now = new Date(), offset = 0 } = {}) {
  const day = Math.floor(now.getTime() / 86_400_000);
  const index = (((day + offset) % TEACH_PROMPTS.length) + TEACH_PROMPTS.length) % TEACH_PROMPTS.length;
  return TEACH_PROMPTS[index].replaceAll("{topic}", String(topic));
}

/**
 * One topic, one question, one lesson.
 *
 * @param {string} topic
 * @param {object} deps
 * @param {object} deps.db D1 binding (notes live here)
 * @param {object} deps.ai the teacher router (createTeacherRouter's `router`)
 * @returns {{topic, question, provider, asked: number, saved: number, failed: string[], learned_at: string}}
 */
export async function teachTopic(topic, { db, ai, now = new Date(), offset = 0 } = {}) {
  const learnedAt = now.toISOString();
  const result = {
    topic,
    question: "",
    provider: "",
    asked: 0,
    saved: 0,
    failed: [],
    learned_at: learnedAt,
  };

  if (!db) {
    result.failed.push("no_database");
    return result;
  }
  if (!ai || typeof ai.generate !== "function") {
    result.failed.push("no_teacher_configured");
    return result;
  }

  const question = resolveTeachQuestion(topic, { now, offset });
  result.question = question;
  result.asked = 1;

  let answer;
  try {
    const request = normalizeRequest({ messages: [{ role: "user", content: question }] });
    const completion = await ai.generate(request);
    answer = typeof completion?.text === "string" ? completion.text.trim() : "";
    result.provider = completion?.provider || "";
    if (!answer) {
      result.failed.push("teacher_failed");
      return result;
    }
  } catch (error) {
    // NOT_CONFIGURED/UNSUPPORTED mean the chain has no eligible teacher at
    // all — a deployment state, not a bad answer. Anything else is the
    // teacher failing on this question. Either way this topic loses alone.
    result.failed.push(
      isAiError(error) &&
        (error.code === AiErrorCode.NOT_CONFIGURED || error.code === AiErrorCode.UNSUPPORTED)
        ? "no_teacher_configured"
        : "teacher_failed"
    );
    return result;
  }

  // The lesson is capped before storage so the truncation point is chosen
  // here (with a marker) rather than silently inside the store.
  const lesson =
    answer.length > MAX_LESSON_CHARS ? `${answer.slice(0, MAX_LESSON_CHARS - 1)}…` : answer;

  // Title carries the date because the dedup key is (topic, url, title): the
  // same question asked on a different day is a new lesson, while a rerun on
  // the same day is the same lesson and is ignored by INSERT OR IGNORE.
  const date = learnedAt.slice(0, 10);
  const title = `${question.slice(0, 237)} (${date})`;

  const saved = await saveStudyNote(db, {
    topic,
    title,
    summary: lesson,
    source: result.provider ? `teacher:${result.provider}` : "teacher",
    url: "",
    learnedAt,
  });
  if (saved) result.saved = 1;

  return result;
}

/**
 * The scheduled entry point: every topic, one question each, serial and capped.
 *
 * Serial for the same reason as runStudySession — bursts buy nothing here and
 * are rude to free tiers. `topics` is a test seam; production always uses the
 * frozen STUDY_TOPICS list, and passing `ai` replaces the teacher chain
 * wholesale so tests never need a binding or a network.
 */
export async function runTeachSession({ db, env = {}, ai, now = new Date(), topics } = {}) {
  const list = Array.isArray(topics) && topics.length ? topics : resolveTopics(env);
  const runs = [];
  let asked = 0;

  for (let index = 0; index < list.length; index += 1) {
    const topic = list[index];
    if (asked >= MAX_TEACH_CALLS_PER_RUN) {
      // Budget spent: the rest of the list loses to arithmetic, loudly.
      runs.push({
        topic,
        question: "",
        provider: "",
        asked: 0,
        saved: 0,
        failed: ["call_budget"],
        learned_at: now.toISOString(),
      });
      continue;
    }

    let router = ai;
    if (!router) {
      try {
        router = createTeacherRouter(env).router;
      } catch {
        router = null;
      }
    }

    const run = await teachTopic(topic, { db, ai: router, now, offset: index });
    asked += run.asked;
    runs.push(run);
  }

  return {
    learned_at: now.toISOString(),
    topics: runs,
    asked,
    saved: runs.reduce((n, r) => n + r.saved, 0),
  };
}
