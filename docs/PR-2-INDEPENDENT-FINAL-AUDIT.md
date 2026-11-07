# PR #2 — Independent Final Audit

**Audit date:** 2026-11-07
**Auditor role:** independent Senior Security Engineer / Backend Architect / QA Engineer
**Branch:** `arena/16acde89-jervis-v5`
**Head audited:** `d7f21cb`
**Merge base / main:** `cc63647` (unchanged, local and remote)
**PR diff:** 36 files, +7459 / −55
**Auditor independence note:** I wrote the code under audit. This document is
therefore an attempt to *break* my own work, not to confirm it. Where I could not
reproduce a suspected flaw, I say so rather than listing it as a finding.

**Nothing was merged, deployed, or modified.** The only file added is this report.
No secrets are reproduced anywhere below.

---

## A. Verified facts

Every claim in this section was re-derived from source, the installed toolchain, or
a real execution during this audit. None is taken from a previous report.

### A.1 Git state

| Check | Result |
|---|---|
| Current branch | `arena/16acde89-jervis-v5` ✅ |
| HEAD | `d7f21cb` ✅ |
| `main` local == `origin/main` | `cc63647` == `cc63647` ✅ **unchanged** |
| Working tree before audit | clean (0 changes) ✅ |
| Merge performed | **No** — `main` still `cc63647`, PR still OPEN ✅ |
| Deployment performed | **No** — no `wrangler deploy` executed at any point ✅ |
| Commits in PR | 6 (`2c56dfc`, `7112358`, `39445e5`, `719210d`, `be4cb83`, `d7f21cb`) |

### A.2 Authentication — implementation

`src/http/auth.js` implements a four-step ordered policy. **Order is the security
property**: the protected-environment floor is evaluated *before* the flag is
consulted, so no flag value can reach the "open" branch for production or staging.

```js
const LOCAL_ENVIRONMENTS     = new Set(["development", "local"]);
const PROTECTED_ENVIRONMENTS = new Set(["production", "staging"]);

if (PROTECTED_ENVIRONMENTS.has(environment))  return { failClosed: true,  ... };
if (environment === "")                       return { failClosed: true,  ... };
if (!LOCAL_ENVIRONMENTS.has(environment))     return { failClosed: true,  ... };
if (explicitOpen)                             return { failClosed: false, ... };
                                              return { failClosed: true,  ... };
```

`explicitOpen` is `flag === "false"` on a lowercased, trimmed **string**. A non-string
value (including boolean `false`) is coerced to `""` and therefore does not open.

### A.3 Authentication — adversarial probe results

I executed the policy resolver against 14 crafted inputs. All results match intent:

| Input | Result |
|---|---|
| `production` + `AUTH_FAIL_CLOSED=false` | closed (`protected_environment`) |
| `  PRODUCTION  ` (padded) | closed |
| `\nproduction\t` (padded) | closed |
| `STAGING` + `false` | closed |
| `staging ` + `false` (trailing space) | closed |
| `staging` + `false` | closed |
| unset + `false` | closed (`environment_unset`) |
| `""` + `false` | closed |
| `null` + `false` | closed |
| `development,staging` (hybrid) + `false` | closed (`unknown_environment_fails_closed`) |
| `constructor` (prototype-name probe) + `false` | closed |
| `development` + boolean `false` (not string) | closed (`default_true`) |
| `development` + `"False"` | **open** — correct, case-insensitive literal, local only |
| `development` + `" false "` | **open** — correct, trimmed, local only |

Token edge cases (production env):

| Case | Result |
|---|---|
| no `Authorization` header | 401 |
| `Bearer ` (empty) | 401 |
| `Basic …` | 401 |
| `Bearer    token` (extra spaces) | allow — accepted, `\s+` is intentional |
| correct token | allow |
| `JERVIS_API_TOKEN=""` (empty secret) | 503 fail-closed (**empty secret ≠ configured**) |

### A.4 Endpoint protection map

9 routes registered. 7 are AI routes; all 7 are guarded.

| Route | Guard | Mechanism |
|---|---|---|
| `POST /api/ai/generate` | ✅ | `completion()` → `guard()` line 111 |
| `POST /api/ai/vision` | ✅ | `completion()` → `guard()` |
| `POST /api/ai/classify` | ✅ | `completion()` → `guard()` |
| `POST /api/ai/summarize` | ✅ | `completion()` → `guard()` |
| `POST /api/ai/stream` | ✅ | explicit `guard()` line 138 |
| `GET /api/ai/providers` | ✅ | explicit `guard()` line 190 |
| `GET /api/ai/usage` | ✅ | explicit `guard()` line 198 |
| `GET /` | public (by design) | exposes no credits/secrets |
| `GET /api/health` | public (by design) | booleans only, no secret values |

No route is added outside `src/index.js`, and the router matches exact paths only —
there is no wildcard or prefix handler that could bypass a guard.

### A.5 Staging isolation — resolved through Wrangler's own resolver (4.158.0)

| Property | Production | Staging |
|---|---|---|
| Worker name | `jervis-v5` | `jervis-v5-staging` |
| `ENVIRONMENT` | `production` | `staging` |
| `AUTH_FAIL_CLOSED` | `true` | `true` |
| `AI_RATE_LIMIT` | 30 | 10 |
| `AI_RETRIES` | 1 | 0 |
| Var key sets | 10 keys | **identical 10 keys** (`missing: none`, `staging-only: none`) |
| `route` / `routes` / `custom_domain` | none | **none** — staging cannot claim DNS |
| `main` | `src/index.js` | inherited (same file) |
| `compatibility_date` | `2026-11-01` | inherited |

`names_differ = true`. Deployment target ambiguity is bounded by the fact that the
two commands address different Workers *and* Wrangler now warns when no `--env` is
passed (see D.1). Staging cannot overwrite production and cannot hijack a hostname.

### A.6 Secrets and repository hygiene

| Check | Result |
|---|---|
| Full-length Gemini key shape (`AIza…{35,}`) across **all 6 PR commits** | **none** |
| Full-length Groq key shape (`gsk_…{36,}`) across all commits | **none** |
| Full-length OpenAI shape (`sk-…{40,}`) across all commits | **none** |
| Any tracked file containing a full-length key | **none** |
| `.dev.vars` or `.dev.vars.staging` ever committed | **never** (only `.dev.vars.example`) |
| `.gitignore` covers `.dev.vars`, `.dev.vars.*`, `.env`, `.env.*` | ✅ (git-checked) |
| Short `AIza…` strings in history | 2, both **test fixtures** in `tests/ai.providers.test.js` (`AIzaSyABCDEFGHIJKLMNOP1234567890`, `AIzaTESTKEY_should_never_leak_0000`) — assert-fodder for the redactor, not credentials |

### A.7 SSRF and request validation

- **No SSRF vector.** Provider base URLs and model names come only from `env`;
  `normalizeRequest()` accepts no endpoint, URL, or model field. The only `fetch`
  calls target hardcoded provider hosts.
- Body limits enforced twice: declared `content-length` and actual text length
  (`750_000` bytes for AI routes). Verified in earlier runtime testing (413).
- Input validation is strict and typed: message count ≤100, per-message ≤200k chars,
  total ≤400k, images ≤8, ≤4 MiB each, mime allowlist, `role` allowlist,
  `temperature`/`maxTokens`/`topP` clamped, `thinkingLevel` enum-checked then
  model-resolved.
- Streaming path additionally sets `x-content-type-options: nosniff` and
  `cache-control: no-store`.

### A.8 Provider integration

| Aspect | Finding |
|---|---|
| Gemini key transport | `x-goog-api-key` header, **not** query string — correct (avoids log/trace exposure) |
| Groq key transport | `Authorization: Bearer` header — correct |
| Gemini thinking | `thinkingLevel` resolved per model; `minimal` never sent to `gemini-3.8-flash`; unknown model ⇒ field omitted entirely (avoids a permanent 400) |
| Thought leakage | `parts.filter(p => p.thought !== true)` — reasoning text is dropped, never concatenated into the answer (verified by test) |
| Token accounting | `outputTokens = candidates + thoughts` — thinking billed correctly |
| Groq vision | declares `vision:false`; router skips it for image requests rather than silently dropping images |
| Groq JSON mode | appends the documented `json` keyword precondition; idempotent |
| Failover | capability-aware; `failover:false` on `BAD_REQUEST` and `BLOCKED` — a safety block is **not** retried on the other provider (correct policy-bypass prevention) |
| Streaming failover | only **before** first token; a mid-stream failure is reported, never spliced from a second provider |
| Timeout | per-attempt `AbortController`; independent external abort honoured |
| Retry | bounded, only for `RETRYABLE_STATUS`, exponential + 20% jitter, `Retry-After` respected; `Math.random` injected for determinism |
| Retry bound | `retries` from env clamped by `numberOr` to finite ≥0; `maxAttempts = floor(retries)+1` — **no unbounded loop** |
| Stream timeout floor | `Math.max(timeoutMs, 60_000)` — non-stream uses `timeoutMs` as-is |

---

## B. Critical security findings

**None.**

No critical finding was identified. Specifically, I attempted and failed to
produce: an auth bypass on any guarded route; a route added without a guard; a way
to open production or staging via any variable, typo, case, padding, or non-string
value; a route/DNS collision between the two Workers; and a credential in history or
in the tree. All authentication requirements you listed pass.

---

## C. High-risk findings

### C.1 `AUTH_FAIL_CLOSED` is meaningless for production and staging — dead configuration

**Severity: High (design clarity / false-assurance risk)**
**Location:** `src/http/auth.js:106`; `wrangler.jsonc` (both envs)

The floor is checked before the flag, so `AUTH_FAIL_CLOSED` has **no effect at all**
in production or staging: it can only ever matter in `development`/`local`. Yet the
variable is set to `"true"` in *both* deployed environments, where it is inert.

This is defence-in-depth, not a vulnerability — behaviour is correct and safer than
the alternative. The risk is one of **misreading**: an operator sees
`AUTH_FAIL_CLOSED: "true"` on the staging Worker and concludes that toggling it to
`"false"` would open staging. It cannot. Conversely, someone might later "simplify"
the code by honouring the flag first and silently reintroduce the original bug.

I could not turn this into an exploit, which is why it is not Critical. It is High
because a security control that *looks* configurable but is not is a recurring source
of future regressions.

**Correction:** rename to communicate scope, e.g. `AUTH_ALLOW_LOCAL_OPEN`, or keep the
name and remove it from the two deployed environments so its absence there is explicit
rather than inert-and-reassuring. Document in `wrangler.jsonc` that the value is
ignored for production/staging. **Recommend fixing before merge; does not block staging.**

### C.2 No live provider evidence exists

**Severity: High (claims discipline, not code)**
**Location:** repository-wide

No real Gemini or Groq request has ever succeeded from this environment (outbound
TLS returns HTTP 000 to both hosts, measured previously and still true). Every one of
the 147 tests is mock-based. The adapters, wire shapes, failover, streaming and vision
are **unvalidated against the real APIs**.

This is correctly disclosed in `STAGE-6-STAGING-ACCEPTANCE.md` §7 and repeated below
in section F, but it is High because the entire product value rests on it.

**Correction:** none in code. Must be closed by the owner performing Tier 2 on a real
deployment before any production promotion.

---

## D. Medium/low-risk findings

### D.1 Medium — `wrangler deploy` target ambiguity

Adding `env.staging` makes a bare `wrangler deploy` print:

> *"Multiple environments are defined … but no target environment was specified."*

Wrangler then deploys the **top-level** config, i.e. production. The warning is the
only guard. `npm run deploy` in `package.json` is still a bare `wrangler deploy`.

**Correction:** change the script to `wrangler deploy --env=""` so production is
always explicit, and add `deploy:staging`: `wrangler deploy --env staging`.

### D.2 Medium — `.dev.vars.example` now states the opposite of the implemented policy

```
# In development it may be left empty; /api/health reports "open" in that case.
```

After `d7f21cb`, leaving it empty in development reports **`disabled`**, not `open`,
unless `AUTH_FAIL_CLOSED=false` is also set. The example file — a tracked file a
future contributor will trust — teaches the retired behaviour.

**Correction:** update the comment and the optional block to show
`ENVIRONMENT=development` **and** `AUTH_FAIL_CLOSED=false`.

### D.3 Medium — `README.md` still documents the retired fail-open default

Lines 105–108: *"In non-production the endpoints stay open for first-run setup, and
`/api/health` reports `auth.state: "open"`."* False as of `d7f21cb`. The security
policy changed; the primary operator document did not.

**Correction:** rewrite that paragraph to describe `AUTH_FAIL_CLOSED` and the local
opt-out.

### D.4 Medium — `ENFORCE-4` is a vacuous test (proven)

The test intends to prove there is no token oracle but compares two requests that are
**byte-identical** — `postGenerate(env, {})` passes no headers in either case, so both
are "no token". It asserts equality of two identical things.

**Proof it does not bite:** I mutated `requireAuth` to return
`"Authentication required (bad token)"` vs `"... (no token)"` — a genuine oracle —
and **all 147 tests still passed**, including `ENFORCE-4`.

**Correction:** one request with no header, one with `authorization: Bearer wrong-token`,
then compare bodies. This is a test-strength bug, not a code bug — the shipped code has
no oracle (verified manually), but the regression is unguarded.

### D.5 Medium — `git log` returns exit **0** outside a repository

`CONFIG-4` skips when `status === 128` (the directory is not a repo). But
`git check-ignore` outside a repo commonly exits **0** with empty output and a message
on stderr. In that case the test skips its real assertion and fails on
`ignored.length === 2` instead — a confusing error that looks like a policy violation.
The guard should also check `stdout.trim() === ""` before asserting.

### D.6 Medium — the streaming error path does not redact

`src/routes/ai.js:170` emits `aiError.message` into an SSE `error` event with no
`redactSecrets` call, unlike `errorResponse()` which redacts.

**I could not reproduce a leak.** I scripted an upstream that echoes a Gemini-shaped
key back in a 500 body, exercised both `/api/ai/stream` and `/api/ai/generate`, and no
key material appeared in either response. Reason: `requestJson` never puts the upstream
body into `AiError.message`, and `extractUpstreamMessage` (the one place the body is
parsed) redacts and is stored on `upstreamMessage` — **which is never read anywhere**
(confirmed by grep: one assignment, zero readers).

So this is a **latent** inconsistency, not an active leak: it depends on no future
error message ever interpolating an upstream body. Given that the redaction function
exists and is cheap, not calling it here is unjustified.

**Correction:** wrap with `redactSecrets(aiError.message, [env.GEMINI_API_KEY, env.GROQ_API_KEY])`.

### D.7 Low — all seven AI routes share one rate-limit bucket

`getLimiter(env)` keys buckets by limit, not by route, and `clientKey()` is IP-based.
A caller spending its 30 requests on `/api/ai/providers` exhausts the budget for
`/api/ai/generate`. Confirmed in earlier runtime testing (`/api/ai/providers` returned
429 with the same bucket).

Also: the limiter runs **after** auth, so an unauthenticated flood still costs a
constant-time compare per request. Acceptable, but the ordering means the limiter
cannot protect the auth path.

### D.8 Low — rate limiting is per-isolate and must not be described as global

Documented honestly in code, `usage.js`, and the API payload (`scope`,
`durable: false`). Restated here so it is not mistaken for a real quota.

### D.9 Low — `maxKeys` eviction does not force a slot before insertion

`evict()` returns early when `buckets.size < maxKeys`, and the map can reach
`maxKeys` before the next insert evicts. The map is bounded in practice (a single
extra entry, then eviction) — no unbounded growth — but the invariant is
`maxKeys + 1`, not `maxKeys`.

### D.10 Low — token comparison is not fully constant-time in length

`timingSafeEqual` returns early on length mismatch, leaking token **length** by
timing. For a 73-character random token this is not practically exploitable, and this
is a well-understood trade-off.

### D.11 Low — `redactSecrets` skips secrets shorter than 8 characters

Deliberate (avoids replacing trivial substrings), but a short or mis-set
`JERVIS_API_TOKEN` would not be redacted from a message. `JERVIS_API_TOKEN` itself is
not in the redaction list at all — only the provider keys are
(`src/routes/ai.js:69`).

### D.12 Low — stale documentation, restated

`docs/STAGING-ENVIRONMENT-DESIGN.md:50` quotes the **old** `auth.note` string
(`"AI endpoints are OPEN because this is a non-production environment…"`). It is
clearly labelled as the pre-change state in that document, so it is a documentation
artefact rather than a false claim, but it will age badly.

### D.13 Low — unused variable in `usage.js`

`if (event.failed && !event.provider) { bucket.failures += 0; }` is a no-op. Harmless,
but dead code in an accounting path invites a wrong future edit.

### D.14 Compatibility risk — provider models may have moved

- `GROQ_MODEL=llama-3.3-70b-versatile` was found to be Enterprise/ContactSales on
  Groq's current tier; self-serve equivalents are `openai/gpt-oss-120b`/`-20b`.
  A self-serve account may get a 404/403 on the default.
- `GEMINI_MODEL=gemini-3.8-flash` and its thinking-level table were verified against
  Google documentation at build time, **not** against a live call.

Neither can be resolved without a real API call (see C.2 / section F).

---

## E. Test results

Independently executed during this audit, from a clean tree.

| Gate | Result |
|---|---|
| `npm run check` | **exit 0** — 17 files syntax-checked |
| `npm test` | **exit 0** — **147 tests, 147 pass, 0 fail, 0 skipped, 0 todo** |
| `wrangler deploy --dry-run --env=""` | **exit 0** — 70.61 KiB / **17.36 KiB gzip**, no warning, 10 production vars |
| `wrangler deploy --dry-run --env staging` | **exit 0** — 70.61 KiB / **17.36 KiB gzip**, **no inheritance warning** |

### E.1 Test-suite composition

| File | Tests | Assertions |
|---|---|---|
| `ai.audit-regressions.test.js` | — | 45 |
| `ai.contract.test.js` | — | 42 |
| `ai.patch-verification.test.js` | — | 36 |
| `ai.providers.test.js` | — | 58 |
| `ai.router.test.js` | — | 53 |
| `ai.routes.test.js` | — | 63 |
| `staging.security.test.js` | 24 | 72 |
| `worker.test.js` | — | 30 |

Zero tests contain no assertion. No test is skipped. No test swallows an exception to
pass.

### E.2 Independent mutation results (auditor-performed, restored after each)

| Mutation | Outcome |
|---|---|
| Revert `requireAuth` to production-only fail-closed | **5 tests fail** ✅ caught |
| Make unset `AUTH_FAIL_CLOSED` default to open | **25 tests fail** ✅ caught |
| Delete the protected-environment floor | **2 tests fail** ✅ caught |
| Remove one var from `env.staging.vars` | **1 test fails** ✅ caught |
| Remove `AUTH_FAIL_CLOSED` from production vars | **1 test fails** ✅ caught |
| Remove `.dev.vars.*` from `.gitignore` | **2 tests fail** ✅ caught |
| **Introduce a real token oracle in the 401 body** | **0 tests fail** ❌ **MISSED** (D.4) |

Six of seven mutations are caught. The seventh is the vacuous test in D.4.

### E.3 Weak / misleading tests identified

1. **`ENFORCE-4` — vacuous** (D.4). Proven by mutation.
2. **`CONFIG-4` — environment-dependent skip path** (D.5). Passes for the wrong
   reason outside a git checkout.
3. **No test covers token *length* privacy** (D.10) — acceptable, but the suite
   implies timing safety via `timingSafeEqual`'s existence.
4. **No test asserts absence of credentials in git history.** I verified this
   manually; nothing prevents a future commit from adding one.
5. **All provider tests are mocked.** There is no fixture that would catch a wrong
   real wire shape — unavoidable offline, but it means "147 passing" says nothing
   about the provider contracts.

---

## F. Remaining unverified functionality

Each item below is **not** claimed to work. None can be closed in this environment.

| # | Unverified | Why it matters |
|---|---|---|
| 1 | Any real Gemini call | Never succeeded; TLS HTTP 000 |
| 2 | Any real Groq call | Never succeeded; TLS HTTP 000 |
| 3 | Real failover Gemini→Groq (`failover:true`) | Only mocked |
| 4 | Real 429 handling and `Retry-After` honouring | Only mocked |
| 5 | Real SSE streaming shape from either provider | Only mocked |
| 6 | Real vision request (base64 → `inlineData`) | Only mocked |
| 7 | Whether `gemini-3.8-flash` accepts our exact `generationConfig` | Doc-verified only |
| 8 | Whether `llama-3.3-70b-versatile` is available on the owner's tier | Doc-indicated risk (D.14) |
| 9 | Real `x-goog-api-key` acceptance / auth-error text | Never observed |
| 10 | Behaviour on a live Worker (CPU limits, isolate recycling, KV) | Never deployed |
| 11 | Staging Worker existence, secrets, and isolation | Never created |
| 12 | Rollback procedure | Documented, never exercised |

---

## G. Exact recommended corrections

Ordered by benefit per unit of risk. **None was applied** — this audit changed no code.

| # | Correction | File | Blocking? |
|---|---|---|---|
| 1 | Fix `ENFORCE-4` to send `authorization: Bearer wrong-token` in the "wrong" case | `tests/staging.security.test.js` | **Yes** (D.4) |
| 2 | Correct the stale `"reports open"` comment; document the `AUTH_FAIL_CLOSED=false` opt-out | `.dev.vars.example` | **Yes** (D.2) |
| 3 | Rewrite README lines 105–108 to describe `AUTH_FAIL_CLOSED` | `README.md` | **Yes** (D.3) |
| 4 | Wrap the SSE error message in `redactSecrets` | `src/routes/ai.js:170` | **Yes** (D.6) |
| 5 | Make `deploy` explicit: `--env=""`; add `deploy:staging` | `package.json` | Recommended (D.1) |
| 6 | Remove `AUTH_FAIL_CLOSED` from deployed envs (or rename to `AUTH_ALLOW_LOCAL_OPEN`) and comment that the floor wins | `wrangler.jsonc`, `src/http/auth.js` | Recommended (C.1) |
| 7 | Guard `CONFIG-4` on empty stdout, not only exit 128 | `tests/staging.security.test.js` | Recommended (D.5) |
| 8 | Add `JERVIS_API_TOKEN` to the redaction list | `src/routes/ai.js:69` | Recommended (D.11) |
| 9 | Delete the no-op `bucket.failures += 0` branch | `src/ai/usage.js:86` | Optional (D.13) |
| 10 | Add a history secret-scan step to CI | `package.json` | Optional |
| 11 | Either read `upstreamMessage` (valuable, already redacted) or remove the assignment to reduce dead surface | `src/ai/http.js:121` | Optional |

Corrections 1–4 are small and mechanical. I recommend applying them as a single
follow-up commit **before** staging deployment, then re-running the mutation that
currently passes (the token oracle) to prove correction 1 works.

---

## H. FINAL VERDICT

# REQUEST CHANGES

**Not APPROVED FOR STAGING TEST. Not BLOCKED.**

### Why this verdict

The instruction was: do not approve unless **all critical security requirements
pass**. They do pass — every one of your six authentication requirements and all four
staging-isolation requirements verified green, against source and under adversarial
input, with no bypass found. On security substance this PR is sound, and calling it
"blocked" would be inaccurate.

It is not approvable as-is for a different reason: **the audit found four defects that
make the repository's own documentation and tests untruthful about its security
posture.**

1. A test that claims to prove there is no token oracle **cannot detect one** — proven
   by mutation, where a real oracle passed all 147 tests. Shipped code is fine, but the
   regression is unguarded.
2. `.dev.vars.example`, a tracked file, states the **opposite** of the implemented
   policy.
3. `README.md` documents the **retired** fail-open behaviour as current.
4. The streaming error path skips the redaction its sibling path applies.

For a security-sensitive PR, shipping documentation that misdescribes the auth policy
is a genuine defect, not a nitpick: the next contributor or auditor will act on it.
Items 1–4 are small, contained, and mechanical.

### Path to approval

1. Apply corrections **G.1–G.4**.
2. Re-run `npm test` and confirm 147 pass, **and** confirm the token-oracle mutation
   now fails.
3. Request re-review.

After that, and contingent on Tier 2 succeeding on a real staging Worker, this is
ready for approval. **I would then expect to approve it.**

### Confirmations

- Not merged — `main` remains `cc63647`, PR #2 OPEN.
- Not deployed — staging and production untouched.
- Production configuration unmodified.
- Stage 7 not started.
- No feature added; no source or test modified by this audit (working tree clean
  except this report).
- No API key or token printed, requested, or committed.
- No live provider functionality claimed.
