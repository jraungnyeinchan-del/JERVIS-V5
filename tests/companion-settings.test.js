import test from "node:test";
import { assert } from "./helpers.js";
import {
  COMPANION_DEFAULTS,
  SETTINGS_STORE_KEY,
  loadCompanionSettings,
  normalizeCompanionSettings,
  normalizeRate,
  rateValueText,
  saveCompanionSettings,
  voiceStatusText,
  voiceTestLine,
} from "../public/companion/settings.js";

const fakeStorage = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
};

test("settings: nothing stored yet means the documented defaults", () => {
  assert.deepEqual(normalizeCompanionSettings(), COMPANION_DEFAULTS);
  assert.deepEqual(loadCompanionSettings(fakeStorage()), COMPANION_DEFAULTS);
  assert.deepEqual(loadCompanionSettings(null), COMPANION_DEFAULTS);
});

test("settings: a damaged or hostile stored blob is repaired, never trusted", () => {
  const hostile = {
    name: "  ဂျာဗစ်!!!  ",
    callMe: 42,
    tone: "emperor",
    checkin: "always",
    rate: 99,
    voiceProfile: "shouty",
    lang: "klingon",
    textOnly: "yes",
    history: "not-an-array",
    futureKey: "drop me",
  };
  const clean = normalizeCompanionSettings(hostile);
  assert.equal(clean.tone, "friend", "unknown tone falls back");
  assert.equal(clean.checkin, "often", "unknown check-in falls back");
  assert.equal(clean.rate, 1.4, "rate clamps to the slider maximum");
  assert.equal(clean.voiceProfile, "balanced", "unknown voice mood falls back");
  assert.equal(clean.lang, "my", "unknown language falls back to Burmese");
  assert.equal(clean.textOnly, false, "only a real boolean opts into text-only");
  assert.deepEqual(clean.history, [], "a non-array history is dropped");
  assert.equal("futureKey" in clean, false, "unknown keys do not survive a repair");

  const broken = fakeStorage({ [SETTINGS_STORE_KEY]: "{not json" });
  assert.deepEqual(loadCompanionSettings(broken), COMPANION_DEFAULTS, "corrupt JSON starts fresh");
});

test("settings: rate snaps to the slider step and stays human", () => {
  assert.equal(normalizeRate(0.85), 0.85);
  assert.equal(normalizeRate(1.03), 1.05);
  assert.equal(normalizeRate(1.02), 1);
  assert.equal(normalizeRate(0.1), 0.7);
  assert.equal(normalizeRate(5), 1.4);
  assert.equal(normalizeRate("nonsense"), 1);
  assert.equal(normalizeRate(undefined), 1);
  assert.equal(rateValueText(1.05), "1.05×");
  assert.equal(rateValueText(9), "1.40×");
});

test("settings: valid choices survive a save/load round trip on the same storage", () => {
  const storage = fakeStorage();
  const wanted = {
    ...COMPANION_DEFAULTS,
    name: "အေးမြတ်",
    callMe: "သူငယ်ချင်း",
    tone: "sister",
    checkin: "sometimes",
    rate: 1.15,
    voiceProfile: "calm",
    lang: "en",
    textOnly: true,
    history: [{ role: "user", content: "hi" }],
  };
  assert.equal(saveCompanionSettings(storage, wanted), true);
  const loaded = loadCompanionSettings(storage);
  assert.deepEqual(loaded, wanted);
  loaded.history.push({ role: "user", content: "mutated" });
  assert.equal(loadCompanionSettings(storage).history.length, 1, "loaded history is a copy, not the stored array");
  assert.equal(saveCompanionSettings(null, wanted), false, "no storage is reported, not hidden");
});

test("voice settings: every mouth status gets an honest, distinct label", () => {
  const labels = ["device", "ready", "cached", "missing"].map(voiceStatusText);
  assert.equal(new Set(labels).size, 4, "the owner can tell the four paths apart");
  for (const label of labels) assert.ok(label.length > 10, "label says something useful");
  assert.match(voiceStatusText("something-else"), /မရှိသေးဘူး/, "unknown status never claims a voice exists");
  assert.match(voiceTestLine("my"), /မင်္ဂလာပါ/);
  assert.equal(voiceTestLine("en"), "Hello. How are you today?");
});
