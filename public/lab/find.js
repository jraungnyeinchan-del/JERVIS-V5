/** Finding things by words. Burmese has no spaces between words, so it goes by syllable. */

const digits = (text) => text.replace(/[၀-၉]/g, (c) => String(c.charCodeAt(0) - 0x1040));
export const plain = (text) => digits(String(text || "").normalize("NFC")).toLowerCase().replace(/\s+/g, " ").trim();

/** What the search box uses: every word typed must be there. */
export const matches = (query, text) => plain(query).split(" ").every((word) => text.includes(word));

// Asking words, not what is being asked for.
const FILLER = /သိုလှောင်(?:ခန်း|ရုံ)?|သိမ်းထား(?:တဲ့|တာ|တယ်)?|ရှာ(?:ပေး|ပြ|ကြည့်)?|ဖတ်ပြ|ပြောပြ|ဘာတွေ|ဘာလဲ|ဘယ်လို|ရှိလား|ရှိတယ်|ရှိလဲ|ထဲ(?:မှာ|က)?|ငါ့?|အကြောင်း|ပေးပါ|ဦး|နော်|လား|လဲ|တွေ|storeroom|stored?|saved?|find|search|about|what|did|the|my|in/g;

const syllables = (text) =>
  text.replace(/(္?)([က-ဪဿ])(?!့?[်္])/g, (m, stacked, c) => (stacked ? m : ` ${c}`)).match(/[က-ၟ]+|[a-z0-9]+/g) || [];

/** Clues from a spoken question: neighbouring Burmese syllables, whole Latin words and numbers. */
export function clues(question) {
  const found = new Set();
  // A gap where filler was, so its neighbours do not become a false pair.
  for (const piece of plain(question).replace(FILLER, "|").split(/[|၊။?!,.\s]+/)) {
    const parts = syllables(piece);
    parts.forEach((s, i) => {
      if (/[a-z0-9]/.test(s)) s.length > 1 && found.add(s);
      else if (/^[က-ၟ]/.test(parts[i + 1] || "")) found.add(s + parts[i + 1]);
      else if (parts.length === 1) found.add(s);
    });
  }
  return [...found];
}

export const score = (wanted, title, text) =>
  wanted.reduce((sum, clue) => sum + (plain(title).includes(clue) ? 2 : 0) + (text.includes(clue) ? 1 : 0), 0);
