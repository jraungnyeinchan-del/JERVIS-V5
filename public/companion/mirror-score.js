import { spellNumbers } from "./speech-text.js";

const bare = (text) =>
  spellNumbers(String(text || "").normalize("NFC").toLowerCase()).replace(/[^\p{L}\p{M}\p{N}]/gu, "");

/** 0–100: how much of what was spoken came back when it was heard again. */
export function similarity(said, heard) {
  const a = [...bare(said)];
  const b = [...bare(heard)];
  if (!a.length) return 0;
  let row = b.map((_, i) => i + 1);
  row.unshift(0);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return Math.max(0, Math.round((1 - row[b.length] / Math.max(a.length, b.length)) * 100));
}

/** Plain facts about a reply, so a report does not depend on anyone's taste. */
export function describeReply(text) {
  const letters = [...String(text || "").matchAll(/\p{L}/gu)].map((m) => m[0]);
  const burmese = letters.filter((c) => c >= "\u1000" && c <= "\u109f").length;
  return {
    burmesePercent: letters.length ? Math.round((burmese / letters.length) * 100) : 0,
    // Literary endings are the usual sign of a model that writes instead of talking.
    literary: /(?:သည်|မည်|၏|၍)(?=[။၊\s]|$)/u.test(text),
    markdown: /[*#`]|^\s*[-\d]+[.)]\s/m.test(text),
    sentences: (String(text).match(/[။.!?]+/g) || []).length || 1,
  };
}
