# JERVIS V5

Independent AI agent backend on Cloudflare Workers.

**Current stage:** Stage 6 — AI provider integration layer (Gemini primary,
Groq fallback). Memory, research, tools and planning are **not built yet**.

## Status — verified, not assumed

| Check | Result |
|---|---|
| Unit tests (`npm test`) | ✅ 123/123 pass |
| Build (`wrangler deploy --dry-run`) | ✅ 68.93 KiB bundle (16.90 KiB gzip) |
| Live runtime (`wrangler dev` + curl) | ✅ auth, fail-closed, CORS, usage, 400/401/403/503 verified |
| Independent audit | ✅ 8 defects found, fixed, regression-tested (`docs/STAGE-6-AUDIT.md`) |
| Patch verification | ✅ 4 further defects found & fixed (`docs/STAGE-6-PATCH-VERIFICATION.md`) |
| **Real provider call with a live key** | ❌ **never succeeded — all tests use mocks** |
| Deployed to Cloudflare | ❌ not yet |

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | Landing payload — confirms the Worker is alive |
| `GET` | `/api/health` | Health JSON: version, uptime, capabilities, auth status |
| `POST` | `/api/ai/generate` | Completion (Gemini → Groq failover) |
| `POST` | `/api/ai/stream` | SSE stream: `meta` → `delta`* → `done` |
| `POST` | `/api/ai/vision` | Image + text completion (Gemini only) |
| `POST` | `/api/ai/classify` | Strict JSON classification, temperature 0 |
| `POST` | `/api/ai/summarize` | Faithful summarization |
| `GET` | `/api/ai/providers` | Secret-free provider/capability snapshot |
| `GET` | `/api/ai/usage` | Per-isolate usage counters |

### Quick example

```bash
curl -X POST https://<worker>/api/ai/generate \
  -H "authorization: Bearer $JERVIS_API_TOKEN" \
  -H "content-type: application/json" \
  -d '{"messages":[{"role":"user","content":"ဟယ်လို JERVIS"}],"system":"Reply in Burmese."}'
```

```json
{ "ok": true, "text": "...", "provider": "gemini",
  "model": "gemini-3.8-flash", "failover": false }
```

`/api/health` reports secrets as **booleans only** (`configured: true/false`).
It never returns an API key.

## Layout

```
src/
  index.js              Worker entry point + top-level error boundary
  http/response.js      JSON response helpers (ok / fail / notFound)
  http/router.js        explicit method+path router
  http/body.js          JSON body reading + size limits
  http/auth.js          bearer auth, constant-time compare, rate limiter
  config/app.js         non-secret config + capability flags
  routes/system.js      GET / and GET /api/health
  routes/ai.js          /api/ai/* endpoints
  ai/contract.js        normalized request shape + validation
  ai/errors.js          AiError taxonomy (code → status/retry/failover)
  ai/http.js            timeouts, retries, Retry-After, SSE parsing
  ai/router.js          capability-aware failover
  ai/usage.js           token/request accounting
  ai/index.js           env → provider wiring
  ai/providers/         gemini.js, groq.js
tests/                  node:test suites (85 tests, no network)
docs/AUDIT.md           stage-5 audit report
docs/STAGE-6-AI-PROVIDERS.md  stage-6 report (bugs found, security review)
wrangler.jsonc          Worker configuration
```

## Local development

```bash
npm install
npm test          # run tests (offline, no network)
npm run dev       # local server on http://localhost:8787
npm run check     # syntax check all source
npm run deploy:dry  # verify the bundle builds
npm run verify    # check + test + dry-run build, in one command
```

## Secrets

Secrets are **never** committed. `.gitignore` blocks `.dev.vars` and `.env*`.

**Local:** copy `.dev.vars.example` to `.dev.vars` and fill in values.

**Production:** use Cloudflare secrets, not files:

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put JERVIS_API_TOKEN   # guards /api/ai/* — set this!
npx wrangler secret put TAVILY_API_KEY
```

Or on a phone: Cloudflare Dashboard → Workers & Pages → `jervis-v5` →
Settings → Variables and Secrets → add each as type **Secret**.

> 🔒 **`JERVIS_API_TOKEN` is required in production.** If it is missing, every
> `/api/ai/*` request is refused with `503 auth_not_configured` (fail-closed) —
> a missing secret never opens the wallet. In non-production the endpoints stay
> open for first-run setup, and `/api/health` reports `auth.state: "open"`.

### CORS

Browser access is an **allowlist**, never `*` (these endpoints spend credits).
Set `ALLOWED_ORIGINS` (comma-separated) in `wrangler.jsonc` / Dashboard:

```
"ALLOWED_ORIGINS": "https://your-frontend.pages.dev"
```

Default is `http://localhost:8787,http://127.0.0.1:8787` for local dev. An
unlisted origin gets `403` on preflight, so a misconfiguration is obvious.

## Not yet implemented

D1 database, KV cache, R2 storage bindings; Tavily web search; memory; tool
execution; planning loop; vision/voice beyond image input; Cloudflare Pages
frontend.

**Known limitations of the AI layer** (details in `docs/STAGE-6-AI-PROVIDERS.md`):
- Rate limiting and usage counters are per Worker isolate, not durable.
- Groq cannot serve vision requests (no vision model in its production tier),
  so image requests require Gemini.
- **No provider call has been verified with a real key yet. All provider tests
  use mocks.**
- Rate limiting is **per Worker isolate**, not distributed (30/min *per isolate*).
- `/api/ai/usage` accumulates within one isolate but is **not durable** and is
  not shared across isolates or locations. It is not a cost control until it is
  D1-backed (Stage 7). The payload states this in its `durable`/`note` fields.
- Gemini thinking levels are resolved per model: `minimal` is rejected by
  `gemini-3.8-flash`, so it is downgraded automatically.

See `docs/AUDIT.md` for the stage-5 audit and `docs/STAGE-6-AI-PROVIDERS.md`
for the stage-6 report.

## Roadmap

| Stage | Scope | Status |
|---|---|---|
| 5 | Backend foundation | ✅ merged |
| 6 | AI provider layer (Gemini + Groq) | ✅ implemented, audited, 108 tests — awaiting one live provider call |
| 7 | D1 + KV persistent memory | ⏳ next |
| 8 | Web research (Tavily) | ⏳ |
| 9 | Autonomous agent engine | ⏳ |
| 10 | Vision and voice | ⏳ |
| 11–17 | Hardening, frontend, projects, perf, E2E, deploy, Android | ⏳ |
