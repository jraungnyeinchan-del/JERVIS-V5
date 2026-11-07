/**
 * Staging security regression suite (approved design, decisions 1–4).
 *
 * Scope: authentication policy and staging isolation only. Everything here is
 * deterministic and offline — no test touches the network or a real secret.
 *
 * The rules these tests defend:
 *   1. AUTH_FAIL_CLOSED defaults to TRUE; an unset variable never opens anything.
 *   2. Production and staging ALWAYS fail closed, whatever the flag says.
 *   3. Only an explicit "false" in a local environment may open endpoints.
 *   4. Staging resolves to its own Worker with its own variables.
 */

import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import {
  authStatus,
  isStaging,
  isProduction,
  requireAuth,
  resolveAuthPolicy,
} from "../src/http/auth.js";
import { assert, callWorker, geminiOk, AUTH_TOKEN } from "./helpers.js";
import { redactForClient } from "../src/routes/ai.js";
import { AiError } from "../src/ai/errors.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/* ================================================================== */
/* POLICY MATRIX — the table that must never drift                     */
/* ================================================================== */

test("POLICY-1: unset AUTH_FAIL_CLOSED and unset ENVIRONMENT fails closed", () => {
  const policy = resolveAuthPolicy({});
  assert.equal(policy.failClosed, true);
  assert.equal(policy.openAllowed, false);
  assert.equal(policy.source, "environment_unset");
});

test("POLICY-2: production always fails closed, even if AUTH_FAIL_CLOSED=false", () => {
  for (const flag of [undefined, "false", "FALSE", "0", "true", ""]) {
    const env = { ENVIRONMENT: "production", AUTH_FAIL_CLOSED: flag };
    const policy = resolveAuthPolicy(env);
    assert.equal(policy.failClosed, true, `production + flag=${flag} must fail closed`);
    assert.equal(policy.openAllowed, false);
    assert.equal(policy.source, "protected_environment");
  }
});

test("POLICY-3: staging always fails closed, even if AUTH_FAIL_CLOSED=false", () => {
  for (const flag of [undefined, "false", "FALSE", "true"]) {
    const env = { ENVIRONMENT: "staging", AUTH_FAIL_CLOSED: flag };
    const policy = resolveAuthPolicy(env);
    assert.equal(policy.failClosed, true, `staging + flag=${flag} must fail closed`);
    assert.equal(policy.openAllowed, false);
  }
});

test("POLICY-4: an unset AUTH_FAIL_CLOSED never disables auth in a local environment", () => {
  const policy = resolveAuthPolicy({ ENVIRONMENT: "development" });
  assert.equal(policy.failClosed, true, "unset must default to true, not false");
  assert.equal(policy.openAllowed, false);
  assert.equal(policy.source, "default_true");
});

test("POLICY-5: only an explicit 'false' in a local environment may open", () => {
  const policy = resolveAuthPolicy({ ENVIRONMENT: "development", AUTH_FAIL_CLOSED: "false" });
  assert.equal(policy.failClosed, false);
  assert.equal(policy.openAllowed, true);
  assert.equal(policy.source, "explicit_local_opt_out");

  const local = resolveAuthPolicy({ ENVIRONMENT: "LOCAL", AUTH_FAIL_CLOSED: "FALSE" });
  assert.equal(local.openAllowed, true, "case-insensitive, and 'local' is allowed too");
});

test("POLICY-6: unknown or typo'd environments fail closed", () => {
  for (const environment of ["prod", "staging-2", "preview", "test", "Production "]) {
    const policy = resolveAuthPolicy({ ENVIRONMENT: environment, AUTH_FAIL_CLOSED: "false" });
    assert.equal(
      policy.openAllowed,
      false,
      `ENVIRONMENT=${JSON.stringify(environment)} must not be treated as local`
    );
  }
  // "Production " trims to a protected environment; assert that specifically.
  assert.equal(resolveAuthPolicy({ ENVIRONMENT: "Production " }).failClosed, true);
});

test("POLICY-7: garbage flag values other than 'false' do not open anything", () => {
  for (const flag of ["yes", "off", "no", "1", "0", "", "  false-but-not-really "]) {
    const policy = resolveAuthPolicy({ ENVIRONMENT: "development", AUTH_FAIL_CLOSED: flag });
    assert.equal(policy.failClosed, true, `flag=${JSON.stringify(flag)} must fail closed`);
  }
});

/* ================================================================== */
/* HEALTH POSTURE — observable from a phone                            */
/* ================================================================== */

test("HEALTH-1: staging without a token reports disabled + fail_closed", async () => {
  const { res: response, body } = await callWorker("/api/health", {
    env: { ENVIRONMENT: "staging", AUTH_FAIL_CLOSED: "true" },
  });
  assert.equal(response.status, 200, "/api/health stays public");
  assert.equal(body.environment, "staging");
  assert.equal(body.auth.state, "disabled");
  assert.equal(body.auth.fail_closed, true);
  assert.equal(body.auth.environment, "staging");
  assert.match(body.auth.note, /DISABLED/);
});

test("HEALTH-2: a deployment with no ENVIRONMENT reports 'unset', not 'development'", async () => {
  const { body } = await callWorker("/api/health", { env: {} });
  assert.equal(body.environment, "unset");
  assert.equal(body.auth.state, "disabled", "must fail closed, not silently open");
  assert.equal(body.auth.fail_closed, true);
});

test("HEALTH-3: health never echoes the token or any key", async () => {
  const { text } = await callWorker("/api/health", {
    env: {
      ENVIRONMENT: "production",
      JERVIS_API_TOKEN: "super-secret-token-value",
      GEMINI_API_KEY: "AIza-super-secret-gemini",
      GROQ_API_KEY: "gsk-super-secret-groq",
    },
  });
  for (const secret of ["super-secret-token-value", "AIza-super-secret-gemini", "gsk-super-secret-groq"]) {
    assert.equal(text.includes(secret), false, `health leaked ${secret}`);
  }
});

/* ================================================================== */
/* ENFORCEMENT — the wallet-protecting behaviour itself                */
/* ================================================================== */

function postGenerate(env, options = {}) {
  return callWorker("/api/ai/generate", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env,
    options,
  });
}

test("ENFORCE-1: staging without a token returns 503 auth_not_configured", async () => {
  const { res: response, body } = await postGenerate({
    ENVIRONMENT: "staging",
    GEMINI_API_KEY: "k",
  });
  assert.equal(response.status, 503);
  assert.equal(body.code, "auth_not_configured");
});

test("ENFORCE-2: staging without a token never reaches a provider", async () => {
  let providerCalls = 0;
  await postGenerate(
    { ENVIRONMENT: "staging", GEMINI_API_KEY: "k", GROQ_API_KEY: "k2" },
    {
      fetchImpl: async () => {
        providerCalls += 1;
        return geminiOk("must not happen");
      },
    }
  );
  assert.equal(providerCalls, 0, "SECURITY: an unauthenticated staging request must not spend credits");
});

test("ENFORCE-3: AUTH_FAIL_CLOSED=false cannot open production or staging", async () => {
  for (const environment of ["production", "staging"]) {
    const { res: response, body } = await postGenerate({
      ENVIRONMENT: environment,
      AUTH_FAIL_CLOSED: "false",
      GEMINI_API_KEY: "k",
    });
    assert.equal(response.status, 503, `${environment} must refuse despite AUTH_FAIL_CLOSED=false`);
    assert.equal(body.code, "auth_not_configured");
  }
});

test("ENFORCE-4: missing, wrong and correct tokens are all distinguished correctly", async () => {
  const env = { ENVIRONMENT: "staging", JERVIS_API_TOKEN: AUTH_TOKEN, GEMINI_API_KEY: "k" };

  // 1. No Authorization header at all.
  const missing = await postGenerate(env);
  // 2. A header IS supplied, with the wrong value.
  const wrong = await callWorker("/api/ai/generate", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env,
    headers: { authorization: "Bearer definitely-not-the-token" },
  });
  // 3. The correct token: authentication passes and the request reaches the
  //    provider. The stub returns a network error, so the *only* acceptable
  //    outcome is a provider-stage error code — proving auth let it through.
  const correct = await callWorker("/api/ai/generate", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env,
    headers: { authorization: `Bearer ${AUTH_TOKEN}` },
    options: {
      fetchImpl: async () => {
        throw new Error("stub transport: unreachable in tests");
      },
      sleep: async () => {},
    },
  });

  // Missing and wrong are both rejected identically...
  assert.equal(missing.res.status, 401, "missing token must be 401");
  assert.equal(wrong.res.status, 401, "wrong token must be 401");

  // ...and the bodies must be byte-identical, so the response cannot be used as
  // an oracle for whether a supplied token was close/correct.
  assert.equal(
    missing.text,
    wrong.text,
    "SECURITY: the 401 body must not reveal whether a token was supplied or merely wrong"
  );

  // The correct token must NOT be rejected for auth reasons.
  assert.notEqual(correct.res.status, 401, "a valid token must not be rejected as unauthorized");
  assert.notEqual(
    correct.body?.code,
    "unauthorized",
    "a valid token must not produce an auth error"
  );

  // And it must have reached the provider stage, which means auth is a real
  // gate rather than something that swallows every request.
  assert.ok(
    ["ai_network_error", "ai_timeout", "ai_upstream_error", "ai_all_providers_failed"].includes(
      correct.body?.code
    ),
    `expected a provider-stage error after auth, got: ${correct.body?.code}`
  );
});

test("ENFORCE-5: the correct token in staging is accepted", async () => {
  const { res: response } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: { ENVIRONMENT: "staging", JERVIS_API_TOKEN: AUTH_TOKEN, GEMINI_API_KEY: "k" },
    headers: { authorization: `Bearer ${AUTH_TOKEN}` },
    options: { fetchImpl: async () => geminiOk("ok"), sleep: async () => {} },
  });
  assert.equal(response.status, 200);
});

test("ENFORCE-6: development stays open only with an explicit AUTH_FAIL_CLOSED=false", async () => {
  const open = await postGenerate(
    { ENVIRONMENT: "development", AUTH_FAIL_CLOSED: "false", GEMINI_API_KEY: "k" },
    { fetchImpl: async () => geminiOk("ok"), sleep: async () => {} }
  );
  assert.equal(open.res.status, 200, "documented local exception");

  const closed = await postGenerate(
    { ENVIRONMENT: "development", GEMINI_API_KEY: "k" },
    { fetchImpl: async () => geminiOk("ok"), sleep: async () => {} }
  );
  assert.equal(closed.res.status, 503, "an unset flag must not open development");
  assert.equal(closed.body.code, "auth_not_configured");
});

/* ================================================================== */
/* STAGING ISOLATION — staging must not be able to reach production    */
/* ================================================================== */

test("ISOLATION-1: isProduction and isStaging are mutually exclusive", () => {
  const staging = { ENVIRONMENT: "staging" };
  const production = { ENVIRONMENT: "production" };
  assert.equal(isStaging(staging), true);
  assert.equal(isProduction(staging), false);
  assert.equal(isProduction(production), true);
  assert.equal(isStaging(production), false);
});

test("ISOLATION-2: staging never reports the production auth state or environment", () => {
  const staging = authStatus({ ENVIRONMENT: "staging" });
  const production = authStatus({ ENVIRONMENT: "production" });
  assert.equal(staging.environment, "staging");
  assert.equal(production.environment, "production");
  assert.notEqual(staging.state, "enforced");
});

test("ISOLATION-3: a production token does not authenticate a staging deployment", () => {
  // Same secret value supplied to a staging deployment must not be treated as
  // "already configured" for production, and vice versa. Each env is evaluated
  // independently; this guards against any accidental cross-wiring.
  const stagingEnv = { ENVIRONMENT: "staging", JERVIS_API_TOKEN: "prod-only-token" };
  const productionEnv = { ENVIRONMENT: "production", JERVIS_API_TOKEN: "staging-only-token" };

  assert.equal(authStatus(stagingEnv).environment, "staging");
  assert.equal(authStatus(productionEnv).environment, "production");
  // Tokens are matched against the token of the environment being served.
  const request = new Request("https://jervis.example/api/ai/generate", {
    method: "POST",
    headers: { authorization: "Bearer prod-only-token" },
  });
  const rejected = requireAuth(request, { ENVIRONMENT: "staging", JERVIS_API_TOKEN: "staging-only-token" });
  assert.ok(rejected instanceof Response, "staging must reject the production token");
  assert.equal(rejected.status, 401);
});

test("ISOLATION-4: authStatus exposes a policy source for auditing", () => {
  assert.equal(authStatus({ ENVIRONMENT: "production" }).policy_source, "protected_environment");
  assert.equal(authStatus({ ENVIRONMENT: "staging" }).policy_source, "protected_environment");
  assert.equal(authStatus({ ENVIRONMENT: "development" }).policy_source, "default_true");
  assert.equal(
    authStatus({ ENVIRONMENT: "development", AUTH_FAIL_CLOSED: "false" }).policy_source,
    "explicit_local_opt_out"
  );
});

/* ================================================================== */
/* CONFIGURATION — resolved from wrangler.jsonc via git + gitignore    */
/* ================================================================== */

test("CONFIG-1: wrangler config declares an isolated staging Worker with explicit vars", () => {
  const raw = readFileSync(resolve(ROOT, "wrangler.jsonc"), "utf8");

  // Strip // comments so the file can be parsed as JSON.
  const json = raw
    .split("\n")
    .map((line) => line.replace(/^\s*\/\/.*$/, ""))
    .join("\n");
  const config = JSON.parse(json);

  assert.equal(config.name, "jervis-v5");
  const staging = config.env?.staging;
  assert.ok(staging, "env.staging must exist");
  assert.equal(staging.name, "jervis-v5-staging");

  // Vars are NOT inherited, so every production var must be restated.
  const prodKeys = Object.keys(config.vars).sort();
  const stagingKeys = Object.keys(staging.vars).sort();
  assert.deepEqual(
    stagingKeys,
    prodKeys,
    "staging must restate every top-level var; vars are not inherited by environments"
  );

  assert.equal(staging.vars.ENVIRONMENT, "staging");
  assert.equal(staging.vars.AUTH_FAIL_CLOSED, "true");
  assert.equal(config.vars.AUTH_FAIL_CLOSED, "true", "production must also default to fail-closed");

  // Staging must be tighter than production on spend.
  assert.ok(
    Number(staging.vars.AI_RATE_LIMIT) < Number(config.vars.AI_RATE_LIMIT),
    "staging rate limit must be lower than production"
  );
  assert.equal(staging.vars.AI_RETRIES, "0", "staging must not hide failures behind a retry");
});

test("CONFIG-2: no secret-shaped value appears in the committed config", () => {
  const raw = readFileSync(resolve(ROOT, "wrangler.jsonc"), "utf8");
  const patterns = [/AIza[0-9A-Za-z_-]{20,}/, /gsk_[0-9A-Za-z]{20,}/, /Bearer\s+[A-Za-z0-9._-]{20,}/];
  for (const pattern of patterns) {
    assert.equal(pattern.test(raw), false, `wrangler.jsonc appears to contain a secret: ${pattern}`);
  }
  assert.equal(/"(GEMINI_API_KEY|GROQ_API_KEY|JERVIS_API_TOKEN|TAVILY_API_KEY)"\s*:/.test(raw), false);
});

test("CONFIG-3: .gitignore excludes every local secret file", () => {
  const gitignore = readFileSync(resolve(ROOT, ".gitignore"), "utf8");
  assert.match(gitignore, /^\.dev\.vars$/m);
  assert.match(gitignore, /^\.dev\.vars\.\*$/m, "per-environment .dev.vars.* must be ignored");
  assert.match(gitignore, /^\.env$/m);
  assert.match(gitignore, /^\.env\.\*$/m);
});

test("CONFIG-4: git check-ignore confirms secret files are really ignored", () => {
  // The .gitignore text alone is not proof; git must agree.
  const result = spawnSync("git", ["check-ignore", ".dev.vars.staging", ".dev.vars"], {
    cwd: ROOT,
    encoding: "utf8",
  });

  if (result.error || result.status === 128) {
    // Not a git checkout (e.g. an exported tarball) — the text assertion above
    // still holds, so skip rather than fail on environment rather than policy.
    return;
  }

  assert.equal(result.status, 0, "git check-ignore must report both files as ignored");
  const ignored = result.stdout.trim().split("\n").filter(Boolean);
  assert.equal(ignored.length, 2, `expected two ignored paths, got: ${result.stdout}`);
});

/* ================================================================== */
/* G.4 — SSE and JSON error paths apply identical secret redaction     */
/* ================================================================== */

/**
 * Regression scope.
 *
 * The audit found the SSE `error` event emitted `aiError.message` with no
 * redaction while the JSON `errorResponse()` redacted it. A leak was NOT
 * reproducible from that ordering (upstream bodies never reach `AiError.message`),
 * and this suite does not claim one existed. What it does claim is that the two
 * paths now share one chokepoint, tested with messages that are deliberately
 * secret-shaped so a future edit that reintroduces the gap fails here.
 */

const LEAK_CANARY = {
  gemini: "AIzaSyLEAKCANARY_abcdefghijklmnop_1234567890",
  groq: "gsk_LEAKCANARYabcdefghijklmnopqrstuvwxyz012345",
  token: "jervis-owner-bearer-token-canary-0001",
};

test("G4-1: redactForClient strips a Gemini-shaped key", () => {
  const msg = `upstream said: invalid key ${LEAK_CANARY.gemini} for this project`;
  const out = redactForClient(msg, { GEMINI_API_KEY: LEAK_CANARY.gemini });
  assert.equal(out.includes(LEAK_CANARY.gemini), false, "gemini key leaked");
  assert.match(out, /\[redacted\]/);
});

test("G4-2: redactForClient strips a Groq-shaped key even when unregistered", () => {
  // No secret passed in env: only the key-SHAPE catch-all can save this.
  const msg = `Authorization: Bearer ${LEAK_CANARY.groq}`;
  const out = redactForClient(msg, {});
  assert.equal(out.includes(LEAK_CANARY.groq), false, "groq-shaped key leaked");
});

test("G4-3: redactForClient strips JERVIS_API_TOKEN (a bearer credential)", () => {
  const msg = `x-goog-api-key rejected; your token is ${LEAK_CANARY.token}`;
  const out = redactForClient(msg, { JERVIS_API_TOKEN: LEAK_CANARY.token });
  assert.equal(out.includes(LEAK_CANARY.token), false, "owner token leaked");
});

test("G4-4: redactForClient never returns non-strings or multi-line text", () => {
  // A thrown object must not serialise a stack trace into the response.
  assert.equal(redactForClient(undefined, {}), "AI request failed");
  assert.equal(redactForClient(null, {}), "AI request failed");
  assert.equal(redactForClient("", {}), "AI request failed");
  assert.equal(typeof redactForClient({ stack: "secret" }, {}), "string");

  // Newlines are collapsed so a message cannot forge extra SSE frames.
  const out = redactForClient("line one\n\nevent: done\ndata: {\"ok\":true}", {});
  assert.equal(/[\r\n]/.test(out), false, "message must be single-line");
});

test("G4-5: SSE stream error events are redacted, not just JSON responses", async () => {
  /**
   * This test reaches the one path where a DYNAMIC error message really does
   * reach the client, so it is not vacuous.
   *
   * Geminis stream() rethrows any AiError unchanged (`if (error instanceof
   * AiError) throw error`). With only the primary provider configured, the
   * router rethrows that same error instead of building a generic ALL_FAILED
   * message (`isLast && index > 0` is false at index 0). streamHandler catches
   * it and emits `aiError.message` as the SSE error frame — so whatever that
   * message contains is exactly what the client receives.
   *
   * Verified: reverting the SSE redaction makes this test fail.
   */
  const secretMessage = `Gemini stream failed: key ${LEAK_CANARY.gemini} rejected`;
  const env = {
    ENVIRONMENT: "staging",
    JERVIS_API_TOKEN: LEAK_CANARY.token,
    GEMINI_API_KEY: LEAK_CANARY.gemini,
    // Deliberately no GROQ_API_KEY: a single eligible provider is required for
    // the router to rethrow the original error rather than a generic one.
  };

  const { res, text } = await callWorker("/api/ai/stream", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env,
    headers: { authorization: `Bearer ${LEAK_CANARY.token}` },
    options: {
      fetchImpl: async () => {
        // An AiError survives the provider's catch block verbatim.
        throw new AiError("ai_network_error", secretMessage);
      },
      sleep: async () => {},
    },
  });

  assert.equal(res.status, 200, "a stream that already started reports via an event");
  assert.match(text, /event: error/, "the client must still be told it failed");
  assert.equal(text.includes(LEAK_CANARY.gemini), false, "SSE error frame leaked the key");
  assert.equal(text.includes(LEAK_CANARY.token), false, "SSE error frame leaked the owner token");
});

test("G4-6: JSON error responses are redacted too (same chokepoint)", async () => {
  const env = {
    ENVIRONMENT: "staging",
    JERVIS_API_TOKEN: LEAK_CANARY.token,
    GEMINI_API_KEY: LEAK_CANARY.gemini,
    GROQ_API_KEY: LEAK_CANARY.groq,
  };

  const { text } = await callWorker("/api/ai/generate", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env,
    headers: { authorization: `Bearer ${LEAK_CANARY.token}` },
    options: {
      fetchImpl: async () => {
        throw new Error(`transport exploded for ${LEAK_CANARY.gemini}`);
      },
      sleep: async () => {},
    },
  });

  for (const [name, secret] of Object.entries(LEAK_CANARY)) {
    assert.equal(text.includes(secret), false, `JSON response leaked the ${name} canary`);
  }
});

test("G4-7: a redacted message cannot forge additional SSE event frames", async () => {
  const env = {
    ENVIRONMENT: "staging",
    JERVIS_API_TOKEN: LEAK_CANARY.token,
    GEMINI_API_KEY: "k",
  };

  const { text } = await callWorker("/api/ai/stream", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env,
    headers: { authorization: `Bearer ${LEAK_CANARY.token}` },
    options: {
      fetchImpl: async () => {
        throw new Error("boom\n\nevent: done\ndata: {\"provider\":\"fake\"}");
      },
      sleep: async () => {},
    },
  });

  const doneFrames = (text.match(/event: done/g) || []).length;
  assert.equal(doneFrames, 0, "a smuggled newline must not create a fake terminal frame");
});

/* ================================================================== */
/* POLICY-SCOPE — AUTH_FAIL_CLOSED must stay inert for prod/staging   */
/* ================================================================== */

/**
 * Audit finding C.1 asked whether the name `AUTH_FAIL_CLOSED` is misleading,
 * because the flag has no effect in production or staging (the floor is checked
 * first). Renaming it was rejected: a rename would touch configuration on both
 * deployed environments for zero behavioural gain, and the property it guards is
 * exactly what makes production safe.
 *
 * Instead the property is pinned here, so any future edit that makes the flag
 * authoritative in a protected environment fails immediately.
 */
test("SCOPE-1: AUTH_FAIL_CLOSED has no effect whatsoever in production or staging", () => {
  for (const environment of ["production", "staging"]) {
    for (const flag of ["true", "false", "FALSE", "", "0", "no", "off", undefined]) {
      const policy = resolveAuthPolicy({ ENVIRONMENT: environment, AUTH_FAIL_CLOSED: flag });
      assert.equal(
        policy.openAllowed,
        false,
        `flag=${JSON.stringify(flag)} must not open ${environment}`
      );
      assert.equal(policy.source, "protected_environment");
    }
  }
});

test("SCOPE-2: AUTH_FAIL_CLOSED is the only way to open a local environment", () => {
  assert.equal(resolveAuthPolicy({ ENVIRONMENT: "development" }).openAllowed, false);
  assert.equal(
    resolveAuthPolicy({ ENVIRONMENT: "development", AUTH_FAIL_CLOSED: "false" }).openAllowed,
    true
  );
  // Present, and documented as local-only in the exported health payload.
  const status = authStatus({ ENVIRONMENT: "development", AUTH_FAIL_CLOSED: "false" });
  assert.equal(status.policy_source, "explicit_local_opt_out");
  assert.match(status.note, /local-only exception/);
});
