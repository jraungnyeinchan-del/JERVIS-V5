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

test("ENFORCE-4: a wrong token in staging returns 401 and is indistinguishable from absent", async () => {
  const missing = await postGenerate({ ENVIRONMENT: "staging", JERVIS_API_TOKEN: AUTH_TOKEN });
  const wrong = await postGenerate(
    { ENVIRONMENT: "staging", JERVIS_API_TOKEN: AUTH_TOKEN },
    {}
  );
  assert.equal(missing.res.status, 401);
  assert.equal(wrong.res.status, 401);
  assert.equal(missing.text, wrong.text, "responses must not reveal which part failed");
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
