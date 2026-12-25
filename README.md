# JERVIS V5

Independent AI agent backend on Cloudflare Workers.

**Current stage:** Stage 9 — THE BUILDER (JERVIS writes code by itself,
mechanically checks it, stores it as versions, and improves its own work
nightly) plus the memory-claim honesty guard ("မှတ်ထားပေးပါပြီ" may only be
said when something was really saved — see `docs/BUILDER.md`). Below it: Stage
8.5 teach loop, Stage 8.4 the brain, Stage 8 bilingual output + style + study.
Memory (D1), web research, durable rate limiting and a daily budget cap are
built behind the passphrase. The builder deliberately does NOT run code,
deploy, or change JERVIS's own source.

## Status — verified, not assumed

| Check | Result |
|---|---|
| Unit tests (`npm test`) | ✅ 474/474 pass (30 of them: builder + honesty guard) |
| Build (`wrangler deploy --dry-run`) | ✅ 355.21 KiB bundle (88.07 KiB gzip) |
| Live runtime (`wrangler dev` + curl) | ✅ auth 401/200, D1 round-trip with Burmese, DO limiter 429 after 30, cron triggered, page script parses |
| Live chat on the deployed Worker | ✅ owner-confirmed working (2026-11-25); the exact hostname is deliberately not guessed here |
| Independent audit | ✅ 8 defects found, fixed, regression-tested (`docs/STAGE-6-AUDIT.md`) |
| Patch verification | ✅ 4 further defects found & fixed (`docs/STAGE-6-PATCH-VERIFICATION.md`) |
| Final audit of PR #2 | ⚠️ REQUEST CHANGES — 4 findings, remediated (`docs/PR-2-INDEPENDENT-FINAL-AUDIT.md`, `docs/PR-2-AUDIT-REMEDIATION.md`) |
| **Real provider call with a keyed API** | ❌ **never succeeded — keyed providers are mock-tested only** (Workers AI is live-confirmed) |
| Deployed to Cloudflare | ✅ yes (Workers Builds); URL not recorded in this repo on purpose — see PROBE-URL.txt |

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
| `GET` | `/api/ai/usage` | Provider usage counters |
| `POST` | `/api/chat` | Streaming chat: memory, facts, research, style |
| `GET/POST/DELETE` | `/api/facts` | Durable owner facts (visible, editable, deletable) |
| `GET/POST` | `/api/style` | Corrections and preferences — how JERVIS writes |
| `DELETE` | `/api/style` | Forget one rule, one kind, or everything |
| `GET/DELETE` | `/api/study` | Notes from the scheduled study and teach sessions |
| `GET/POST/DELETE` | `/api/brain` | Memory that needs no database (Durable Object) |
| `POST` | `/api/brain/reset` | Forget lessons, keep facts |
| `GET` | `/api/selfcheck` | Mechanical checks over the real prompt, rules, notes and config |
| `POST` | `/api/selfcheck` | Apply the removals that are provably safe; nothing is added |
| `GET` | `/api/builder` | The code JERVIS built by itself — versions, checks, status |
| `POST` | `/api/builder` | Build code from the owner's own words (phrase required) |
| `POST` | `/api/builder/improve` | Improve one stored version into the next (phrase required) |
| `DELETE` | `/api/builder` | Forget one version, one path, or everything (phrase required) |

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
tests/                  node:test suites (offline, no network)
.vscode/                VS Code workspace: settings, tasks, launch, recommended extensions
.editorconfig           indentation/line-ending rules for every editor
docs/README.md          documentation map: current guides vs historical reports
docs/AUDIT.md           stage-5 audit report
docs/PROBE-SETUP.md     how the agent sees production (GitHub Actions probe)
.github/workflows/probe.yml   runs on push, writes probe/latest.md to probe-report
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

In VS Code, the same commands are one click: Terminal → Run Task →
`check: syntax`, `test: all`, `test: voice settings`, `rehearse: local companion`,
`deploy: dry run` (`.vscode/tasks.json`). Opening the folder in a dev container
(`.devcontainer/`) or with JetBrains (`.idea/codeStyles/`, `.run/`) works the
same way, and GitHub Actions re-runs the gate on every pull request
(`.github/workflows/verify.yml`). See `docs/IDE-SETUP.md`.

⚠️ **Local calls need authentication too.** A fresh `.dev.vars` has no
`JERVIS_API_TOKEN`, and the AI endpoints are **fail-closed** by default — they
return `503 auth_not_configured`. To open them on your own machine, set both:

```
ENVIRONMENT=development
AUTH_FAIL_CLOSED=false
```

`ENVIRONMENT=development` alone is **not** enough.

## Secrets

Secrets are **never** committed. `.gitignore` blocks `.dev.vars`, `.dev.vars.*`
(per-environment, e.g. `.dev.vars.staging`), and `.env*`.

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

> 🔒 **Authentication is fail-closed by default, in every environment.**
> If `JERVIS_API_TOKEN` is missing, every `/api/ai/*` request is refused with
> `503 auth_not_configured`. A missing secret never opens the wallet.

**The policy, exactly** (implemented in `src/http/auth.js`):

| `ENVIRONMENT` | `AUTH_FAIL_CLOSED` | Result | `auth.state` |
|---|---|---|---|
| `production` | any value — **ignored** | **fail closed** | `disabled` |
| `staging` | any value — **ignored** | **fail closed** | `disabled` |
| *unset* | any value | **fail closed** | `disabled` |
| any other value (e.g. `preview`) | any value | **fail closed** | `disabled` |
| `development` / `local` | unset, `true`, or anything else | **fail closed** | `disabled` |
| `development` / `local` | **`false`** (explicit) | open — documented local-only exception | `open` |
| any | token is set and verified | token required | `enforced` |

- **Production and staging can never disable fail-closed.** The protected-
  environment floor is evaluated *before* the flag, so no variable, typo, or
  future edit can open them. `AUTH_FAIL_CLOSED` only ever affects
  `development`/`local`.
- **An unset variable never disables authentication.** Only the literal string
  `false` opts out, and only in a local environment.
- `/api/health` reports `auth.state`, `auth.environment`, and
  `auth.policy_source` so the posture is auditable from a browser.

**Required staging secrets** (each environment has its OWN secret store —
secrets are never inherited):

```bash
npx wrangler secret put GEMINI_API_KEY      --env staging
npx wrangler secret put GROQ_API_KEY        --env staging
npx wrangler secret put JERVIS_API_TOKEN    --env staging
```

Use **different values** from production, and never omit `--env staging`:
without it the command writes to the **production** Worker.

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
| 7 | D1 memory, research, durable shield + daily budget | ✅ implemented, 354 tests |
| 8 | Bilingual output, self-taught style, scheduled study | ✅ implemented, 386 tests — awaiting one live provider call |
| 8.5 | Teach loop — daily lessons from the no-signup teacher AIs (Workers AI, opt-in LLM7) | ✅ implemented, 12 tests |
| 9 | The Builder — self-coding, mechanical checks, versioned storage, nightly self-improvement, memory-claim honesty guard | ✅ implemented, 30 tests (`docs/BUILDER.md`) — code is never run, never deployed, source never self-edited (deliberate) |
| 9.5 | Standard chat polish, agent mode (bounded tools), Brain Showroom, chat-everywhere embed | ✅ merged (PR #13), 492 tests at merge |
| 10 | Voice (Web Speech, on-device), reminders (`remind` tool → one-time chat delivery), lesson numbering, self-check surfaces | ✅ this stage, 504 tests |
| 11–17 | Hardening, frontend, projects, perf, E2E, deploy, Android | ⏳ |
