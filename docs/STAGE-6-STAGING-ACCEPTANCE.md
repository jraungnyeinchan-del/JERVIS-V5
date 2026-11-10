# JERVIS V5 — Stage 6 Staging Acceptance Test

**Document date:** 2026-11-07
**Code under test:** commit `39445e5` (PR #2 head), branch `arena/16acde89-jervis-v5`
**Status of this document:** PROCEDURE PREPARED. **No staging deployment has been performed.
No real provider call has been made. PR #2 is not merged. Stage 7 has not started.**

---

## 0. Read this first — what is and is not proven

| Question | Honest answer |
|---|---|
| Has the code been tested? | ✅ 123 automated tests, all mock-based |
| Has it been run in the real Cloudflare runtime? | ✅ yes, locally via `wrangler dev` (workerd) |
| Has a real Gemini call succeeded? | ❌ **never** |
| Has a real Groq call succeeded? | ❌ **never** |
| Has it been deployed to Cloudflare? | ❌ **no** |
| Is it production-ready? | ❌ **not claimable** — needs §5 |

**Why no real call has happened (evidence, not excuse):**

```
curl https://generativelanguage.googleapis.com/v1beta/models  → HTTP 000
curl https://api.groq.com/openai/v1/models                    → HTTP 000
keys in environment                                           → 0
```

The environment this document was written in has no outbound TLS to either
provider and holds no API keys. Every provider test therefore uses a scripted
fake `fetch`. **Steps §5 can only be performed by you, on your phone or browser.**
Until they pass, Stage 6 is verified as *plumbing*, not as *integration*.

---

## 1. Verification that config matches source

Every configuration claim below was checked against the code at `39445e5`, not
against earlier reports.

| Claim | Source of truth | Verified |
|---|---|---|
| Worker name `jervis-v5` | `wrangler.jsonc` → `name` | ✅ |
| Entry point `src/index.js` | `wrangler.jsonc` → `main` | ✅ |
| `ENVIRONMENT` = `production` in config | `wrangler.jsonc` → `vars` | ✅ |
| Default model `gemini-3.8-flash` | `vars.GEMINI_MODEL` + `GEMINI_DEFAULT_MODEL` | ✅ |
| Fallback model `llama-3.3-70b-versatile` | `vars.GROQ_MODEL` + `GROQ_DEFAULT_MODEL` | ✅ |
| `AI_RATE_LIMIT` = 30 | `vars` + `getLimiter()` in `src/routes/ai.js` | ✅ |
| `AI_TIMEOUT_MS` = 30000, `AI_RETRIES` = 1 | `vars` + `getAiConfig()` | ✅ |
| `ALLOWED_ORIGINS` = localhost only | `vars` + `getAllowedOrigins()` | ✅ |
| Fail-closed only when `ENVIRONMENT === "production"` | `isProduction()` in `src/http/auth.js` | ✅ |
| 7 AI routes, all guarded except none | `src/index.js` + `guard()` in `src/routes/ai.js` | ✅ |

### 🔴 IMPORTANT CONFIGURATION TRAP — read before §4

`ENVIRONMENT` is **hardcoded to `"production"`** in `wrangler.jsonc`, and
`wrangler secret put` has no `--var` flag (verified via `--help`). So:

> **Any deployment of this config is a production deployment.**
> If `JERVIS_API_TOKEN` is not set before you deploy, the AI endpoints will be
> **disabled (503)** — fail-closed, safe, but non-functional.

For a **true staging** deployment you must add a second Wrangler environment
(`env.staging` with `ENVIRONMENT: "staging"`). That is a config change requiring
your approval, so it is **presented as an option and NOT performed** here. If you
want it, say so and I will prepare it as a separate, reviewable change.

Meanwhile: deploying to the default environment is safe **provided
`JERVIS_API_TOKEN` is set first** (§4). If it is missing, the fail-closed guard
keeps the AI endpoints at 503.

---

## 2. Secrets required

| Name | Type | Required? | What happens if missing |
|---|---|---|---|
| `GEMINI_API_KEY` | **Secret** | Yes, for Gemini | `capabilities.ai_primary.configured = false`; Gemini skipped in the failover chain |
| `GROQ_API_KEY` | **Secret** | Yes, for fallback | `ai_fallback.configured = false`; no fallback |
| `JERVIS_API_TOKEN` | **Secret** | **Yes, mandatory** | In production: **all `/api/ai/*` return `503 auth_not_configured`** |
| `ALLOWED_ORIGINS` | **Plain variable** (not a secret) | Only for browser use | Browser calls from your Pages/localhost origin are blocked with `403` |
| `GEMINI_MODEL`, `GROQ_MODEL`, `AI_TIMEOUT_MS`, `AI_RETRIES`, `AI_RATE_LIMIT` | Plain variables | No | Already set in `wrangler.jsonc` |

### 🔒 Rules I am holding to
- I have **not** asked you for any API key and **will not**.
- The keys must never be pasted into this chat, into a GitHub issue, into a
  commit, or into any file. They go **only** into Cloudflare's secret store.
- `.gitignore` blocks `.dev.vars` and `.env*`; `git log --all` confirms no real
  secret has ever been committed.

---

## 3. Generate the access token (do this first)

You need one long random string that only you know. It is the password to your
agent. Any of these is fine:

- **Easiest:** open <https://www.uuidgenerator.net/version4> twice and join the
  two UUIDs with a dash (≈73 chars).
- Or invent 40+ random characters, e.g. mixed letters, digits, symbols.

Store it in a notes app **before** continuing — you cannot read a Cloudflare
secret back later.

---

## 4. Configuring secrets — exact steps

### Option A (recommended for a phone, no terminal)

1. On your phone browser open <https://dash.cloudflare.com> and sign in.
2. Left menu → **Workers & Pages**.
3. Tap the Worker named **`jervis-v5`**.
4. Tap **Settings**.
5. Tap **Variables and Secrets** (older UI: **Variables** → *Environment Variables*).
6. For each of the three secrets, tap **Add** / **+ Add variable**:
   - **Type:** choose **Secret** (important — not "Text"/"Plaintext").
   - **Name:** exactly `GEMINI_API_KEY` → **Value:** paste your Gemini key.
   - Repeat for **`GROQ_API_KEY`**.
   - Repeat for **`JERVIS_API_TOKEN`** → paste the random string from §3.
7. Names are **case-sensitive** and must match exactly (no spaces).
8. Tap **Save and deploy** / **Deploy**.

**Do not** add `GEMINI_API_KEY` as a plain Text variable — text variables are
readable in the dashboard and in `wrangler` output.

### Option B (terminal, only if you have one)

```bash
npx wrangler secret put GEMINI_API_KEY       # paste when prompted, press Enter
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put JERVIS_API_TOKEN
```

Verify (this lists names only, never values):
```bash
npx wrangler secret list
```
Expected: three names, three `"type": "secret_text"` entries.

### ALLOWED_ORIGINS — plain variable, not a secret

`ALLOWED_ORIGINS` is **not** sensitive (it is a public allowlist), so it is a
plain variable, and it is **already set** in `wrangler.jsonc` to:

```
http://localhost:8787,http://127.0.0.1:8787
```

Add your real origins to the same comma-separated value when you have them:

- Cloudflare Pages frontend → `https://<project>.pages.dev`
- Custom domain → `https://your-domain.com`
- **Never `*`** — these endpoints spend credits.

**Phone steps:** same screen as §4-A, but choose **Type: Text** (not Secret),
Name `ALLOWED_ORIGINS`, Value `https://your-frontend.pages.dev`. Adding it as a
dashboard variable **overrides** the value in `wrangler.jsonc`.

If you only ever call the API with `curl` (no browser), you can leave it as is.

---

## 5. The acceptance tests

Two tiers. **Tier 1** needs no keys and proves the plumbing. **Tier 2** needs your
keys and is the only thing that can prove real provider integration.

> ### Phone-only note
> A phone browser cannot send custom headers or POST JSON by address bar alone.
> Use one of these:
> - **Cloudflare Dashboard → your Worker → Logs / Quick Edit** shows request
>   results, but does not send requests.
> - Recommended: install the free **"HTTP Client"** / **Postman** app from the
>   Play Store, or use <https://reqbin.com> in the phone browser, which lets you
>   set a method, headers and a JSON body.
> - If you have a PC, the `curl` commands below are copy-paste ready.

Throughout: replace `<BASE>` with your Worker URL
(e.g. `https://jervis-v5.<your-subdomain>.workers.dev`) and `<TOKEN>` with the
string from §3. **Never paste your API keys here — only the token.**

---

### Tier 1 — plumbing tests (no API keys required)

These work even with invalid provider keys, because they fail before reaching a
provider or exercise only local logic.

#### T1. Health and configuration
```bash
curl -s <BASE>/api/health
```
**Expected HTTP 200.** Look for:
```json
{
  "auth": { "state": "enforced", "required": true, "fail_closed": true },
  "capabilities": {
    "ai_primary":  { "configured": true,  "model": "gemini-3.8-flash", "vision": true },
    "ai_fallback": { "configured": true,  "model": "llama-3.3-70b-versatile", "vision": false }
  }
}
```
- `auth.state` must be **`enforced`**. If it is `disabled`, the token is missing → back to §4.
- `configured: false` means that provider's key is missing.

#### T2. Authentication failure — no token
```bash
curl -s -i -X POST <BASE>/api/ai/generate \
  -H 'content-type: application/json' \
  -d '{"messages":[{"role":"user","content":"hi"}]}'
```
**Expected HTTP 401**:
```json
{"ok":false,"error":"Authentication required","code":"unauthorized"}
```

#### T3. Authentication failure — wrong token
```bash
curl -s -i -X POST <BASE>/api/ai/generate \
  -H 'authorization: Bearer definitely-not-the-token' \
  -H 'content-type: application/json' \
  -d '{"messages":[{"role":"user","content":"hi"}]}'
```
**Expected HTTP 401**, same body. A wrong token must never be distinguishable
from a missing one.

#### T4. Provider capability report
```bash
curl -s <BASE>/api/ai/providers -H 'authorization: Bearer <TOKEN>'
```
**Expected HTTP 200.** Confirm:
- `gemini` → `vision: true`, `thinking_levels: ["low","medium","high"]`
  (`minimal` is deliberately absent — `gemini-3.8-flash` rejects it)
- `groq` → `vision: false`

#### T5. Input validation (no keys, no cost)
| Request | Expected |
|---|---|
| body `{"messages":[]}` | **400** `ai_bad_request` |
| body `{"messages":[{"role":"user","content":"x"}],"thinkingLevel":"turbo"}` | **400** (`thinkingLevel must be one of: minimal, low, medium, high`) |
| `/api/ai/vision` with no image part | **400** (`vision requires at least one image part`) |
| `GET /api/ai/generate` | **405** `method_not_allowed` |
| `GET /api/nope` | **404** `not_found` |
| body > 750 000 bytes | **413** |

#### T6. CORS preflight
```bash
curl -s -i -X OPTIONS <BASE>/api/ai/generate \
  -H 'origin: http://localhost:8787' \
  -H 'access-control-request-method: POST'
```
**Expected HTTP 204** with `Access-Control-Allow-Origin: http://localhost:8787`
and `Vary: origin`.

Denied origin:
```bash
curl -s -i -X OPTIONS <BASE>/api/ai/generate -H 'origin: https://evil.example'
```
**Expected HTTP 403, and NO `Access-Control-Allow-Origin` header.**

#### T7. Secret leakage scan
Run T1, T2, T4 and a deliberate-error request, and confirm **none** of them
contains any part of a key or the token:
```bash
for p in /api/health /api/nope; do curl -s <BASE>$p; echo; done
curl -s -X POST <BASE>/api/ai/generate -H 'content-type: application/json' \
  -d '{"messages":[]}'; echo
```
Check the output by eye: no `AIza…`, no `gsk_…`, no copy of your token.
(Responses are capped and sanitized in code, but this is the check that proves it
on *your* deployment.)

---

### Tier 2 — real provider tests (API keys required)

⚠️ **These spend credits.** Each call is tiny; use the short prompts given.

#### R1. Gemini generate
```bash
curl -s -i -X POST <BASE>/api/ai/generate \
  -H 'authorization: Bearer <TOKEN>' \
  -H 'content-type: application/json' \
  -d '{"messages":[{"role":"user","content":"Reply with exactly: JERVIS OK"}]}'
```
**PASS when:** HTTP 200 and the body contains `"ok":true`, `"provider":"gemini"`,
non-empty `"text"`, and `"model":"gemini-3.8-flash"`.

```json
{"ok":true,"text":"JERVIS OK","provider":"gemini","model":"gemini-3.8-flash",
 "failover":false,"finish_reason":"STOP",
 "usage":{"inputTokens":12,"outputTokens":11,"candidateTokens":11,"thoughtTokens":0,
          "totalTokens":23}}
```

> Note: `outputTokens` intentionally **includes** `thoughtTokens`, because
> Gemini bills thinking tokens as output. If you see `thoughtTokens > 0`, that is
> normal and already accounted for.

**If it fails**, record the `code` and act:

| `code` | Meaning | Action |
|---|---|---|
| `ai_auth_failed` (502) | key rejected | re-enter `GEMINI_API_KEY` as a Secret |
| `ai_rate_limited` (429) | quota | wait, or check your AI Studio quota |
| `ai_truncated` (502) | thinking ate the budget | expected to be rare now; report it |
| `ai_bad_request` (400) | payload rejected | report the exact error text |
| `ai_all_providers_failed` (503) | both providers failed | see the `attempts` array |

#### R2. Gemini classify (this is the PATCH-1 regression guard)
```bash
curl -s -X POST <BASE>/api/ai/classify \
  -H 'authorization: Bearer <TOKEN>' \
  -H 'content-type: application/json' \
  -d '{"messages":[{"role":"user","content":"Classify the sentiment and reply as JSON: I absolutely love this product."}]}'
```
**PASS when:** HTTP 200, `"provider":"gemini"`, and `text` parses as JSON
(e.g. `{"sentiment":"positive"}`).

**This test specifically proves the `thinkingLevel` fix.** Before it, every
classify request would return **400** because `minimal` was sent to
`gemini-3.8-flash`. If you get a 400 mentioning `thinking`, that fix regressed.

#### R3. Gemini summarize
```bash
curl -s -X POST <BASE>/api/ai/summarize \
  -H 'authorization: Bearer <TOKEN>' \
  -H 'content-type: application/json' \
  -d '{"messages":[{"role":"user","content":"JERVIS V5 is a personal AI agent on Cloudflare Workers. It uses Gemini as its primary model and Groq as a fallback. Memory and web research are not built yet."}]}'
```
**PASS when:** HTTP 200, `"provider":"gemini"`, and the text is a faithful
short summary containing the key facts (no invented details).

#### R4. Groq fallback (the important one)
This needs Gemini to fail while Groq succeeds. Two ways:

**R4a — deterministic, and the recommended way: put Gemini's key in the wrong
slot.** There is no "disable Gemini" switch in the code, and I will not invent one
just for a test. The honest options are:

- **Option 1 (no config change, needs luck):** keep sending R1 requests until
  Gemini naturally returns `429`; the failover then happens on its own. Slow and
  not repeatable.
- **Option 2 (deterministic, temporary):** in the dashboard, replace the
  `GEMINI_API_KEY` secret with an obviously invalid value (e.g. `invalid`), re-run
  the R1 request, confirm `provider: "groq"`, then **immediately restore the real
  Gemini key**. Record the time so you do not forget.

Option 2 is a deliberate, reversible misconfiguration of one secret. It is the
only way to prove the fallback without a code change. Do it last, and restore the
key in the same sitting.

**R4b — no config change: observe the natural failover.**
Send several R1 requests in a row. If Gemini ever returns `429`, the response will
come back with `"provider":"groq"` and `"failover":true`.

**PASS when:** HTTP 200 with `"provider":"groq"` and `"failover":true`.
**This is the single most valuable test in the document** — it proves the
fallback chain that no mock can prove.

> If Groq returns **403/404**, the model ID may not be on your plan.
> `llama-3.3-70b-versatile` is listed by Groq as an **Enterprise** model with
> "ContactSales" pricing. Fix: add the plain variable
> `GROQ_MODEL = openai/gpt-oss-120b` (explicitly priced, developer plan).

#### R5. Usage tracking
```bash
# after running R1–R4 at least twice
curl -s <BASE>/api/ai/usage -H 'authorization: Bearer <TOKEN>'
```
**PASS when:** `"requests"` is **greater than 0** and `"by_provider"` contains
`gemini` (and `groq` if R4 ran).

```json
{"ok":true,"date":"2026-11-07","scope":"worker_isolate","durable":false,
 "requests":5,"failures":0,"fallbacks":1,
 "input_tokens":61,"output_tokens":48,"avg_latency_ms":812,
 "by_provider":{"gemini":{"requests":4,"failures":0,"input_tokens":50,"output_tokens":40},
                "groq":{"requests":1,"failures":0,"input_tokens":11,"output_tokens":8}},
 "note":"Counters accumulate across requests handled by THIS Worker isolate only. ..."}
```

**Known limitation, stated in the payload itself:** `"durable": false`. These
counters live in one isolate, reset when it recycles, and are **not** shared
across isolates or locations. A `0` right after a deploy, or after a long idle
period, is expected behaviour — not a bug. They are an indicator, **not a
billing statement**. Durable accounting requires D1 (Stage 7).

---

## 6. Results recorded in this environment

All of the following were executed against `39445e5` using `wrangler dev`
(real workerd) with **fake** provider keys. They prove the plumbing; they prove
nothing about Google's or Groq's actual API.

| # | Test | HTTP | Sanitized response |
|---|---|---|---|
| 1 | `GET /api/health` | **200** | `auth.state="enforced"`, `ai_primary.configured=true`, `ai_fallback.configured=true` |
| 2 | generate, no token | **401** | `{"ok":false,"error":"Authentication required","code":"unauthorized"}` |
| 3 | generate, wrong token | **401** | identical to #2 (no oracle) |
| 4 | generate, valid token, fake keys | **503** | `ai_all_providers_failed`, `attempts:[gemini:network_error, groq:network_error]` |
| 5 | classify, fake keys | **503** | same shape as #4 |
| 6 | summarize, fake keys | **503** | same shape as #4 |
| 7 | `GET /api/ai/usage` | **200** | `requests:3, failures:3, fallbacks:3, scope:"worker_isolate", durable:false` |
| 8 | `GET /api/ai/providers` | **200** | gemini `thinking_levels:["low","medium","high"]`; groq `vision:false` |
| 9 | preflight allowed origin | **204** | `Access-Control-Allow-Origin: http://localhost:8787`, `Vary: origin` |
| 10 | preflight denied origin | **403** | no `Access-Control-Allow-*` header |
| 11 | empty `messages` | **400** | `{"code":"ai_bad_request","error":"messages must be a non-empty array"}` |
| 12 | `thinkingLevel:"turbo"` | **400** | `thinkingLevel must be one of: minimal, low, medium, high` |
| 13 | vision without image | **400** | `vision requires at least one image part` |
| 14 | unknown route | **404** | `{"code":"not_found"}` |
| 15 | `GET` on POST route | **405** | `{"code":"method_not_allowed"}` |
| 16 | body > 750 kB | **413** | `Request body too large (max 750000 bytes)` |
| 17 | stream, fake keys | **200** SSE | `event: error  data: {"code":"ai_all_providers_failed"}` (terminal event, no crash) |
| 18 | production, **no token** | **503** | `{"code":"auth_not_configured","error":"...AI endpoints are disabled..."}` |
| 19 | same, health | **200** | `auth.state="disabled"`, `fail_closed=true` |
| 20 | rate limit (limit=3) | **503 ×3 then 429 ×2** | `{"code":"rate_limited","details":{"retry_after":60}}` |
| 21 | rate limit, shared bucket | **429** on `/api/ai/providers` | one bucket per client, not per endpoint |
| 22 | secret-leak scan over all bodies | — | **PASS** — no key or token appeared |

**Not recorded because impossible here:** any `200` from a real Gemini or Groq
call. Rows 4–7 show `network_error` precisely because outbound TLS is blocked.

---

## 7. Mock vs real — the distinction that matters

| | Mock tests | This acceptance procedure |
|---|---|---|
| Gemini/Groq contacted | ❌ fake `fetch` | ✅ **real API** (Tier 2) |
| Proves request shape | ✅ against docs | ✅ against the real service |
| Proves auth/key validity | ❌ | ✅ |
| Proves failover | ✅ in code | ✅ only via R4 |
| Proves cost/token reporting | ❌ (fixed numbers) | ✅ real `usageMetadata` |
| Can run offline | ✅ | ❌ |

The 123 automated tests are **mocks**. They cannot detect a provider renaming a
field tomorrow. Tier 2 is the only test that settles it.

---

## 8. Sign-off checklist

Copy this into your notes and fill it in.

```
JERVIS V5 — Stage 6 staging acceptance

Worker URL      : ______________________________
Date            : ______________________________
Token stored    : [ ] yes, in a notes app
Secrets set     : [ ] GEMINI_API_KEY  [ ] GROQ_API_KEY  [ ] JERVIS_API_TOKEN

Tier 1 (no keys)
  T1 health  auth.state=enforced          [ ] pass  HTTP ___
  T2 no token                              [ ] pass  HTTP 401
  T3 wrong token                           [ ] pass  HTTP 401
  T4 providers (groq vision=false)         [ ] pass  HTTP ___
  T5 validation 400/405/404/413            [ ] pass
  T6 CORS 204 allowed / 403 denied         [ ] pass
  T7 no secrets in any body                [ ] pass

Tier 2 (real API — costs a few tokens)
  R1 generate  provider=gemini             [ ] pass  HTTP ___  model=___________
  R2 classify  valid JSON, no 400          [ ] pass  HTTP ___
  R3 summarize faithful                   [ ] pass  HTTP ___
  R4 groq fallback  failover=true          [ ] pass  HTTP ___  provider=________
  R5 usage  requests>0                     [ ] pass  requests=___

Failures observed: ______________________________
```

**STOP CONDITION:** if T1–T7 pass but R1–R5 have not been run, Stage 6 is
**plumbing-verified only**. Do not merge on Tier 1 alone.

---

## 9. Rollback

If anything looks wrong:

1. **Disable the endpoints immediately** — delete the `JERVIS_API_TOKEN` secret.
   In production this is fail-closed: every `/api/ai/*` returns 503 while
   `/api/health` stays up. Nothing else breaks.
2. Restore a previous Worker version: Dashboard → Worker → **Deployments** →
   pick the prior version → **Rollback**.
3. `main` is untouched at `cc63647`; merging was never performed.

---

## 10. What remains after Stage 6

| Item | Status |
|---|---|
| Real Gemini call | ⏳ awaiting §5 R1 |
| Real Groq call | ⏳ awaiting §5 R4 |
| Staging deployment | ⏳ not performed |
| Rate limiting | ⚠️ per-isolate, not distributed (Stage 7) |
| Usage accounting | ⚠️ per-isolate, non-durable; D1 in Stage 7 |
| Prompt-injection defence | ⚠️ none yet (Stage 8, when untrusted web content arrives) |
| CI pipeline | ⚠️ tests run locally only |

---

## 11. Explicit statement

- **No staging deployment has been performed.**
- **No production deployment has been performed.**
- **PR #2 has not been merged.**
- **No API key was requested, printed, stored, or committed.**
- **Stage 7 has not been started.**
- **No real Gemini or Groq request has succeeded, and none is claimed.**

Awaiting your approval before any deployment, merge, or Stage 7 work.
