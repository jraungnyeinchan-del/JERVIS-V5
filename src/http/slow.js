/**
 * An answer that takes minutes, on a phone line that drops when it hears nothing. Spaces are
 * sent while the work goes on (JSON allows them before it starts), then the real body. The
 * status is 200 by then, so a failure is told by `ok: false` in the body.
 * @param {(signal: AbortSignal) => Promise<Response>} work aborted when nobody listens any more
 */
export function slowly(work, everyMs = 8_000) {
  const gone = new AbortController();
  const text = new TextEncoder();
  let timer;
  const body = new ReadableStream({
    async start(out) {
      const say = (words) => { try { out.enqueue(text.encode(words)); } catch { /* the line is gone */ } };
      say(" ");
      timer = setInterval(() => say(" "), everyMs);
      try {
        say(await (await work(gone.signal)).text());
      } catch (error) {
        console.error("[slow]", error?.message);
        say(JSON.stringify({ ok: false, error: "It failed.", code: "internal_error" }));
      }
      clearInterval(timer);
      try { out.close(); } catch { /* already closed */ }
    },
    cancel() {
      clearInterval(timer);
      gone.abort();
    },
  });
  return new Response(body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
