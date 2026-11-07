# JERVIS V5 — Stage 6: AI Provider Integration Layer

**Date:** 2026-11-07
**Branch:** `arena/16acde89-jervis-v5`
**Scope:** provider-independent AI adapter (Gemini primary, Groq fallback)
**Status:** IMPLEMENTED · TESTED · VERIFIED locally · **NOT DEPLOYED**

---

## 1. What was inspected first

Before writing code, the merged foundation was audited and re-verified:

| Check | Result |
|---|---|
| `git log` / tracked files | 11 files, commit `cc63647` (PR #1) |
| `npm ci` | clean install |
| `npm test` | ✅ 7/7 pass (baseline) |
| `npm run check` | ✅ all source parses |
| `wrangler deploy --dry-run` | ✅ 4.94 KiB |

The foundation was healthy, so nothing was rewritten — Stage 6 was added
alongside it. No existing file was deleted.

---

## 2. External research that changed the design

Two findings from live provider documentation materially changed defaults:

1. **`gemini-2.5-flash` is deprecated.** Google's current model list shows it
   being auto-rerouted to `gemini-3.5-flash-lite` on 2026-12-01, and 2.5 access
   is limited to existing users. Hardcoding it would have shipped a layer that
   breaks on a known date. **Default is now `gemini-3.8-flash`**, configurable
   through `GEMINI_MODEL`.

2. **Groq has no vision model in its production tier** (`llama-3.3-70b-versatile`,
   `gpt-oss-120b/20b`, `llama-3.1-8b-instant` are all text-only). So the adapter
   declares `vision: false` and the router refuses image requests for it. The
   alternative — quietly stripping the image and answering from the caption —
   produces confident wrong answers, which is worse than an error.

---

## 3. Architecture

```
src/ai/
  contract.js      normalized request shape + validation + provider→format adapters
  errors.js        AiError taxonomy (code → status, retryable, failover)
  http.js          timeouts, bounded retries, Retry-After, SSE parsing
  router.js        capability-aware failover + streaming failover
  usage.js         token/request accounting (isolate-scoped, KV best-effort)
  index.js         env → provider wiring, capability snapshot
  providers/
    gemini.js      :generateContent / :streamGenerateContent?alt=sse
    groq.js        OpenAI-compatible /chat/completions
```

A caller never sees a provider wire format. Both providers are adapted to:

```js
{ messages: [{ role: "user"|"assistant", content: string | Part[] }] }
Part = { type: "text", text } | { type: "image", mimeType, data }
```

**Dependency direction is one-way:** `routes → ai/index → router → providers → http/errors`.
No provider imports another provider, and `router.js` has no HTTP knowledge.

---

## 4. Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/ai/generate` | standard completion |
| `POST` | `/api/ai/stream` | SSE: `meta` → `delta`* → `done` |
| `POST` | `/api/ai/vision` | image + text completion |
| `POST` | `/api/ai/classify` | strict JSON, temperature 0 |
| `POST` | `/api/ai/summarize` | faithful summary system prompt |
| `GET` | `/api/ai/providers` | secret-free capability snapshot |
| `GET` | `/api/ai/usage` | per-isolate counters |

Every response states **which provider actually answered** and whether a
failover occurred — the layer does not hide its own behaviour.

---

## 5. Failover policy (the part most likely to be wrong)

`AiError` carries two *separate* flags, and the distinction is deliberate:

| Failure | Retry same provider | Fail over | Why |
|---|---|---|---|
| 429 rate limit | ✅ (honours `Retry-After`) | ✅ | transient quota |
| Timeout | ✅ | ✅ | slow, not broken |
| Network / 5xx | ✅ | ✅ | transient |
| 401/403 auth | ❌ | ✅ | retrying a bad key is pointless; another provider helps |
| 400 bad request | ❌ | ❌ | caller bug — don't spend two providers' credits |
| **Safety block** | ❌ | **❌** | **re-asking a second model to get a different verdict is a policy bypass** |

### Bug found and fixed during testing
A vision request with only Groq configured originally returned **400**
(`ai_bad_request`), blaming the caller for a *server-side* capability gap.
Now it returns **501** with `ai_unsupported` and an explicit message. The
distinction matters for debugging: 4xx means "fix your request", 501 means
"this deployment cannot do that".

### Second bug found and fixed
`classify()` intended `temperature: 0` but `normalizeRequest()` always fills a
default of `0.7`, so `request.temperature ?? 0` never fired. Classification was
silently running at 0.7 — non-deterministic. Fixed by having the contract track
which knobs the caller *explicitly* set (`request.explicit`), so operation
defaults apply only to unspecified values. A regression test now asserts the
outgoing body carries `temperature: 0`.

---

## 6. Streaming failover

Failover while streaming is allowed **only before the first token**. Once bytes
reach the client, a provider switch would splice two different answers into one
response. A mid-stream failure therefore emits `event: error` and stops.

A test asserts exactly this: the second provider's text never appears after the
first provider's partial output.

---

## 7. Security review

| Control | State |
|---|---|
| Keys delivered in headers (`x-goog-api-key`, `Authorization: Bearer`), never query strings | ✅ tested |
| Secret redaction on every upstream error string | ✅ tested (known + key-shaped patterns) |
| No API key in any response body | ✅ tested with a fake key planted in an upstream 400 |
| Bearer auth on all `/api/ai/*` when `JERVIS_API_TOKEN` is set | ✅ tested (401 without/with wrong token, no provider call made) |
| Constant-time token comparison | ✅ implemented |
| Rate limiting (30/min/client, per isolate) | ✅ tested (429 on the 3rd of 2-budget) |
| Input validation: role allowlist, image MIME allowlist, size/count limits | ✅ tested |
| Body size cap before parse (413) | ✅ tested |
| No stack traces or internals in error responses | ✅ |
| `.dev.vars` gitignored; only `.dev.vars.example` tracked | ✅ verified ignored |

### Known security limitations (stated, not hidden)

1. **Auth is optional.** If `JERVIS_API_TOKEN` is unset, AI endpoints are open.
   This is intentional for first-run local setup, but it is reported loudly in
   `/api/health` as `auth.required: false` and `"AI endpoints are OPEN"`.
   **Before any public deployment, set the token.**
2. **Rate limiting is per isolate.** It stops accidental loops and casual abuse,
   not a distributed attacker. Durable limiting (Durable Objects / KV counters)
   belongs in Stage 11.
3. **Single shared token.** No per-user identity, no scopes, no rotation. Correct
   for one owner; insufficient for multiple users.
4. **Usage counters are per isolate** and reset when the isolate recycles. KV
   mirroring is best-effort. They are an indicator, not an invoice.

---

## 8. Tests actually executed

```
npm test → 85 tests, 85 pass, 0 fail
```

| File | Tests | Covers |
|---|---|---|
| `tests/worker.test.js` | 7 | pre-existing foundation (unchanged, still green) |
| `tests/ai.contract.test.js` | 18 | validation, error policy, redaction, Retry-After, SSE |
| `tests/ai.providers.test.js` | 23 | both adapters, mapping, key placement, 429/401/timeout/block, SSE |
| `tests/ai.router.test.js` | 16 | failover matrix, vision capability gate, stream semantics, usage |
| `tests/ai.routes.test.js` | 21 | end-to-end HTTP, auth, rate limits, 413/400/503, SSE route |

**No test touches the network.** Every provider call is served by a scripted
fake `fetch`, so results are deterministic and the suite runs offline.

### Test-harness bugs I hit (and fixed rather than worked around)
- The fake `fetch` returned the *same* `Response` object twice; a body can only
  be read once, so the second call failed as `ai_network_error`. This produced a
  confusing rate-limit failure. Fixed by cloning the scripted response.
- The dependency-injection seam for tests was initially passed as a 4th argument
  the Worker ignored, so tests silently attempted **real network calls**. Fixed
  by threading it through the request context. In production the runtime calls
  `fetch(request, env, ctx)` with three arguments, so the seam is unreachable
  remotely.

---

## 9. Build verification

| Check | Result |
|---|---|
| `npm run check` (16 files) | ✅ |
| `npm test` | ✅ 85/85 |
| `wrangler deploy --dry-run` | ✅ **58.30 KiB / 13.90 KiB gzip** |

Bundle grew from 4.94 KiB → 58.30 KiB. That is the whole AI layer including
both adapters, the router and all validation. Still far below every Workers
size limit; no dependency was added (zero runtime npm packages).

---

## 10. Live runtime verification (`wrangler dev`, real workerd)

Not just unit tests — the actual Worker was started and driven with `curl`.

| Scenario | Observed |
|---|---|
| `GET /` | `200` valid JSON |
| `GET /api/health` | `200`, no secrets, `uptime_ms` sane |
| `POST /api/ai/generate`, no keys | `503` `ai_not_configured` |
| `POST /api/ai/generate`, no token | `401` (provider never called) |
| `POST /api/ai/generate`, wrong token | `401` |
| `POST /api/ai/generate`, valid token + **fake keys** | `503` `ai_all_providers_failed`, attempts `[gemini: network_error, groq: network_error]` |
| `GET /api/ai/providers` | `200`, `groq.capabilities.vision === false` |

The sandbox blocks outbound TLS to Google/Groq, so the second entry above
proves failover wiring fires end-to-end in the real runtime and degrades
gracefully. **A real completion against a live provider key has NOT been
verified** — that requires the owner's keys (see §12).

---

## 11. What is genuinely NOT done

- **No real provider call has succeeded.** Fake keys only. The adapters are
  tested against recorded/synthetic wire formats that match current docs, but
  the first real call is still the first real call.
- **`usage` intentionally reads zero through the HTTP route** because a tracker
  is created per request. Counters work inside a router instance (proven by
  test) but do not accumulate across requests. Making them durable requires D1
  or a Durable Object — Stage 7/11.
- **No D1/KV/R2 bindings yet.** The `usage` KV path is written but unexercised
  because no `CACHE` binding exists.
- **No conversation persistence.** Each request is stateless.
- **No tool calling yet.** Gemini/Groq function-calling is not wired.
- **Groq fallback for vision is impossible** by provider limitation, not by
  omission.
- **Not deployed.** No Cloudflare credentials in this environment.

---

## 12. For the owner — exact next steps (no local PC needed)

All of this works in a browser on a phone.

**A. Get API keys (browser only)**
1. Gemini: <https://aistudio.google.com/api-keys> → *Create API key* → copy it.
2. Groq: <https://console.groq.com/keys> → *Create API Key* → copy it.

**B. Store them in Cloudflare (never in GitHub, never in chat)**
Cloudflare Dashboard → **Workers & Pages** → `jervis-v5` → **Settings** →
**Variables and Secrets** → *Add* → type **Secret**:

| Name | Value |
|---|---|
| `GEMINI_API_KEY` | your Gemini key |
| `GROQ_API_KEY` | your Groq key |
| `JERVIS_API_TOKEN` | a long random string you invent (e.g. 40+ characters) |

`JERVIS_API_TOKEN` is the password for your own agent. Keep it in a notes app.
Without it, anyone with the URL can spend your AI credits.

**C. Confirm it works**
Open in the phone browser:

```
https://<your-worker-domain>/api/health
```

You should see `"ai_primary": { "configured": true }` and
`"auth": { "required": true }`.

---

## 13. Next milestone

**Stage 7 — Database and persistent memory (D1 + KV).**

Rationale for order: memory must exist before the agent loop, because a
planning loop without persistent task state cannot be paused, resumed or
audited. Stage 7 will add:
- D1 schema + migrations (`conversations`, `messages`, `memories`, `tasks`)
- KV-backed durable rate limiting and usage (closing the two "known limitations"
  in §7 that are cheapest to fix)
- memory write/retrieve with relevance ranking and dedup
- `POST /api/conversations` and message history endpoints

Proposed roadmap adjustment: **move durable rate limiting from Stage 11 into
Stage 7.** It is a handful of lines once D1/KV exist, and leaving AI endpoints on
isolate-scoped limits for five more stages is an avoidable risk.
