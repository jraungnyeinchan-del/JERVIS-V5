/**
 * "နောက် မိနစ် ၃၀ နေရင် ရေသောက်ဖို့ သတိပေးပါ" -> { note, dueAt }
 *
 * WHY THIS IS NOT LEFT TO THE MODEL
 * A reminder is a promise with a time in it. A model that misreads ၈ နာရီ makes
 * a missed appointment, so the common spoken forms are read by arithmetic, and
 * everything else returns null and becomes a question.
 *
 * THE AMBIGUITY THAT MATTERS: ၈ နာရီ is both "8 o'clock" and "8 hours". It counts
 * as a duration only with a word that makes it one (နောက်, ကြာရင်, နေရင် ...), and as
 * a clock time only with a part of the day (မနက်, ည ...). With neither, ask.
 */

const INTENT = /သတိပေး|နှိုးပေး|နှိုးပါ|\bremind\b/i;

const DIGIT_WORDS = {
  "တစ်": 1, "နှစ်": 2, "သုံး": 3, "လေး": 4, "ငါး": 5,
  "ခြောက်": 6, "ခုနစ်": 7, "ခုနှစ်": 7, "ရှစ်": 8, "ကိုး": 9,
};
const D = Object.keys(DIGIT_WORDS).sort((a, b) => b.length - a.length).join("|");
// ဆယ့် has two encodings of the same thing; everything is compared in NFC.
const TEN = "ဆယ့်".normalize("NFC") + "|ဆယ်";
const NUM = `(?:\\d{1,3}|(?:${D})?(?:${TEN})(?:${D})?|${D})`;

const UNITS = { "မိနစ်": "m", "နာရီ": "h", "ရက်": "d", "ပတ်": "w", minute: "m", hour: "h", day: "d", week: "w" };
const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

export function wantsReminder(text) {
  return INTENT.test(String(text || ""));
}

function westernDigits(text) {
  return text.replace(/[၀-၉]/g, (c) => String(c.charCodeAt(0) - 0x1040));
}

export function spokenNumber(raw) {
  const text = String(raw || "").normalize("NFC").trim();
  if (/^\d+$/.test(text)) return Number(text);
  if (Object.hasOwn(DIGIT_WORDS, text)) return DIGIT_WORDS[text];
  const m = new RegExp(`^(${D})?(?:${TEN})(${D})?$`).exec(text);
  if (!m) return null;
  return (m[1] ? DIGIT_WORDS[m[1]] : 1) * 10 + (m[2] ? DIGIT_WORDS[m[2]] : 0);
}

function tidyNote(text) {
  const note = text
    .replace(/\bremind me\b( to)?/gi, " ")
    .replace(/(?:ငါ့ကို|ကျွန်တော့်ကို|ကျွန်မကို)/g, " ")
    .replace(/(?:လို့|ဖို့|ရန်)?\s*(?:သတိပေး|နှိုး)[^\s။]*/g, " ")
    .replace(/[။၊,.!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return note.slice(0, 160);
}

function duration(source) {
  let m = new RegExp(`(?:နောက်(?:ထပ်)?\\s*)?(?:နာရီဝက်|(${NUM})\\s*နာရီ\\s*ခွဲ)\\s*(?:လောက်)?\\s*(?:ကြာ|နေ|အကြာ)[^\\s]*`).exec(source);
  if (m) {
    const hours = m[1] ? spokenNumber(m[1]) : 0;
    return { ms: hours * UNIT_MS.h + 30 * UNIT_MS.m, match: m[0] };
  }
  m = /\bin (\d{1,3}) (minute|hour|day|week)s?\b/i.exec(source);
  if (m) return { ms: Number(m[1]) * UNIT_MS[UNITS[m[2].toLowerCase()]], match: m[0] };

  // Both orders are natural: ၃၀ မိနစ် and မိနစ် ၃၀.
  const units = "မိနစ်|နာရီ|ရက်|ပတ်";
  const core = `(?:(${NUM})\\s*(${units})|(${units})\\s*(${NUM}))`;
  m = new RegExp(`(နောက်(?:ထပ်)?\\s*)?${core}\\s*(?:လောက်)?\\s*((?:ကြာ|နေ|အကြာ|အတွင်း)[^\\s]*)?`).exec(source);
  if (!m || (!m[1] && !m[6])) return null;
  const n = spokenNumber(m[2] || m[5]);
  if (!n) return null;
  return { ms: n * UNIT_MS[UNITS[m[3] || m[4]]], match: m[0] };
}

function clockTime(source, now, offsetMinutes) {
  const m = new RegExp(
    `(မနက်ဖြန်|ဒီနေ့|ဒီည)?\\s*(မနက်|နေ့လယ်|နေ့လည်|ညနေ|ည)?\\s*(${NUM})\\s*နာရီ\\s*(ခွဲ|(${NUM})\\s*မိနစ်)?\\s*(?:မှာ|ကျရင်|ကျ|ရောက်ရင်)?`
  ).exec(source);
  if (!m) return null;
  const part = m[2] || (m[1] === "ဒီည" ? "ည" : "");
  let hour = spokenNumber(m[3]);
  if (!part || !hour || hour > 12) return null;
  const minute = m[4] === "ခွဲ" ? 30 : m[5] ? spokenNumber(m[5]) : 0;
  if (minute === null || minute > 59) return null;

  if (part === "မနက်") hour %= 12;
  else if (part === "ည") hour = hour === 12 ? 24 : hour < 5 ? hour + 24 : hour + 12;
  else hour = hour === 12 ? 12 : hour >= 10 && part !== "ညနေ" ? hour : hour + 12;

  const local = new Date(now.getTime() + offsetMinutes * 60_000);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  let due = midnight + (hour * 60 + minute - offsetMinutes) * 60_000;
  if (m[1] === "မနက်ဖြန်") due += UNIT_MS.d;
  else if (due <= now.getTime()) {
    // "ဒီနေ့ မနက် ၈ နာရီ" said at noon is a mistake to ask about, not tomorrow.
    if (m[1]) return null;
    due += UNIT_MS.d;
  }
  return { at: due, match: m[0] };
}

/** @returns {{note: string, dueAt: string} | null} null = no clear time; ask. */
export function parseSpokenReminder(text, { now = new Date(), offsetMinutes = 390 } = {}) {
  if (!wantsReminder(text)) return null;
  const source = westernDigits(String(text).normalize("NFC")).slice(0, 400);

  const rel = duration(source);
  const clock = rel ? null : clockTime(source, now, offsetMinutes);
  if (!rel && !clock) return null;

  const due = rel ? now.getTime() + rel.ms : clock.at;
  const note = tidyNote(source.replace((rel || clock).match, " "));
  return { note: note || "သတိပေးဖို့ ပြောထားတာ", dueAt: new Date(due).toISOString() };
}
