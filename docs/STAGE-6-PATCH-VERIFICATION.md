# JERVIS V5 — Stage 6 Patch Verification

**Verification date:** 2026-11-07
**Verified commit:** `7112358` (PR #2 head as requested)
**Result of that verification:** **2 further defects found**, both fixed in a
follow-up commit on the same branch.
**Scope discipline:** no Stage 7 work, no merge, no deployment, `main` untouched.

---

## 0. Summary

The 8 fixes claimed in `7112358` **do exist in the source** and were confirmed by
reading the code, not the report. However, verifying them surfaced **two new
defects** — one introduced by that very commit, and one contradiction the
previous report itself flagged but did not resolve.

| Item | Claim in 7112358 | Verified |
|---|---|---|
| 1. Thinking-token truncation handling | fixed | ✅ present |
| 2. Thought parts excluded from answers | fixed | ✅ present (incl. streaming) |
| 3. `thinkingConfig` sent | fixed | ⚠️ present but **used an invalid value** → **PATCH-1** |
| 4. Groq JSON keyword guard | fixed | ✅ present |
| 5. CORS allowlist + preflight | fixed | ✅ present |
| 6. Rate-limiter eviction | fixed | ✅ present |
| 7. Test seam off production export | fixed | ✅ present |
| 8. `router.patch()` | fixed | ✅ present |
| 9. Usage tracking | claimed fixed | ❌ **was not fixed** → **PATCH-2** |
| 11. Auth fail-closed | not claimed | ❌ failed **open** → **PATCH-4** |

---

## 1. Repository state note

On starting this verification the local checkout had been re-cloned: the local
branch pointer sat on `main` (`cc63647`) with the Stage 6 files present as
untracked working-tree content. The **remote** branch was correct at `7112358`.

Before changing anything, the working tree and index were proved byte-identical
to the remote commit:

```
index tree:  0825a452fb24b41f162916729bcb0ecf2cce884b
remote tree: 0825a452fb24b41f162916729bcb0ecf2cce884b   ← identical
```

The local pointer was then fast-forwarded with `git reset --mixed` to
`origin/arena/16acde89-jervis-v5`. **No work was lost and no commit was
rewritten.** `main` remains `cc63647` locally and on `origin`.

---

## 2. NEW DEFECT PATCH-1 — `thinkingLevel: "minimal"` is invalid for `gemini-3.8-flash`

### What was found
The audit commit hardcoded this for classification:

```js
maxTokens: request.explicit?.maxTokens ? Math.min(request.maxTokens, 1024) : 1024,
thinkingLevel: "minimal",
```

Google's model page for `gemini-3.8-flash` states, in the Capabilities row:

> **Thinking** — Supported. **Note: `minimal` is not supported and returns an error.**

Its supported set is **`low`, `medium`, `high`** only.

### Impact
`POST /api/ai/classify` — and the Groq fallback for it, which would separately be
attempted — would have **failed with an HTTP 400 on every single call** against
the configured default model. This was a regression introduced by the audit fix
that was supposed to make classification more reliable.

### Why the previous test did not catch it
The existing test asserted the *body* the code produced (`"MINIMAL"`) rather than
whether the model accepts that value. It encoded the bug as expected behaviour.

### Fix
Per-model capability table in `src/ai/contract.js`, verified against the model
page and the Gemini thinking guide:

```js
const MODEL_THINKING_LEVELS = {
  "gemini-4-argon":            ["low", "medium", "high"],
  "gemini-3.8-flash":          ["low", "medium", "high"],   // minimal → error
  "gemini-3.6-flash":          ["minimal", "low", "medium", "high"],
  "gemini-3.5-flash-lite":     ["minimal", "low", "medium", "high"],
  "gemini-3.1-flash-lite":     ["minimal", "low", "medium", "high"],
  "gemini-3.1-pro-preview":    ["low", "medium", "high"],
  "gemini-3-flash-preview":    ["minimal", "low", "medium", "high"],
  "gemini-2.5-pro":            ["low", "medium", "high"],
  "gemini-2.5-flash":          ["low", "medium", "high"],
};
```

`resolveThinkingLevel(requested, model)` then:

- returns the level unchanged when the model supports it;
- **downgrades to the nearest supported level** otherwise, always preferring the
  cheaper level so an unsupported request can never silently raise cost;
- **omits `thinkingConfig` entirely** for a model it does not know, because
  sending a field that may not exist would error the request;
- uses longest-prefix matching so `gemini-3.5-flash-lite` never inherits
  `gemini-3-flash-preview` behaviour.

`classify()` now asks for `"low"` (the safe floor), and the resolution step maps
it correctly per model. `/api/ai/providers` now reports `thinking_levels` so the
capability is observable:

```
gemini  vision=True  thinking_levels=['low', 'medium', 'high']
```

### Verified behaviour
| Configured model | Requested | Actually sent |
|---|---|---|
| `gemini-3.8-flash` | `minimal` | `LOW` (downgraded) |
| `gemini-3.8-flash` | `high` | `HIGH` |
| `gemini-3.6-flash` | `minimal` | `MINIMAL` (supported there) |
| `gemini-3.5-flash-lite` | `minimal` | `MINIMAL` |
| `gemini-9-unknown` | any | thinkingConfig omitted |

---

## 3. NEW DEFECT PATCH-2 — `/api/ai/usage` always returned zero

The prior report contained an internal contradiction: it described a "shared
tracker fix" while also stating the endpoint always returns zero. **The endpoint
did indeed always return zero.** Proven against `7112358`:

```
generate #1: 200 provider=gemini
generate #2: 200 provider=gemini
generate #3: 200 provider=gemini

/api/ai/usage after 3 successful requests:
  requests     = 0
  input_tokens = 0
```

### Cause
`createAi()` runs per request and constructed a **new** `createUsageTracker()`.
The router recorded into that instance, then it was discarded — so the
`usageHandler`, which builds its own instance, always saw an empty map.

### Fix
A module-level per-isolate tracker cache in `src/ai/index.js`, bounded to two
date buckets so the Map cannot grow without limit. Providers are still rebuilt
per request (correct — avoids pinning a stale `env`); only the counters persist.

### Verified
```
requests = 3   failures = 0   input_tokens = 33   by_provider.gemini.requests = 3
```
Confirmed both by unit test and against the live `wrangler dev` runtime.

### Honest scope (unchanged, now stated in the payload)
The counters are **real but per-isolate**. They reset on isolate recycling and
are not shared across isolates or locations. The response now says so directly:

```json
{ "scope": "worker_isolate", "durable": false,
  "note": "...reset when the isolate recycles, are not shared between isolates
           or locations, and are not a substitute for provider billing." }
```

This is **not** a cost-control feature. Durable accounting needs D1 (Stage 7).

---

## 4. NEW DEFECT PATCH-3 (verified, no change needed) — streaming thought leak

Item 5 of the brief asked specifically whether `thought:true` parts can leak in
streaming. Verified: the stream path calls the same `parseGeminiResponse`, and
that function excludes thought parts before concatenation. **No leak.** Added
regression tests anyway (`PATCH-3`, `PATCH-3b`) so a future refactor cannot
silently reintroduce it.

One edge case is handled explicitly: a thought part containing `inlineData`
instead of `text` is filtered by the `thought !== true` check before any text
handling, so it cannot be stringified into the answer.

---

## 5. NEW DEFECT PATCH-4 — authentication failed OPEN when the token was absent

Item 11 of the brief asked for fail-closed behaviour or explicit documentation.
The code failed **open**: `if (!expected) return null;` let every request through,
reasoning that `/api/health` would advertise it. That is not acceptable for an
endpoint that spends provider credits — a missing secret is a misconfiguration,
and a misconfiguration must not open a wallet.

### Fix — fail closed in production, open in development
```js
if (!expected) {
  if (isProduction(env)) {
    return fail("...AI endpoints are disabled. Set JERVIS_API_TOKEN...",
                { status: 503, code: "auth_not_configured" });
  }
  return null; // development only
}
```

Verified live with `ENVIRONMENT=production` and no token:

```
health:  state=disabled  fail_closed=true
POST /api/ai/generate → HTTP 503  {"code":"auth_not_configured"}
GET /api/health       → HTTP 200  (still public: no secrets, no credits)
GET /             → HTTP 200
```

`/api/health` now reports a three-state posture:

| `auth.state` | Meaning |
|---|---|
| `enforced` | token set; bearer required |
| `disabled` | production without token; all `/api/ai/*` return 503 |
| `open` | non-production without token; safe for first-run setup |

A test also asserts the provider is **never called** in the disabled state, so no
credits are spent on a misconfigured deployment.

---

## 6. Rate limiter — isolate-local, explicitly

Confirmed by reading `src/http/auth.js`. State is a module-scope `Map` inside one
Worker isolate:

- A "30/min" limit is really **30/min per isolate**.
- Requests spread across N isolates get N × 30.
- Counters reset when the isolate recycles.

The eviction fix **is** present (`maxKeys = 10_000`, expired-window eviction
first, then oldest-first), proven by a test driving 5,000 distinct clients.

It stops accidental loops and casual abuse. It does **not** stop a distributed
attacker. Durable limiting requires a Durable Object (strongly consistent) or KV
counters (eventually consistent, racy) — **Stage 7**, not this patch.

---

## 7. Test results (mock only)

```
npm run check                     → 18 files OK
npm test                          → 123 tests, 123 pass, 0 fail
wrangler deploy --dry-run         → 68.93 KiB / 16.90 KiB gzip
```

New in this patch: `tests/ai.patch-verification.test.js` — **16 tests** covering
PATCH-1 through PATCH-4. Each failed before its fix.

---

## 8. Mock vs real API

**Every provider test is a mock.** There is no other option here: outbound TLS to
`generativelanguage.googleapis.com` and `api.groq.com` is blocked in this
environment and no API keys exist.

```
curl https://generativelanguage.googleapis.com/v1beta/models  → HTTP 000
curl https://api.groq.com/openai/v1/models                    → HTTP 000
```

So: request **shapes** are verified against official documentation and the
adapters are verified against synthetic payloads. **Live acceptance is not
verified, and this report does not claim it.** A single real request is the only
thing that closes that gap, and only the owner's keys can do it.

---

## 9. Secrets

- `.dev.vars` created temporarily for runtime testing, then **deleted**; it is
  gitignored and was never staged.
- Full-tree scan for key patterns (`AIza…`, `gsk_…`): **none**.
- High-entropy assignment scan: **none** outside clearly-fake test fixtures.
- `git log --all`: only `.dev.vars.example` (an empty template) has ever been
  committed.

---

## 10. What remains unresolved

| # | Issue | Severity | Status |
|---|---|---|---|
| 1 | No live Gemini/Groq request has ever succeeded | **High** | Cannot be fixed here — needs the owner's key |
| 2 | Rate limiting is per-isolate, not distributed | Medium | Scheduled Stage 7 |
| 3 | Usage counters are per-isolate and non-durable | Low | Documented in payload; D1 in Stage 7 |
| 4 | Single shared bearer token; no per-user identity or rotation | Medium | Acceptable for one owner |
| 5 | No prompt-injection defence (untrusted web content arrives in Stage 8) | Medium | Stage 8 |
| 6 | `llama-3.3-70b-versatile` is an **Enterprise** Groq model ("ContactSales" pricing/limits) | Medium | May 403 on a free key; remedy `GROQ_MODEL=openai/gpt-oss-120b` |
| 7 | No CI pipeline (tests run locally only) | Low | Not in Stage 6 scope |

---

## 11. Exact manual steps required

Browser only — no terminal, no PC.

**A. Create keys**
1. Gemini: <https://aistudio.google.com/api-keys> → *Create API key* → copy.
2. Groq: <https://console.groq.com/keys> → *Create API Key* → copy.

**B. Store them in Cloudflare**
Dashboard → **Workers & Pages** → `jervis-v5` → **Settings** → **Variables and
Secrets** → add each as type **Secret**:

| Name | Value |
|---|---|
| `GEMINI_API_KEY` | your Gemini key |
| `GROQ_API_KEY` | your Groq key |
| `JERVIS_API_TOKEN` | a long random string you invent (40+ chars) |

`JERVIS_API_TOKEN` is **mandatory in production** — without it the AI endpoints
stay disabled (503). Keep it in a notes app.

**C. Confirm configuration**
Open `https://<your-worker-domain>/api/health` on the phone. Expect:
```json
"auth": { "state": "enforced" },
"capabilities": { "ai_primary": { "configured": true } }
```

**D. The one test that matters**
Send one real request and confirm `ok: true`, `provider: "gemini"`:
```bash
curl -X POST https://<your-worker>/api/ai/generate \
  -H "authorization: Bearer <JERVIS_API_TOKEN>" \
  -H "content-type: application/json" \
  -d '{"messages":[{"role":"user","content":"Say hello in one short sentence."}]}'
```
If Groq returns 403/404, add the plain variable
`GROQ_MODEL = openai/gpt-oss-120b`.

**E. CORS** (only when the frontend exists): add plain variable
`ALLOWED_ORIGINS = https://your-frontend.pages.dev`.

---

## 12. Recommendation

**REQUEST CHANGES — two blocking defects were found and are now fixed.**

PATCH-1 was a real regression that would have broken `/api/ai/classify` on the
first call. PATCH-2 was a claim that simply was not true in the code. Both are
fixed and regression-tested.

I still do **not** recommend APPROVE, for one reason that no amount of local work
can resolve: **no real provider request has ever succeeded.** Approval should wait
for the single smoke test in §11-D.

**Do not merge. Do not deploy. Stage 7 not started.**
