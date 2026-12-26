import test from "node:test";
import { assert, callWorker } from "./helpers.js";
import { memoryD1 } from "../scripts/memory-d1.mjs";
import { buildOpenRouterBody, createOpenRouterProvider, OPENROUTER_DEFAULT_MODEL } from "../src/ai/providers/openrouter.js";
import { GROQ_DEFAULT_MODEL } from "../src/ai/providers/groq.js";
import { createAi } from "../src/ai/index.js";
import { FREE_POOL, freePoolGate, poolStatus, recordPoolUse } from "../src/ai/pool.js";
import { learnChain, codeChain } from "../src/companion/models.js";
import { ask } from "../src/lab/make.js";

const NOW = new Date("2026-12-25T09:00:00Z");

test("pool: the OpenRouter free model is the companion's own Gemma, thinking off unless asked", () => {
  assert.equal(OPENROUTER_DEFAULT_MODEL, "google/gemma-4-26b-a4b-it:free");
  const base = { messages: [{ role: "user", content: "hi" }], model: OPENROUTER_DEFAULT_MODEL, temperature: 0.3, maxTokens: 100 };
  assert.deepEqual(buildOpenRouterBody({ ...base, thinking: false }).reasoning, { effort: "none" });
  assert.equal(buildOpenRouterBody({ ...base, thinking: true }).reasoning, undefined);
  const off = createOpenRouterProvider({});
  assert.deepEqual([off.name, off.configured], ["openrouter", false]);
  assert.equal(createOpenRouterProvider({ apiKey: "k" }).configured, true);
});

test("pool: Groq's default is a model still on the free tier", () => {
  assert.notEqual(GROQ_DEFAULT_MODEL, "llama-3.3-70b-versatile", "left the free tier in August 2026");
  assert.equal(GROQ_DEFAULT_MODEL, "qwen/qwen3.8-27b");
});

test("pool: learning is free-first only when a keyed pool exists", () => {
  const plain = { AI: { run() {} }, WORKERS_AI_MODEL: "m" };
  assert.deepEqual(learnChain(plain), codeChain(plain), "no key: exactly the old chain");
  assert.equal(learnChain({ ...plain, TEACH_LLM7_ENABLED: "true" }).length, codeChain(plain).length, "LLM7 alone does not trigger free-first");
  const keyed = learnChain({ ...plain, GROQ_API_KEY: "g" });
  assert.equal(keyed[0].AI, undefined, "Workers binding dropped: the router must use the free pools");
  assert.equal(keyed[0].GROQ_API_KEY, "g");
  assert.equal(keyed.at(-1).AI, plain.AI, "Workers AI stays as the fallback");
  assert.equal(learnChain({ ...plain, OPENROUTER_API_KEY: "o" })[0].AI, undefined);
});

test("pool: the router chain gains OpenRouter only with its key, before LLM7", () => {
  const noKey = createAi({ AI: { run() {} } });
  assert.equal(noKey.providers.openrouter.configured, false);
  const listed = noKey.router.describe();
  assert.equal(listed.find((p) => p.name === "openrouter").configured, false, "listed, but the router skips it");
  const keyed = createAi({ AI: { run() {} }, GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", LLM7_ENABLED: "true" });
  assert.deepEqual(keyed.router.describe().map((p) => p.name), ["workers-ai", "gemini", "groq", "openrouter", "llm7"]);
});

test("pool: use is counted per UTC day and near-cap is said out loud", async () => {
  const db = memoryD1();
  const env = { OPENROUTER_API_KEY: "o" };
  let status = await poolStatus(db, env, NOW);
  assert.equal(status.find((p) => p.id === "openrouter").state, "pass");
  assert.equal(status.find((p) => p.id === "groq").state, "warn", "unconfigured is said, not hidden");
  for (let i = 0; i < 46; i += 1) await recordPoolUse(db, "openrouter", { totalTokens: 100 }, NOW);
  await recordPoolUse(db, "openrouter", { totalTokens: 100 }, new Date("2026-12-24T23:00:00Z"));
  status = await poolStatus(db, env, NOW);
  const or = status.find((p) => p.id === "openrouter");
  assert.deepEqual([or.requestsToday, or.tokensToday, or.state], [46, 4600, "warn"], "yesterday does not count today");
  assert.equal(FREE_POOL.find((p) => p.id === "groq").tokensPerDay, 200_000);
});

test("pool: ask() learning records who answered, in the fake-AI workshop shape too", async () => {
  const db = memoryD1();
  const AI = { run: async () => ({ response: "လေ့လာပြီ" }) };
  const ctx = { env: { AI, DB: db }, db, options: {} };
  const text = await ask(ctx, { system: "s", prompt: "p", maxTokens: 50, learning: true });
  assert.equal(text, "လေ့လာပြီ");
  const status = await poolStatus(db, { OPENROUTER_API_KEY: "o" }, NOW);
  assert.equal(status.find((p) => p.id === "workers-ai"), undefined, "only free pools are listed");
});

test("pool: the scan names the free pools and what to do when none is configured", async () => {
  const db = memoryD1();
  const bare = await callWorker("/api/companion/selftest?scan=1", { env: { AI: { run() {} }, DB: db, DAILY_AI_CAP: "1000" } });
  const check = bare.body.report.checks.find((c) => c.id === "brain-free-pool");
  assert.equal(check.state, "warn");
  assert.match(check.detail, /OPENROUTER_API_KEY/);
  const llm7Only = await callWorker("/api/companion/selftest?scan=1", { env: { AI: { run() {} }, DB: db, DAILY_AI_CAP: "1000", TEACH_LLM7_ENABLED: "true" } });
  const lastResort = llm7Only.body.report.checks.find((c) => c.id === "brain-free-pool");
  assert.equal(lastResort.state, "warn", "LLM7 alone is a last resort, not free-first learning");
  assert.match(lastResort.detail, /last resort/);
  const keyed = await callWorker("/api/companion/selftest?scan=1", { env: { AI: { run() {} }, DB: db, DAILY_AI_CAP: "1000", OPENROUTER_API_KEY: "test-key-not-real" } });
  const on = keyed.body.report.checks.find((c) => c.id === "brain-free-pool");
  assert.equal(on.state, "pass");
  assert.match(on.detail, /OpenRouter/);
  assert.ok(!keyed.text.includes("test-key-not-real"), "a key is never reported back");
});

test("pool: learning with a Groq key answers from Groq and never touches Workers AI first", async () => {
  const db = memoryD1();
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(JSON.parse(init.body).model);
    return Response.json({ choices: [{ message: { content: "free answer" } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
  };
  const ctx = {
    env: { GROQ_API_KEY: "test", AI: { run: async () => { throw new Error("workers must not be first"); } } },
    db,
    options: { fetchImpl },
  };
  assert.equal(await ask(ctx, { system: "s", prompt: "p", maxTokens: 50, learning: true }), "free answer");
  assert.deepEqual(seen, ["qwen/qwen3.8-27b"]);
  // ask() stamps the ledger with the real day, so read today back — a fixed
  // NOW here broke the day after 2026-12-25 (caught 2026-12-26).
  const groq = (await poolStatus(db, ctx.env, new Date())).find((p) => p.id === "groq");
  assert.deepEqual([groq.requestsToday, groq.tokensToday], [1, 15]);
});

test("pool: the gate rests only when every configured keyed pool is spent today", async () => {
  const db = memoryD1();
  assert.equal((await freePoolGate(db, {}, NOW)).rest, false, "no key: Workers fallback, never rest forever");
  const env = { OPENROUTER_API_KEY: "o", GROQ_API_KEY: "g" };
  assert.equal((await freePoolGate(db, env, NOW)).rest, false);
  for (let i = 0; i < 50; i += 1) await recordPoolUse(db, "openrouter", { totalTokens: 1 }, NOW);
  assert.equal((await freePoolGate(db, env, NOW)).rest, false, "Groq still has room");
  const day = NOW.toISOString().slice(0, 10);
  await db.prepare("INSERT INTO ai_pool_usage (day, provider, requests, tokens) VALUES (?, 'groq', 1000, 9000)").bind(day).run();
  const gate = await freePoolGate(db, env, NOW);
  assert.deepEqual([gate.rest, gate.pools.map((p) => p.id)], [true, ["openrouter", "groq"]]);
  assert.equal((await freePoolGate(db, env, new Date("2026-12-26T00:30:00Z"))).rest, false, "the new UTC day resets the allowance");
  assert.equal((await freePoolGate(db, { OPENROUTER_API_KEY: "o" }, NOW)).rest, true, "Groq unconfigured does not hold the gate open");
});
