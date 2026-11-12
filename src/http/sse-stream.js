/**
 * Server-Sent Events relay shared by /api/chat and /api/ai/stream.
 *
 * WHY THIS IS A MODULE AND NOT TWO COPIES
 * Both endpoints had their own hand-written ReadableStream, and both had the
 * same defect: nothing tied the lifetime of the provider request to the
 * lifetime of the client connection. When the owner closed the phone tab, the
 * browser dropped the socket, the runtime cancelled the response body -- and
 * the provider carried on generating tokens into a stream nobody would ever
 * read. Tokens are billed; the owner paid for text that was thrown away.
 *
 * Measured before the fix: 400 ms after `request.signal` aborted, the upstream
 * ReadableStream's `cancel()` had still not been called.
 *
 * THE TWO HALVES OF CANCELLATION
 *   - `cancel()` on our own stream fires when the consumer (the runtime) throws
 *     the body away. It is synchronous and reliable.
 *   - `request.signal` aborts on client disconnect. It is NOT available when the
 *     stream is constructed, because the Response does not exist yet, so it has
 *     to be attached as a listener.
 * Both funnel into one AbortController whose signal is handed to the provider
 * call, so either direction stops the spend.
 *
 * The listener is deliberately never removed: removing it once the Response is
 * built would leave the stream uncancellable, which is the original bug.
 */

const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  connection: "keep-alive",
};

/**
 * @param {object} params
 * @param {Request} params.request the incoming request; its signal aborts on disconnect
 * @param {AbortSignal} [params.externalSignal] test/runtime seam, linked in too
 * @param {(send: (event: string, data: unknown) => void, signal: AbortSignal) => Promise<void>} params.run
 *   produces the stream, calling `send` per frame and honouring `signal`
 * @param {(send: (event: string, data: unknown) => void, error: unknown) => void} params.onError
 *   turns a thrown error into a final frame; headers are already sent so a 5xx
 *   status is impossible at this point
 * @returns {Response}
 */
export function createSseResponse({ request, externalSignal, run, onError, onDone, onDoneError }) {
  const encoder = new TextEncoder();
  const abort = new AbortController();

  const link = (signal) => {
    if (!signal) return;
    if (signal.aborted) abort.abort();
    else signal.addEventListener("abort", () => abort.abort());
  };
  link(request?.signal);
  link(externalSignal);

  const stream = new ReadableStream({
    cancel() {
      abort.abort();
    },
    async start(controller) {
      const send = (event, data) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // The client is gone and the controller is closed; the enqueue would
          // throw anyway. Swallowing it here lets `finally` still run and stop
          // the provider.
        }
      };

      let failed = false;
      try {
        await run(send, abort.signal);
      } catch (error) {
        failed = true;
        try {
          onError(send, error);
        } catch {
          /* nothing left to report to */
        }
      } finally {
        // Persisting the turn belongs here rather than in `run`, because `run`
        // returns as soon as the provider stops -- including when the client
        // disconnected mid-answer. A half answer is still worth storing, and a
        // cancelled request must not skip the write entirely.
        //
        // Deliberately NOT awaited: the response body must close now, not after
        // a database round trip. ctx.waitUntil is not available here (this module
        // has no ctx), so the promise is left to settle on its own; the write is
        // a best-effort copy of something the page already holds.
        if (typeof onDone === "function") {
          Promise.resolve()
            .then(() => onDone({ failed, aborted: abort.signal.aborted }))
            .catch((error) => {
              // A lost copy is not a lost answer, so this never fails the
              // response -- but a swallowed ReferenceError here once discarded
              // every learned fact with no symptom at all. The seam lets a test
              // observe it without changing production behaviour.
              if (typeof onDoneError === "function") onDoneError(error);
            });
        }
        try {
          controller.close();
        } catch {
          /* already closed or cancelled */
        }
      }
    },
  });

  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}
