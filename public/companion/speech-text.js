/**
 * Turns a written reply into pieces a voice can actually say.
 *
 * The on-device Burmese model knows 56 symbols: Burmese letters, a space and an
 * apostrophe. Digits, ။ and every Latin letter are silently DROPPED by it, so
 * "၈ နာရီ" would be spoken as "နာရီ". Everything here exists to stop that.
 */

const VOCAB = {
  " ": 56, "'": 51, "က": 7, "ခ": 21, "ဂ": 41, "င": 8, "စ": 20, "ဆ": 30, "ဇ": 39, "ဈ": 55, "ဉ": 37, "ည": 13,
  "ဋ": 50, "ဌ": 49, "ဍ": 53, "ဏ": 43, "တ": 9, "ထ": 26, "ဒ": 40, "ဓ": 45, "န": 16, "ပ": 19, "ဖ": 27, "ဗ": 44,
  "ဘ": 34, "မ": 11, "ယ": 29, "ရ": 14, "လ": 17, "ဝ": 35, "သ": 6, "ဟ": 33, "အ": 15, "ဣ": 52, "ဤ": 38, "ဥ": 47,
  "ဦ": 42, "ဧ": 46, "ဩ": 48, "ါ": 25, "ာ": 1, "ိ": 3, "ီ": 31, "ု": 2, "ူ": 23, "ေ": 5, "ဲ": 32, "ံ": 28,
  "့": 10, "း": 4, "္": 36, "်": 0, "ျ": 22, "ြ": 12, "ွ": 24, "ှ": 18, "ဿ": 54,
};

/** Letters the model never learned, written with ones that sound the same. */
const RESPELL = [
  ["၎င်း", "လည်းကောင်း"], ["၌", "နှိုက်"], ["၍", "ရွေ့"], ["၏", "အိ"],
  ["ဪ", "အော်"], ["ဃ", "ဂ"], ["ဎ", "ဒ"], ["ဠ", "လ"],
];

const ONES = ["", "တစ်", "နှစ်", "သုံး", "လေး", "ငါး", "ခြောက်", "ခုနစ်", "ရှစ်", "ကိုး"];
const DIGITS = ["သုည", ...ONES.slice(1)];
// [value, name when nothing follows, name when something does (creaky tone)]
const PLACES = [
  [100_000, "သိန်း", "သိန်း"], [10_000, "သောင်း", "သောင်း"], [1_000, "ထောင်", "ထောင့်"],
  [100, "ရာ", "ရာ့"], [10, "ဆယ်", "ဆယ့်"],
];

export function burmeseNumber(value) {
  let n = Math.trunc(Number(value));
  if (!Number.isFinite(n) || n < 0) return "";
  if (n === 0) return DIGITS[0];
  let out = "";
  if (n >= 1_000_000) {
    out += `${burmeseNumber(Math.floor(n / 1_000_000))}သန်း`;
    n %= 1_000_000;
  }
  for (const [size, alone, joined] of PLACES) {
    const digit = Math.floor(n / size);
    n %= size;
    // ဆယ့်ငါး, not တစ်ဆယ့်ငါး, when the ten starts the number.
    if (digit) out += (size === 10 && digit === 1 && !out ? "" : ONES[digit]) + (n ? joined : alone);
  }
  return out + ONES[n];
}

const digitByDigit = (s) => [...s].map((c) => DIGITS[Number(c)]).join(" ");

/** Every number in a Burmese run becomes words. */
export function spellNumbers(text) {
  return text
    .replace(/[၀-၉]/g, (c) => String(c.charCodeAt(0) - 0x1040))
    .replace(/(\d),(?=\d{3})/g, "$1")
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (_, h, m) =>
      `${burmeseNumber(h)}နာရီ${m === "30" ? "ခွဲ" : Number(m) ? ` ${burmeseNumber(m)}မိနစ်` : ""}`)
    .replace(/(\d+)\.(\d+)/g, (_, a, b) => `${burmeseNumber(a)} ဒသမ ${digitByDigit(b)}`)
    // Phone numbers and other codes are read one digit at a time.
    .replace(/\d+/g, (d) => (d.length > 9 || (d.length > 1 && d[0] === "0") ? digitByDigit(d) : burmeseNumber(d)))
    .replace(/\s*%/g, " ရာခိုင်နှုန်း");
}

/** Text exactly as the Burmese model will receive it. */
export function toModelText(text) {
  let out = spellNumbers(text.normalize("NFC"));
  for (const [from, to] of RESPELL) out = out.split(from).join(to);
  return [...out.replace(/[၊,;:()"“”–—-]/g, " ")]
    .filter((c) => Object.hasOwn(VOCAB, c))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** Model ids, with a blank before, between and after every symbol (VITS add_blank). */
export function toModelIds(text) {
  const ids = [0];
  for (const c of toModelText(text)) ids.push(VOCAB[c], 0);
  return ids.length > 1 ? ids : [];
}

/** What a person would say, without what only a screen can show. */
export function stripForSpeech(text) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[*_`#>|~]+/g, "")
    .replace(/\p{Extended_Pictographic}|\u200d|\ufe0f/gu, "")
    .replace(/[ \t]+/g, " ");
}

const MAX_PIECE = 90;

/**
 * Pulls finished sentences off the front of a growing reply so speaking can
 * start before the model stops writing.
 * @returns {{ready: string[], rest: string}}
 */
export function takeSentences(buffer, final = false) {
  const ready = [];
  let rest = buffer;
  for (;;) {
    // A full stop only ends a sentence before a space, so 3.5 and v1.2 survive.
    const m = /[။!?\n]+|\.(?=\s)/.exec(rest);
    if (!m) break;
    const piece = rest.slice(0, m.index + m[0].length).trim();
    rest = rest.slice(m.index + m[0].length);
    if (/[\p{L}\p{N}]/u.test(piece)) ready.push(piece);
  }
  if (final && /[\p{L}\p{N}]/u.test(rest)) {
    ready.push(rest.trim());
    rest = "";
  }
  return { ready, rest };
}

/** Splits a long sentence at ၊ or a space, never inside a syllable. */
function shorten(text) {
  const out = [];
  let rest = text.trim();
  while (rest.length > MAX_PIECE) {
    const window = rest.slice(0, MAX_PIECE);
    const comma = window.lastIndexOf("၊");
    const cut = comma > 20 ? comma + 1 : window.lastIndexOf(" ") + 1;
    if (cut < 10) break;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * One sentence -> runs of one language each, because no single free voice reads
 * both. Numbers join whichever language they sit next to.
 * @returns {Array<{lang: "my"|"en", text: string}>}
 */
export function splitLanguages(sentence) {
  const text = stripForSpeech(sentence).trim();
  if (!/[\u1000-\u109f]/.test(text)) return /[A-Za-z0-9]/.test(text) ? [{ lang: "en", text }] : [];

  const runs = [];
  const latin = /[A-Za-z][A-Za-z0-9'’.+#/&-]*(?:[ ,]+(?:[A-Za-z][A-Za-z0-9'’.+#/&-]*|\d+(?![\d\s]*[\u1000-\u109f])))*/g;
  let at = 0;
  const burmese = (part) => {
    for (const piece of shorten(part)) if (toModelText(piece)) runs.push({ lang: "my", text: piece });
  };
  for (const m of text.matchAll(latin)) {
    burmese(text.slice(at, m.index));
    runs.push({ lang: "en", text: m[0].replace(/[.,]+$/, "") });
    at = m.index + m[0].length;
  }
  burmese(text.slice(at));
  return runs;
}
