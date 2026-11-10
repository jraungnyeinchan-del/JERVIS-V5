# PR #2 — Audit Remediation (G.1–G.4)

**Date:** 2026-11-07
**Branch:** `arena/16acde89-jervis-v5`
**Head before:** `245945e` (audit report)
**Main:** `cc63647` — **unchanged**
**Status:** remediated and verified locally. **Not merged. Not deployed. Stage 7 not
started.** No feature added. Production security policy unchanged.

Scope was restricted to the four confirmed findings from
`docs/PR-2-INDEPENDENT-FINAL-AUDIT.md`. Nothing else was touched.

---

## 1. Files changed (exact)

| File | Change | Finding |
|---|---|---|
| `src/routes/ai.js` | Single `redactForClient()` chokepoint shared by JSON + SSE; `JERVIS_API_TOKEN` added to the redaction list | **G.4** |
| `tests/staging.security.test.js` | `ENFORCE-4` rewritten (3 distinct requests); 7 new `G4-*` tests; 2 new `SCOPE-*` tests | **G.1**, **G.4**, additional check |
| `.dev.vars.example` | Retired the false "reports open" claim; documents the exact policy | **G.2** |
| `README.md` | Auth policy table, local-dev gate, staging secrets, corrected status numbers | **G.3** |

**4 files: 1 source, 1 config example, 1 doc, 1 test.** No new file in `src/`. No
dependency added. `wrangler.jsonc` **not modified** — no production configuration
change of any kind.

---

## 2. G.1 — `ENFORCE-4` fixed

### Before (vacuous)

```js
const missing = await postGenerate(env);      // no header
const wrong   = await postGenerate(env, {});  // no header — identical request
assert.equal(missing.text, wrong.text);
```

Both requests were **byte-identical**. The test asserted that a thing equals
itself and could never fail. Proven in the audit: introducing a real token oracle
left all 147 tests green.

### After (three genuinely different requests)

| # | Request | Expected |
|---|---|---|
| 1 | No `Authorization` header | **401** |
| 2 | `Authorization: Bearer definitely-not-the-token` | **401**, byte-identical body to #1 |
| 3 | `Authorization: Bearer <correct>` | **not 401**, **not** `unauthorized`, and code is a **provider-stage** error (`ai_network_error` / `ai_timeout` / `ai_upstream_error` / `ai_all_providers_failed`) |

Request #3 is what makes this non-vacuous: it proves authentication actually
**admits** a valid caller through to the provider layer. A test that only checked
401s would pass even if every request were rejected.

### Mutation evidence

| Mutation injected into `src/http/auth.js` | Test result |
|---|---|
| **A.** 401 body differs: `"... (bad token)"` vs `"... (no token)"` — *the exact oracle the old test missed* | **FAILS** (`not ok 1 - ENFORCE-4`) ✅ |
| **B.** Wrong token returns `403` instead of `401` | **3 tests fail** ✅ |
| **C.** Error code differs: `unauthorized_wrong` vs `unauthorized_missing` | **2 tests fail** ✅ |
| **D.** Auth accepts any supplied token (`if (!provided)` only) — a bypass | **3 tests fail** ✅ |

Each mutation was reverted; the suite returned to green afterwards. Mutation A is
the mandated check and it now fails, which is the whole point of the fix.

---

## 3. G.2 — `.dev.vars.example` fixed

### Removed (false)

```
# In development it may be left empty; /api/health reports "open" in that case.
```

That statement was true before `d7f21cb` and became false when the fail-closed
default landed. It is the kind of comment a future contributor copies verbatim.

### Now documents

- Default is **fail-closed everywhere**.
- **Production and staging always fail closed**; `AUTH_FAIL_CLOSED` is ignored there.
- Local opt-out is **explicit and requires both** `ENVIRONMENT=development` **and**
  `AUTH_FAIL_CLOSED=false`; leaving the token empty is **not** enough.
- `/api/health` reports the real posture: `enforced` / `disabled` / `open`, plus
  `policy_source`.
- Correct `wrangler secret put` commands for both environments.

Also documented: `.dev.vars.*` per-environment files are gitignored.

---

## 4. G.3 — `README.md` fixed

| # | Was | Now |
|---|---|---|
| 1 | "In non-production the endpoints stay open for first-run setup, and `/api/health` reports `auth.state: "open"`" | A seven-row policy table covering production, staging, unset, unknown, development (both flag states), and the enforced case |
| 2 | "Production and staging can never disable fail-closed" absent | Stated explicitly, with the reason (floor evaluated before the flag) |
| 3 | "An unset variable never disables authentication" absent | Stated explicitly |
| 4 | Staging secrets undocumented | The three required `--env staging` commands, with the "different values" and "never omit `--env staging`" warnings |
| 5 | Exact health states undocumented | `auth.state`, `auth.environment`, `auth.policy_source` described |
| 6 | Local dev: no auth guidance (a new user would hit 503 and be confused) | ⚠️ callout: a fresh `.dev.vars` is fail-closed; set both variables to open it |
| 7 | Status table said `123/123` tests and `68.93 KiB` bundle | `154/154`→ now `156/156` and `71.04 KiB / 17.46 KiB gzip`, matching the real build |
| 8 | `.gitignore` note mentioned only `.dev.vars` and `.env*` | Also `.dev.vars.*` |

A stale-claim scan (`stay open`, `reports "open"`, `123/123`, `68.93`) now returns
**no matches**.

---

## 5. G.4 — SSE error redaction

### Before

```js
// JSON path — redacted
const message = redactSecrets(aiError.message, [GEMINI, GROQ, TAVILY]);

// SSE path — NOT redacted (two call sites)
send("error", { code: chunk.code, message: chunk.message });
send("error", { code: aiError.code, message: aiError.message });
```

### After

One exported function, used by all three call sites:

```js
export function redactForClient(value, env = {}) {
  if (typeof value !== "string" || value.length === 0) return "AI request failed";
  const singleLine = value.replace(/[\r\n]+/g, " ");
  return redactSecrets(singleLine, secretList(env));
}
```

`secretList()` now includes **`JERVIS_API_TOKEN`** (audit D.11): it is a bearer
credential, and a message echoing it would be as damaging as one echoing a key.

Three hardening properties beyond plain redaction:

| Property | Why |
|---|---|
| Non-strings replaced, not coerced | `String(undefined)` shows "undefined"; a thrown object could serialise a stack trace |
| Newlines collapsed | A message containing `\n\nevent: done\ndata: {...}` could otherwise **forge an SSE frame** and fake a success |
| Empty message replaced | Never emit `"message": ""` |

### Honest statement about prior exposure

**A leak did not exist and is not claimed.** The audit already established this and
I re-confirmed it during remediation: `requestJson` never places the upstream body
into `AiError.message`, upstream bodies are only parsed by `extractUpstreamMessage`
(redacted) whose result (`upstreamMessage`) is **never read**, and provider stream
errors use fixed strings (`Gemini stream failed`, `Gemini stream timed out`).

So G.4 closed a **latent inconsistency**, not an active vulnerability. It was
still worth fixing: two paths with different secrecy rules is a defect waiting for
the first exception that interpolates a body.

### Regression tests added (7)

| Test | Covers |
|---|---|
| G4-1 | Gemini-shaped key stripped (registered secret) |
| G4-2 | Groq-shaped key stripped with **no** env secret — shape catch-all only |
| G4-3 | `JERVIS_API_TOKEN` stripped |
| G4-4 | Non-strings → safe, newlines collapsed |
| G4-5 | **End-to-end SSE** error frame redacted |
| G4-6 | JSON error response redacted (same chokepoint) |
| G4-7 | A redacted message cannot forge an SSE `done` frame |

### ⚠️ A vacuous test I caught and replaced

My first version of G4-5 drove `/api/ai/stream` with a plain `Error`. **Reverting
the fix did not make it fail** — mutation E still passed 154/154. Cause: plain
errors become `AiError("AI provider stream failed")`, a fixed string that never
contains the canary. The test was asserting redaction on a message with nothing to
redact — the same defect class the audit had just flagged in `ENFORCE-4`.

Replaced with a path where a **dynamic** message provably reaches the client:

> `Gemini.stream()` rethrows any `AiError` unchanged (`if (error instanceof AiError)
> throw error`). With only the primary provider configured, the router rethrows
> that same error rather than building a generic `ALL_FAILED` message (because
> `isLast && index > 0` is false at index 0). `streamHandler` then emits
> `aiError.message` — so the message content is exactly what the client receives.

The rewritten test throws an `AiError` carrying a canary key. **Reverting the SSE
redaction now fails G4-5** (verified below). A vacuous test was found and replaced
rather than shipped.

### Mutation evidence

| Mutation in `src/routes/ai.js` | Result |
|---|---|
| **E.** SSE reverts to raw `chunk.message` / `aiError.message` | **G4-5 FAILS** ✅ (after the rewrite; it passed under the first, vacuous version) |
| **F.** Drop `JERVIS_API_TOKEN` from `secretList()` | **G4-3 FAILS** ✅ |
| **G.** Stop collapsing newlines | **G4-4 FAILS** ✅ |

All reverted.

---

## 6. Additional check — `AUTH_FAIL_CLOSED` naming

**Decision: keep the name; strengthen the documentation and pin the behaviour with
tests. No rename.**

### Demonstrated technical facts

| `ENVIRONMENT` | `AUTH_FAIL_CLOSED` | Result | `policy_source` |
|---|---|---|---|
| production | `true`/`false`/`""`/`"0"`/`"no"`/unset | **fail closed, all six** | `protected_environment` |
| staging | `true`/`false`/`""`/`"0"`/`"no"`/unset | **fail closed, all six** | `protected_environment` |
| development | `false` | **open** | `explicit_local_opt_out` |
| development | `true`/unset/boolean `false` | fail closed | `explicit_true` / `default_true` |

The flag is **inert for production and staging** and functional only in
`development`/`local`. The audit's concern (C.1) was that this is invisible.

### Why not rename

1. A rename changes configuration on **both deployed environments** — a
   production-configuration change, which this task forbids.
2. It gains **zero** behavioural safety: the floor is what protects production, and
   it is unchanged.
3. The real defect was documentation, which is now fixed in three places
   (`.dev.vars.example`, `README.md`, and the `auth.js` header).

### What was added instead

- `SCOPE-1`: asserts the flag has **no effect whatsoever** in production or staging
  across 8 flag values — so a future edit that makes the flag authoritative in a
  protected environment fails immediately.
- `SCOPE-2`: asserts the flag is the **only** way to open a local environment.
- `README.md` and `.dev.vars.example` now state plainly that the value is ignored
  outside local development.

**The protected production/staging floor is byte-for-byte unchanged.** `git diff
src/http/auth.js` for this remediation is empty.

---

## 7. Test results

| Gate | Result |
|---|---|
| `npm test` | **exit 0 — 156 tests, 156 pass, 0 fail, 0 skipped, 0 todo** |
| `npm run check` | **exit 0** — 17 files |
| Production dry-run (`--env=""`) | **71.04 KiB / 17.46 KiB gzip**, no warning |
| Staging dry-run (`--env staging`) | **71.04 KiB / 17.46 KiB gzip**, **no inheritance warning** |
| Token-oracle mutation | **catches it** (ENFORCE-4 fails) |
| SSE redaction regression | **catches it** (G4-5 fails) |

### Suite growth

| | Before (`245945e`) | After |
|---|---|---|
| Tests | 147 | **156** |
| `staging.security.test.js` | 24 | **33** |

**+9 tests. Zero tests removed or weakened.** Every pre-existing test still passes
unmodified except `ENFORCE-4`, which was replaced because it was provably vacuous —
and the replacement is strictly stronger (adds the correct-token case and the
provider-reach assertion).

---

## 8. Git and secret verification

```
 M .dev.vars.example
 M README.md
 M src/routes/ai.js
 M tests/staging.security.test.js
 4 files changed, 364 insertions(+), 22 deletions(-)
```

| Check | Result |
|---|---|
| Files changed | **4** — exactly the four findings |
| Unrelated changes | **none** |
| `wrangler.jsonc` modified | **no** — no production config change |
| `src/http/auth.js` modified | **no** — auth policy untouched |
| Full-length credential shapes in the diff | **none** |
| Canaries in tests | obviously fake (`AIzaSyLEAKCANARY_…`, `gsk_LEAKCANARY…`) |
| `.dev.vars` present in tree | **no** |
| Secret files tracked | only `.dev.vars.example` |

---

## 9. Remaining risks

| # | Risk | Severity | Status |
|---|---|---|---|
| 1 | **No real Gemini/Groq call has ever succeeded** — all 156 tests are mocks | High | Owner-only; Tier 2 of `STAGE-6-STAGING-ACCEPTANCE.md` |
| 2 | `AUTH_FAIL_CLOSED` still reads as though it could open production; now documented + test-pinned, but not renamed | Low | Accepted by decision in §6 |
| 3 | `git log` isn't regression-tested for credentials; verified manually only (audit D.3-adjacent) | Low | Unchanged; CI step recommended |
| 4 | `CONFIG-4` still has the exit-128-only guard, so it misbehaves outside a git checkout (audit D.5) | Low | Out of scope — not in G.1–G.4 |
| 5 | Bare `wrangler deploy` still targets production (audit D.1) | Medium | Out of scope — `package.json` not in G.1–G.4 |
| 6 | All seven AI routes share one rate-limit bucket (audit D.7) | Low | Out of scope |
| 7 | Rate limiting is per-isolate, not global (audit D.8) | Low | Known, documented |
| 8 | `upstreamMessage` is computed and never read (audit D.6) | Low | Out of scope; G.4 makes the redaction path uniform anyway |
| 9 | Rollback never exercised | Medium | Requires a deployment |

Findings **G.1–G.4 are closed**. Items above are the audit's remaining
medium/low findings and the unverified provider functionality; none was in scope.

---

## 10. Confirmations

- **Not merged** — PR #2 OPEN; `main` remains `cc63647` (local and remote).
- **Not deployed** — no `wrangler deploy` executed; staging and production untouched.
- **No production configuration change** — `wrangler.jsonc` unmodified.
- **Authentication not weakened** — `src/http/auth.js` unmodified; fail-closed
  policy and the protected-environment floor are untouched.
- **No feature added.**
- **No meaningful test removed** — 1 vacuous test replaced with a strictly stronger
  one; +9 net tests.
- **Stage 7 not started.**
- **No API key, token, or credential printed, requested, or committed** — the only
  key-shaped strings in the diff are obviously-fake test canaries.

**Current commit and branch are recorded by the commit that adds this document** —
see `git log -1` on `arena/16acde89-jervis-v5`.

Stopping here for your approval before any deployment, merge, or Stage 7 work.
