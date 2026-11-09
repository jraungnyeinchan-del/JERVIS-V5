import test from "node:test";
import assert from "node:assert/strict";

import { createGeminiProvider, toGeminiContents, coalesceTurns, buildGeminiBody } from "../src/ai/providers/gemini.js";
import { createGroqProvider, buildGroqBody, parseGroqResponse } from "../src/ai/providers/groq.js";
import { AiError, AiErrorCode } from "../src/ai/errors.js";
import { normalizeRequest } from "../src/ai/contract.js";
import { fakeFetch, jsonResponse, geminiOk, groqOk, textResponse } from "./helpers.js";

const KEY = "AIzaTESTKEY_should_never_leak_0000";
const GROQ_KEY = "gsk_TESTKEY_should_never_leak_0000";

const request = normalizeRequest({
  messages: [{ role: "user", content: "Hello JERVIS" }],
  system: "You are JERVIS.",
});

/* ------------------------------------------------------------------ */
/* Gemini mapping                                                      */
/* ------------------------------------------------------------------ */

test("gemini maps assistant->model and keeps system separate", () => {
  const body = buildGeminiBody(
    normalizeRequest({
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "hello" },
        { role: "user", content: "again" },
      ],
      system: "be helpful",
    })
  );
  assert.deepEqual(
    body.contents.map((c) => c.role),
    ["user", "model", "user"]
  );
  assert.equal(body.systemInstruction.parts[0].text, "be helpful");
  assert.equal(body.generationConfig.temperature, 0.7);
});

test("gemini coalesces consecutive same-role turns (API requirement)", () => {
  const merged = coalesceTurns(
    toGeminiContents([
      { role: "user", content: "one" },
      { role: "user", content: "two" },
    ])
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].parts.length, 2);
});

test("gemini maps image parts to inlineData", () => {
  const body = buildGeminiBody(
    normalizeRequest({
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "what is this" },
            { type: "image", mimeType: "image/png", data: "QUJD" },
          ],
        },
      ],
    })
  );
  const parts = body.contents[0].parts;
  assert.equal(parts[0].text, "what is this");
  assert.deepEqual(parts[1].inlineData, { mimeType: "image/png", data: "QUJD" });
});

test("gemini sets responseMimeType when json output requested", () => {
  const body = buildGeminiBody({ ...request, json: true });
  assert.equal(body.generationConfig.responseMimeType, "application/json");
});

/* ------------------------------------------------------------------ */
/* Gemini behaviour                                                    */
/* ------------------------------------------------------------------ */

test("gemini generate returns text, provider and usage", async () => {
  const fetchImpl = fakeFetch([geminiOk("Hi there.")]);
  const gemini = createGeminiProvider({ apiKey: KEY, fetchImpl, sleep: async () => {} });

  const result = await gemini.generate(request);
  assert.equal(result.text, "Hi there.");
  assert.equal(result.provider, "gemini");
  assert.equal(result.usage.inputTokens, 11);
  assert.equal(result.usage.outputTokens, 7);
});

test("gemini sends the key in a header, never in the URL", async () => {
  const fetchImpl = fakeFetch([geminiOk("ok")]);
  const gemini = createGeminiProvider({ apiKey: KEY, fetchImpl, sleep: async () => {} });
  await gemini.generate(request);

  const [{ url, init }] = fetchImpl.calls;
  assert.ok(!url.includes(KEY), "SECURITY: API key must not appear in the URL");
  assert.equal(init.headers["x-goog-api-key"], KEY);
  assert.match(url, /:generateContent$/);
});

test("gemini throws NOT_CONFIGURED without a key and makes no network call", async () => {
  const fetchImpl = fakeFetch([geminiOk("x")]);
  const gemini = createGeminiProvider({ apiKey: "", fetchImpl });

  await assert.rejects(() => gemini.generate(request), (error) => {
    assert.equal(error.code, AiErrorCode.NOT_CONFIGURED);
    return true;
  });
  assert.equal(fetchImpl.calls.length, 0, "must not call the API without a key");
});

test("gemini maps 429 to RATE_LIMITED and retries it", async () => {
  const fetchImpl = fakeFetch([
    jsonResponse({ error: { message: "quota" } }, { status: 429, headers: { "retry-after": "0" } }),
    geminiOk("recovered"),
  ]);
  const gemini = createGeminiProvider({
    apiKey: KEY,
    fetchImpl,
    retries: 1,
    sleep: async () => {},
  });

  const result = await gemini.generate(request);
  assert.equal(result.text, "recovered");
  assert.equal(fetchImpl.calls.length, 2, "should have retried once");
});

test("gemini maps 401 to AUTH, which is not retryable", async () => {
  const fetchImpl = fakeFetch([jsonResponse({ error: { message: "API key not valid" } }, { status: 401 })]);
  const gemini = createGeminiProvider({ apiKey: KEY, fetchImpl, retries: 2, sleep: async () => {} });

  await assert.rejects(() => gemini.generate(request), (error) => {
    assert.equal(error.code, AiErrorCode.AUTH);
    assert.equal(error.failover, true, "auth failure should hand over to the fallback");
    return true;
  });
  assert.equal(fetchImpl.calls.length, 1, "auth errors must not be retried");
});

test("gemini upstream error messages never contain the API key", async () => {
  const fetchImpl = fakeFetch([
    jsonResponse({ error: { message: `The key ${KEY} is invalid` } }, { status: 400 }),
  ]);
  const gemini = createGeminiProvider({ apiKey: KEY, fetchImpl, sleep: async () => {} });

  await assert.rejects(() => gemini.generate(request), (error) => {
    assert.ok(!JSON.stringify(error).includes(KEY), "SECURITY: key leaked through error");
    return true;
  });
});

test("gemini reports a safety block as BLOCKED, not empty", async () => {
  const fetchImpl = fakeFetch([
    jsonResponse({ promptFeedback: { blockReason: "SAFETY" }, candidates: [] }),
  ]);
  const gemini = createGeminiProvider({ apiKey: KEY, fetchImpl, sleep: async () => {} });

  await assert.rejects(() => gemini.generate(request), (error) => {
    assert.equal(error.code, AiErrorCode.BLOCKED);
    assert.equal(error.failover, false);
    return true;
  });
});

test("gemini treats an empty candidate as EMPTY_RESPONSE", async () => {
  const fetchImpl = fakeFetch([jsonResponse({ candidates: [{ content: { parts: [] } }] })]);
  const gemini = createGeminiProvider({ apiKey: KEY, fetchImpl, sleep: async () => {} });

  await assert.rejects(() => gemini.generate(request), /empty/i);
});

test("gemini vision requires an image", async () => {
  const fetchImpl = fakeFetch([geminiOk("x")]);
  const gemini = createGeminiProvider({ apiKey: KEY, fetchImpl });
  await assert.rejects(() => gemini.vision(request), (error) => {
    assert.equal(error.code, AiErrorCode.BAD_REQUEST);
    return true;
  });
});

test("gemini stream yields deltas from SSE", async () => {
  const sse =
    'data: {"candidates":[{"content":{"parts":[{"text":"Hel"}]}}]}\n\n' +
    'data: {"candidates":[{"content":{"parts":[{"text":"lo"}]}}]}\n\n';
  const fetchImpl = fakeFetch([textResponse(sse)]);
  const gemini = createGeminiProvider({ apiKey: KEY, fetchImpl, sleep: async () => {} });

  const out = [];
  for await (const chunk of gemini.stream(request)) out.push(chunk.delta);
  assert.deepEqual(out, ["Hel", "lo"]);
});

/* ------------------------------------------------------------------ */
/* Groq                                                                */
/* ------------------------------------------------------------------ */

test("groq declares vision:false (documented product limitation)", () => {
  const groq = createGroqProvider({ apiKey: GROQ_KEY });
  assert.equal(groq.capabilities.vision, false);
  assert.equal(groq.capabilities.generate, true);
});

test("groq vision throws UNSUPPORTED rather than silently dropping the image", async () => {
  const groq = createGroqProvider({ apiKey: GROQ_KEY });
  await assert.rejects(() => groq.vision(), (error) => {
    assert.equal(error.code, AiErrorCode.UNSUPPORTED);
    return true;
  });
});

test("groq body uses system message + openai roles", () => {
  const body = buildGroqBody({ ...request, model: "llama-3.3-70b-versatile" });
  assert.equal(body.messages[0].role, "system");
  assert.equal(body.messages[1].role, "user");
  assert.equal(body.model, "llama-3.3-70b-versatile");
  assert.equal(body.stream, false);
});

test("groq generate returns text and usage, key in bearer header", async () => {
  const fetchImpl = fakeFetch([groqOk("Fast answer.")]);
  const groq = createGroqProvider({ apiKey: GROQ_KEY, fetchImpl, sleep: async () => {} });

  const result = await groq.generate(request);
  assert.equal(result.text, "Fast answer.");
  assert.equal(result.provider, "groq");
  assert.equal(result.usage.outputTokens, 5);

  const [{ url, init }] = fetchImpl.calls;
  assert.ok(!url.includes(GROQ_KEY));
  assert.equal(init.headers.authorization, `Bearer ${GROQ_KEY}`);
});

test("groq keeps reasoning separate from text", () => {
  const parsed = parseGroqResponse({
    choices: [{ message: { content: "answer", reasoning: "internal thoughts" } }],
  });
  assert.equal(parsed.text, "answer");
  assert.equal(parsed.reasoning, "internal thoughts");
  assert.ok(!parsed.text.includes("internal"));
});

test("groq stream parses openai-style deltas", async () => {
  const sse =
    'data: {"choices":[{"delta":{"content":"a"}}]}\n\n' +
    'data: {"choices":[{"delta":{"content":"b"}}]}\n\n' +
    "data: [DONE]\n\n";
  const fetchImpl = fakeFetch([textResponse(sse)]);
  const groq = createGroqProvider({ apiKey: GROQ_KEY, fetchImpl, sleep: async () => {} });

  const out = [];
  for await (const chunk of groq.stream(request)) out.push(chunk.delta);
  assert.deepEqual(out, ["a", "b"]);
});

/* ------------------------------------------------------------------ */
/* Transport resilience                                                */
/* ------------------------------------------------------------------ */

test("network failure is retried then surfaced as NETWORK", async () => {
  const fetchImpl = fakeFetch([new TypeError("connection reset")]);
  const gemini = createGeminiProvider({
    apiKey: KEY,
    fetchImpl,
    retries: 1,
    sleep: async () => {},
  });

  await assert.rejects(() => gemini.generate(request), (error) => {
    assert.equal(error.code, AiErrorCode.NETWORK);
    return true;
  });
  assert.equal(fetchImpl.calls.length, 2);
});

test("a hanging request is cut off by the timeout", async () => {
  const hang = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      });
    });

  const gemini = createGeminiProvider({ apiKey: KEY, fetchImpl: hang, timeoutMs: 20, retries: 0 });
  await assert.rejects(() => gemini.generate(request), (error) => {
    assert.equal(error.code, AiErrorCode.TIMEOUT);
    assert.equal(error.failover, true);
    return true;
  });
});

test("provider still works in an environment with no global fetch", async () => {
  // Cloudflare always provides fetch; this guards the explicit-fetchImpl path
  // used by every test and by any future non-Worker runtime.
  const gemini = createGeminiProvider({ apiKey: "", fetchImpl: undefined });
  assert.equal(gemini.configured, false);
  await assert.rejects(() => gemini.generate(request), AiError);
});

/* ------------------------------------------------------------------ */
/* LLM7 — the zero-signup provider                                     */
/* ------------------------------------------------------------------ */

import { createLlm7Provider, buildLlm7Body, LLM7_ANONYMOUS_TOKEN } from "../src/ai/providers/llm7.js";
import { createAi, resetUsageTrackers } from "../src/ai/index.js";

const llm7Request = normalizeRequest({
  messages: [{ role: "user", content: "မင်္ဂလာပါ" }],
  system: "You are JERVIS.",
});

test("LLM7-1: off by default, so nothing leaves the account unasked", async () => {
  // The privacy default matters more than the convenience. A free third-party
  // gateway is fine when chosen and wrong when assumed.
  const provider = createLlm7Provider({});
  assert.equal(provider.configured, false);
  await assert.rejects(
    () => provider.generate(llm7Request),
    (error) => error.code === AiErrorCode.NOT_CONFIGURED && /LLM7_ENABLED/.test(error.message)
  );

  const off = createAi({});
  assert.equal(off.providers.llm7.configured, false);
  assert.equal(off.router.describe().some((p) => p.name === "llm7"), false);
});

test("LLM7-2: enabled adds it to the chain, last", () => {
  resetUsageTrackers();
  const ai = createAi({ LLM7_ENABLED: "true" });
  const names = ai.router.describe().map((p) => p.name);
  assert.equal(names.at(-1), "llm7", "the zero-signup provider is the last resort");
  assert.equal(ai.providers.llm7.configured, true);
});

test("LLM7-3: only a real affirmative enables it", () => {
  for (const value of ["false", "0", "", "no", undefined]) {
    assert.equal(createAi({ LLM7_ENABLED: value }).providers.llm7.configured, false, String(value));
  }
  for (const value of ["true", true, "1"]) {
    assert.equal(createAi({ LLM7_ENABLED: value }).providers.llm7.configured, true, String(value));
  }
});

test("LLM7-4: anonymous requests still send a bearer, not an empty header", async () => {
  // An empty `Bearer ` is rejected by some OpenAI-compatible proxies; the
  // gateway expects a value and ignores it on the free tier.
  let seen;
  const provider = createLlm7Provider({
    enabled: true,
    fetchImpl: async (url, init) => {
      seen = init;
      return groqOk("မင်္ဂလာပါ။ JERVIS ဖြစ်ပါသည်။");
    },
  });

  const result = await provider.generate(llm7Request);
  assert.equal(seen.headers.authorization, `Bearer ${LLM7_ANONYMOUS_TOKEN}`);
  assert.equal(result.provider, "llm7");
  assert.match(result.text, /JERVIS/);
});

test("LLM7-5: a configured token is used and never echoed in an error", async () => {
  const secret = "llm7_TESTTOKEN_should_never_leak_0000";
  let seen;
  const provider = createLlm7Provider({
    enabled: true,
    apiToken: secret,
    fetchImpl: async (url, init) => {
      seen = init;
      // The failure path is where a token usually leaks: the upstream echoes
      // it back in the error body and it lands in a log.
      return jsonResponse({ error: { message: `invalid key ${secret}` } }, { status: 401 });
    },
  });

  assert.equal((await provider.generate(llm7Request).catch((e) => e)).code, AiErrorCode.AUTH);
  assert.equal(seen.headers.authorization, `Bearer ${secret}`);

  const surfaced = await provider.generate(llm7Request).catch((e) => e);
  assert.equal(JSON.stringify(surfaced).includes(secret), false, "token must be redacted");
});

test("LLM7-6: an image request is refused, not answered from the caption", async () => {
  const provider = createLlm7Provider({ enabled: true, fetchImpl: fakeFetch([]) });
  await assert.rejects(
    () => provider.vision(llm7Request),
    (error) => error.code === AiErrorCode.UNSUPPORTED
  );
});

test("LLM7-7: the body is OpenAI-shaped and carries no extra fields", () => {
  const body = buildLlm7Body({ ...llm7Request, model: "gpt-oss:20b" });
  assert.equal(body.model, "gpt-oss:20b");
  assert.equal(body.messages.at(-1).content, "မင်္ဂလာပါ");
  // The system prompt travels as a message, not as a top-level field some
  // OpenAI-compatible proxies silently ignore.
  assert.equal(body.messages[0].role, "system");
  assert.equal("system" in body, false);
});

test("LLM7-8: the endpoint is a literal, so no caller can redirect the request", async () => {
  // The adapter accepts `endpoint` for tests only. In production it must come
  // from the fixed constant, never from request input — the same SSRF rule the
  // search tool follows.
  const source = await import("node:fs/promises").then((fs) =>
    fs.readFile(new URL("../src/ai/providers/llm7.js", import.meta.url), "utf8")
  );
  assert.match(source, /LLM7_DEFAULT_ENDPOINT = "https:\/\/api\.llm7\.io\/v1"/);
  assert.equal(/endpoint\s*=[^,\n]*request\./.test(source), false, "endpoint must never derive from the request");
});
