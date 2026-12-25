import test from "node:test";
import { assert } from "./helpers.js";
import { VOICE_PROFILES, athenaRate, normalizeVoiceProfile, pickVoice, voiceScore } from "../public/companion/voice-profile.js";

const voice = (name, lang, extra = {}) => ({ name, lang, ...extra });

test("athena: a feminine natural voice wins for each language", () => {
  const myVoices = [
    voice("Microsoft David - English (United States)", "en-US"),
    voice("Some Burmese Voice", "my-MM"),
    voice("Microsoft Nilar - Burmese (Myanmar)", "my-MM"),
    voice("Microsoft AvaMultilingual - English", "en-US"),
  ];
  assert.equal(pickVoice(myVoices, "my").name, "Microsoft Nilar - Burmese (Myanmar)");
  assert.equal(pickVoice(myVoices, "en").name, "Microsoft AvaMultilingual - English");
  assert.equal(pickVoice(myVoices, "th"), null, "no Thai voice is invented");
  assert.ok(voiceScore(voice("Microsoft Jenny - English", "en-US"), "en") > voiceScore(voice("Microsoft Guy - English", "en-US"), "en"));
});

test("athena: moods shape rate and pitch, and anything unknown falls back to balanced", () => {
  assert.deepEqual([VOICE_PROFILES.balanced.rate, VOICE_PROFILES.balanced.pitch], [1, 1]);
  assert.ok(VOICE_PROFILES.bright.pitch > 1 && VOICE_PROFILES.bright.rate > 1);
  assert.ok(VOICE_PROFILES.calm.pitch < 1 && VOICE_PROFILES.calm.rate < 1);
  assert.equal(normalizeVoiceProfile("shouty"), "balanced");
  assert.equal(normalizeVoiceProfile(undefined), "balanced");
  assert.equal(athenaRate(1, "bright"), 1.05);
  assert.equal(athenaRate(0.85, "calm"), 0.85 * 0.95);
  assert.equal(athenaRate(5, "bright"), 2, "clamped to a human range");
  assert.equal(athenaRate("nonsense", "nope"), 1);
});
