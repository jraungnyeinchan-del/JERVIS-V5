/**
 * THE MEMORY-CLAIM HONESTY GUARD — "မှတ်ထားပေးပါပြီ" may only be said when
 * something was actually saved.
 *
 * WHY THIS FILE EXISTS (the incident, kept on record)
 * On 2026-11-25 the owner asked JERVIS to remember something, and the model
 * answered "မှတ်ထားပေးပါပြီ" ("I have saved it for you") — and nothing was
 * saved. No remember block was emitted, so no fact was written, and the sentence
 * was a fabrication. The owner's words afterwards were that they hate
 * hallucinations. This file is the mechanical answer to that sentence.
 *
 * TWO LAYERS, BECAUSE ONE IS NOT ENOUGH
 *
 *   1. PROMPT (MEMORY_CLAIM_RULES below): tell the model the exact rule — a save
 *      may only be claimed in the same reply that carries a remember block, and
 *      when memory is unavailable the honest words are exactly
 *      "မမှတ်ထားနိုင်သေးပါ". A prompt is advice, not a guarantee.
 *
 *   2. WORKER (guardMemoryClaims): after the answer is assembled, scan it for
 *      save-claims and compare against what the Worker ACTUALLY persisted. A
 *      claim with zero saved facts is answered with a correction line that says
 *      "မမှတ်ထားနိုင်သေးပါ" in plain words. The Worker checks the Worker —
 *      never the model checking itself.
 *
 * WHAT THIS DELIBERATELY DOES NOT DO
 * It does not rewrite the model's sentence (a silently edited answer is its own
 * kind of lie) and it does not suppress the answer. It APPENDS a correction, so
 * the owner sees both the claim and the truth, in that order.
 */

/**
 * The prompt block. Attached for every request, locked or not: an assistant that
 * tells the truth only to the owner is not an honest assistant.
 */
export const MEMORY_CLAIM_RULES = [
  "MEMORY HONESTY — a rule about claims, not about mood:",
  '- Only say you saved, remembered or noted something ("မှတ်ထားပေးပါပြီ", "I saved that") in the',
  "  SAME reply in which you emit a remember block for it. No block, no claim — full stop.",
  "- If memory is not available, or the save did not happen, say exactly",
  '  "မမှတ်ထားနိုင်သေးပါ" ("I cannot save it yet") and say why in one short clause. Never',
  "  round a failed save up to a successful one to sound helpful.",
  "- A claim about remembering is a factual claim. Treat it like any other: true or absent.",
].join("\n");

/**
 * Positive save-claim phrases.
 *
 * Long on purpose: a short pattern like "မှတ်" matches half of ordinary Burmese
 * prose. Each pattern must read as a COMPLETED save ("saved for you", "kept it"),
 * which is exactly the sentence that was fabricated.
 */
const CLAIM_PATTERNS = [
  /မှတ်ထားပေးပါပြီ/u,
  /မှတ်ထားပေးပြီ/u,
  /မှတ်ထားလိုက်ပါပြီ/u,
  /မှတ်သားပေးပါပြီ/u,
  /သိမ်းပေးပါပြီ/u,
  /သိမ်းထားပေးပါပြီ/u,
  /မှတ်ထားပါတယ်/u,
  /မှတ်ထားပြီ/u,
  /\bi(?:'ve| have) saved\b/i,
  /\bsaved (?:it|that|this) for you\b/i,
  /\bi(?:'ve| have) (?:noted|remembered)\b/i,
];

/**
 * Negation markers. A clause that says "မမှတ်ထားနိုင်သေးပါ" contains the
 * substring "မှတ်ထား" but is precisely the honest sentence this guard exists to
 * PROTECT — so a clause carrying any of these is never treated as a claim, and
 * never corrected.
 */
const NEGATION_PATTERNS = [
  /မမှတ်/u,
  /မသိမ်း/u,
  /မမှတ်ထားနိုင်/u,
  /not saved/i,
  /did(?:n't| not) save/i,
  /couldn['’]t save/i,
  /cannot save/i,
  /unable to save/i,
  /couldn['’]t (?:note|remember)/i,
];

/** How the footer explains the failure, keyed by what the Worker measured. */
const REASON_TEXT = {
  no_database: "memory (database) မချိတ်ရသေး၍",
  not_unlocked: "ပိုင်ရှင် အဖြစ် အတည်မပြုရသေး၍",
  write_failed: "သိမ်းဆည်းရာတွင် အမှား ဖြစ်၍",
  no_fact: "တကယ် မမှတ်ထားနိုင်ခဲ့၍",
};

/**
 * Splits prose into clause-sized pieces so one negated sentence cannot mask
 * another. Burmese splits on ။ ၊ and the bare marks; English ALSO splits on a
 * period followed by a space — without that, "I did not save it. I have saved
 * the next one." was ONE clause and the negation hid the real claim (found by
 * audit, 2026-11-25). A period with no space (v1.2, 3.5, U+1031.) never splits.
 */
function clauses(text) {
  return String(text || "")
    .split(/[\n။၊!?]+|(?<=\.)\s+/)
    .map((c) => c.trim())
    .filter(Boolean);
}

/**
 * Detects whether the text claims a completed save.
 *
 * Clause-granular: "မမှတ်ထားနိုင်သေးပါ၊ ဒါပေမယ့် မှတ်ထားပေးပါပြီ" has one
 * negated clause and one claim clause, and must report a claim — while "ကျွန်တော်
 * မမှတ်ထားနိုင်သေးပါ" alone must not.
 *
 * @returns {{claimed: boolean, clauses: string[]}} the claim-bearing clauses
 */
export function detectMemoryClaim(text) {
  const found = [];
  for (const clause of clauses(text)) {
    const negated = NEGATION_PATTERNS.some((p) => p.test(clause));
    if (negated) continue;
    if (CLAIM_PATTERNS.some((p) => p.test(clause))) found.push(clause);
  }
  return { claimed: found.length > 0, clauses: found };
}

/**
 * The guard. Called with the assembled answer and the count of facts the Worker
 * actually persisted in THIS turn.
 *
 * @param {string} text the answer as assembled
 * @param {object} state
 * @param {boolean} state.saved true only if at least one fact was really written
 * @param {string} [state.reason] why it was not saved (see REASON_TEXT)
 * @returns {{text: string, footer: string, corrected: boolean, claimed: boolean, saved: boolean}}
 *   `text` gains the footer only when a correction is owed; `footer` is "" otherwise.
 */
export function guardMemoryClaims(text, { saved = false, reason = "no_fact" } = {}) {
  const source = String(text == null ? "" : text);
  const { claimed } = detectMemoryClaim(source);

  if (!claimed || saved) {
    return { text: source, footer: "", corrected: false, claimed, saved };
  }

  const why = REASON_TEXT[reason] || REASON_TEXT.no_fact;
  const footer =
    `⚠️ ပြင်ဆင်ချက် — အပေါ်တွင် မှတ်ထားပေးပြီဟု ပြောခဲ့သော်လည်း ${why} ` +
    "မမှတ်ထားနိုင်သေးပါ။ ဒီတစ်ခါ မမှတ်ထားရသေးပါ — နောက်တစ်ကြိမ် ပြန်ကြိုးစားပေးပါမည်။";

  return {
    text: `${source.trimEnd()}\n\n${footer}`,
    footer,
    corrected: true,
    claimed,
    saved,
  };
}
