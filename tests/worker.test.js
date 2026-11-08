import test from "node:test";
import assert from "node:assert/strict";

import worker, { handleRequest } from "../src/index.js";

/** Invokes the Worker exactly like the runtime would. */
async function call(path, { method = "GET", env = {} } = {}) {
  const request = new Request(`https://jervis.example${path}`, { method });
  const res = await handleRequest(request, env, {});
  const text = await res.text();
  let body;
  assert.doesNotThrow(() => {
    body = JSON.parse(text);
  }, `response for ${path} was not valid JSON: ${text.slice(0, 120)}`);
  return { res, body, text };
}

async function callRaw(path) {
  const request = new Request(`https://jervis.example${path}`);
  const res = await handleRequest(request, {}, {});
  return { res, text: await res.text() };
}

test("GET / serves the chat page, not JSON", async () => {
  // CHANGED in Stage 6.5: `/` used to return the JSON landing payload. It now
  // serves the owner's chat UI so the phone has something usable, and the JSON
  // payload moved to /api (asserted in the next test) rather than being lost.
  const { res, text } = await callRaw("/");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
  assert.match(text, /<!doctype html>/i);
  assert.match(text, /JERVIS/);
  // The page must never carry a credential.
  assert.equal(/bearer\s+[A-Za-z0-9._-]{10,}/i.test(text.replace(/Bearer " \+ t/g, "")), false);
});

test("GET /api returns the original JSON landing payload", async () => {
  const { res, body } = await call("/api");
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.status, "online");
  assert.equal(body.name, "JERVIS V5");
  assert.match(res.headers.get("content-type"), /application\/json/);
});

test("GET /api/health returns 200 healthy with capabilities", async () => {
  const { res, body } = await call("/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.status, "healthy");
  assert.equal(body.service, "jervis-v5-api");
  assert.ok(body.capabilities, "capabilities block missing");
  assert.equal(body.capabilities.ai_primary.provider, "gemini");
  assert.equal(body.capabilities.ai_fallback.provider, "groq");
  assert.ok(Array.isArray(body.routes));
  assert.ok(body.routes.includes("GET /api/health"));
  assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
});

test("uptime_ms is a sane non-negative number (regression: frozen module-scope clock)", async () => {
  const { body } = await call("/api/health");
  assert.equal(typeof body.uptime_ms, "number");
  assert.ok(body.uptime_ms >= 0, `uptime_ms was negative: ${body.uptime_ms}`);
  assert.ok(
    body.uptime_ms < 3_600_000,
    `uptime_ms implausible for a fresh worker: ${body.uptime_ms}`
  );
});

test("health reports unconfigured secrets as false, never values", async () => {
  const { body } = await call("/api/health", { env: { ENVIRONMENT: "development", AUTH_FAIL_CLOSED: "false" } });
  assert.equal(body.capabilities.ai_primary.configured, false);

  const { body: configured } = await call("/api/health", {
    env: { ENVIRONMENT: "development", AUTH_FAIL_CLOSED: "false", GEMINI_API_KEY: "test-key-do-not-leak" },
  });
  assert.equal(configured.capabilities.ai_primary.configured, true);
  assert.ok(
    !JSON.stringify(configured).includes("test-key-do-not-leak"),
    "SECURITY: secret value leaked into health response"
  );
});

test("unknown route returns 404 JSON", async () => {
  const { res, body } = await call("/does-not-exist");
  assert.equal(res.status, 404);
  assert.equal(body.ok, false);
  assert.equal(body.code, "not_found");
});

test("wrong method on known route returns 405 JSON", async () => {
  const { res, body } = await call("/api/health", { method: "POST" });
  assert.equal(res.status, 405);
  assert.equal(body.code, "method_not_allowed");
});

test("responses are not cached and carry nosniff", async () => {
  const { res } = await call("/api/health");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});

test("the deployed fetch export exposes no injectable options parameter", () => {
  // Regression guard: a test-only DI seam must never sit on the production
  // entry point. Cloudflare calls fetch(request, env, ctx); a 4th parameter
  // would be an undocumented surface that could be probed.
  assert.equal(worker.fetch.length, 3);
});
