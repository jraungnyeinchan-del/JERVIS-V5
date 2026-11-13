/**
 * LANGUAGE PROFILE — the part where JERVIS can legitimately beat a general model.
 *
 * WHAT THIS IS HONESTLY WORTH
 * A 70B open model is not going to out-reason GPT-5 or Gemini 3 on raw capability,
 * and pretending otherwise would be the kind of claim this project is supposed to
 * refuse. What it CAN beat them on is Myanmar specifically, for reasons that are
 * structural rather than clever:
 *
 *   1. General models are trained overwhelmingly on English. Burmese is a low
 *      resource language and their output drifts: it mixes scripts mid-sentence,
 *      spaces words the way English does, and produces clusters that render as
 *      dotted circles.
 *   2. They have no opinion about Unicode form. Burmese text has live encoding
 *      variants (U+1031 placement, U+103A vs U+1039 stacking) and a model that
 *      emits the wrong one produces text that looks broken on Android.
 *   3. Nobody writes them instructions about the owner's own spelling habits.
 *      This deployment does, because it stores corrections.
 *
 * So the win is precision, not intelligence. That is stated here rather than
 * implied in a marketing sentence.
 */

/** Characters that must never be separated from the consonant they modify. */
const MYANMAR_COMBINING = /[\u102B-\u103E\u1056-\u1059\u105E-\u1060\u1062-\u1064\u1067-\u106D\u1071-\u1074\u1082-\u108D\u108F\u109A-\u109D]/;

/**
 * Two profile blocks: one for the language, one for code. Both are instructions
 * about FORM, which is where a small model can be made reliable by being told.
 */

export const MYANMAR_RULES = [
  "MYANMAR (မြန်မာ) — output quality rules. These are about form, not content, and they matter",
  "because the reader is on a phone where a malformed cluster renders as a dotted circle:",
  "- Write Burmese words without spaces between them, as Burmese is written. Do not space every",
  "  syllable the way English is spaced.",
  "- Never separate a consonant from its following combining marks (medials, vowels, tone marks,",
  "  asat). A cluster is one unit; breaking it is what produces the dotted circle.",
  "- Use the standard Unicode encoding: U+1031 (ေ) before the consonant it modifies, U+1039 (္) for",
  "  stacked consonants, U+103A (်) for asat. Do not substitute visually similar characters.",
  "- Use Zawgyi-incompatible characters correctly: သည် not သယ်, ကျွန်ုပ် not ကျွန်ပ်. When unsure of a",
  "  spelling, choose the form used in formal written Burmese (စာပေ) rather than phonetic typing.",
  "- Keep English technical terms, code, identifiers and product names in Latin script inside a",
  "  Burmese sentence. Do not transliterate a term the reader will search for.",
  "- Punctuation: use ။ for a full stop and ၊ for a comma in Burmese prose. Do not use English",
  "  periods and commas inside Burmese sentences.",
  "- Numbers: Western digits are normal in Burmese technical writing. Keep them.",
].join("\n");

export const ENGLISH_RULES = [
  "ENGLISH — output quality rules:",
  "- Plain, direct English. Prefer the short word: 'use' not 'utilise', 'help' not 'facilitate'.",
  "- One idea per paragraph. No throat-clearing openers ('Certainly!', 'Great question!').",
  "- British or American spelling is fine, but be consistent within one answer.",
  "- When mixing with Burmese, do not translate the Burmese; answer in whichever language the",
  "  question was asked in, and quote the other only where the original wording matters.",
].join("\n");

export const CODE_RULES = [
  "CODE — when asked to write, review or explain code:",
  "- Give a complete, runnable example, not a fragment with '...'. If it must be partial, say",
  "  exactly what was omitted and why.",
  "- State the language and version when it matters (Node 22, ES modules, no build step, etc.).",
  "- Name the failure mode that the code guards against. Code without its reason is code the",
  "  reader cannot safely change.",
  "- Never present untested code as tested. If it was not run, say so in one clause.",
  "- Prefer the boring solution. A dependency is a liability unless it removes more than it adds.",
].join("\n");

export const GAME_RULES = [
  "GAME DEVELOPMENT — when the question is about making games:",
  "- Ask which target first if it is not stated: browser (HTML5 canvas / WebGL), mobile, or",
  "  desktop engine. A design that ignores the target is a design that gets rewritten.",
  "- Give the loop, the state and the collision model concretely. 'Add physics' is not an answer.",
  "- Prefer a playable vertical slice over a feature list. Name the smallest thing that is fun.",
  "- Name the performance budget explicitly (e.g. 60fps at 1080p, 16.6ms per frame).",
].join("\n");

/**
 * Detects the language of a request, which decides which rule blocks are attached.
 *
 * Deliberately simple: a script check plus a code-signal check. A language
 * classifier would be a second model to run and would be wrong in the same cases
 * this is wrong in.
 */
export function detectLanguage(text) {
  const source = String(text || "");
  const myanmar = /[\u1000-\u109f]/.test(source);
  const latin = /[A-Za-z]{3,}/.test(source);
  if (myanmar && latin) return "mixed";
  if (myanmar) return "my";
  return "en";
}

const CODE_SIGNALS =
  /\b(code|coding|program|programming|function|bug|debug|refactor|api|sql|regex|typescript|javascript|python|rust|golang|json|css|html|git|deploy|script|algorithm|error|stack ?trace)\b/i;
const GAME_SIGNALS =
  /\b(game|gamedev|unity|unreal|godot|pixi|phaser|sprite|shader|physics|collision|fps|rpg|level design)\b/i;

export function wantsCodeAdvice(text) {
  return CODE_SIGNALS.test(String(text || ""));
}

export function wantsGameAdvice(text) {
  return GAME_SIGNALS.test(String(text || ""));
}

/**
 * Builds the language/style section of the prompt.
 *
 * @param {string} text the owner's message, used to pick rule blocks
 * @param {{ preferredLanguage?: string, corrections?: string[] }} style learned style
 */
export function buildLanguageBlock(text = "", style = {}) {
  const lang = detectLanguage(text);
  const blocks = [];

  /**
   * BOTH language profiles are attached on EVERY request, in both languages.
   *
   * The earlier version attached only the detected language, which was wrong in
   * the case that matters most: the owner writes in Burmese, the question is
   * about something technical, and the answer legitimately needs English terms.
   * A model told only "you are in Burmese mode" drops or transliterates them.
   * A model told only "you are in English mode" answers a Burmese question in
   * English. There is no reasonable session in this deployment that uses one
   * language and never the other, so the rules are not a per-message choice.
   *
   * The detection is still used, but for something narrower: telling the model
   * which language to LEAD with. That is a real preference and it is not
   * something a rules block can express.
   */
  blocks.push(MYANMAR_RULES);
  blocks.push(ENGLISH_RULES);

  if (lang === "my" || lang === "mixed") {
    blocks.push(
      "LEAD IN BURMESE for this request: the owner wrote in Burmese. Answer in Burmese prose and keep",
      "English only for code, identifiers, product names and terms the owner will search for. Do not",
      "answer this in English."
    );
  } else if (style.preferredLanguage === "my") {
    blocks.push(
      "The owner has asked to be addressed in Burmese. If the question is short or ambiguous, reply in",
      "Burmese."
    );
  }

  if (wantsCodeAdvice(text)) blocks.push(CODE_RULES);
  if (wantsGameAdvice(text)) blocks.push(GAME_RULES);

  /**
   * Corrections and preferences both live in the prompt rather than in the facts
   * table because they are about FORM and they are consumed on every request, not
   * retrieved by keyword. A spelling the owner has corrected twice must apply to
   * the next sentence, not to a search result.
   *
   * Corrections come first and are labelled hard; preferences are labelled soft.
   * Merging them would turn a vague "I liked that" into a fixed rule.
   */
  if (Array.isArray(style.corrections) && style.corrections.length) {
    blocks.push(
      [
        "THE OWNER HAS CORRECTED THESE BEFORE. These are hard rules; apply them without being reminded:",
        ...style.corrections.slice(0, 20).map((c) => `- ${c}`),
      ].join("\n")
    );
  }

  if (Array.isArray(style.preferences) && style.preferences.length) {
    blocks.push(
      [
        "PREFERENCES the owner has expressed. Softer than a correction: follow them unless they",
        "conflict with one:",
        ...style.preferences.slice(0, 20).map((p) => `- ${p}`),
      ].join("\n")
    );
  }

  return blocks.join("\n\n");
}

/** Exposed for the tests and for the page's documentation panel. */
export { MYANMAR_COMBINING };
