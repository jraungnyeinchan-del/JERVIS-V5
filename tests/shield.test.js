/**
 * Tests for Stage 7 — the Shield.
 *
 * The property under test is the one the old limiter could not provide: a limit
 * that holds across isolates. That cannot be proven by running one isolate, so
 * these tests drive the Durable Object class directly with a fake `state` and
 * assert on the arithmetic, and separately assert that the WIRING refuses when
 * the budget says no.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { RateLimiter, BudgetLedger, createShield, callerId } from "../src/security/shield.js";
import { resetChatRateLimits } from "../src/routes/chat.js";
import { callWorker, AUTH_TOKEN } from "./helpers.js";

const ENV = {
  ENVIRONMENT: "production",
  JERVIS_API_TOKEN: AUTH_TOKEN,
  GEMINI_API_KEY: "fake-gemini-key-for-tests",
};
const AUTH = { authorization: `Bearer ${AUTH_TOKEN}` };

/** A Durable Object storage stand-in: durable across two constructor calls. */
function fakeState() {
  const store = new Map();
  return {
    store,
    storage: {
      get: async (k) => store.get(k),
      put: async (k, v) => {
        store.set(k, v);
      },
    },
  };
}

function hit(cls, state, { limit = 3, windowMs = 60_000, cost = 1 } = {}) {
  const url = `https://shield.local/check?limit=${limit}&windowMs=${windowMs}&cost=${cost}`;
  return new cls(state, {}).fetch(new Request(url)).then((r) => r.json());
}

/* ------------------------------ the limiter ------------------------------- */

test("SHIELD-1: the counter survives an object being evicted and rebuilt", async () => {
  // This is the whole point. A Durable Object can be evicted between requests; a
  // counter in a field would reset, which is exactly the bug the old limiter had.
  const state = fakeState();
  const first = await hit(RateLimiter, state, { limit: 2 });
  assert.equal(first.allowed, true);
  const second = await hit(RateLimiter, state, { limit: 2 });
  assert.equal(second.allowed, true);
  // A NEW instance over the same state must remember.
  const third = await hit(RateLimiter, state, { limit: 2 });
  assert.equal(third.allowed, false);
  assert.equal(third.remaining, 0);
  assert.equal(third.scope, "durable");
});

test("SHIELD-2: a refused request is not charged, and the window resets", async () => {
  const state = fakeState();
  await hit(RateLimiter, state, { limit: 1 });
  const refused = await hit(RateLimiter, state, { limit: 1 });
  assert.equal(refused.allowed, false);

  // Rewinding the stored window is the honest way to test a reset without a clock.
  const bucket = state.store.get("bucket");
  state.store.set("bucket", { ...bucket, resetAt: Date.now() - 1 });
  const afterReset = await hit(RateLimiter, state, { limit: 1 });
  assert.equal(afterReset.allowed, true);
});

test("SHIELD-3: cost is charged before the decision, and a refusal does not advance the counter", async () => {
  // NOTE ON CONCURRENCY. The real runtime serialises requests to one Durable
  // Object through its input gate, so a read-modify-write inside `fetch` cannot
  // interleave with another request to the same object. Modelling that with two
  // class instances and Promise.all was the first version of this test, and it
  // failed -- correctly, because two instances over a shared fake store is not
  // how the platform behaves. What CAN be asserted here is the ordering that
  // makes the gate sufficient: the cost is applied before the comparison, and a
  // refused request leaves the counter untouched.
  const state = fakeState();

  // A cost larger than the window is refused outright.
  const tooBig = await hit(RateLimiter, state, { limit: 1, cost: 5 });
  assert.equal(tooBig.allowed, false);
  assert.equal(state.store.get("bucket"), undefined, "a refusal must not create a bucket");

  // Exactly at the limit is allowed; one more of the same cost is not.
  assert.equal((await hit(RateLimiter, state, { limit: 2, cost: 2 })).allowed, true);
  const over = await hit(RateLimiter, state, { limit: 2, cost: 2 });
  assert.equal(over.allowed, false);
  // The refused request did not push the counter past the limit.
  assert.equal(state.store.get("bucket").count, 2);
});

test("SHIELD-4: a caller key is hashed, never stored raw", async () => {
  // A Durable Object name is durable; keeping a list of visitor addresses is not
  // something this deployment needs to do.
  const id = await callerId("203.0.113.9");
  assert.match(id, /^[0-9a-f]{24}$/);
  assert.equal(id.includes("203.0.113"), false);
  assert.notEqual(await callerId("203.0.113.9"), await callerId("203.0.113.10"));
  assert.equal(await callerId(""), "anon");
});

/* ------------------------------- the budget ------------------------------- */

test("SHIELD-5: the daily ledger caps the whole deployment, not one caller", async () => {
  const state = fakeState();
  const charge = (cost, cap) =>
    new BudgetLedger(state, {})
      .fetch(new Request(`https://shield.local/charge?cap=${cap}&cost=${cost}`))
      .then((r) => r.json());

  assert.equal((await charge(3, 5)).allowed, true);
  assert.equal((await charge(2, 5)).allowed, true);
  const over = await charge(1, 5);
  assert.equal(over.allowed, false);
  assert.equal(over.spent, 5);
  assert.equal(over.cap, 5);
});

test("SHIELD-6: the ledger is per UTC day, so the cap is a fact rather than a guess", async () => {
  const state = fakeState();
  const charge = () =>
    new BudgetLedger(state, {})
      .fetch(new Request("https://shield.local/charge?cap=2&cost=2"))
      .then((r) => r.json());

  const first = await charge();
  assert.equal(first.allowed, true);
  assert.match(first.day, /^\d{4}-\d{2}-\d{2}$/);

  // Pretend the stored ledger belongs to yesterday.
  state.store.set("ledger", { day: "2000-01-01", spent: 999 });
  const next = await charge();
  assert.equal(next.allowed, true, "a new day must start from zero");
  assert.equal(next.spent, 2);
});

/* ------------------------------- the wiring ------------------------------- */

test("SHIELD-7: with no Durable Object bound, the shield reports that it is degraded", async () => {
  // Honesty over comfort: a deployment without the binding still works, but it
  // must not claim the protection it does not have.
  const { body } = await callWorker("/api/health", { env: ENV });
  assert.equal(body.shield.scope, "per_isolate_fallback");
  assert.equal(body.shield.durable_objects_bound, false);
  assert.equal(body.shield.daily_cap > 0, true);
});

test("SHIELD-8: an exhausted daily budget refuses the chat with an actionable message", async () => {
  resetChatRateLimits();
  // A binding stub whose budget always says no.
  const stub = {
    fetch: async (url) => {
      if (String(url).includes("/charge")) {
        return Response.json({ allowed: false, spent: 9, cap: 9 });
      }
      return Response.json({ allowed: true, remaining: 10, retryAfterSec: 0, scope: "durable" });
    },
  };
  const SHIELD = { idFromName: (n) => n, get: () => stub };
  let providerCalls = 0;

  const { res, body } = await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hello" }] },
    env: { ...ENV, SHIELD, BUDGET: SHIELD },
    headers: AUTH,
    options: {
      fetchImpl: async () => {
        providerCalls += 1;
        return new Response('data: {"candidates":[{"content":{"parts":[{"text":"x"}]}}]}\n\n', {
          status: 200,
        });
      },
      sleep: async () => {},
    },
  });

  assert.equal(res.status, 429);
  assert.equal(body.code, "daily_budget_exhausted");
  assert.match(body.error, /00:00 UTC/);
  // The decisive assertion: no provider was called, so nothing was spent.
  assert.equal(providerCalls, 0);
});

test("SHIELD-9: a failing budget store fails CLOSED, unlike the rate limiter", async () => {
  resetChatRateLimits();
  // A budget that cannot be read is treated as exhausted: the failure mode of
  // guessing is a bill. A rate limiter that fails is only an availability problem,
  // which is why the two policies differ.
  const SHIELD = {
    idFromName: (n) => n,
    get: () => ({
      fetch: async () => {
        throw new Error("objects unavailable");
      },
    }),
  };
  const { res, body } = await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hello" }] },
    env: { ...ENV, SHIELD, BUDGET: SHIELD },
    headers: AUTH,
    options: { fetchImpl: async () => new Response("", { status: 200 }), sleep: async () => {} },
  });
  assert.equal(res.status, 429);
  assert.equal(body.code, "daily_budget_exhausted");
});

test("SHIELD-10: the limiter now runs before any provider is contacted", async () => {
  resetChatRateLimits();
  let allowedCalls = 0;
  const stub = {
    fetch: async (url) => {
      if (String(url).includes("/charge")) return Response.json({ allowed: true, spent: 1, cap: 1000 });
      allowedCalls += 1;
      // Allow exactly one, then refuse.
      return Response.json(
        allowedCalls <= 1
          ? { allowed: true, remaining: 1, retryAfterSec: 0, scope: "durable" }
          : { allowed: false, remaining: 0, retryAfterSec: 30, scope: "durable" }
      );
    },
  };
  const SHIELD = { idFromName: (n) => n, get: () => stub };
  const env = { ...ENV, SHIELD, BUDGET: SHIELD };

  const one = await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "a" }] },
    env,
    headers: AUTH,
    options: {
      fetchImpl: async () => new Response('data: {"candidates":[{"content":{"parts":[{"text":"x"}]}}]}\n\n', { status: 200 }),
      sleep: async () => {},
    },
  });
  assert.equal(one.res.status, 200);

  const two = await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "b" }] },
    env,
    headers: AUTH,
    options: {
      fetchImpl: async () => new Response('data: {"candidates":[{"content":{"parts":[{"text":"x"}]}}]}\n\n', { status: 200 }),
      sleep: async () => {},
    },
  });
  assert.equal(two.res.status, 429);
  assert.equal(two.body.code, "rate_limited");
});

test("SHIELD-11: the shield can be constructed without an environment and still reports honestly", () => {
  const shield = createShield({});
  assert.equal(shield.config.enabled, false);
  assert.equal(shield.config.dailyCap > 0, true);
});

test("SHIELD-12: wrangler.jsonc binds both objects for BOTH environments", async () => {
  // Vars and bindings are not inherited. A staging deploy without this block
  // fails, and a staging runtime would silently fall back to the weak limiter
  // while production was protected.
  const { readFile } = await import("node:fs/promises");
  const raw = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  const json = raw
    .split("\n")
    .map((line) => line.replace(/^\s*\/\/.*$/, ""))
    .join("\n");
  const config = JSON.parse(json);

  for (const scope of [config, config.env.staging]) {
    const byName = new Map(scope.durable_objects.bindings.map((b) => [b.name, b.class_name]));
    // The two shield objects must be bound in BOTH environments. Asserting the
    // exact list would fail the moment a legitimate third object (the brain) is
    // added -- which is exactly what happened -- so this asserts the property that
    // matters: these two are present, and they are the right classes.
    assert.equal(byName.get("SHIELD"), "RateLimiter");
    assert.equal(byName.get("BUDGET"), "BudgetLedger");

    /**
     * Every bound class must be created by a migration, and no tag may be reused.
     * The failure this prevents is the one that costs an afternoon: a new class
     * declared with an existing tag, which fails at deploy time with a message
     * about migrations rather than about the class.
     */
    const tags = scope.migrations.map((m) => m.tag);
    assert.equal(new Set(tags).size, tags.length, "migration tags must be unique");
    const created = new Set(scope.migrations.flatMap((m) => m.new_sqlite_classes || []));
    for (const className of byName.values()) {
      assert.ok(created.has(className), `${className} is bound but never created by a migration`);
    }

    assert.equal(scope.migrations[0].tag, "v1");
    assert.deepEqual(scope.migrations[0].new_sqlite_classes.slice().sort(), ["BudgetLedger", "RateLimiter"]);
  }
  // The cap is harsher in staging on purpose.
  assert.equal(Number(config.vars.DAILY_AI_CAP) > Number(config.env.staging.vars.DAILY_AI_CAP), true);
});

test("SHIELD-13: a daily charge reaches the ledger, so many in one second are fine and the day is counted", async () => {
  const bind = (Class) => {
    const objects = new Map();
    return {
      idFromName: (name) => name,
      get: (name) => {
        if (!objects.has(name)) objects.set(name, new Class(fakeState(), {}));
        return { fetch: (url) => objects.get(name).fetch(new Request(url)) };
      },
    };
  };
  const shield = createShield({ SHIELD: bind(RateLimiter), BUDGET: bind(BudgetLedger), DAILY_AI_CAP: "5" });
  const verdicts = [];
  for (let i = 0; i < 6; i += 1) verdicts.push((await shield.chargeDaily(1)).allowed);
  assert.deepEqual(verdicts, [true, true, true, true, true, false]);
});
