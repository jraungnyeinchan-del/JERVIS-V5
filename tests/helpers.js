import assert from "node:assert/strict";

import { handleRequest } from "../src/index.js";

/**
 * Shared test helpers.
 *
 * The rule for this suite: no test may touch the network. Every provider call
 * is served by a scripted fake `fetch`, so results are deterministic and the
 * suite runs offline (and therefore in CI, forever).
 */

export const FAKE_GEMINI_KEY = "AIzaFAKE_gemini_key_do_not_leak_123456";
export const FAKE_GROQ_KEY = "gsk_FAKEgroqkeydonotleak1234567890";
export const AUTH_TOKEN = "test-owner-token";

/** Builds a fetch-like function from a list of scripted responses. */
export function fakeFetch(handlers = []) {
  const calls = [];
  let index = 0;

  async function fetchImpl(url, init = {}) {
    calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : undefined });
    const handler = handlers[Math.min(index, handlers.length - 1)];
    index += 1;
    if (typeof handler === "function") return handler(String(url), init);
    if (handler instanceof Error) throw handler;
    // A Response body can only be read once. Hand out a clone so a single
    // scripted response can legitimately serve repeated calls (e.g. rate-limit
    // tests), instead of failing with an unrelated "body unusable" error.
    if (handler instanceof Response) return handler.clone();
    return handler;
  }

  fetchImpl.calls = calls;
  return fetchImpl;
}

/** Minimal Response factory for the fake transport. */
export function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export function textResponse(text, { status = 200, headers = {} } = {}) {
  return new Response(text, { status, headers });
}

/** Gemini generateContent success payload. */
export function geminiOk(text, { promptTokens = 11, outputTokens = 7 } = {}) {
  return jsonResponse({
    candidates: [
      { content: { parts: [{ text }], role: "model" }, finishReason: "STOP", index: 0 },
    ],
    usageMetadata: {
      promptTokenCount: promptTokens,
      candidatesTokenCount: outputTokens,
      totalTokenCount: promptTokens + outputTokens,
    },
  });
}

/** Groq chat.completions success payload. */
export function groqOk(text, { promptTokens = 9, outputTokens = 5 } = {}) {
  return jsonResponse({
    id: "chatcmpl-test",
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: outputTokens,
      total_tokens: promptTokens + outputTokens,
    },
  });
}

/**
 * Invokes the real Worker fetch handler.
 * `options` are injected into the request context as test seams.
 */
export async function callWorker(
  path,
  { method = "GET", body, env = {}, options = {}, headers = {}, signal } = {}
) {
  const init = { method, headers: { ...headers } };
  if (signal) init.signal = signal;
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    init.headers["content-type"] = "application/json";
  }

  const request = new Request(`https://jervis.example${path}`, init);
  const res = await handleRequest(request, env, {}, options);

  const contentType = res.headers.get("content-type") || "";
  const text = await res.text();
  let parsed;
  if (contentType.includes("application/json")) {
    parsed = JSON.parse(text);
  }
  return { res, text, body: parsed };
}

/** A provider stub that satisfies the full contract. */
export function stubProvider(overrides = {}) {
  const base = {
    name: "stub",
    model: "stub-1",
    configured: true,
    capabilities: {
      provider: "stub",
      model: "stub-1",
      generate: true,
      stream: true,
      vision: true,
      classify: true,
      summarize: true,
    },
    generate: async () => ({ text: "ok", provider: "stub", model: "stub-1" }),
    vision: async () => ({ text: "ok", provider: "stub", model: "stub-1" }),
    classify: async () => ({ text: '{"label":"x"}', provider: "stub", model: "stub-1" }),
    summarize: async () => ({ text: "ok", provider: "stub", model: "stub-1" }),
    stream: async function* () {
      yield { delta: "ok" };
    },
    health: async () => ({ provider: "stub", ok: true }),
  };
  return { ...base, ...overrides };
}

export { assert };
