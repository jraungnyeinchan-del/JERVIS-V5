# JERVIS V5 — Full Project Handover (for an external AI assistant)

> Prepared 2026-11-30 for the owner (Ung Nyein Chan, Yangon). This document is
> the complete working context of the JERVIS project so ANY AI assistant
> (e.g. ChatGPT) can pick up the work. Give this file to the assistant together
> with the specific task you want done first.

---

## 1. What JERVIS is

JERVIS V5 is the owner's **personal AI assistant** — a single-page web app +
API that lives on Cloudflare Workers at:

- **Production:** `https://jervis-v5new.jr-aungnyeinchan.workers.dev`
- **Repo:** `github.com/jraungnyeinchan-del/JERVIS-V5` (private, `main` = deploy)
- **Product language:** Burmese (messages to the user are in simple Burmese;
  code comments/docs are English)

The goal ("မင်းလို ဖြစ်လာအောင်") is a professional, modern, mobile-friendly AI
that genuinely works: chat, web search, memory (brain + facts), study notes,
reminders, a builder/artifact tool, and an **agent mode** with a persistent
execution layer (tasks + event log + approval + cancellation).

## 2. Stack — and what is deliberately NOT used

| Layer | Technology |
|---|---|
| Runtime | ONE Cloudflare Worker (`jervis-v5new`, wrangler.jsonc) |
| Database | Cloudflare **D1** binding `jervis-memory` (the only source of truth) |
| State | **Durable Objects** (rate-shield; brain scope "durable") |
| AI providers | Workers AI (keyless `@cf/meta/lama-3.3-70b-instruct-fp8-fast`, configured) → optional Gemini (`gemini-3.8-flash`) / Groq (`llama-3.3-70b-versatile`) if API keys are added → `llm7` opt-in last |
| Web search | Tavily (key-gated; unconfigured = tool reports "search_unavailable" plainly) |
| Tests | Node built-in test runner, no real network, per-file fake D1 |

**Do NOT add** KV, R2, Pages, new AI providers, or framework rewrites unless the
owner explicitly asks. `docs/` holds blueprints and stage reports — read the
relevant one before touching a subsystem.

## 3. Repo map

```
src/
  index.js            route registration (router.get/post("/api/..."), no path params)
  http/               router, cors, response ok/fail envelope, body, auth (no-secrets), sse
  config/             app, owner (phraseMatches always true = open policy), language
  ai/                 provider chain, failover (429/timeout/network/5xx), contract,
                      errors (redactSecrets), usage, verify, honesty
  ai/providers/       gemini, groq, workers-ai, llm7
  routes/             system, ai, chat, agent, brain, facts, style, reminders,
                      owner, builder, showroom
  tools/              web-search, knowledge, fetch-page (SSRF-guarded), research,
                      study, teach, builder, agent (tool loop)
  storage/            d1-memory, memory-context, owner-facts, style, reminders,
                      artifacts, agent-tasks (persistent execution layer)
  lab/                /lab: Main password, self-written skills, research (docs/LAB.md)
  brain/              brain.js (durable scope)
  security/           shield.js (Durable Object rate limit: 30/min, 1000/day)
  self-check.js       error sieve (per-isolate)
  ui/embed.js         the frameable chat widget at /embed (root page deleted 2026-12-27; `/` redirects to /companion)
tests/                40 test files, 584 tests
docs/                 this handover + blueprints + stage reports
wrangler.jsonc        worker name + D1 + DO bindings
```

## 4. How to verify any change (run these, report exact numbers)

```bash
npm install          # required once per fresh checkout BEFORE anything else
npm run check        # 51x node --check, must exit 0
npm test             # 584 tests, must be 584/584
npm run deploy:dry   # wrangler dry-run bundle size (report Total Upload / gzip)
```

Known-good baseline (2026-11-30): **584/584 tests pass · check 51× exit 0 ·
dry-run ≈ 478.44 KiB / gzip ≈ 117.43 KiB**.

- Tests use fake D1 objects defined per test file (`tests/helpers.js` has
  callWorker/fakeFetch/provider stubs). **Never use the real network in tests.**
- Test fakes have no `.first()` — storage code must use `.all()` + `results[0]`.
- `deploy:dry` needs `npm ci`/`npm install` first (`wrangler` is a devDependency).

## 5. How deployment works

- Cloudflare dashboard Git-integration: **push/merge to `main` → auto-deploy**.
  The owner does deployments; do not deploy to production on request without
  the owner saying so.
- Live build identity: `GET /api/health` → `build.ui_hash` (FNV-1a 8-hex of
  the manifest+icon+redirect target in `src/routes/system.js`). To verify a change went live, compute the same hash and
  compare. Route changes are visible in `/api/health` → `routes[]`.
- An external probe checks every push (probe reports on branch `probe-report`).

## 6. Security invariants — never break these

1. **NO SECRETS POLICY** (owner directive): zero-setup, no token/unlock phrase
   gates. `auth.state = "open"` (`policy_source: no_secrets_policy`) is the
   OWNER'S decision — record it, don't change it. A wrong bearer is still
   refused (401) if one is sent. Never request or echo API tokens.
2. **No hallucinations** (owner directive): check before answering; when unsure
   say "unknown"; never fabricate URLs, screenshots, test results. Verify with
   official docs before citing. Screenshot truth = URL bar + code grep only.
3. **SSRF protection** in `src/tools/fetch-page.js` (allow-list/validate URLs).
   **Prompt-injection**: fetched web text is labelled UNTRUSTED in prompts.
4. **Redaction**: `redactForClient` (src/routes/ai.js) is THE chokepoint — used
   for client responses, event-log details, and task `goal`/`pending_action`
   storage. Secrets from env (GEMINI/GROQ/TAVILY/JERVIS keys) never persist.
5. **Tool allow-list**: agent tools are exactly 6 (search, fetch, remember, note,
   ask, stop). `MAX_AGENT_STEPS = 3`, `MAX_ACTION_INPUT_CHARS = 300`.
6. **Rate limiting**: per-client (30/min default) via `getLimiter`/`clientKey`
   on agent + AI routes; Durable Object shield caps 1000/day.
7. Destructive actions keep a **2× confirm** in the UI.

## 7. The agent persistent execution layer (shipped 2026-11-29, PR #28)

`src/storage/agent-tasks.js` + task routes in `src/routes/agent.js`:

- State machine: `queued → running → (waiting_approval → running) → completed |
  failed | cancelled`. Terminal states are immutable (guarded SQL updates).
- Event log `agent_task_events` (append-only, redacted before insert).
- Endpoints (query-string ids — the router has NO path params):
  - `POST /api/agent/tasks` `{messages, requires_approval?, start?}`
  - `GET  /api/agent/tasks?id=N` (task+events, or list)
  - `GET  /api/agent/task-events?id=N`
  - `POST /api/agent/tasks/{start,approve,reject,cancel}` body `{id}`
  - `POST /api/agent` (legacy one-shot turn, still backward compatible)
- Approval: `requires_approval:true` tasks pause before write tools
  (remember/note/remind); the action is stored in `pending_action`, never run
  before `approve`; `reject` = terminal `failed (approval_rejected)`.
- Cancellation is STORED state observed at safe loop boundaries — a client
  disconnect is never a cancel. Error codes: `bad_request` 400, `not_found` 404,
  `bad_state` 409, `rate_limited` 429, `no_database` 503.
- **Fail-closed gates (2026-11-30)**: if a state read fails at a gate, the tool
  action is refused and the task fails as `state_unreadable` — never reported
  completed or cancelled. A failed (tool, input) is never re-run in the same
  turn: identical repeats return `skipped: this exact action already failed
  earlier in this turn`.
- The system prompt (`src/config/owner.js` `WORKFLOW_INSTRUCTIONS`) states the
  working order (understand → plan → act → verify → report), the coding-answer
  shape (requirement → complete code → validation), and the retrieval
  discipline (cite, separate fact from inference, flag conflicts).
- Tests: `tests/agent-tasks.test.js` (TASK-0..20).

## 8. Current work queue (owner's active requests, 2026-11-30)

1. **Design = BLACK & WHITE ONLY.** Strip color from the UI (black / white /
   grays only), modern, clean, mobile-friendly. (`src/ui/page.js`, theme key
   `jervis.theme`.) — DONE 2026-11-30: monochrome tokens, solid loud buttons.
2. **Buttons must be bold and solid** ("ပျက်ပျက်သားသား") — strong black buttons,
   clear pressed states, impossible to miss. — DONE 2026-11-30.
3. **Make the AI genuinely work** — chat answers, memory, reminders, search,
   agent mode must all work end-to-end; test each one live and fix what is
   broken. Report honestly what works and what does not.

Then (roadmap): deeper modern design pass → brain/tools/personality growth.

## 9. Working rules the owner insists on

- **"ဖြစ်သလို မလုပ်ပါနဲ့ သေချာ လုပ်ပါ"** — no rushed/sloppy work; verify each fix
  mechanically (run tests, hit the endpoint, read the output).
- **Report honestly**: broken vs working; never invent test results; distinguish
  executed vs reasoned; challenge wrong assumptions. Use labels CONFIRMED /
  POSSIBLE / UNSUPPORTED / UNKNOWN / REQUIRES OWNER ACTION.
- The agent does everything end-to-end; only unavoidable owner actions
  (Cloudflare dashboard clicks, account-only operations) are handed back.
- Focused changes: do not redesign unrelated systems in the same change.
- Keep the current PR/branch discipline: one focused branch per task.
- Burmese product messages; simple wording (ရိုးရိုးရှင်းရှင်း).

## 10. Practical workflow if an external AI (e.g. ChatGPT) writes the code

ChatGPT cannot push to this GitHub repo or deploy to Cloudflare by itself.
The loop that works:

1. Give ChatGPT this file + the task (e.g. "black & white design, solid
   buttons").
2. ChatGPT returns **complete file contents** (or precise diffs) — never
   fragments that need guessing.
3. Someone applies them to the repo (the owner pastes them to the coding agent
   here, or edits on github.com) → `npm test` etc. must pass → merge → auto-deploy.
4. Live-check the result on the production URL before calling it done.

Division of labour that has worked: ChatGPT = independent auditor/reviewer
(produces findings lists), the coding agent = implementation + tests + deploy
verification. Either role can be swapped; what matters is the checks in §4
always run and the rules in §6/§9 are never skipped.

## 11. Key facts (verified 2026-11-30)

- Production worker name: `jervis-v5new` (wrangler.jsonc).
- `/api/health` last verified: healthy, `auth.state: open`,
  `memory.brain: durable`, `database: bound`, workers-ai configured,
  gemini/groq/tavily NOT configured (keys absent — tools degrade honestly).
- Test suite: **586/586** (40 files). Check: 51 modules. Dry-run: 478.44 KiB /
  gzip 117.43 KiB (pre-monochrome; re-measured each deploy).
- Shipped PRs: #7–#27 (infra, AI chain, memory, builder, no-secrets, etc.),
  #28 (persistent agent execution layer). `main` is deployable at all times.
- The UI chat composer: ＋ / textarea / 🎤 / 🤖 (agent mode) / ပို့ (send) /
  ရပ် (stop); 🩺 opens the self-check panel (sieve + build hash).

---

*If anything in this document conflicts with the code, the CODE is right and
this document is stale — say so and update it.*
