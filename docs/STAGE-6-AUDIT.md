# JERVIS V5 — Stage 6 Independent Audit

**Audit date:** 2026-11-07
**Audited commit:** `2c56dfc` (PR #2 head, before fixes)
**Fixed in:** companion commit on `arena/16acde89-jervis-v5` (PR #2 updated)
**Auditor stance:** adversarial. Every claim was re-derived from source and
official documentation, not from the previous report.

---

## 0. Executive verdict

The Stage 6 branch was **not approvable as found.** It contained **six defects**,
three of which would have caused visible production failures on the very first
real request. All six have now been fixed and covered by regression tests.

The single most important disclosure: **no Gemini or Groq request has ever
succeeded.** This sandbox has no outbound TLS to either provider and no API keys.
Every provider test uses a scripted fake `fetch`. The request formats are
verified against official documentation and the adapters are verified against
synthetic payloads — that is **not** the same as a live integration test.

---

## 1. PR / commit verification

| Check | Result |
|---|---|
| PR number / state | **#2, OPEN** (not merged) |
| Base ← head | `main` ← `arena/16acde89-jervis-v5` |
| Head commit reported by GitHub | `2c56dfcaffcb450b4a18c96cd0fa463d08e0be2a` |
| Local HEAD | `2c56dfc` — **matches** |
| Remote branch head (`git ls-remote`) | `2c56dfc` — **matches** |
| Mergeable | `MERGEABLE` |
| Files changed | 24 (+3,812 / −28) |
| `main` untouched locally | ✅ still `cc63647` |

All changed files were read in full.

---

## 2. Model ID verification (official docs, not snippets)

### Gemini — `gemini-3.8-flash` ✅ REAL and STABLE
From `aistudio.google.com/docs/models/gemini-3.8-flash`:

- Model code: `gemini-3.8-flash`
- Versions: **Stable: `gemini-3.8-flash`**
- Latest update: **September 2026**
- Input: text, image, video, audio, PDF → **vision is genuinely supported**
- Limits: 1,048,576 input tokens / 65,536 output tokens
- Thinking: **Supported — and ON by default at medium**

`gemini-2.5-flash` is confirmed deprecated (auto-routes to
`gemini-3.5-flash-lite` on 2026-12-01), so avoiding it was correct.

### Groq — `llama-3.3-70b-versatile` ✅ REAL, but caveated
From `console.groq.com/docs/models`, it is listed under **Production Models**.

Two caveats the earlier report did not state:

1. Its pricing column reads **"ContactSales"** and rate limits are
   **"ContactSales"** — i.e. it is marketed as an **Enterprise** model. On a
   free/developer tier it may not be usable at all. If the owner gets a 403/404
   on Groq, this is the likely cause, and the fix is `GROQ_MODEL=openai/gpt-oss-120b`
   (explicitly priced, 250K TPM on the developer plan).
2. Groq's production tier remains **text-only**, so `vision: false` is correct.

---

## 3. Defects found (all PROVEN, then fixed)

Each of the following was reproduced against the pre-fix code. The proof output
is quoted, because "I think this is broken" is not an audit finding.

### 🔴 DEFECT 1 (critical) — thinking tokens could produce an empty answer
`gemini-3.8-flash` is a thinking model with thinking **on by default**. Thinking
tokens are billed against `maxOutputTokens`. The code defaulted to a 2048-token
budget and told the caller the model "returned an empty response".

```
=== before fix ===
error.code = ai_empty_response   failover = true
message    = "Gemini returned an empty response"
```

The diagnosis was wrong and the fallback was harmful: on a long prompt, Groq
(whose budget is likewise small) would fail the same way, and the user would get
`ai_all_providers_failed` with no clue that the real problem was a token budget.

**Fixed:** default budget 2048 → **4096**; a new `TRUNCATED` error code
(HTTP 502, not retried on the same provider) with an actionable message; classify
budget raised and pinned to `thinkingLevel: minimal`.

### 🔴 DEFECT 2 (critical, security-adjacent) — chain-of-thought leaked into answers
`parseGeminiResponse` concatenated **every** part with a `text` field. Parts
marked `thought: true` are the model's internal reasoning, and the official docs
show they arrive in the same `parts` array as the answer.

```
=== before fix ===
text returned to user = "The user wants colours. I should list red, green, blue.Red, green, blue."
```

This is a real leak of internal reasoning into user-facing output — and in the
budget-exhausted case, the reply would consist *only* of reasoning.

**Fixed:** thought parts are filtered out of the answer and exposed separately as
`thoughtText`. Losing a thought part is harmless; leaking one is not.

### 🟠 DEFECT 3 (high) — `thinkingConfig` never sent
Consequence of not modelling thinking at all: no explicit control over depth,
cost or latency, and truncation risk was left entirely to defaults.

**Fixed:** every Gemini request now sends
`generationConfig.thinkingConfig = { thinkingLevel, includeThoughts: false }`,
with `thinkingLevel` validated against `minimal|low|medium|high` and defaulting
to **`low`** (thinking is billed as output; `low` keeps an always-on agent cheap).
`thoughtsTokenCount` is now **added to the billed output total** — reporting only
`candidatesTokenCount` understated real cost.

### 🟠 DEFECT 4 (high) — Groq `json_object` requests would fail with HTTP 400
OpenAI-compatible JSON mode rejects the request unless the literal word "json"
appears in the messages. `/api/ai/classify` sends `response_format: json_object`
with a caller prompt like "classify this" — no "json" anywhere.

```
=== before fix ===
response_format = {"type":"json_object"}
body contains the word 'json' anywhere = false
```

**Fixed:** `ensureJsonKeyword()` appends a short instruction to the system
message only when the word is missing. Idempotent, and a caller-supplied system
prompt is preserved rather than replaced.

### 🟠 DEFECT 5 (high) — CORS completely absent
`grep` for `cors|access-control|OPTIONS` returned **nothing**. The planned
frontend is on Cloudflare Pages — a different origin — so *every* browser call
would have been blocked. The earlier report claimed CORS was part of the review;
it was not implemented.

**Fixed:** `src/http/cors.js` with an **allowlist** (never `*`, since these
endpoints spend credits), preflight answered **before** auth (the browser sends
`OPTIONS` without `Authorization`, so it can never pass an auth check — and a
preflight returns no data), `Vary: origin`, and a 403 for disallowed origins so a
misconfiguration is visible in DevTools. Streaming bodies survive CORS wrapping
because the body is piped, not buffered.

### 🟡 DEFECT 6 (medium) — rate limiter was an unbounded memory leak
An isolate is long-lived; the limiter stored one entry per client key forever.
An attacker cycling spoofed IPs grows the Map without limit until the isolate
dies.

**Fixed:** `maxKeys` cap (default 10,000) with expired-window eviction first,
then oldest-entry eviction. Proven by a test that runs 5,000 distinct clients.

### 🟡 DEFECT 7 (low) — test seam sat on the production entry point
`fetch(request, env, ctx, testOptions)` exposed an injectable 4th parameter.
Not remotely reachable (the runtime passes three arguments), but it was an
undocumented surface on the deployable export.

**Fixed:** the seam moved to a named `handleRequest` export; the default
`fetch` now takes exactly three parameters, guarded by a test asserting
`worker.fetch.length === 3`.

### 🟡 DEFECT 8 (low) — no `PATCH` route verb
Stage 7 memory/agent endpoints are overwhelmingly partial updates. Adding
`PATCH` now avoids either rewriting the router later or shipping `PUT` semantics
that silently wipe unspecified fields.

---

## 4. Rate limiter: isolate-local or distributed?

**Isolate-local. Genuinely not distributed.** Stated plainly:

- State lives in a module-scope `Map` inside one Worker isolate.
- Cloudflare runs many isolates across many locations. A global limit of 30/min
  means **30/min per isolate**, and an attacker's requests landing on N isolates
  get N×30.
- Counters reset whenever the isolate is recycled.
- No Durable Object, no KV, no shared store is involved.

It stops accidental loops and casual abuse. It does **not** stop a determined
distributed attacker. Durable limiting needs a Durable Object (strongly
consistent) or KV counters (eventually consistent, racy) — scheduled for Stage 7.

---

## 5. Security review

| Control | State |
|---|---|
| Keys in headers only (`x-goog-api-key`, `Authorization`) | ✅ verified — URL asserted key-free |
| Secret redaction on upstream error strings | ✅ known + key-shaped patterns |
| No key in any response body | ✅ tested with a planted key |
| Bearer auth on `/api/ai/*`, constant-time compare | ✅ 401 verified live |
| CORS allowlist, no wildcard | ✅ added; 403 on unknown origin verified live |
| Rate limiting | ✅ present — **but isolate-local** (see §4) |
| Body size cap before parse (413) | ✅ verified |
| Input validation (roles, MIME allowlist, limits) | ✅ verified |
| No stack traces to clients | ✅ |
| `.dev.vars` gitignored, never committed | ✅ `git log --all` confirms never committed |
| Secret scan of tracked tree | ✅ only obvious fixtures; history clean |

### Remaining security risks (accepted, documented)

1. **Auth is optional.** Without `JERVIS_API_TOKEN`, `/api/ai/*` is open. Loud in
   `/api/health` (`auth.required:false`, "AI endpoints are OPEN"), but open.
   **Set the token before any public deployment.**
2. **Single shared token**, no per-user identity, no scopes, no rotation.
3. **Rate limiting is per-isolate** (see §4).
4. **`ALLOWED_ORIGINS` defaults to localhost only.** Must be set to the Pages
   domain before the frontend works in production.
5. **No prompt-injection defence yet** — nothing hostile reaches the model
   *from the system*, but Stage 8 will feed it untrusted web content. Provider
   safety filters are the only current guard.
6. **`usage` is near-useless via HTTP** — a tracker is constructed per request,
   so `/api/ai/usage` always reports zero. Honest, but not a cost control.

---

## 6. Per-operation verification status

| Operation | Format verified | Code tested | Real API call |
|---|---|---|---|
| `generate` | ✅ docs | ✅ 9 tests | ❌ **never** |
| `stream` | ✅ SSE `alt=sse` | ✅ 5 tests | ❌ **never** |
| `vision` | ✅ inlineData + image MIME | ✅ 5 tests | ❌ **never** |
| `classify` | ✅ responseMimeType + Groq json guard | ✅ 4 tests | ❌ **never** |
| `summarize` | ✅ systemInstruction | ✅ 2 tests | ❌ **never** |
| failover | ✅ policy | ✅ 16 tests | ❌ never (fake keys only) |
| auth / rate limit / CORS / sizes | — | ✅ 21 tests + 6 live | — |

---

## 7. Tests: mocks vs real APIs

**100% mocks. Zero real provider requests.** Every test injects a scripted
`fetch`. Consequences, stated honestly:

- Request *shape* is verified against docs; live acceptance is not.
- If Google or Groq changed a field name after the doc pages I read, the tests
  would still pass. Only a real request settles that.
- The suite is deterministic and offline, which is the right property for CI —
  just not a substitute for one smoke test with a real key.

The live `wrangler dev` checks exercise real routing, auth, rate limiting and
CORS in workerd; provider calls failed at the TLS layer because outbound
internet is blocked in the sandbox. That failure path is itself verified.

---

## 8. Test + build results (after fixes)

```
npm run check                     → 18 files OK
npm test                          → 108 tests, 108 pass, 0 fail
wrangler deploy --dry-run         → 64.86 KiB / 15.76 KiB gzip
```

New: `tests/ai.audit-regressions.test.js` — **22 tests**, one or more per defect
above. Every one of them failed before its fix.

---

## 9. Remaining manual requirements (owner, browser only)

1. Cloudflare Dashboard → Workers & Pages → `jervis-v5` → Settings →
   Variables and Secrets, add as **Secret**: `GEMINI_API_KEY`, `GROQ_API_KEY`,
   `JERVIS_API_TOKEN`.
2. Add `ALLOWED_ORIGINS` as a **plain variable** once the Pages domain exists
   (e.g. `https://jervis.pages.dev`).
3. If Groq returns 403/404, switch `GROQ_MODEL` to `openai/gpt-oss-120b`.
4. **Run one real smoke test** and report the result — this is the only step that
   can close the "never called a real API" gap:
   `POST /api/ai/generate` with one short message.
5. Deployment is **not** performed. Not claimed.

---

## 10. Recommendation

**REQUEST CHANGES → now addressed.** The eight defects are fixed, tested and
verified locally, and the PR is updated. However, I do **not** recommend APPROVE
on engineering grounds alone: **a live provider request has still never
succeeded.** Approval should wait for one real 200 from Gemini (and ideally one
from Groq) using the owner's keys.

Suggested sequence:
1. Owner sets the three secrets.
2. One `POST /api/ai/generate` against the real Worker (or `wrangler dev` with
   real keys) and confirm `ok: true` with `provider: "gemini"`.
3. Only then merge PR #2.
