# Staging Deployment Readiness Audit

**Date:** 2026-11-07
**Auditor stance:** independent; findings derived from the live repository, not from
prior reports.
**Branch:** `arena/16acde89-jervis-v5`
**PR #2 HEAD:** `d5571ee`
**Main:** `cc63647` (unchanged, local and remote)

**No deployment. No merge. No source change. No Stage 7. No secret values
configured, printed, or exposed.**

---

## Executive summary

**Verdict: READY WITH CONDITIONS.**

Code, configuration, authentication, CORS and isolation are **verified correct and
safe to deploy to staging**. Every isolation and auth claim was re-derived at
runtime from the current source, not read off the file.

Three conditions gate the *deployment itself*, none of which is a code defect:

1. **This environment cannot reach Cloudflare or either AI provider.** `wrangler
   whoami` → *"You are not authenticated"*; `api.cloudflare.com`,
   `generativelanguage.googleapis.com` and `api.groq.com` all return **HTTP 000**.
   Deploying and live-testing must therefore be performed by you.
2. **Three staging secrets do not exist yet** (names only, §4). Until
   `JERVIS_API_TOKEN` is set, the staging Worker will correctly return `503` on
   every AI route.
3. **No real Gemini or Groq call has ever succeeded** from this project. Live
   provider behaviour remains unproven (§10).

One audit-process finding is worth flagging up front: **the local branch pointer was
stale** (§2). The worktree content was byte-identical to `d5571ee`, but `HEAD` was
pointing at `main`. A careless deploy from that state would have had no effect on
the PR, but it would have been confusing and is exactly the kind of drift that
causes wrong-target deploys. It was repaired without touching any file.

---

## 1. Repository state — VERIFIED

| Item | Result |
|---|---|
| Branch | `arena/16acde89-jervis-v5` |
| Branch `HEAD` | **`d5571ee`** |
| `main` (local) | `cc63647` |
| `origin/main` | `cc63647` |
| `main` moved during PR | **No** |
| PR #2 state | **OPEN** |
| PR #2 draft | No |
| PR #2 base | `main` |
| PR #2 mergeable | **MERGEABLE** |
| PR #2 merged | **No** (`mergedAt: null`) |
| PR #2 files changed | 38 |
| Worktree | **clean — 0 modifications, 0 untracked** |
| Uncommitted security-sensitive changes | **None** |

### 1.1 Stale branch pointer found and repaired

On inspection, the local repository was in an inconsistent state:

```
HEAD       = cc63647   (main — NOT the PR head)
remote ref = d5571ee   (the actual PR head)
worktree   = 31 "changes" (actually the PR content, untracked)
```

The sandbox had been re-cloned from `main`, so none of the PR commits
(`2c56dfc`, `7112358`, `39445e5`, `719210d`, `be4cb83`, `d7f21cb`, `245945e`,
`d5571ee`) existed locally.

**Verification before any repair:** the worktree tree hash was computed and compared
against the PR head tree:

```
worktree tree : e4c19498403ec0c2275cf21f43e847390c5f269c
PR head tree  : e4c19498403ec0c2275cf21f43e847390c5f269c
→ MATCH
```

**Repair:** `git fetch origin arena/16acde89-jervis-v5`, then
`git reset --mixed origin/arena/16acde89-jervis-v5`. This moved the branch pointer
only; **not one file was modified**, proven by `git status` returning 0 changes
immediately afterwards. No history was rewritten and nothing was pushed.

**Why it matters:** the worktree content was correct, so no audit conclusion
changes. But a `git status` reading "31 changes" on a supposedly clean PR is the
kind of drift that leads an operator to deploy the wrong tree. If you see this again,
verify tree hashes before anything else.

---

## 2. Environment isolation — VERIFIED

Resolved with Wrangler's own resolver (`unstable_readConfig`, Wrangler 4.158.0)
rather than by reading the file, so what is measured is what Wrangler will actually
deploy.

| Property | Production | Staging |
|---|---|---|
| **Worker name** | **`jervis-v5`** | **`jervis-v5-staging`** |
| Derived as | top-level `name` | `<name>-<env>` |
| Names differ | **true** | |
| `ENVIRONMENT` | `production` | `staging` |
| `AUTH_FAIL_CLOSED` | `true` | `true` |
| `AI_RATE_LIMIT` | 30 | **10** |
| `AI_RETRIES` | 1 | **0** |
| `AI_TIMEOUT_MS` | 30000 | **15000** |
| Var count | 10 | 10 |
| **Key sets identical** | **true** | |
| Missing in staging | **none** | |
| Extra in staging | **none** | |
| `route` / `routes` | none | **none** |
| `compatibility_date` | 2026-11-01 | 2026-11-01 |

### 2.1 Production variables (explicit, 10)

`APP_NAME=jervis-v5` · `APP_VERSION=5.0.0` · `ENVIRONMENT=production` ·
`GEMINI_MODEL` · `GROQ_MODEL` · `AI_TIMEOUT_MS` · `AI_RETRIES` · `AI_RATE_LIMIT` ·
`ALLOWED_ORIGINS` · `AUTH_FAIL_CLOSED`

### 2.2 Staging variables (explicit, 10 — all restated)

| Variable | Staging value |
|---|---|
| `APP_NAME` | `JERVIS V5 (staging)` |
| `APP_VERSION` | `5.0.0-staging` |
| `ENVIRONMENT` | `staging` |
| `GEMINI_MODEL` | `gemini-3.8-flash` |
| `GROQ_MODEL` | `llama-3.3-70b-versatile` |
| `AI_TIMEOUT_MS` | `15000` |
| `AI_RETRIES` | `0` |
| `AI_RATE_LIMIT` | `10` |
| `ALLOWED_ORIGINS` | `http://localhost:8787,http://127.0.0.1:8787` |
| `AUTH_FAIL_CLOSED` | `true` |

### 2.3 No unintended inheritance

`vars` and `secrets` are **not inherited** by Wrangler environments. Evidence that
this is handled correctly rather than accidentally:

- Both environments resolve to **exactly 10** variables with **identical key sets**
  (`missing in staging: none`, `extra in staging: none`). Every variable is restated
  rather than relying on inheritance.
- The staging dry-run emits **no** "vars exist at the top level but not on
  `env.staging.vars`" warning. That warning appears immediately if a var is dropped
  — it was observed during the design phase and is the acceptance test for this.
- `main` and `compatibility_date` *do* inherit from the top level, which is correct
  and expected.

### 2.4 Staging cannot overwrite production

| Mechanism | Evidence |
|---|---|
| Distinct Worker names | resolver returns `jervis-v5` vs `jervis-v5-staging` |
| Distinct deploy targets | `--env staging` vs `--env=""` select different configs |
| No routes / custom domains | `routes: null` for **both** — staging cannot claim a hostname or intercept production traffic |
| No CI auto-deploy path | no `.github` directory exists |
| Secrets are per-Worker | Cloudflare secrets are non-inheritable |

**One real caveat, unchanged and documented in §5:** a staging *secret* command
missing `--env staging` writes to production. This is a Wrangler CLI behaviour, not
a config defect, and cannot be prevented in `wrangler.jsonc`.

---

## 3. Required staging secrets — NAMES ONLY

Derived from every `env.*` reference in `src/`, not from documentation.

| Secret | Required? | Why |
|---|---|---|
| **`JERVIS_API_TOKEN`** | **Required for any deployment** | The only gate on `/api/ai/*`. Without it every AI route returns `503 auth_not_configured`. |
| **`GEMINI_API_KEY`** | **Required for live Gemini tests** | Primary provider. Without it Gemini is `configured: false` and the router skips it. |
| **`GROQ_API_KEY`** | **Required for live Groq / failover tests** | Fallback provider. Without it failover is untestable. |

### 3.1 Is any other secret required?

**No — for Stage 6.** Full inventory of secret-shaped bindings referenced in source:

| Name | Referenced in | Required now? |
|---|---|---|
| `TAVILY_API_KEY` | `src/config/app.js:45` (reporting only), `src/routes/ai.js:74` (redaction list only) | **No.** Web search is not implemented. It is only reported as `configured: false` in `/api/health` and added to the redaction list. Setting it changes nothing functional. |
| `DB`, `CACHE`, `BUCKET` | `src/config/app.js` (reporting), `src/ai/index.js:64` (KV usage mirror) | **No.** These are *bindings*, not secrets, and **none is declared** in `wrangler.jsonc`. They report `configured: false`. The KV usage mirror is inactive without them; usage counters still work per-isolate. |

**Confirmed by inspection: the Worker boots and serves with zero secrets set.** No
module-level throw exists in `src/ai/index.js`, `src/config/app.js` or
`src/http/auth.js`. Missing keys produce a clean `503`, never a crash.

**No secret value was read, printed, or configured during this audit.** The three
values do not exist in this environment; only their *names* are documented.

---

## 4. Safe staging deployment command

### 4.1 The command

```bash
npx wrangler deploy --env staging
```

### 4.2 Why it can only target staging

Verified behaviourally, by dry-run against the current config:

| Command | Resolved `APP_NAME` | Resolved `ENVIRONMENT` | Target |
|---|---|---|---|
| `wrangler deploy --env staging` | `JERVIS V5 (staging)` | `staging` | **`jervis-v5-staging`** |
| `wrangler deploy --env=""` | `JERVIS V5` | `production` | `jervis-v5` |
| `wrangler deploy` (bare) | `JERVIS V5` | **`production`** | **`jervis-v5`** ← dangerous |

The `--env staging` flag makes Wrangler select the `env.staging` block, whose Worker
name resolves to `jervis-v5-staging`. A different Worker name means a different
Worker: it is a create-or-update against a separate object, not an update of
`jervis-v5`. Production's code, variables and secrets are untouched by it.

### 4.3 The known hazard — confirmed, not changed

**A bare `npx wrangler deploy` targets production.** Dry-run proves it resolves to
`ENVIRONMENT=production`. Wrangler prints this warning first:

> *"Multiple environments are defined in the Wrangler configuration file, but no
> target environment was specified for the deploy command."*

The warning is the **only** protection. `package.json` still has `"deploy":
"wrangler deploy"` with no `--env`, and there is no `deploy:staging` script.

**Per your instruction, this behaviour is documented only, not changed.**

### 4.4 Safe production command — and why it must NOT be used now

```bash
npx wrangler deploy --env=""     # explicit top-level = production
```

`--env=""` selects the top-level config unambiguously and suppresses the
multiple-environment warning (verified: no warning emitted).

**It must not be run during this staging test** because it publishes to the live
`jervis-v5` Worker — the production surface that staging exists to validate first.
This project has never had a successful live provider call; promoting untested code
straight to production inverts the purpose of having a staging tier.

### 4.5 Pre-flight checks before deploying

```bash
npm run check                                   # syntax
npm test                                        # 156 tests, all mocked
npx wrangler deploy --dry-run --env staging --outdir .wrangler-dryrun && rm -rf .wrangler-dryrun
npx wrangler secret list --env staging          # staging secrets only
```

Then confirm the deploy output names **`jervis-v5-staging`**. If it says
`jervis-v5`, abort immediately.

---

## 5. Production deployment protection

| Control | Status |
|---|---|
| Separate Worker name | ✅ enforced by Wrangler's `<name>-<env>` derivation |
| Explicit target flag required for staging | ✅ `--env staging` |
| Dangerous default (`bare deploy` → production) | ⚠️ **exists**; warning only. Documented, not changed. |
| No routes / custom domains | ✅ neither environment declares one |
| No CI auto-deploy | ✅ no `.github` |
| Secrets non-inheritable | ✅ Cloudflare behaviour |
| Production config unchanged in PR | ✅ `wrangler.jsonc` production block is additive only (`AUTH_FAIL_CLOSED` added) |

**Residual risk (MEDIUM):** the only barrier between a mistyped command and a
production deploy is an ignored warning. Recommended follow-up, **not done here**:
add `--env=""` to the `deploy` script and a `deploy:staging` script.

---

## 6. Authentication verification — VERIFIED at runtime

Executed against the current source (`resolveAuthPolicy` / `authStatus`), not read
from comments.

| `ENVIRONMENT` | `AUTH_FAIL_CLOSED` | failClosed | openAllowed | `policy_source` |
|---|---|---|---|---|
| `production` | unset | **true** | false | `protected_environment` |
| `production` | `"false"` | **true** | false | `protected_environment` |
| `production` | `"true"` | **true** | false | `protected_environment` |
| `staging` | unset | **true** | false | `protected_environment` |
| `staging` | `"false"` | **true** | false | `protected_environment` |
| `staging` | `"true"` | **true** | false | `protected_environment` |
| *unset* | unset | **true** | false | `environment_unset` |
| *unset* | `"false"` | **true** | false | `environment_unset` |
| `development` | unset | **true** | false | `default_true` |
| `development` | `"false"` | false | **true** | `explicit_local_opt_out` |
| `local` | `"false"` | false | **true** | `explicit_local_opt_out` |
| `preview` (unknown) | `"false"` | **true** | false | `unknown_environment_fails_closed` |

### 6.1 Required assertions, each answered

| Requirement | Result |
|---|---|
| Production fail-closed | ✅ `failClosed: true` for **every** flag value |
| Staging fail-closed | ✅ `failClosed: true` for **every** flag value |
| Local development exception | ✅ requires **both** `ENVIRONMENT=development\|local` **and** the literal `"false"` |
| `AUTH_FAIL_CLOSED` protected floor | ✅ floor evaluated **before** the flag; verified across `unset`/`"false"`/`"true"` |
| Missing staging token cannot silently open | ✅ `state: "disabled"`, `fail_closed: true` |

**Health states observed:**

| Situation | `auth.state` |
|---|---|
| production, no token | `disabled` |
| staging, no token | `disabled` |
| staging, token set | `enforced` |
| development + `AUTH_FAIL_CLOSED=false`, no token | `open` |

The only route to `open` is an explicit local opt-out plus a local environment name.
There is **no path** from a staging deployment to `open`.

**Note on `AUTH_FAIL_CLOSED` in deployed environments:** the variable is present
(and `"true"`) in both production and staging, where it is **inert** — the floor
wins regardless. This is defence-in-depth with a documentation cost, already
recorded as audit finding C.1 and pinned by tests `SCOPE-1`/`SCOPE-2`. Not a
blocker; no code changed.

---

## 7. CORS verification — VERIFIED

Staging and production both resolve `ALLOWED_ORIGINS` to exactly two origins:

```
http://localhost:8787
http://127.0.0.1:8787
```

Matching is an **exact** string compare (`getAllowedOrigins(env).includes(origin)`).
There is no prefix, suffix, or wildcard matching anywhere in `src/http/cors.js`.

Executed preflight results under the staging config:

| `Origin` sent | Status | `Access-Control-Allow-Origin` |
|---|---|---|
| `http://localhost:8787` | **204** | `http://localhost:8787` |
| `https://evil.example` | **403** | none |
| `https://jervis-v5.pages.dev` | **403** | none |
| `null` | **403** | none |
| `http://localhost:8788` | **403** | none |
| `https://sub.localhost:8787` | **403** | none |

**Arbitrary origins are not allowed.** Two additional safety properties:

- `"*"` appears **nowhere** in code or config except in comments explaining why it
  must never be used.
- If `ALLOWED_ORIGINS` is unset or empty, the code falls back to the
  **localhost-only** default — it does not fail open. Verified:
  `resolveOrigin(https://evil.example, {})` → `null`.

**Condition (not a blocker):** the allowlist contains only localhost. `curl` and
reqbin are unaffected by CORS, so all API-level staging tests work. A browser
frontend on Pages would additionally need its exact origin added later.

---

## 8. Rollback procedure — documented, NOT executed

Verified against Wrangler 4.158.0's own help output:

```
wrangler rollback [version-id]
  -e, --env        Environment to use for operations
  --name           The name of your Worker
  -m, --message    The reason for this rollback
  -y, --yes        Accept defaults to prompts
```

Also available: `wrangler deployments list`, `wrangler deployments status`,
`wrangler versions list`.

### 8.1 Safest rollback method

**Recommended (phone-friendly, no terminal):**
Cloudflare Dashboard → **Workers & Pages** → **`jervis-v5-staging`** →
**Deployments** → select the previous version → **⋯** → **Rollback**.

**CLI equivalent:**

```bash
npx wrangler deployments list --env staging     # identify the version first
npx wrangler rollback --env staging --name jervis-v5-staging
```

The `--env staging` flag is mandatory. Omitting it would roll back **production**.

### 8.2 What must be identified first

- The **Worker**: `jervis-v5-staging` — never `jervis-v5`.
- The **Version ID** to restore, from `deployments list` or the dashboard list.
- The **current version ID**, so the rollback can itself be reversed.
- That the target version's bindings still exist. Rollback is blocked if the target
  references a deleted KV/R2/D1 binding or a changed Durable Object class. **No
  bindings are declared today**, so rollback is unrestricted.

### 8.3 Can rollback be done without changing source?

**Yes.** Rollback republishes an already-stored Cloudflare version; it does not read
the repository at all. No commit, branch, or `wrangler.jsonc` change is required.

### 8.4 Faster emergency stop (no deploy at all)

Delete the staging `JERVIS_API_TOKEN` secret. Every `/api/ai/*` route immediately
returns `503 auth_not_configured` while `/api/health` stays up. Production is
unaffected. This is the fastest way to stop spend.

### 8.5 Cleanup

```bash
npx wrangler secret delete JERVIS_API_TOKEN --env staging
npx wrangler secret delete GROQ_API_KEY     --env staging
npx wrangler secret delete GEMINI_API_KEY   --env staging
```

Then **revoke the staging API keys at the provider** — deleting a Cloudflare secret
does not invalidate the upstream key. This step is easy to forget and is the one
that actually closes the exposure.

---

## 9. Live API test plan — for YOU after deployment

Nothing below was executed. Each item is ordered so a failure stops the sequence.

### Step 0 — Confirm you are on staging (before anything costs money)

```bash
curl https://jervis-v5-staging.<subdomain>.workers.dev/api/health
```
Expect: `"environment": "staging"`, `"name": "JERVIS V5 (staging)"`,
`"auth": {"state": "disabled", "fail_closed": true}`.
If `environment` says `production`, **stop** — you are on the wrong Worker.

### Step 1 — Authentication (no cost)

| Test | Command | Expect |
|---|---|---|
| No token | `POST /api/ai/generate` with no header | **401** |
| Wrong token | `authorization: Bearer wrong` | **401**, body byte-identical to above |
| Token removed from Worker | delete secret, call again | **503 `auth_not_configured`** |
| Health stays public | `GET /api/health` | **200** |

### Step 2 — Gemini live generation (costs a few tokens)

```bash
curl -X POST https://jervis-v5-staging.<sub>.workers.dev/api/ai/generate \
  -H "authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{"messages":[{"role":"user","content":"Reply with exactly: OK"}]}'
```
Expect `200`, `"provider": "gemini"`, `"ok": true`, non-empty `text`.

### Step 3 — Groq live generation

Same call; expect `"provider": "groq"` and `"failover": true` if Gemini was forced
to fail, or a direct Groq result if tested in isolation.

### Step 4 — Failover (highest-value test)

Temporarily set an **invalid** `GEMINI_API_KEY` on staging only, call generate,
expect `"provider": "groq"`, `"failover": true`, then **immediately restore** the
real key. Do not leave the invalid key in place.

### Step 5 — Rate limiting

Staging limit is **10/min**. Send 11 requests: the 11th must return **429** with
`details.retry_after`. Note: the bucket is **shared across all seven AI routes**, so
`/api/ai/providers` calls consume the same budget.

### Step 6 — CORS

`reqbin`: send `OPTIONS /api/ai/generate` with
`Origin: https://jervis-v5.pages.dev` → expect **403** and no
`Access-Control-Allow-Origin` (proves the allowlist is enforced). Then add that
origin to staging `ALLOWED_ORIGINS` and confirm **204**.

### Step 7 — SSE streaming

```bash
curl -N -X POST .../api/ai/stream -H "authorization: Bearer $TOKEN" \
  -H "content-type: application/json" \
  -d '{"messages":[{"role":"user","content":"Count 1 to 5"}]}'
```
Expect `event: meta` → one or more `event: delta` → `event: done`.

### Step 8 — Error handling

| Input | Expect |
|---|---|
| `messages: []` | **400** `ai_bad_request` |
| `thinkingLevel: "turbo"` | **400** |
| Body > 750 kB | **413** |
| Unknown route | **404** |
| `GET` on a POST route | **405** |
| Vision with no image | **400** |

### Step 9 — Secret non-leakage (critical)

Scan every response body collected above for `AIza`, `gsk_`, and the token value.
**Zero occurrences required.** Also confirm `/api/health` and `/api/ai/providers`
never echo a key.

### Step 10 — Record results

Record the actual HTTP status and a sanitized body for each. A test you cannot
evidence is not a test.

---

## 10. Blockers and risks

### BLOCKER — none

No finding prevents a safe staging deployment. Code, config, auth, CORS and
isolation are all verified correct.

### HIGH

| # | Finding | Impact |
|---|---|---|
| H1 | **No real provider call has ever succeeded.** All 156 tests are mocked; `gemini`/`groq` hosts return HTTP 000 here. | Adapter correctness against the live APIs is unproven. This is precisely what the staging deployment is meant to discover. Not a reason to block staging — it is the reason staging exists. |
| H2 | **Bare `npx wrangler deploy` targets production**, guarded only by a warning. `package.json` has no `--env`, no `deploy:staging`. | One ignored warning away from a production deploy. Documented only, per instruction. |

### MEDIUM

| # | Finding | Impact |
|---|---|---|
| M1 | A staging **secret** command missing `--env staging` writes to production. | Config cannot prevent it. Mitigated by the pre-flight `secret list` comparison in §4.5. |
| M2 | `ALLOWED_ORIGINS` is localhost-only in both environments. | Correct today; a Pages frontend will need its exact origin added. Does not affect API-level staging tests. |
| M3 | No rollback has ever been exercised. | Procedure is documented and version-based, but untested in practice. |

### LOW

| # | Finding | Impact |
|---|---|---|
| L1 | `AUTH_FAIL_CLOSED` is inert in production/staging (present, ignored). | Defence-in-depth with a documentation cost. Pinned by `SCOPE-1`/`SCOPE-2`. No code change. |
| L2 | Rate limit is per-isolate and shared across all 7 AI routes. | `providers`/`usage` calls consume the generate budget. Documented; test with this in mind. |
| L3 | `TAVILY_API_KEY` is listed but unused for Stage 6. | Harmless; setting it changes nothing. |
| L4 | No `DB`/`CACHE`/`BUCKET` bindings declared. | Usage counters are per-isolate and non-durable. Already disclosed in the API payload (`durable: false`). |

### INFORMATIONAL

| # | Finding |
|---|---|
| I1 | **Local branch pointer was stale** (`HEAD` at `main`, remote at `d5571ee`). Worktree content verified byte-identical to the PR head, then the pointer was repaired with no file changes. No audit conclusion was affected. |
| I2 | This environment is **unauthenticated to Cloudflare** and has **no outbound network** to Cloudflare, Gemini, or Groq (all HTTP 000). Deployment and live testing must be performed by the owner. |
| I3 | `wrangler secret put` has no `--var` flag (verified via `--help`); vars are set only in `wrangler.jsonc` or the dashboard. |
| I4 | Test-suite and build figures at this commit: **156/156 pass**, `npm run check` exit 0, dry-run **71.04 KiB / 17.46 KiB gzip** for both targets with no inheritance warning. |
| I5 | One "full-length" credential pattern exists in `tests/staging.security.test.js` — it is the deliberate redaction canary `AIzaSyLEAKCANARY_…`. No real credential appears in any tracked file. |

---

## 11. FINAL VERDICT

# READY WITH CONDITIONS

**Basis — verified evidence only:**

| Area | Result |
|---|---|
| Repository state | ✅ clean, PR open, `main` untouched (after repairing a stale branch pointer) |
| Environment isolation | ✅ `jervis-v5` vs `jervis-v5-staging`, 10/10 vars restated, no routes, no inheritance gap |
| Required secrets | ✅ exactly three names; no fourth secret needed for Stage 6 |
| Deployment command safety | ✅ `--env staging` provably targets staging; ⚠️ bare deploy targets production (documented) |
| Authentication | ✅ production and staging fail closed for every flag value; local opt-out explicit and local-only |
| CORS | ✅ strict allowlist, no wildcard, unknown origins 403, safe fallback |
| Rollback | ✅ documented and version-based; not exercised |
| Live API readiness | ✅ test plan defined; **nothing executed** |

**Conditions (all owner-actionable, none a code defect):**

1. Deploy from a machine or dashboard session **authenticated to Cloudflare** — this
   environment is not, and has no network to the API.
2. Set the **three staging secrets** (§3) before running any AI test; until
   `JERVIS_API_TOKEN` exists the Worker correctly returns `503`.
3. Use **`npx wrangler deploy --env staging`** and nothing else. Verify the deploy
   output names `jervis-v5-staging`.
4. Treat every live-provider claim as unproven until §9 Step 2–4 produce real
   evidence.

**Not done, by instruction:** no deployment, no merge, no source change, no
production configuration change, no secret configured or exposed, no Stage 7, and no
live API call.
