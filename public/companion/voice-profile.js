/**
 * ATHENA — JERVIS's voice identity, as a profile over the voices a device already has.
 *
 * The brief (docs/VOICE.md): a synthetic young-adult feminine voice, warm and clear,
 * in Burmese and English, at a natural rate, with balanced / bright / calm moods.
 * This is a design brief, not a trained voice model: there is no cloned or licensed
 * proprietary voice here. What can be done honestly on a phone is:
 *   - prefer a feminine, natural-sounding device voice for each language
 *     (on Microsoft Edge that is Nilar for Burmese and Ava/Jenny for English);
 *   - where the device has no Burmese voice, fall back to the on-device model
 *     (public/companion/tts-worker.js) exactly as before;
 *   - shape rate and pitch per mood, and let the owner pick the mood in Settings.
 *
 * Pure and dependency-free so the tests can run it without a browser.
 */

export const VOICE_PROFILES = {
  balanced: { label: "Athena — Warm & natural", rate: 1, pitch: 1 },
  bright: { label: "Athena — Bright & energetic", rate: 1.05, pitch: 1.08 },
  calm: { label: "Athena — Calm & gentle", rate: 0.95, pitch: 0.92 },
};

export const normalizeVoiceProfile = (value) => (Object.hasOwn(VOICE_PROFILES, value) ? value : "balanced");

/** The owner's own speed setting, shaped by the mood. SpeechSynthesis clamps 0.1–10; stay human. */
export function athenaRate(baseRate, profile = "balanced") {
  const base = Number(baseRate) || 1;
  return Math.min(2, Math.max(0.5, base * VOICE_PROFILES[normalizeVoiceProfile(profile)].rate));
}

/** Voice names that read as feminine on the platforms people actually use. */
const FEMININE = /\b(ava|jenny|nilar|zira|aria|sara|emma|joanna|amy|kendra|kimberly|samantha|serena|veena|heena|neerja|priya|zira|female|woman|girl)\b/i;
const MASCULINE = /\b(david|guy|christopher|eric|roger|ryan|andrew|brian|male|gentleman)\b/i;

/** How well one device voice fits Athena speaking `lang`. Higher is better. */
export function voiceScore(voice, lang = "my") {
  if (!voice || typeof voice.lang !== "string") return -Infinity;
  const wanted = String(lang).toLowerCase().replace("_", "-");
  const got = voice.lang.toLowerCase().replace("_", "-");
  if (!got.startsWith(wanted)) return -Infinity;
  let score = 50;
  if (got === wanted || got.startsWith(`${wanted}-`)) score += 50;
  const name = String(voice.name || "");
  if (FEMININE.test(name)) score += 40;
  else if (MASCULINE.test(name)) score -= 40;
  if (/natural|neural|premium|enhanced/i.test(name)) score += 20;
  if (voice.default) score += 5;
  if (voice.localService) score += 2;
  return score;
}

/** The best device voice for Athena in `lang`, or null when the device has none. */
export function pickVoice(voices = [], lang = "my", profile = "balanced") {
  void profile; // every Athena mood prefers the same voice; mood shapes rate/pitch only
  let best = null;
  let bestScore = -Infinity;
  for (const voice of voices || []) {
    const score = voiceScore(voice, lang);
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }
  return bestScore === -Infinity ? null : best;
}
