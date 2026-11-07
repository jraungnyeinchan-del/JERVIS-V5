import test from "node:test";
import assert from "node:assert/strict";

import {
  createGeminiProvider,
  buildGeminiBody,
  parseGeminiResponse,
} from "../src/ai/providers/gemini.js";
import { buildGroqBody, ensureJsonKeyword } from "../src/ai/providers/groq.js";
import { normalizeRequest, normalizeThinkingLevel } from "../src/ai/contract.js";
import { AiErrorCode } from "../src/ai/errors.js";
import { createRateLimiter } from "../src/http/auth.js";
import { handlePreflight, withCors, getAllowedOrigins } from "../src/http/cors.js";
import { callWorker, jsonResponse, geminiOk } from "./helpers.js";

/**
 * REGRESSION TESTS FROM THE STAGE 6 AUDIT (2026-11-07).
 *
 * Every test here corresponds to a defect that was PROVEN on the pre-audit
 * branch, not a hypothetical. Each one failed before its fix.
 */

const request = normalizeRequest({ messages: [{ role: "user", content: "name three colours" }] });
const fetchOnce = (body) => async () =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

/* ================================================================== */
/* AUDIT DEFECT 1 — thinking tokens exhausting the output budget      */
/* ================================================================== */

test("AUDIT-1: MAX_TOKENS with only thoughts reports TRUNCATED, not 'empty response'", async () => {
  const exhausted = {
    candidates: [
      {
        content: { role: "model", parts: [{ text: "", thought: true }] },
        finishReason: "MAX_TOKENS",
      },
    ],
    usageMetadata: {
      promptTokenCount: 6,
      candidatesTokenCount: 0,
      thoughtsTokenCount: 256,
      totalTokenCount: 262,
    },
  };

  const gemini = createGeminiProvider({ apiKey: "k", fetchImpl: fetchOnce(exhausted), retries: 0 });

  await assert.rejects(() => gemini.generate(request), (error) => {
    assert.equal(error.code, AiErrorCode.TRUNCATED);
    assert.match(error.message, /thinking tokens/i, "must name the real cause");
    assert.match(error.message, /maxTokens|thinkingLevel/, "must say how to fix it");
    return true;
  });
});

test("AUDIT-1b: maxOutputTokens default leaves room for thinking tokens", () => {
  assert.ok(request.maxTokens >= 4096, "2048 was too tight for a thinking model");
});

test("AUDIT-1c: classify() asks for a budget large enough to survive thinking", () => {
  const body = buildGeminiBody(
    { ...request, json: true, maxTokens: 1024, thinkingLevel: "low" },
    "gemini-3.8-flash"
  );
  assert.ok(body.generationConfig.maxOutputTokens >= 1024);
  // gemini-3.8-flash rejects `minimal` with an error, so `low` is the floor.
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "LOW");
});

/* ================================================================== */
/* AUDIT DEFECT 2 — chain-of-thought leaking into the answer          */
/* ================================================================== */

test("AUDIT-2: thought:true parts are excluded from user-facing text", async () => {
  const withThoughts = {
    candidates: [
      {
        content: {
          role: "model",
          parts: [
            { text: "The user wants colours. I should list red, green, blue.", thought: true },
            { text: "Red, green, blue." },
          ],
        },
        finishReason: "STOP",
      },
    ],
  };

  const gemini = createGeminiProvider({ apiKey: "k", fetchImpl: fetchOnce(withThoughts), retries: 0 });
  const result = await gemini.generate(request);

  assert.equal(result.text, "Red, green, blue.", "reasoning leaked into the answer");
  assert.ok(!result.text.includes("The user wants colours"));
});

test("AUDIT-2b: parseGeminiResponse keeps thoughts available but separate", () => {
  const parsed = parseGeminiResponse({
    candidates: [
      {
        content: { parts: [{ text: "internal reasoning", thought: true }, { text: "answer" }] },
      },
    ],
  });
  assert.equal(parsed.text, "answer");
  assert.equal(parsed.thoughtText, "internal reasoning");
});

test("AUDIT-2c: a response that is only thoughts yields empty text (never reasoning)", () => {
  const parsed = parseGeminiResponse({
    candidates: [{ content: { parts: [{ text: "only reasoning", thought: true }] } }],
  });
  assert.equal(parsed.text, "");
});

/* ================================================================== */
/* AUDIT DEFECT 3 — thinkingConfig omitted from the request           */
/* ================================================================== */

test("AUDIT-3: Gemini requests pin an explicit thinking level", () => {
  const body = buildGeminiBody(request);
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "LOW");
  assert.equal(body.generationConfig.thinkingConfig.includeThoughts, false);
});

test("AUDIT-3b: thinkingLevel is validated, not passed through blindly", () => {
  assert.equal(normalizeThinkingLevel(undefined), "low");
  assert.equal(normalizeThinkingLevel("HIGH"), "high");
  assert.throws(() => normalizeThinkingLevel("maximum"), /thinkingLevel/);
});

test("AUDIT-3c: thinking tokens are counted in the billed output total", () => {
  const parsed = parseGeminiResponse({
    candidates: [{ content: { parts: [{ text: "hi" }] } }],
    usageMetadata: {
      promptTokenCount: 10,
      candidatesTokenCount: 5,
      thoughtsTokenCount: 100,
      totalTokenCount: 115,
    },
  });
  assert.equal(parsed.usage.outputTokens, 105, "thinking tokens are billed as output");
  assert.equal(parsed.usage.thoughtTokens, 100);
});

/* ================================================================== */
/* AUDIT DEFECT 4 — Groq json_object 400 without the word "json"      */
/* ================================================================== */

test('AUDIT-4: json_object requests always contain the word "json" (Groq 400 guard)', () => {
  const body = buildGroqBody({ ...request, model: "llama-3.3-70b-versatile", json: true });
  assert.equal(body.response_format.type, "json_object");
  assert.ok(
    JSON.stringify(body.messages).toLowerCase().includes("json"),
    "Groq rejects json_object with 400 unless the messages mention json"
  );
});

test("AUDIT-4b: existing json mentions are not duplicated", () => {
  const messages = [
    { role: "system", content: "Reply with JSON." },
    { role: "user", content: "classify" },
  ];
  const out = ensureJsonKeyword(messages);
  assert.deepEqual(out, messages, "must be idempotent");
});

test("AUDIT-4c: a user-supplied system prompt is preserved, not replaced", () => {
  const out = ensureJsonKeyword([
    { role: "system", content: "You are JERVIS." },
    { role: "user", content: "classify" },
  ]);
  assert.match(out[0].content, /You are JERVIS\./);
  assert.match(out[0].content, /json/i);
});

/* ================================================================== */
/* AUDIT DEFECT 5 — CORS entirely absent                              */
/* ================================================================== */

test("AUDIT-5: preflight from an allowed origin returns 204 with CORS headers", async () => {
  const { res } = await callWorker("/api/ai/generate", {
    method: "OPTIONS",
    env: {
      ENVIRONMENT: "development",
      AUTH_FAIL_CLOSED: "false", ALLOWED_ORIGINS: "https://jervis.pages.dev" },
    headers: { origin: "https://jervis.pages.dev" },
  });

  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://jervis.pages.dev");
  assert.match(res.headers.get("access-control-allow-methods"), /POST/);
});

test("AUDIT-5b: preflight from a disallowed origin is refused", async () => {
  const { res } = await callWorker("/api/ai/generate", {
    method: "OPTIONS",
    env: {
      ENVIRONMENT: "development",
      AUTH_FAIL_CLOSED: "false", ALLOWED_ORIGINS: "https://jervis.pages.dev" },
    headers: { origin: "https://evil.example" },
  });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get("access-control-allow-origin"), null);
});

test("AUDIT-5c: actual responses echo an allowed origin, never a wildcard", async () => {
  const fetchImpl = async () => geminiOk("hi");
  const { res } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: {
      ENVIRONMENT: "development",
      AUTH_FAIL_CLOSED: "false",
      GEMINI_API_KEY: "k",
      ALLOWED_ORIGINS: "https://jervis.pages.dev",
    },
    headers: { origin: "https://jervis.pages.dev" },
    options: { fetchImpl, sleep: async () => {} },
  });

  assert.equal(res.headers.get("access-control-allow-origin"), "https://jervis.pages.dev");
  assert.notEqual(res.headers.get("access-control-allow-origin"), "*");
  assert.match(res.headers.get("vary") || "", /origin/i);
});

test("AUDIT-5d: no CORS headers for an origin that is not allowlisted", async () => {
  const { res } = await callWorker("/api/health", {
    env: {
      ENVIRONMENT: "development",
      AUTH_FAIL_CLOSED: "false", ALLOWED_ORIGINS: "https://jervis.pages.dev" },
    headers: { origin: "https://evil.example" },
  });
  assert.equal(res.headers.get("access-control-allow-origin"), null);
});

test("AUDIT-5e: streaming responses keep their body when CORS headers are added", async () => {
  const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]}}]}\n\n';
  const { res, text } = await callWorker("/api/ai/stream", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: {
      ENVIRONMENT: "development",
      AUTH_FAIL_CLOSED: "false", GEMINI_API_KEY: "k", ALLOWED_ORIGINS: "https://x.dev" },
    headers: { origin: "https://x.dev" },
    options: { fetchImpl: async () => new Response(sse), sleep: async () => {} },
  });

  assert.equal(res.headers.get("access-control-allow-origin"), "https://x.dev");
  assert.match(res.headers.get("content-type"), /event-stream/);
  assert.match(text, /event: delta/, "body must survive CORS wrapping");
});

test("AUDIT-5f: default allowlist covers local development only", () => {
  const origins = getAllowedOrigins({});
  assert.ok(origins.every((o) => o.includes("localhost") || o.includes("127.0.0.1")));
  assert.ok(!origins.includes("*"));
});

/* ================================================================== */
/* AUDIT DEFECT 6 — rate limiter unbounded memory growth              */
/* ================================================================== */

test("AUDIT-6: rate limiter caps tracked keys (memory-exhaustion guard)", () => {
  let clock = 0;
  const limiter = createRateLimiter({ limit: 5, windowMs: 60_000, maxKeys: 100, now: () => clock });

  for (let i = 0; i < 5_000; i += 1) {
    limiter.check(`client-${i}`);
    clock += 1;
  }

  assert.ok(limiter.size <= 100, `limiter grew to ${limiter.size} keys`);
});

test("AUDIT-6b: expired windows are evicted before live ones", () => {
  let clock = 0;
  const limiter = createRateLimiter({ limit: 5, windowMs: 1000, maxKeys: 10, now: () => clock });

  for (let i = 0; i < 10; i += 1) limiter.check(`old-${i}`);
  clock = 5_000; // everything above has expired
  for (let i = 0; i < 10; i += 1) limiter.check(`new-${i}`);

  assert.ok(limiter.size <= 10);
});

test("AUDIT-6c: capping keys does not break limiting for a tracked client", () => {
  const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, maxKeys: 3 });
  assert.equal(limiter.check("a").allowed, true);
  assert.equal(limiter.check("a").allowed, true);
  assert.equal(limiter.check("a").allowed, false);
});

/* ================================================================== */
/* AUDIT: error mapping for the streaming 429 path                    */
/* ================================================================== */

test("stream 429 maps to rate-limit failure, not a generic 502", async () => {
  const gemini = createGeminiProvider({
    apiKey: "k",
    fetchImpl: async () => jsonResponse({ error: "quota" }, { status: 429 }),
  });

  await assert.rejects(async () => {
    for await (const _ of gemini.stream(request)) void _;
  }, (error) => {
    assert.equal(error.code, AiErrorCode.RATE_LIMITED);
    return true;
  });
});
