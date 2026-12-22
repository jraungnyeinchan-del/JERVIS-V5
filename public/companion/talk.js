/** The rules of the conversation, free of any browser API so they can be tested. */

const REST =
  /နား(?:တော့|လိုက်|ဦး)?မယ်|နားပြီ|နားချင်ပြီ|ရပ်(?:တော့|လိုက်)|တော်ပြီ|အိပ်(?:တော့|လိုက်)?(?:ဦး)?မယ်|\bgood ?night\b|\bstop (?:talking|listening)\b|\bthat'?s all\b/i;
const NOT_REST = /မနား|မရပ်|မအိပ်|သတိပေး|ဘယ်|လား|\?/;

/** Only a short, plain sentence stops it; "အိပ်မယ်" inside a story does not. */
export function wantsRest(text) {
  const said = String(text || "").trim();
  return said.length <= 32 && REST.test(said) && !NOT_REST.test(said);
}

/** Seconds of silence before it speaks first, or null for "just listen". */
export function nextCheckin(rhythm, unanswered) {
  if (!rhythm || unanswered >= rhythm.limit) return null;
  return Math.min(rhythm.longest, rhythm.first * 2 ** unanswered);
}

/** Server-sent events from a fetch body: yields [event, data]. */
export async function* readEvents(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const event = /^event: (.*)$/m.exec(frame)?.[1] || "message";
        const data = /^data: (.*)$/m.exec(frame)?.[1];
        if (data) yield [event, JSON.parse(data)];
      }
      if (done) return;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}
