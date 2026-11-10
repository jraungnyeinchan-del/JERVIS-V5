import test from "node:test";
import assert from "node:assert/strict";

import { createAiRouter } from "../src/ai/router.js";
import { createUsageTracker } from "../src/ai/usage.js";
import { AiError, AiErrorCode } from "../src/ai/errors.js";
import { normalizeRequest } from "../src/ai/contract.js";
import { stubProvider } from "./helpers.js";

const silentLogger = { warn() {}, error() {}, log() {} };
const request = normalizeRequest({ messages: [{ role: "user", content: "hi" }] });
const imageRequest = normalizeRequest({
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: "what is this" },
        { type: "image", mimeType: "image/png", data: "QUJD" },
      ],
    },
  ],
});

function makeRouter(primary, fallback, extra = {}) {
  return createAiRouter({
    primary,
    fallback,
    logger: silentLogger,
    usage: extra.usage,
    ...extra,
  });
}

test("primary success is used and no fallback happens", async () => {
  let fallbackCalls = 0;
  const primary = stubProvider({
    name: "gemini",
    generate: async () => ({ text: "from primary", provider: "gemini", model: "g" }),
  });
  const fallback = stubProvider({
    name: "groq",
    generate: async () => {
      fallbackCalls += 1;
      return { text: "from fallback", provider: "groq", model: "q" };
    },
  });

  const router = makeRouter(primary, fallback);
  const result = await router.generate(request);

  assert.equal(result.text, "from primary");
  assert.equal(result.provider, "gemini");
  assert.equal(result.failover, false);
  assert.equal(fallbackCalls, 0);
});

test("rate-limited primary falls back to the secondary and reports it", async () => {
  const primary = stubProvider({
    name: "gemini",
    generate: async () => {
      throw new AiError(AiErrorCode.RATE_LIMITED, "quota exceeded");
    },
  });
  const fallback = stubProvider({
    name: "groq",
    generate: async () => ({ text: "from fallback", provider: "groq", model: "q" }),
  });

  const router = makeRouter(primary, fallback);
  const result = await router.generate(request);

  assert.equal(result.text, "from fallback");
  assert.equal(result.provider, "groq");
  assert.equal(result.failover, true, "caller must be able to see failover occurred");
  assert.deepEqual(
    result.attempts.map((a) => [a.provider, a.ok]),
    [["gemini", false], ["groq", true]]
  );
});

test("unconfigured primary is skipped entirely", async () => {
  const primary = stubProvider({ name: "gemini", configured: false });
  const fallback = stubProvider({
    name: "groq",
    generate: async () => ({ text: "fallback", provider: "groq", model: "q" }),
  });

  const result = await makeRouter(primary, fallback).generate(request);
  assert.equal(result.provider, "groq");
});

test("bad request does NOT fail over (caller bug must not cost two requests)", async () => {
  let fallbackCalls = 0;
  const primary = stubProvider({
    name: "gemini",
    generate: async () => {
      throw new AiError(AiErrorCode.BAD_REQUEST, "invalid payload");
    },
  });
  const fallback = stubProvider({
    name: "groq",
    generate: async () => {
      fallbackCalls += 1;
      return { text: "x", provider: "groq" };
    },
  });

  await assert.rejects(() => makeRouter(primary, fallback).generate(request), (error) => {
    assert.equal(error.code, AiErrorCode.BAD_REQUEST);
    return true;
  });
  assert.equal(fallbackCalls, 0);
});

test("SECURITY: safety-blocked content is never retried on another provider", async () => {
  let fallbackCalls = 0;
  const primary = stubProvider({
    name: "gemini",
    generate: async () => {
      throw new AiError(AiErrorCode.BLOCKED, "declined");
    },
  });
  const fallback = stubProvider({
    name: "groq",
    generate: async () => {
      fallbackCalls += 1;
      return { text: "x", provider: "groq" };
    },
  });

  await assert.rejects(() => makeRouter(primary, fallback).generate(request), (error) => {
    assert.equal(error.code, AiErrorCode.BLOCKED);
    return true;
  });
  assert.equal(fallbackCalls, 0, "re-asking another model is a policy bypass");
});

test("both providers failing yields ALL_FAILED with the attempt log", async () => {
  const primary = stubProvider({
    name: "gemini",
    generate: async () => {
      throw new AiError(AiErrorCode.TIMEOUT, "timed out");
    },
  });
  const fallback = stubProvider({
    name: "groq",
    generate: async () => {
      throw new AiError(AiErrorCode.UPSTREAM, "500");
    },
  });

  await assert.rejects(() => makeRouter(primary, fallback).generate(request), (error) => {
    assert.equal(error.code, AiErrorCode.ALL_FAILED);
    assert.equal(error.httpStatus, 503);
    assert.deepEqual(
      error.attempts.map((a) => a.provider),
      ["gemini", "groq"]
    );
    return true;
  });
});

test("no configured provider yields NOT_CONFIGURED", async () => {
  const router = makeRouter(
    stubProvider({ name: "gemini", configured: false }),
    stubProvider({ name: "groq", configured: false })
  );
  await assert.rejects(() => router.generate(request), (error) => {
    assert.equal(error.code, AiErrorCode.NOT_CONFIGURED);
    assert.equal(error.httpStatus, 503);
    return true;
  });
});

test("vision requests never route to a provider without vision support", async () => {
  let groqVisionCalls = 0;
  const primary = stubProvider({ name: "gemini", configured: false });
  const fallback = stubProvider({
    name: "groq",
    capabilities: { ...stubProvider().capabilities, vision: false },
    vision: async () => {
      groqVisionCalls += 1;
      return { text: "should not happen", provider: "groq" };
    },
  });

  await assert.rejects(() => makeRouter(primary, fallback).vision(imageRequest), (error) => {
    // Groq IS configured, it just cannot do vision -> 501, not 400 (not the
    // caller's fault) and not 503 (the deployment is up, minus one capability).
    assert.equal(error.code, AiErrorCode.UNSUPPORTED);
    assert.equal(error.httpStatus, 501);
    assert.match(error.message, /vision/);
    return true;
  });
  assert.equal(groqVisionCalls, 0, "text-only provider must not receive image requests");
});

test("vision is served by the primary when Gemini is configured", async () => {
  const primary = stubProvider({
    name: "gemini",
    vision: async () => ({ text: "a red square", provider: "gemini", model: "g" }),
  });
  const result = await makeRouter(primary, stubProvider({ name: "groq" })).vision(imageRequest);
  assert.equal(result.text, "a red square");
  assert.equal(result.provider, "gemini");
});

test("usage counters record provider, tokens and fallbacks", async () => {
  const usage = createUsageTracker();
  const primary = stubProvider({
    name: "gemini",
    generate: async () => {
      throw new AiError(AiErrorCode.RATE_LIMITED, "quota");
    },
  });
  const fallback = stubProvider({
    name: "groq",
    generate: async () => ({
      text: "ok",
      provider: "groq",
      model: "q",
      usage: { inputTokens: 10, outputTokens: 4 },
      latencyMs: 100,
    }),
  });

  await makeRouter(primary, fallback, { usage }).generate(request);

  const summary = usage.summary();
  assert.equal(summary.requests, 1);
  assert.equal(summary.fallbacks, 1);
  assert.equal(summary.input_tokens, 10);
  assert.equal(summary.output_tokens, 4);
  assert.equal(summary.by_provider.groq.requests, 1);
});

test("usage accounting failure cannot break a request", async () => {
  const brokenUsage = {
    record() {
      throw new Error("counter exploded");
    },
  };
  const result = await makeRouter(
    stubProvider({ name: "gemini" }),
    null,
    { usage: brokenUsage }
  ).generate(request);
  assert.equal(result.text, "ok");
});

test("stream yields meta then deltas then done", async () => {
  const primary = stubProvider({
    name: "gemini",
    stream: async function* () {
      yield { delta: "He" };
      yield { delta: "llo" };
    },
  });

  const events = [];
  for await (const event of makeRouter(primary, null).stream(request)) events.push(event);

  assert.equal(events[0].type, "meta");
  assert.equal(events[0].provider, "gemini");
  assert.equal(events[0].failover, false);
  assert.deepEqual(
    events.filter((e) => e.type === "delta").map((e) => e.delta),
    ["He", "llo"]
  );
  assert.equal(events.at(-1).type, "done");
});

test("stream fails over only before the first token", async () => {
  const primary = stubProvider({
    name: "gemini",
    stream: async function* () {
      throw new AiError(AiErrorCode.RATE_LIMITED, "quota");
      // eslint-disable-next-line no-unreachable
      yield { delta: "never" };
    },
  });
  const fallback = stubProvider({
    name: "groq",
    stream: async function* () {
      yield { delta: "from groq" };
    },
  });

  const events = [];
  for await (const event of makeRouter(primary, fallback).stream(request)) events.push(event);

  assert.equal(events[0].type, "meta");
  assert.equal(events[0].provider, "groq");
  assert.equal(events[0].failover, true);
  assert.equal(events.at(-1).type, "done");
});

test("a mid-stream failure is reported, not spliced with another provider", async () => {
  const primary = stubProvider({
    name: "gemini",
    stream: async function* () {
      yield { delta: "partial answer" };
      throw new AiError(AiErrorCode.UPSTREAM, "connection dropped");
    },
  });
  const fallback = stubProvider({
    name: "groq",
    stream: async function* () {
      yield { delta: "SECOND PROVIDER TEXT" };
    },
  });

  const events = [];
  for await (const event of makeRouter(primary, fallback).stream(request)) events.push(event);

  const deltas = events.filter((e) => e.type === "delta").map((e) => e.delta);
  assert.deepEqual(deltas, ["partial answer"], "must not append a second provider's answer");
  assert.equal(events.at(-1).type, "error");
  assert.equal(events.at(-1).code, AiErrorCode.UPSTREAM);
});

test("describe() exposes capabilities without secrets", async () => {
  const router = makeRouter(stubProvider({ name: "gemini" }), stubProvider({ name: "groq" }));
  const described = router.describe();
  assert.equal(described.length, 2);
  assert.equal(described[0].name, "gemini");
  assert.ok(described[0].capabilities);
  assert.ok(!JSON.stringify(described).includes("key"), "no key material in describe()");
});

test("health checks all providers in parallel", async () => {
  const router = makeRouter(
    stubProvider({ name: "gemini", health: async () => ({ provider: "gemini", ok: true }) }),
    stubProvider({ name: "groq", health: async () => ({ provider: "groq", ok: false }) })
  );
  const health = await router.health();
  assert.equal(health.any_ok, true);
  assert.equal(health.providers.length, 2);
});
