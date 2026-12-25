import test from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { resetRateLimits } from "../src/routes/ai.js";
import {
  callWorker,
  fakeFetch,
  jsonResponse,
  geminiOk,
  groqOk,
  AUTH_TOKEN,
  FAKE_GEMINI_KEY,
  FAKE_GROQ_KEY,
} from "./helpers.js";

/**
 * End-to-end route tests. These go through the real Worker entry point,
 * real router, real auth and real rate limiting. Only the network is faked.
 */

/**
 * Test environment.
 *
 * These suites exercise AI routing, not authentication, so they opt into the
 * documented LOCAL-ONLY exception: ENVIRONMENT=development plus an explicit
 * AUTH_FAIL_CLOSED=false. The policy tests in staging.security.test.js prove
 * that neither production nor staging can ever be opened this way.
 */
const ENV = {
  ENVIRONMENT: "development",
  AUTH_FAIL_CLOSED: "false",
  GEMINI_API_KEY: FAKE_GEMINI_KEY,
  GROQ_API_KEY: FAKE_GROQ_KEY,
};
const AUTH = { authorization: `Bearer ${AUTH_TOKEN}` };
const AUTH_ENV = { ...ENV, JERVIS_API_TOKEN: AUTH_TOKEN };
const BODY = { messages: [{ role: "user", content: "Hello" }] };

function fresh() {
  resetRateLimits();
}

test("POST /api/ai/generate returns the answer and the provider that served it", async () => {
  fresh();
  const fetchImpl = fakeFetch([geminiOk("Hello from Gemini.")]);
  const { res, body } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: BODY,
    env: ENV,
    options: { fetchImpl, sleep: async () => {} },
  });

  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.text, "Hello from Gemini.");
  assert.equal(body.provider, "gemini");
  assert.equal(body.failover, false);
  assert.equal(body.usage.inputTokens, 11);
});

test("falls back to Groq on a 429 and reports failover:true", async () => {
  fresh();
  const fetchImpl = fakeFetch([
    jsonResponse({ error: { message: "quota" } }, { status: 429, headers: { "retry-after": "0" } }),
    jsonResponse({ error: { message: "quota" } }, { status: 429, headers: { "retry-after": "0" } }),
    groqOk("Hello from Groq."),
  ]);

  const { res, body } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: BODY,
    env: ENV,
    options: { fetchImpl, sleep: async () => {} },
  });

  assert.equal(res.status, 200);
  assert.equal(body.text, "Hello from Groq.");
  assert.equal(body.provider, "groq");
  assert.equal(body.failover, true);
});

test("returns 503 when no provider is configured", async () => {
  fresh();
  // Auth is enforced before provider selection, so a valid token is supplied to
  // reach the provider check this test is actually about.
  const { res, body } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: BODY,
    env: { ENVIRONMENT: "development", AUTH_FAIL_CLOSED: "false", JERVIS_API_TOKEN: AUTH_TOKEN },
    headers: AUTH,
  });
  assert.equal(res.status, 503);
  assert.equal(body.code, "ai_not_configured");
});

test("rejects a malformed body with 400 and never calls a provider", async () => {
  fresh();
  const fetchImpl = fakeFetch([geminiOk("should not happen")]);
  const { res, body } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: { messages: [] },
    env: ENV,
    options: { fetchImpl },
  });

  assert.equal(res.status, 400);
  assert.equal(body.code, "ai_bad_request");
  assert.equal(fetchImpl.calls.length, 0);
});

test("rejects non-JSON bodies", async () => {
  fresh();
  const { res, body } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: "not json at all",
    env: ENV,
  });
  assert.equal(res.status, 400);
  assert.match(body.error, /valid JSON/);
});

test("rejects oversized bodies with 413", async () => {
  fresh();
  const huge = { messages: [{ role: "user", content: "x".repeat(800_000) }] };
  const { res } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: huge,
    env: ENV,
  });
  assert.equal(res.status, 413);
});

test("SECURITY: API keys never appear in any response body", async () => {
  fresh();
  const fetchImpl = fakeFetch([
    jsonResponse({ error: { message: `bad key ${FAKE_GEMINI_KEY}` } }, { status: 400 }),
  ]);
  const { text } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: BODY,
    env: ENV,
    options: { fetchImpl, sleep: async () => {} },
  });
  assert.ok(!text.includes(FAKE_GEMINI_KEY), "Gemini key leaked in response");
  assert.ok(!text.includes(FAKE_GROQ_KEY), "Groq key leaked in response");
});

test("auth: open when no token configured, and health says so out loud", async () => {
  fresh();
  const { body: health } = await callWorker("/api/health", { env: ENV });
  assert.equal(health.auth.required, false);
  assert.match(health.auth.note, /open/i);
  assert.equal(health.auth.policy_source, "no_secrets_policy");

  const fetchImpl = fakeFetch([geminiOk("allowed")]);
  const { res } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: BODY,
    env: ENV,
    options: { fetchImpl, sleep: async () => {} },
  });
  assert.equal(res.status, 200);
});

test("SECURITY: when a token is configured, anonymous requests are still served (no-secrets)", async () => {
  fresh();
  const fetchImpl = fakeFetch([geminiOk("served")]);
  const { res } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: BODY,
    env: AUTH_ENV,
    options: { fetchImpl, sleep: async () => {} },
  });

  assert.equal(res.status, 200, "nothing is secret; no token has to be typed");
  assert.equal(fetchImpl.calls.length, 1);
});

test("SECURITY: a wrong token is rejected", async () => {
  fresh();
  const { res } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: BODY,
    env: AUTH_ENV,
    headers: { authorization: "Bearer wrong-token-entirely" },
  });
  assert.equal(res.status, 401);
});

test("a correct bearer token is accepted", async () => {
  fresh();
  const fetchImpl = fakeFetch([geminiOk("authorized")]);
  const { res, body } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: BODY,
    env: AUTH_ENV,
    headers: AUTH,
    options: { fetchImpl, sleep: async () => {} },
  });
  assert.equal(res.status, 200);
  assert.equal(body.text, "authorized");
});

test("rate limiting returns 429 after the configured budget", async () => {
  fresh();
  const fetchImpl = fakeFetch([geminiOk("ok")]);
  const env = { ...ENV, AI_RATE_LIMIT: "2" };
  const options = { fetchImpl, sleep: async () => {} };

  const first = await callWorker("/api/ai/generate", { method: "POST", body: BODY, env, options });
  const second = await callWorker("/api/ai/generate", { method: "POST", body: BODY, env, options });
  const third = await callWorker("/api/ai/generate", { method: "POST", body: BODY, env, options });

  assert.equal(first.res.status, 200);
  assert.equal(second.res.status, 200);
  assert.equal(third.res.status, 429);
  assert.equal(third.body.code, "rate_limited");
});

test("POST /api/ai/vision without an image is a 400", async () => {
  fresh();
  const { res, body } = await callWorker("/api/ai/vision", {
    method: "POST",
    body: BODY,
    env: ENV,
  });
  assert.equal(res.status, 400);
  assert.match(body.error, /image/);
});

test("POST /api/ai/vision works with an image on Gemini", async () => {
  fresh();
  const fetchImpl = fakeFetch([geminiOk("A blue circle.")]);
  const { res, body } = await callWorker("/api/ai/vision", {
    method: "POST",
    body: {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "what is this" },
            { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" },
          ],
        },
      ],
    },
    env: ENV,
    options: { fetchImpl, sleep: async () => {} },
  });
  assert.equal(res.status, 200);
  assert.equal(body.text, "A blue circle.");
});

test("POST /api/ai/classify requests JSON output", async () => {
  fresh();
  const fetchImpl = fakeFetch([geminiOk('{"intent":"greeting"}')]);
  const { res, body } = await callWorker("/api/ai/classify", {
    method: "POST",
    body: BODY,
    env: ENV,
    options: { fetchImpl, sleep: async () => {} },
  });

  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(body.text), { intent: "greeting" });

  const sent = fetchImpl.calls[0].body;
  assert.equal(sent.generationConfig.responseMimeType, "application/json");
  assert.equal(sent.generationConfig.temperature, 0, "classification should be deterministic");
});

test("POST /api/ai/summarize injects a faithfulness system prompt", async () => {
  fresh();
  const fetchImpl = fakeFetch([geminiOk("Summary.")]);
  await callWorker("/api/ai/summarize", {
    method: "POST",
    body: BODY,
    env: ENV,
    options: { fetchImpl, sleep: async () => {} },
  });

  const sent = fetchImpl.calls[0].body;
  assert.match(sent.systemInstruction.parts[0].text, /Do not invent details/);
});

test("POST /api/ai/stream emits SSE meta/delta/done events", async () => {
  fresh();
  const sse =
    'data: {"candidates":[{"content":{"parts":[{"text":"Hel"}]}}]}\n\n' +
    'data: {"candidates":[{"content":{"parts":[{"text":"lo"}]}}]}\n\n';
  const fetchImpl = fakeFetch([new Response(sse, { status: 200 })]);

  const { res, text } = await callWorker("/api/ai/stream", {
    method: "POST",
    body: BODY,
    env: ENV,
    options: { fetchImpl, sleep: async () => {} },
  });

  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/event-stream/);
  assert.match(text, /event: meta/);
  assert.match(text, /event: delta/);
  assert.match(text, /"Hel"/);
  assert.match(text, /event: done/);
});

test("GET /api/ai/providers lists capabilities without secrets", async () => {
  // CHANGED: the chain grew from two providers to three. Workers AI was added
  // because Gemini keys cannot be obtained in every country, and Workers AI
  // needs no key at all -- it runs on the Cloudflare account that already hosts
  // the Worker. With a Gemini key present, Gemini stays first (better model, and
  // the only one that accepts images); Workers AI is next so an answer arrives
  // even when both keyed providers fail; Groq is last.
  //
  // This is a real behaviour change, not a test fix: the length assertion was
  // correct when the chain had two members and is wrong now. The chain grew
  // again with the free pool (OpenRouter, configured only with its key), so
  // the listing now names it too — unconfigured, and never with its key.
  fresh();
  const { res, body } = await callWorker("/api/ai/providers", { env: ENV });
  assert.equal(res.status, 200);
  assert.deepEqual(
    body.providers.map((p) => p.name),
    ["gemini", "workers-ai", "groq", "openrouter"],
    "keyed primary first, keyless provider second, keyed fallbacks last"
  );
  assert.equal(body.providers[1].capabilities.vision, false, "Workers AI text models are text-only");
  assert.equal(body.providers[2].capabilities.vision, false);
  assert.ok(!JSON.stringify(body).includes(FAKE_GEMINI_KEY));
});

test("GET /api/ai/usage reports counters after a request", async () => {
  fresh();
  const fetchImpl = fakeFetch([geminiOk("counted")]);
  await callWorker("/api/ai/generate", {
    method: "POST",
    body: BODY,
    env: ENV,
    options: { fetchImpl, sleep: async () => {} },
  });

  // NOTE: counters are per-isolate; the tracker instance is per request, so a
  // fresh request starts at zero. This test documents that honest limitation.
  const { body } = await callWorker("/api/ai/usage", { env: ENV });
  assert.equal(typeof body.requests, "number");
  assert.equal(body.scope, "worker_isolate");
});

test("health advertises the live AI configuration", async () => {
  fresh();
  const { body } = await callWorker("/api/health", { env: ENV });
  assert.equal(body.capabilities.ai_primary.configured, true);
  assert.equal(body.capabilities.ai_primary.vision, true);
  assert.equal(body.capabilities.ai_fallback.vision, false);
  assert.match(body.capabilities.ai_primary.model, /gemini/);
  assert.ok(body.routes.includes("POST /api/ai/generate"));
});

test("GET on an AI POST route returns 405, not 404", async () => {
  fresh();
  const { res, body } = await callWorker("/api/ai/generate");
  assert.equal(res.status, 405);
  assert.equal(body.code, "method_not_allowed");
});
