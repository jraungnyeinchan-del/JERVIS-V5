import { PERSONA, normalizeProfile } from "./persona.js";
import { normalizeVoiceProfile } from "./voice-profile.js";

/**
 * THE COMPANION'S SETTINGS — one pure module for what the phone remembers.
 *
 * `app.js` used to inline these defaults, parse whatever JSON happened to be in
 * localStorage, and trust the form blindly. Now every read goes through
 * `normalizeCompanionSettings`, so a damaged, hand-edited or very old stored
 * blob can never put a nonsense rate, an unknown tone, or a non-array history
 * into the talk loop. Pure and storage-agnostic: the tests run it in Node with
 * a fake storage object, and the browser passes the real localStorage.
 */

export const SETTINGS_STORE_KEY = "companion";

export const CHECKIN_MODES = ["often", "sometimes", "never"];

/** Human range for the voice-speed slider: slow enough to follow, never silly. */
export const RATE_MIN = 0.7;
export const RATE_MAX = 1.4;
export const RATE_STEP = 0.05;

/** Clamp any stored/typed rate into the slider's range, snapped to its step. */
export function normalizeRate(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  const clamped = Math.min(RATE_MAX, Math.max(RATE_MIN, n));
  return Number((Math.round(clamped / RATE_STEP) * RATE_STEP).toFixed(2));
}

/** "1.05×" — how the slider's current value is shown next to the control. */
export const rateValueText = (value) => `${normalizeRate(value).toFixed(2)}×`;

export const COMPANION_DEFAULTS = Object.freeze({
  name: PERSONA.name,
  callMe: "",
  tone: "friend",
  checkin: "often",
  rate: 1,
  voiceProfile: "balanced",
  lang: "my",
  textOnly: false,
  history: [],
});

/**
 * Anything in, trustworthy settings out. Unknown keys are dropped (they could
 * be from a future version; keeping them silently would hide a mismatch),
 * the profile fields are cleaned by persona.js, and `history` is copied so
 * callers cannot mutate the stored original by accident.
 */
export function normalizeCompanionSettings(raw = {}) {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const profile = normalizeProfile(input);
  return {
    ...COMPANION_DEFAULTS,
    name: profile.name,
    callMe: profile.callMe,
    tone: profile.tone,
    checkin: CHECKIN_MODES.includes(input.checkin) ? input.checkin : COMPANION_DEFAULTS.checkin,
    rate: normalizeRate(input.rate),
    voiceProfile: normalizeVoiceProfile(input.voiceProfile),
    lang: input.lang === "en" ? "en" : "my",
    textOnly: input.textOnly === true,
    history: Array.isArray(input.history) ? [...input.history] : [],
  };
}

/** Read + repair the stored settings. Falls back to defaults on any problem. */
export function loadCompanionSettings(storage, key = SETTINGS_STORE_KEY) {
  try {
    const text = storage?.getItem?.(key);
    if (!text) return normalizeCompanionSettings();
    return normalizeCompanionSettings(JSON.parse(text));
  } catch {
    return normalizeCompanionSettings();
  }
}

/** Persist normalized settings. Returns false when storage is unavailable. */
export function saveCompanionSettings(storage, settings, key = SETTINGS_STORE_KEY) {
  try {
    if (!storage?.setItem) return false;
    storage.setItem(key, JSON.stringify(normalizeCompanionSettings(settings)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Honest Burmese labels for what `mouth.burmeseStatus()` found on this device.
 * The settings panel shows one of these verbatim, so the owner can see which
 * voice path will actually speak instead of guessing from a grey button.
 */
export const VOICE_STATUS_TEXT = Object.freeze({
  device: "မြန်မာအသံ ဒီဖုန်းထဲမှာ ရှိပြီးသား — ဒေါင်းစရာ မလိုဘူး။",
  ready: "ဒေါင်းထားတဲ့ မြန်မာအသံ အဆင်သင့်ဖြစ်ပြီ။",
  cached: "မြန်မာအသံဖိုင်ကို ဒီဖုန်းမှာ သိမ်းထားပြီးပြီ — “အသံ စမ်းမယ်” နှိပ်ရင် ဖွင့်မယ်။",
  missing: "မြန်မာအသံ မရှိသေးဘူး — တစ်ခါ ဒေါင်းမှ အသံ ထွက်မယ်။ မဒေါင်းရင် စာပဲ ပြမယ်။",
});

export const voiceStatusText = (status) => VOICE_STATUS_TEXT[status] || VOICE_STATUS_TEXT.missing;

/** The one line the settings panel's “အသံ စမ်းမယ်” button speaks. */
export function voiceTestLine(lang = "my") {
  return lang === "en" ? "Hello. How are you today?" : "မင်္ဂလာပါ။ ဒီနေ့ ဘယ်လိုနေလဲ။";
}
