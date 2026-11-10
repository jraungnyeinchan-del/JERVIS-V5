# Staging Security Implementation

**Date:** 2026-11-07
**Commit basis:** `be4cb83` → this work
**Branch:** `arena/16acde89-jervis-v5` (PR #2, still **unmerged**)
**Status:** IMPLEMENTED and TESTED locally. **NOT deployed. NOT merged. Stage 7 not
started.** `main` remains `cc63647`.

Every status word below is used in its strict sense:

| Term | Meaning here |
|---|---|
| **IMPLEMENTED** | Code/config written |
| **TESTED** | Exercised by the automated suite or by a real local runtime |
| **VERIFIED** | Independently checked against the installed toolchain or real behaviour |
| **DEPLOYED** | **Never used in this document** — nothing was deployed |

---

## 1. What you approved, and what changed as a result

| # | Decision | Status |
|---|---|---|
| 1 | `AUTH_FAIL_CLOSED`, default true, unset never opens | **IMPLEMENTED · TESTED · VERIFIED** |
| 2 | `env.staging` → isolated `jervis-v5-staging`, explicit vars | **IMPLEMENTED · TESTED · VERIFIED** |
| 3 | `.gitignore` excludes `.dev.vars` and `.dev.vars.*` | **IMPLEMENTED · TESTED · VERIFIED** |
| 4 | Fail closed everywhere except authorized local dev; regression tests | **IMPLEMENTED · TESTED · VERIFIED** |

---

## 2. The headline result

The hole I reported in the design document is **closed**.

**Before** (`719210d`), staging with no token:

```
health.auth = {"required":false,"fail_closed":false,"state":"open"}
POST /api/ai/generate (no Authorization) → 502 ai_network_error   ← reached the provider
```

**After**, same conditions, real `wrangler dev` (workerd), re-measured:

```
health.auth = {"required":false,"fail_closed":true,"state":"disabled",
               "environment":"staging","policy_source":"protected_environment"}
POST /api/ai/generate (no Authorization) → 503 auth_not_configured
```

An unauthenticated staging request can no longer reach a provider.

---

## 3. Files changed (exact list)

| File | Change | Type |
|---|---|---|
| `src/http/auth.js` | New `resolveAuthPolicy()`; protected-environment floor; `AUTH_FAIL_CLOSED`; `isStaging()`; `authStatus` gains `environment` + `policy_source` | Source |
| `src/config/app.js` | Unset `ENVIRONMENT` reports `"unset"`, not `"development"` | Source |
| `wrangler.jsonc` | `AUTH_FAIL_CLOSED:"true"` top-level + full `env.staging` block (10 vars) | Config |
| `.gitignore` | Added `.dev.vars.*` | Config |
| `tests/staging.security.test.js` | **New** — 24 regression tests | Test |
| `tests/ai.routes.test.js` | Shared `ENV` opts into documented local exception; test 97 supplies a token to reach the provider check | Test |
| `tests/ai.audit-regressions.test.js` | Inline envs opt into local exception | Test |
| `tests/ai.patch-verification.test.js` | Inline envs; PATCH-4c/4d rewritten to the approved policy | Test |
| `tests/worker.test.js` | Two inline envs made explicit | Test |

**9 files: 3 source/config, 6 test.** No unrelated module touched. No dependency
added. No secret added.

---

## 4. The policy, precisely

Implemented in `resolveAuthPolicy()`. **Rule order is the security property** — the
protected-environment floor is checked *before* the flag, so no variable value can
open production or staging.

| `ENVIRONMENT` | `AUTH_FAIL_CLOSED` | Result | `policy_source` |
|---|---|---|---|
| `production` | anything at all | **FAIL CLOSED** | `protected_environment` |
| `staging` | anything at all | **FAIL CLOSED** | `protected_environment` |
| *(unset)* | anything | **FAIL CLOSED** | `environment_unset` |
| `preview`, `prod`, `test`, … | anything | **FAIL CLOSED** | `unknown_environment_fails_closed` |
| `development` / `local` | `"false"` only | open | `explicit_local_opt_out` |
| `development` / `local` | unset / `"true"` / garbage | **FAIL CLOSED** | `default_true` / `explicit_true` |

Key properties:

1. **Unset never opens.** The default is `failClosed: true`.
2. **Production and staging are a hard floor.** `AUTH_FAIL_CLOSED=false` is
   *ignored* there — verified by test and at runtime.
3. **Typos fail closed.** `"off"`, `"no"`, `"0"`, `"yes"`, `""` are not `"false"`.
4. **Unknown environments fail closed.** Only the two literal local names qualify.
5. **Auditable.** `/api/health` now reports `policy_source`, so the posture can be
   proven from a phone without reading code.

The `AUTH_FAIL_CLOSED=false` + `development` combination is the "explicitly
authorized local development" exception you permitted. It is documented in the
`auth.js` header and in the `wrangler.jsonc` comment.

---

## 5. Staging isolation — verified, not assumed

Rather than trusting the documentation, the config was resolved through Wrangler's
own resolver (Wrangler 4.158.0, `unstable_readConfig`):

```
production.name     = jervis-v5
staging.name        = jervis-v5-staging
names_differ        = true
prod.ENVIRONMENT    = production      staging.ENVIRONMENT    = staging
prod.AUTH_FAIL_CLOSED = true          staging.AUTH_FAIL_CLOSED = true
prod.AI_RATE_LIMIT  = 30              staging.AI_RATE_LIMIT  = 10
prod var_count      = 10              staging var_count      = 10
```

`wrangler deploy` and `wrangler deploy --env staging` target different Workers;
neither can overwrite the other.

### A new warning I did not expect, and how it is handled

After adding `env.staging`, a bare `wrangler deploy` now warns:

> *"Multiple environments are defined … but no target environment was specified.
> To avoid unintentional changes to the wrong environment, it is recommended to
> explicitly specify the target environment using `-e|--env`."*

This is Wrangler protecting you, and it aligns with your requirement #2. The
recommended production command is therefore explicit:

```bash
npx wrangler deploy --env=""        # explicit top-level = production, no warning
npx wrangler deploy --env staging   # staging
```

---

## 6. Test results

### 6.1 Automated suite

```
npm test       147 tests   147 pass   0 fail
npm run check  17 files    OK
dry-run (prod)    Total Upload: 70.61 KiB / gzip: 17.36 KiB   (no warning)
dry-run (staging) Total Upload: 70.61 KiB / gzip: 17.36 KiB   (no inheritance warning)
```

**Before this change: 123 tests. After: 147.** Net +24 (the new suite), with 6
existing suites adapted to the documented local exception — no test was deleted,
none was skipped.

### 6.2 The new suite (`tests/staging.security.test.js`, 24 tests)

| Group | Tests | Covers |
|---|---|---|
| POLICE-1…7 | 7 | Full matrix incl. unset flag, `AUTH_FAIL_CLOSED=false` on prod/staging, typo'd environments, garbage flag values |
| HEALTH-1…3 | 3 | Health posture in staging, `unset` environment, and **no secret echo** |
| ENFORCE-1…6 | 6 | 503 in staging, **zero provider calls**, floor beats the flag, 401 indistinguishability, valid token accepted, local opt-out |
| ISOLATION-1…4 | 4 | Mutual exclusivity, distinct auth state, **production token rejected by staging**, audit source |
| CONFIG-1…4 | 4 | `env.staging` restates every var, no secrets in config, `.gitignore` text, `git check-ignore` |

### 6.3 Mutation testing — proving the tests actually bite

A security test that passes for the wrong reason is worse than none, so each
regression was deliberately reintroduced:

| Mutation | Tests failing |
|---|---|
| Revert to production-only fail-closed (the original bug) | **5** |
| Make `AUTH_FAIL_CLOSED` default to false when unset | **25** |
| Remove the protected-environment floor | **2** |
| Drop one var from `env.staging.vars` | **1** (CONFIG-1) |
| Remove `AUTH_FAIL_CLOSED` from production vars | **1** (CONFIG-1) |
| Remove `.dev.vars.*` from `.gitignore` | **2** (CONFIG-3, CONFIG-4) |

All six caught. Source and config were restored and re-run after each mutation
(final state: 147/147).

### 6.4 Real runtime verification (`wrangler dev`, workerd)

| Scenario | Result |
|---|---|
| Staging, no token, `POST /api/ai/generate` | **503** `auth_not_configured` |
| Staging, no token, `/api/health` | **200**, `state:"disabled"`, `fail_closed:true`, `policy_source:"protected_environment"` |
| Staging + `AUTH_FAIL_CLOSED=false`, no token | **503** — the floor holds |
| Staging + token, no header | **401** |
| Staging + token, wrong token | **401**, **byte-identical body** to the previous case (no oracle) |
| Staging + token, `/api/health` | `state:"enforced"` |
| Secret scan of all responses + health | **0 occurrences** of key or token material |

---

## 7. Secret hygiene

- **No secret is in the diff.** Scanned the full diff and the new test file for
  `AIza…`, `gsk_…`, and bearer-shaped strings: only obvious fakes from the existing
  test helpers matched.
- `wrangler.jsonc` contains **no** key/token variables (asserted by CONFIG-2).
- `.dev.vars` and `.dev.vars.staging` used during runtime verification were
  **deleted**; confirmed absent. No `.dev.vars` file exists in the tree.
- All temporary probe files, backups and `workerd` processes removed; ports 8787,
  8788, 8789 confirmed closed.
- `git check-ignore` confirms `.dev.vars`, `.dev.vars.staging`,
  `.dev.vars.production`, `.env`, `.env.local` are all ignored, while
  `.dev.vars.example` remains trackable.

---

## 8. Behaviour changes you should know about

These are intentional, but they *are* changes:

1. **Any non-production deployment is now closed by default.** Before, a Worker
   with no `ENVIRONMENT` and no token was open. It is now `503`. Local development
   needs `ENVIRONMENT=development` **and** `AUTH_FAIL_CLOSED=false`.
2. **`/api/health` reports `environment: "unset"`** instead of `"development"` when
   `ENVIRONMENT` is missing. This prevents a production deployment from
   advertising itself as a dev box.
3. **`/api/health` gained two fields**, `auth.environment` and `auth.policy_source`.
   Additive only; existing consumers are unaffected.
4. **Two old tests encoded the retired fail-open default** (`PATCH-4c`, `PATCH-4d`).
   They were rewritten to assert the approved policy and marked `SUPERSEDED` in
   comments rather than silently edited.
5. **`wrangler deploy` with no flags now prints a warning** (Wrangler's own
   multiple-environment guard). Use `--env=""` for production.

---

## 9. Remaining risks

| # | Risk | Severity | Status |
|---|---|---|---|
| 1 | **Never deployed** — all staging evidence is local (`wrangler dev`) | High | Requires your approval; nothing is claimed about a live Worker |
| 2 | No real Gemini/Groq call has ever succeeded from this environment (TLS HTTP 000) | High | Owner-only; see `STAGE-6-STAGING-ACCEPTANCE.md` Tier 2 |
| 3 | Staging secrets do not exist yet | High | You must create them (§10) |
| 4 | A staging secret command without `--env staging` writes to production | High | Documented; Wrangler warns; cannot be prevented in config |
| 5 | Rate limiting is per-isolate, not global | Medium | Known; Stage 7+ |
| 6 | Shared bearer token, one owner, no per-user revocation | Medium | Accepted for scope |
| 7 | `ALLOWED_ORIGINS` still localhost-only | Medium | Correct until a frontend exists; must be updated before Pages goes live |
| 8 | No staging deployment has been rolled back or restored | Medium | Untested procedure (rollback itself is documented) |
| 9 | `llama-3.3-70b-versatile` is Enterprise/ContactSales on Groq | Medium | Remedy: `GROQ_MODEL=openai/gpt-oss-120b` |

**Not claimed:** no deployment, no production change, no merge, no real provider
call, no Stage 7 work.

---

## 10. What you must do next (phone, no terminal)

1. **Create the staging Worker once** — dashboard → Workers & Pages → import the
   repo on branch `arena/16acde89-jervis-v5`, Worker name `jervis-v5-staging`,
   deploy command `npx wrangler deploy --env staging`. *(If you ever get terminal
   access, `npx wrangler deploy --env staging` alone is enough.)*
2. **Add three secrets** on `jervis-v5-staging` (Type = **Secret**):
   `GEMINI_API_KEY`, `GROQ_API_KEY`, `JERVIS_API_TOKEN` — all **new** values, not
   shared with production.
3. **Confirm isolation:** `https://jervis-v5-staging.<sub>.workers.dev/api/health`
   must show `"environment":"staging"` and
   `"policy_source":"protected_environment"`.
4. **Prove fail-closed:** delete the staging `JERVIS_API_TOKEN`, call
   `POST /api/ai/generate` → expect **503 `auth_not_configured`**; re-add the token.
5. Then run Tier 2 of `STAGE-6-STAGING-ACCEPTANCE.md` for real provider calls.

---

## 11. Awaiting approval

Stopping here as instructed. Nothing has been deployed, merged, or started beyond
the approved scope. When you are satisfied, the next steps are, in order: merge
PR #2, deploy staging, deploy production, then Stage 7.
