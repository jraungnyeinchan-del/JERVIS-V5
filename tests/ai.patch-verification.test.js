import test from "node:test";
import assert from "node:assert/strict";

import {
  resolveThinkingLevel,
  getSupportedThinkingLevels,
  normalizeRequest,
} from "../src/ai/contract.js";
import { buildGeminiBody, parseGeminiResponse } from "../src/ai/providers/gemini.js";
import { resetUsageTrackers } from "../src/ai/index.js";
import { resetRateLimits } from "../src/routes/ai.js";
import { callWorker, fakeFetch, geminiOk } from "./helpers.js";

/**
 * REGRESSIONS FROM THE STAGE 6 PATCH VERIFICATION (2026-11-07).
 *
 * These cover two defects found while verifying commit 7112358:
 *   1. `thinkingLevel: "minimal"` was hardcoded for classify(), but Google's
 *      gemini-3.8-flash page states minimal "is not supported and returns an
 *      error". Every classification would have 400'd.
 *   2. /api/ai/usage reported zero because a tracker was built per request.
 */

const request = normalizeRequest({ messages: [{ role: "user", content: "hi" }] });

/* ================================================================== */
/* PATCH-1 — thinkingLevel must be valid for the CONFIGURED model     */
/* ================================================================== */

test("PATCH-1: gemini-3.8-flash never receives `minimal` (documented error)", () => {
  assert.deepEqual(getSupportedThinkingLevels("gemini-3.8-flash"), ["low", "medium", "high"]);

  const body = buildGeminiBody({ ...request, thinkingLevel: "minimal" }, "gemini-3.8-flash");
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "LOW");
});

test("PATCH-1b: models that DO support minimal still get it", () => {
  const body = buildGeminiBody({ ...request, thinkingLevel: "minimal" }, "gemini-3.6-flash");
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
});

test("PATCH-1c: an unknown model omits thinkingConfig instead of guessing", () => {
  const body = buildGeminiBody({ ...request, thinkingLevel: "low" }, "gemini-unknown-9");
  assert.equal(body.generationConfig.thinkingConfig, undefined);
});

test("PATCH-1d: downgrade always picks a cheaper level, never a pricier one", () => {
  // minimal is unsupported on 3.8-flash; the nearest supported is `low`,
  // never `medium`/`high`, so an unsupported request cannot raise the bill.
  const resolved = resolveThinkingLevel("minimal", "gemini-3.8-flash");
  assert.equal(resolved.level, "low");
  assert.equal(resolved.adjusted, true);
});

test("PATCH-1e: prefix matching does not confuse flash-lite with flash", () => {
  // gemini-3.5-flash-lite supports `minimal`; a naive startsWith("gemini-3")
  // match would wrongly inherit gemini-3-flash-preview behaviour.
  const body = buildGeminiBody({ ...request, thinkingLevel: "minimal" }, "gemini-3.5-flash-lite");
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
});

test("PATCH-1f: every resolved level is one the model actually supports", () => {
  const models = [
    "gemini-4-argon",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash",
  ];
  for (const model of models) {
    const supported = getSupportedThinkingLevels(model);
    for (const requested of ["minimal", "low", "medium", "high"]) {
      const { level } = resolveThinkingLevel(requested, model);
      assert.ok(
        level === null || supported.includes(level),
        `${model}: resolved "${requested}" -> "${level}" which is not in ${supported}`
      );
    }
  }
});

/* ================================================================== */
/* PATCH-2 — usage must actually accumulate within an isolate          */
/* ================================================================== */

test("PATCH-2: /api/ai/usage accumulates across requests in the same isolate", async () => {
  resetRateLimits();
  resetUsageTrackers();

  const env = { ENVIRONMENT: "development", AUTH_FAIL_CLOSED: "false", GEMINI_API_KEY: "test-key" };
  const options = {
    fetchImpl: fakeFetch([geminiOk("a"), geminiOk("b"), geminiOk("c")]),
    sleep: async () => {},
  };

  for (let i = 0; i < 3; i += 1) {
    const { res } = await callWorker("/api/ai/generate", {
      method: "POST",
      body: { messages: [{ role: "user", content: "hi" }] },
      env,
      options,
    });
    assert.equal(res.status, 200);
  }

  const { body } = await callWorker("/api/ai/usage", { env });
  assert.equal(body.requests, 3, "usage must not reset per request");
  assert.equal(body.input_tokens, 33, "3 requests x 11 prompt tokens");
  assert.equal(body.by_provider.gemini.requests, 3);

  resetUsageTrackers();
});

test("PATCH-2b: usage payload admits it is not durable or global", async () => {
  const { body } = await callWorker("/api/ai/usage", { env: {
      ENVIRONMENT: "development",
      AUTH_FAIL_CLOSED: "false",} });
  assert.equal(body.durable, false);
  assert.equal(body.scope, "worker_isolate");
  assert.match(body.note, /isolate/i);
  assert.match(body.note, /not a substitute/i);
});

/* ================================================================== */
/* PATCH-3 — thoughts must not leak in streaming either               */
/* ================================================================== */

test("PATCH-3: streaming never emits thought text", async () => {
  const sse =
    'data: {"candidates":[{"content":{"parts":[{"text":"secret reasoning","thought":true}]}}]}\n\n' +
    'data: {"candidates":[{"content":{"parts":[{"text":"the answer"}]}}]}\n\n';

  const { text } = await callWorker("/api/ai/stream", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: {
      ENVIRONMENT: "development",
      AUTH_FAIL_CLOSED: "false", GEMINI_API_KEY: "k" },
    options: { fetchImpl: async () => new Response(sse), sleep: async () => {} },
  });

  assert.ok(!text.includes("secret reasoning"), "SECURITY: thought leaked into the stream");
  assert.match(text, /the answer/);
});

test("PATCH-3b: parseGeminiResponse ignores non-text thought parts", () => {
  const parsed = parseGeminiResponse({
    candidates: [
      {
        content: {
          parts: [
            { thought: true, inlineData: { mimeType: "image/png", data: "AAA" } },
            { text: "answer" },
          ],
        },
      },
    ],
  });
  assert.equal(parsed.text, "answer");
});

/* ================================================================== */
/* PATCH-4 — auth fails CLOSED in production when the token is absent */
/* ================================================================== */

test("PATCH-4: production without JERVIS_API_TOKEN refuses AI requests (fail-closed)", async () => {
  resetRateLimits();
  const { res, body } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: { ENVIRONMENT: "production", GEMINI_API_KEY: "k" },
  });

  assert.equal(res.status, 503);
  assert.equal(body.code, "auth_not_configured");
  assert.match(body.error, /JERVIS_API_TOKEN/);
});

test("PATCH-4b: a missing token in production never reaches a provider", async () => {
  resetRateLimits();
  let called = 0;
  await callWorker("/api/ai/generate", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: { ENVIRONMENT: "production", GEMINI_API_KEY: "k" },
    options: {
      fetchImpl: async () => {
        called += 1;
        return geminiOk("should not happen");
      },
    },
  });
  assert.equal(called, 0, "SECURITY: unauthenticated request must not spend credits");
});

test("PATCH-4c: local dev opens only with an explicit AUTH_FAIL_CLOSED=false", async () => {
  resetRateLimits();
  // SUPERSEDED: this test previously asserted that any non-production
  // environment is open by default. That was the fail-open default the approved
  // staging security design removed; an unset variable now means fail-closed.
  // The documented local-only exception requires the opt-out to be explicit.
  const open = await callWorker("/api/ai/generate", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: { ENVIRONMENT: "development", AUTH_FAIL_CLOSED: "false", GEMINI_API_KEY: "k" },
    options: { fetchImpl: async () => geminiOk("ok"), sleep: async () => {} },
  });
  assert.equal(open.res.status, 200, "explicit local opt-out stays usable");

  const implicit = await callWorker("/api/ai/generate", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: { ENVIRONMENT: "development", GEMINI_API_KEY: "k" },
    options: { fetchImpl: async () => geminiOk("ok"), sleep: async () => {} },
  });
  assert.equal(implicit.res.status, 503, "no implicit fail-open default");
  assert.equal(implicit.body.code, "auth_not_configured");
});

test("PATCH-4d: health states the auth posture in every mode", async () => {
  // SUPERSEDED: development without the flag previously reported "open".
  // Under the approved policy it reports "disabled" unless the local opt-out is
  // explicit, so the three modes below are the complete set.
  const prod = await callWorker("/api/health", {
    env: { ENVIRONMENT: "production" },
  });
  assert.equal(prod.body.auth.state, "disabled");
  assert.equal(prod.body.auth.fail_closed, true);
  assert.match(prod.body.auth.note, /DISABLED/);

  const staging = await callWorker("/api/health", { env: { ENVIRONMENT: "staging" } });
  assert.equal(staging.body.auth.state, "disabled");
  assert.equal(staging.body.auth.fail_closed, true);

  const dev = await callWorker("/api/health", { env: { ENVIRONMENT: "development" } });
  assert.equal(dev.body.auth.state, "disabled", "unset flag must not mean open");

  const devOpen = await callWorker("/api/health", {
    env: { ENVIRONMENT: "development", AUTH_FAIL_CLOSED: "false" },
  });
  assert.equal(devOpen.body.auth.state, "open");
  assert.match(devOpen.body.auth.note, /local-only exception/);

  const secured = await callWorker("/api/health", {
    env: { ENVIRONMENT: "production", JERVIS_API_TOKEN: "t" },
  });
  assert.equal(secured.body.auth.state, "enforced");
});

test("PATCH-4e: /api/health stays public even in production (no secrets, no credits)", async () => {
  const { res } = await callWorker("/api/health", { env: { ENVIRONMENT: "production" } });
  assert.equal(res.status, 200);
});
