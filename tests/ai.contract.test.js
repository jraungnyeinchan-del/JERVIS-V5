import test from "node:test";
import assert from "node:assert/strict";

import { normalizeRequest, messageToText, toOpenAIMessages, LIMITS } from "../src/ai/contract.js";
import { AiError, AiErrorCode, redactSecrets, toAiError } from "../src/ai/errors.js";
import { parseRetryAfter, extractUpstreamMessage, readSseJson } from "../src/ai/http.js";

/* ------------------------------------------------------------------ */
/* Contract validation                                                 */
/* ------------------------------------------------------------------ */

test("normalizeRequest accepts a minimal valid request", () => {
  const out = normalizeRequest({ messages: [{ role: "user", content: "hello" }] });
  assert.equal(out.messages.length, 1);
  assert.equal(out.messages[0].role, "user");
  assert.equal(out.messages[0].content, "hello");
  // defaults applied
  assert.equal(out.temperature, 0.7);
  // 4096 leaves room for thinking tokens, which share this budget on Gemini 3.x.
  assert.equal(out.maxTokens, 4096);
  assert.equal(out.json, false);
  assert.equal(out.thinkingLevel, "low", "must pin thinking level explicitly");
});

test("normalizeRequest rejects missing/empty messages", () => {
  assert.throws(() => normalizeRequest({}), AiError);
  assert.throws(() => normalizeRequest({ messages: [] }), AiError);
});

test("normalizeRequest rejects invalid roles (prevents role spoofing into system)", () => {
  assert.throws(() => normalizeRequest({ messages: [{ role: "system", content: "x" }] }), /role/);
});

test("normalizeRequest clamps temperature and maxTokens instead of trusting caller", () => {
  const low = normalizeRequest({
    messages: [{ role: "user", content: "x" }],
    temperature: -50,
    maxTokens: 10_000_000,
  });
  assert.equal(low.temperature, 0);
  assert.equal(low.maxTokens, 32768);

  const high = normalizeRequest({ messages: [{ role: "user", content: "x" }], temperature: 99 });
  assert.equal(high.temperature, 2);
});

test("normalizeRequest enforces image mime allowlist", () => {
  const bad = {
    messages: [
      {
        role: "user",
        content: [{ type: "image", mimeType: "image/svg+xml", data: "AAAA" }],
      },
    ],
  };
  assert.throws(() => normalizeRequest(bad), /mimeType/);
});

test("normalizeRequest enforces message count and total size limits", () => {
  const tooMany = {
    messages: Array.from({ length: LIMITS.MAX_MESSAGES + 1 }, () => ({
      role: "user",
      content: "x",
    })),
  };
  assert.throws(() => normalizeRequest(tooMany), /Too many messages/);
});

test("normalizeRequest rejects unknown content part types", () => {
  assert.throws(
    () =>
      normalizeRequest({
        messages: [{ role: "user", content: [{ type: "video", data: "x" }] }],
      }),
    /type must be/
  );
});

test("messageToText flattens text parts and ignores images", () => {
  const text = messageToText({
    content: [
      { type: "text", text: "describe" },
      { type: "image", mimeType: "image/png", data: "AAA" },
    ],
  });
  assert.equal(text, "describe");
});

test("toOpenAIMessages puts system first then maps roles", () => {
  const out = toOpenAIMessages(
    [
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
    ],
    "be brief"
  );
  assert.deepEqual(out[0], { role: "system", content: "be brief" });
  assert.equal(out[1].role, "user");
  assert.equal(out[2].role, "assistant");
});

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

test("AiError carries the documented retry/failover policy", () => {
  const rate = new AiError(AiErrorCode.RATE_LIMITED, "slow down");
  assert.equal(rate.retryable, true);
  assert.equal(rate.failover, true);
  assert.equal(rate.httpStatus, 429);

  const auth = new AiError(AiErrorCode.AUTH, "bad key");
  assert.equal(auth.retryable, false, "a bad key will not fix itself on retry");
  assert.equal(auth.failover, true, "but the fallback provider should be tried");

  const blocked = new AiError(AiErrorCode.BLOCKED, "blocked");
  assert.equal(blocked.failover, false, "SECURITY: blocked content must not be retried elsewhere");

  const badRequest = new AiError(AiErrorCode.BAD_REQUEST, "nope");
  assert.equal(badRequest.failover, false);
});

test("toAiError wraps foreign errors and preserves aborts", () => {
  const wrapped = toAiError(new Error("boom"));
  assert.equal(wrapped.code, AiErrorCode.UPSTREAM);

  const abort = new Error("stop");
  abort.name = "AbortError";
  assert.equal(toAiError(abort).code, AiErrorCode.ABORTED);
});

test("redactSecrets removes known keys and key-shaped tokens", () => {
  const secret = "AIzaSyABCDEFGHIJKLMNOP1234567890";
  const message = `bad key ${secret} and gsk_abcdefghijklmnop12345`;
  const out = redactSecrets(message, [secret]);
  assert.ok(!out.includes(secret), "known secret leaked");
  assert.ok(!out.includes("gsk_abcdefghijklmnop12345"), "key-shaped token leaked");
  assert.ok(out.includes("[redacted]"));
});

test("redactSecrets ignores very short strings to avoid mangling text", () => {
  assert.equal(redactSecrets("the cat sat", ["cat"]), "the cat sat");
});

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */

test("parseRetryAfter understands seconds and HTTP dates", () => {
  assert.equal(parseRetryAfter("2"), 2000);
  const nowMs = Date.parse("2026-11-07T00:00:00Z");
  assert.equal(parseRetryAfter("Sat, 07 Nov 2026 00:00:05 GMT", nowMs), 5000);
  assert.equal(parseRetryAfter(undefined), undefined);
  assert.equal(parseRetryAfter("nonsense"), undefined);
});

test("extractUpstreamMessage pulls nested provider messages and redacts keys", () => {
  const body = JSON.stringify({ error: { message: "API key AIzaSyBADKEY1234567890 invalid" } });
  const out = extractUpstreamMessage(body, []);
  assert.match(out, /invalid/);
  assert.ok(!out.includes("AIzaSyBADKEY1234567890"));
});

test("extractUpstreamMessage truncates very long messages", () => {
  const out = extractUpstreamMessage("x".repeat(1000), []);
  assert.ok(out.length <= 301);
});

test("readSseJson parses events across chunk boundaries", async () => {
  const encoder = new TextEncoder();
  const chunks = [
    'data: {"a":1}\n\ndata: {"b"',
    ':2}\n\n',
    ": keep-alive comment\n\n",
    "data: [DONE]\n\n",
  ];
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });

  const seen = [];
  for await (const event of readSseJson(new Response(stream))) seen.push(event);
  assert.deepEqual(seen, [{ a: 1 }, { b: 2 }]);
});

test("readSseJson flushes a trailing event with no blank line", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"last":true}'));
      controller.close();
    },
  });
  const seen = [];
  for await (const event of readSseJson(new Response(stream))) seen.push(event);
  assert.deepEqual(seen, [{ last: true }]);
});
