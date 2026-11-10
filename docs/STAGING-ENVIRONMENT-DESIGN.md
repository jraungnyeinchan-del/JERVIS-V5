# JERVIS V5 — Staging Environment Design

**Document date:** 2026-11-07
**Code under design:** commit `719210d` (PR #2 head), branch `arena/16acde89-jervis-v5`
**Status:** DESIGN ONLY. **Nothing deployed. No source changed. PR #2 not merged.
`main` remains `cc63647`. Stage 7 not started.**

Verified against **Wrangler 4.158.0** (installed) and Cloudflare's official docs:
*Environments*, *Rollbacks*, *Workers commands*. Every behavioural claim marked
"verified" was reproduced by running the CLI in a throwaway directory outside this
repository; no test artefact was left behind.

---

## 0. 🔴 The design blocker you must decide first

Two of your requirements are in **direct conflict**, and it is not a style
disagreement — I reproduced it.

| Requirement | Text | Consequence |
|---|---|---|
| #3 | `ENVIRONMENT=staging` explicitly | `isProduction()` returns **false** |
| #6 | Fail-closed whenever secrets are missing | Fail-closed triggers **only** when `isProduction()` is **true** |

Source (`src/http/auth.js`):

```js
export function isProduction(env = {}) {
  return String(env.ENVIRONMENT || "").toLowerCase() === "production";
}

export function requireAuth(request, env = {}) {
  const expected = env.JERVIS_API_TOKEN;
  if (!expected) {
    if (isProduction(env)) {                       // ← only production fails closed
      return fail("...AI endpoints are disabled...", { status: 503, code: "auth_not_configured" });
    }
    return null;                                   // ← staging falls through = OPEN
  }
  ...
}
```

### Reproduced, not theorised

Ran the Worker with `ENVIRONMENT=staging` and **no** `JERVIS_API_TOKEN`:

```
health: auth = {"required": false, "fail_closed": false, "state": "open",
                "note": "AI endpoints are OPEN because this is a non-production environment..."}

POST /api/ai/generate  (no Authorization header)
HTTP 502
{"ok":false,"error":"gemini gemini-3.8-flash could not be reached","code":"ai_network_error"}
```

**An unauthenticated request reached the AI provider.** The 502 is only because
this sandbox has no outbound network — with a valid key and real network it would
have returned a real answer **and charged you for it**.

### Therefore

As written today, **you cannot have both #3 and #6 without a one-line source
change.** I have not made it (you said do not modify source yet). Three options:

| Option | What it means | Source change | Verdict |
|---|---|---|---|
| **A. Accept fail-OPEN in staging** | `ENVIRONMENT=staging`; auth is open if the token is absent | none | ❌ Rejected — staging is a public URL; this is exactly the wallet risk we removed |
| **B. Require the token in staging as a process control** | Same open fallback, but you pledge to always set `JERVIS_API_TOKEN` first | none | ⚠️ Works, but protection is a human habit, not a guarantee. One forgotten secret = open endpoint |
| **C. Make fail-closed configurable** (recommended) | Add `AUTH_FAIL_CLOSED` (default `true`). Fail closed unless explicitly `"false"`. Then staging gets `ENVIRONMENT=staging` **and** fail-closed | ~3 lines in `auth.js` + 2 tests | ✅ Recommended |

**My recommendation: Option C.** It satisfies both requirements literally, keeps
production behaviour unchanged (default `true`), and removes the dependency on
human memory. It is a genuine source change, so it needs your approval, and it
would be delivered as a separate reviewable PR-style commit — **not** bundled
into this design.

> **Until you choose, the design below assumes Option C.** Every other section is
> valid under any option; only §7 (fail-closed) changes.

---

## 1. Verified Wrangler facts this design depends on

Checked by running the installed CLI and reading the official docs. Nothing here
is from memory.

| Fact | Evidence |
|---|---|
| An environment creates a **separate Worker** named `<name>-<env>` | Docs (*Environments*): "Cloudflare effectively creates a new Worker with the name `<top-level-name>-<environment-name>`". `env.staging` → **`jervis-v5-staging`** |
| `vars` are **not inherited** by environments | Wrangler printed the warning itself (see §2) and the docs list bindings/env vars as *non-inheritable* |
| `secrets` are **not inherited** either | Docs: "secrets are non-inheritable and must be defined per environment" |
| `--env staging` selects the environment | `wrangler deploy --env staging`; also `CLOUDFLARE_ENV=staging` |
| Secrets per environment: `wrangler secret put KEY --env staging` | Docs (*Secrets for production*) |
| Local per-env secrets: `.dev.vars.<environment-name>` | Docs; **verified**: `wrangler dev --env staging` printed `Using secrets defined in .dev.vars.staging`, and `health.environment` returned `staging` |
| `wrangler secret put` has **no `--var`**; it has `--name` and `-e/--env` | `wrangler secret put --help` on 4.158.0 |
| A `name` inside `env.<env>` is accepted **silently**, with no validation | Verified: setting `"name": "totally-different-name"` produced no warning or error, so an explicit name is **not** a safety mechanism — the derived `<name>-<env>` is what you must rely on |
| Rollback: `wrangler rollback`, or Dashboard → Worker → **Deployments** → ⋯ → **Rollback** | Docs (*Rollbacks*). Limit: last **100** versions |

---

## 2. The non-inheritance trap (this is the real deployment hazard)

If you naively add `env.staging` with only `ENVIRONMENT`, **Wrangler will deploy a
staging Worker with almost no configuration** and warn after the fact. Captured
from the installed CLI:

```
▲ [WARNING] Processing wrangler.jsonc configuration:
    - "env.staging" environment configuration
      - The following vars exist at the top level, but not on "env.staging.vars".
        This is probably not what you want, since "vars" configuration is not
        inherited by environments.
        Please add these vars to "env.staging.vars":
        - APP_VERSION
        - GEMINI_MODEL
        - GROQ_MODEL
        - AI_TIMEOUT_MS
        - AI_RETRIES
        - AI_RATE_LIMIT
```

**Consequence if ignored:** `GEMINI_MODEL` and `GROQ_MODEL` become `undefined`, so
the code falls back to its built-in defaults. Those defaults happen to match
today — but the day you change the model in `wrangler.jsonc`, **staging would
silently keep using a different model than production**, and every staging test
would be measuring the wrong thing.

**Rule for this design: every var must be restated explicitly inside
`env.staging.vars`. No inheritance. No exceptions.**

---

## 3. Architecture: two fully independent Workers

```
                        ┌──────────────────────────────────────────┐
   Browser (Pages) ────▶│  jervis-v5            (PRODUCTION)       │
                        │  ENVIRONMENT=production                  │
                        │  secrets: prod Gemini / prod Groq / token│
                        │  workers.dev + custom domain             │
                        └──────────────────────────────────────────┘
                                     ✗ no shared bindings,
                                     ✗ no shared secrets,
                                     ✗ no shared vars

                        ┌──────────────────────────────────────────┐
   Your phone / reqbin ▶│  jervis-v5-staging    (STAGING)          │
                        │  ENVIRONMENT=staging                     │
                        │  secrets: staging keys / staging token   │
                        │  workers.dev only, never a custom domain │
                        └──────────────────────────────────────────┘
```

**Why these two are genuinely isolated:**

| Surface | Production | Staging |
|---|---|---|
| Worker name | `jervis-v5` | `jervis-v5-staging` |
| Deploy target | `wrangler deploy` | `wrangler deploy --env staging` |
| `ENVIRONMENT` | `production` | `staging` |
| Secrets | own secret store | **own** secret store (non-inheritable) |
| `ALLOWED_ORIGINS` | real Pages domain | localhost / test origin |
| DNS | may have custom domain | `.workers.dev` only — never add a route or custom domain |
| Rate-limit bucket | separate isolate | separate isolate |

`wrangler deploy` (no flag) targets `jervis-v5`. `wrangler deploy --env staging`
targets `jervis-v5-staging`. **They are different Workers in the same account;
neither command can overwrite the other.**

> ⚠️ The one true footgun: running **`wrangler secret put KEY`** without
> `--env staging` writes a secret to **production**. Every staging command in
> this document therefore carries `--env staging` explicitly, and §8 includes a
> pre-flight check.

---

## 4. Exact configuration changes required

**Not applied.** For your approval. One file: `wrangler.jsonc`.

### Current top-level (unchanged)

```jsonc
{
  "name": "jervis-v5",
  "main": "src/index.js",
  "compatibility_date": "2026-11-01",
  "observability": { "enabled": true },
  "vars": {
    "APP_NAME": "JERVIS V5",
    "APP_VERSION": "5.0.0",
    "ENVIRONMENT": "production",
    "GEMINI_MODEL": "gemini-3.8-flash",
    "GROQ_MODEL": "llama-3.3-70b-versatile",
    "AI_TIMEOUT_MS": "30000",
    "AI_RETRIES": "1",
    "AI_RATE_LIMIT": "30",
    "ALLOWED_ORIGINS": "http://localhost:8787,http://127.0.0.1:8787"
  }
}
```

### Addition (new block, appended after `vars`)

```jsonc
  "env": {
    "staging": {
      // Derived Worker name is ALWAYS <top-level-name>-<env> = jervis-v5-staging.
      // Stated here for readers only; Wrangler does not validate it.
      "name": "jervis-v5-staging",

      "vars": {
        // --- every var restated: vars are NOT inherited (see §2) ---
        "APP_NAME": "JERVIS V5 (staging)",
        "APP_VERSION": "5.0.0-staging",
        "ENVIRONMENT": "staging",

        "GEMINI_MODEL": "gemini-3.8-flash",
        "GROQ_MODEL": "llama-3.3-70b-versatile",

        // Staging can be more forgiving/cheaper than production:
        "AI_TIMEOUT_MS": "15000",
        "AI_RETRIES": "0",          // surface real failures immediately
        "AI_RATE_LIMIT": "10",      // low cap so runaway loops cannot burn credit

        // Localhost only. Add your test origin if you use one.
        "ALLOWED_ORIGINS": "http://localhost:8787,http://127.0.0.1:8787",

        // Option C only. Remove this line if you choose A or B.
        "AUTH_FAIL_CLOSED": "true"
      }
    }
  }
```

**Deliberate staging differences and why:**

| Var | Prod | Staging | Reason |
|---|---|---|---|
| `AI_RETRIES` | 1 | **0** | a staging run should report the real failure, not hide it behind a retry |
| `AI_RATE_LIMIT` | 30 | **10** | a typo'd loop in testing cannot run up a large bill |
| `AI_TIMEOUT_MS` | 30000 | **15000** | fail faster while testing |
| `APP_VERSION` | 5.0.0 | **5.0.0-staging** | makes it obvious in `/api/health` which Worker answered |

### Verification command (safe, uploads nothing)

```bash
npx wrangler deploy --dry-run --env staging --outdir .wrangler-dryrun
```

Expected: `Total Upload: ~69 KiB`, the binding table lists **all nine** staging
vars, and **no** "vars exist at the top level but not on env.staging.vars"
warning. Then `rm -rf .wrangler-dryrun`.

> Verified during this design: with only three vars set, Wrangler emitted exactly
> that warning. With all vars restated, it is silent. That warning is your
> acceptance test for §4.

---

## 5. Cloudflare Dashboard setup — Android, step by step

You need two API keys' worth of secrets, plus a token, **twice** (once per Worker).
Generate separate tokens for each — never reuse the production token in staging.

### 5.1 Create the staging Worker (first deploy)

A Worker cannot receive secrets before it exists. The clean order is:

1. **No terminal available? Use Cloudflare's dashboard import.**
   Dashboard → **Workers & Pages** → **Create** → **Import a repository** →
   select `JERVIS-V5` → branch **`arena/16acde89-jervis-v5`**.
   - Worker name: type **`jervis-v5-staging`** exactly.
   - Build command: leave empty. Deploy command:
     `npx wrangler deploy --env staging`
   - Save and deploy.
   > ⚠️ The deploy command **must** include `--env staging`, otherwise the build
   > publishes to the production Worker name. Double-check this field.
   >
   > ⚠️ Also note: this dashboard flow creates a **separate Worker project** from
   > the `env.staging` in §4. Pick **one** mechanism — either Git-integrated
   > Workers (dashboard, no terminal) **or** `env.staging` (terminal). Do not run
   > both, or you will have two staging Workers and a confusing bill. See §5.5.

2. Once the Worker exists, it appears on the **Workers & Pages** list.

### 5.2 Add the three staging secrets

For **each** of the three:

1. Dashboard → **Workers & Pages** → tap **`jervis-v5-staging`**.
2. **Settings** → **Variables and Secrets**.
3. **Add** → Type = **Secret** (never "Text").
4. Name / Value:

| Name | Value | Notes |
|---|---|---|
| `GEMINI_API_KEY` | staging Gemini key | Create a **second** key in AI Studio so you can revoke staging without breaking production |
| `GROQ_API_KEY` | staging Groq key | Same reasoning |
| `JERVIS_API_TOKEN` | a **new** random string | **Different from production.** If it leaks, production is unaffected |

5. **Save and deploy.**

Token generation without a terminal: <https://www.uuidgenerator.net/version4> —
open twice, join the two UUIDs with a dash. Store in a notes app.

### 5.3 Confirm the staging Worker's own variables

Still on `jervis-v5-staging` → **Settings** → **Variables and Secrets**, confirm
these **Text** variables exist (from §4, or add them here if you used the
dashboard-import route instead of `env.staging`):

```
ENVIRONMENT       = staging
APP_NAME          = JERVIS V5 (staging)
APP_VERSION       = 5.0.0-staging
GEMINI_MODEL      = gemini-3.8-flash
GROQ_MODEL        = llama-3.3-70b-versatile
AI_TIMEOUT_MS     = 15000
AI_RETRIES        = 0
AI_RATE_LIMIT     = 10
ALLOWED_ORIGINS   = http://localhost:8787,http://127.0.0.1:8787
AUTH_FAIL_CLOSED  = true            (Option C only)
```

### 5.4 Confirm isolation from production (do this every time)

1. `jervis-v5-staging` → Settings → Variables: `ENVIRONMENT` **must** read
   `staging`.
2. Open `https://jervis-v5-staging.<subdomain>.workers.dev/api/health`.
   Expect `"environment": "staging"` and `"name": "JERVIS V5 (staging)"`.
3. Open the production URL `/api/health`. Expect `"environment": "production"`.
**If both say `production`, stop — you are looking at one Worker, not two.**

### 5.5 Choosing one mechanism (important)

| Approach | Needs terminal? | Isolated? | Recommendation |
|---|---|---|---|
| `env.staging` in `wrangler.jsonc` | yes (`--env staging`) | ✅ separate Worker | ✅ **recommended** if you have any terminal access |
| Dashboard Git import as a second project | **no** | ✅ separate Worker | ✅ acceptable phone-only |
| Both together | — | ⚠️ two staging Workers | ❌ avoid |

This document's commands assume `env.staging`. If you are phone-only, use §5.1–5.3
and skip every `--env staging` command in §6, using the dashboard instead.

---

## 6. Deployment and rollback commands

> **All staging commands carry `--env staging`. Never run a staging command
> without it.**

### 6.1 Pre-flight (do this before *any* secret command)

```bash
# Confirm which Worker the command will touch
npx wrangler deploy --dry-run --env staging | head -5     # must not error
npx wrangler secret list --env staging                   # staging secrets only
npx wrangler secret list                                 # production secrets (read-only, compare)
```
If `--env staging` were omitted by mistake, you would be editing production.
These two lists being **different** is the proof that isolation is real.

### 6.2 Deploy staging

```bash
npm run check          # syntax
npm test               # 123 tests, all mock
npx wrangler deploy --dry-run --env staging --outdir .wrangler-dryrun && rm -rf .wrangler-dryrun
npx wrangler deploy --env staging
```

Expected output names the Worker **`jervis-v5-staging`**. If it says
`jervis-v5`, **abort immediately**.

### 6.3 Local staging run (no Cloudflare contact)

```bash
npx wrangler dev --env staging
# uses .dev.vars.staging  (verified: prints "Using secrets defined in .dev.vars.staging")
```

Create `.dev.vars.staging` locally with **fake** values only. It is gitignored
(`.dev.vars` pattern) — but `.dev.vars.staging` should be confirmed against
`.gitignore` before use; see §9 risk 5.

### 6.4 Rollback

**Dashboard (phone):** Worker `jervis-v5-staging` → **Deployments** → find the
previous version → **⋯** → **Rollback**. Rolling back creates a new deployment of
that version. Limit: last 100 versions.

**CLI:** `npx wrangler rollback --env staging` (add `--name jervis-v5-staging` if
prompted).

**Emergency stop (fastest, no deploy):** delete `JERVIS_API_TOKEN` on the
**staging** Worker only. Under Option C this makes every `/api/ai/*` return 503
while `/api/health` stays up. Production is untouched.

**Nuclear (only if staging is compromised):** Dashboard →
`jervis-v5-staging` → **Settings** → **Delete Worker**. Staging disappears;
`jervis-v5` and its secrets are unaffected.

### 6.5 Cleanup

```bash
# remove staging secrets (leaves nothing to leak)
npx wrangler secret delete JERVIS_API_TOKEN --env staging
npx wrangler secret delete GROQ_API_KEY      --env staging
npx wrangler secret delete GEMINI_API_KEY    --env staging
```
Then revoke the two **staging** API keys in AI Studio / Groq console — deleting a
Cloudflare secret does not invalidate the key upstream. This is the step people
forget.

Finally, delete the Worker from the dashboard if you are done with staging.

---

## 7. Fail-closed guarantees (per option)

| Situation | A (fail-open staging) | B (process control) | **C (recommended)** |
|---|---|---|---|
| Prod, no token | **503 disabled** | **503 disabled** | **503 disabled** |
| Staging, no token | **OPEN** ⚠️ | **OPEN** ⚠️ | **503 disabled** ✅ |
| Staging, wrong token | 401 | 401 | 401 |
| Dev/local, no token | open | open | open only if `AUTH_FAIL_CLOSED=false` |

Under **C**, `/api/health` gains an explicit field so you can prove the posture
from your phone:

```json
"auth": { "state": "disabled", "fail_closed": true,
          "note": "AI endpoints are DISABLED (fail-closed): JERVIS_API_TOKEN is not set..." }
```

**Acceptance test for #6 (works under C, and under B only if you set the token):**

1. On the **staging** Worker, temporarily delete `JERVIS_API_TOKEN`.
2. `POST /api/ai/generate` must return **503 `auth_not_configured`**.
3. `GET /api/health` must return **200** with `"fail_closed": true`.
4. Re-add the token and confirm **200**.

If step 2 returns anything other than 503, fail-closed is **not** working for that
environment and you must not treat staging as safe.

---

## 8. Secret isolation

**What "isolated" means here, concretely:**

1. **Separate storage.** Cloudflare secrets are non-inheritable: a secret set on
   `jervis-v5` does **not** exist on `jervis-v5-staging`, and vice versa. There is
   nothing to "unshare".
2. **Separate values.** Use **different** API keys for staging. Then a leak or a
   revocation in staging cannot affect production, and staging usage is separately
   visible in AI Studio / Groq.
3. **Separate access tokens.** `JERVIS_API_TOKEN` must differ between the two. A
   token leaked from a staging test is useless against production.
4. **Separate origins.** `ALLOWED_ORIGINS` in staging must **not** list the
   production Pages domain, and production must **not** list a test origin.
   Otherwise a staging frontend can spend production credits.
5. **Nothing in Git.** `.gitignore` covers `.dev.vars` and `.env*`; verified
   `git log --all` shows no real secret has ever been committed.

**Commands that must never appear in a staging session without `--env staging`:**

```bash
npx wrangler secret put    <KEY>          # ← would write to PRODUCTION
npx wrangler secret delete <KEY>          # ← would delete from PRODUCTION
npx wrangler deploy                       # ← would publish PRODUCTION
```

---

## 9. CORS and frontend origin requirements

Current state (`src/http/cors.js`): allowlist only, **never `*`**, preflight
answered before auth, `Vary: origin`, 403 for unlisted origins.

| Environment | Where the frontend runs | `ALLOWED_ORIGINS` must contain |
|---|---|---|
| Local dev | `wrangler dev` | `http://localhost:8787,http://127.0.0.1:8787` |
| Staging | Pages **preview** deployment or a test harness | the **exact** preview origin, e.g. `https://abc123.jervis-v5.pages.dev` |
| Production | Pages **production** | `https://jervis-v5.pages.dev` (+ custom domain if any) |

Rules:

1. **Exact origin only** — scheme + host + port, no trailing slash. Verified in
   `src/http/cors.js`: `getAllowedOrigins(env).includes(origin)` — a plain exact
   string match. There is **no** wildcard or suffix matching, so
   `https://*.pages.dev` would never match anything and must not be used.
2. Pages **preview** URLs are unique per deployment (`<hash>.<project>.pages.dev`).
   If you test staging with previews, either add the specific preview origin or
   use a stable staging alias — do **not** add `*.pages.dev`.
3. Never put the production Pages origin in staging's allowlist.
4. `curl`/reqbin are not affected by CORS (it is a browser rule), so Tier 1 and
   Tier 2 acceptance tests work with localhost-only origins.

**Verify (phone-friendly, reqbin):** send `OPTIONS /api/ai/generate` with header
`Origin: https://your-test-origin` → expect **204** + `Access-Control-Allow-Origin`
echoing that origin. Send a different origin → expect **403** and **no**
`Access-Control-Allow-Origin`.

---

## 10. Security risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| 1 | **Staging fail-open** if the token is missing (Options A/B) | **Critical** | Option C; otherwise treat the token as a mandatory pre-flight check |
| 2 | Running `wrangler secret put` without `--env staging` writes to **production** | **High** | §6.1 pre-flight; compare `secret list` outputs |
| 3 | **Vars not inherited**: staging silently uses built-in model defaults | **High** | Restate every var; the dry-run warning is the acceptance test |
| 4 | Reusing production API keys in staging | Medium | Separate keys; revoke staging independently |
| 5 | `.dev.vars.staging` is **not** covered by `.gitignore` — verified: `git check-ignore .dev.vars.staging` → *not ignored* (only the exact `.dev.vars` and `.env.*` are matched) | **High** | **Add `.dev.vars.*` to `.gitignore` before creating that file.** Verify with `git check-ignore -v .dev.vars.staging` |
| 6 | Staging exposed on a public `workers.dev` URL | Medium | Strong unique token + low `AI_RATE_LIMIT` (10) |
| 7 | Adding a custom domain/route to staging by accident | Medium | Never add `route`/`routes`/`custom_domain` in `env.staging` |
| 8 | Two staging Workers (dashboard import **and** `env.staging`) | Low | Pick one mechanism (§5.5) |
| 9 | Rate limiting is per-isolate, not global | Medium | Known limitation; Stage 7 |
| 10 | Rollback blocked if bindings changed | Low | No D1/KV/R2 bindings exist yet, so rollback is unrestricted today |

> Risk 5 is a **pre-existing gap** in the repo and is confirmed, not hypothetical.
> Current `.gitignore` contains `.dev.vars`, `.env`, `.env.*` — but **not**
> `.dev.vars.*`. Running `git check-ignore -v .dev.vars.staging` returns *not
> ignored*, so a local staging secrets file would be committable today. Fix this
> before creating any `.dev.vars.staging` file.

---

## 11. Acceptance criteria

Staging is **accepted** only when all of the following are true. Each is
observable from a phone browser.

**Configuration**
- [ ] `https://jervis-v5-staging.<sub>.workers.dev/api/health` returns
      `"environment": "staging"` and `"name": "JERVIS V5 (staging)"`
- [ ] The **production** `/api/health` still returns `"environment": "production"`
- [ ] `npx wrangler secret list --env staging` and `npx wrangler secret list`
      show **different** secret sets
- [ ] `wrangler deploy --dry-run --env staging` prints **no** non-inheritance
      warning
- [ ] Deploy output names `jervis-v5-staging`

**Security**
- [ ] With the token removed, `/api/ai/*` returns **503 `auth_not_configured`**
      and `/api/health` returns 200 with `fail_closed: true` *(Option C)*
- [ ] Without a token, `/api/ai/generate` returns **401** *(token present case)*
- [ ] Wrong token returns **401**, identical body to missing token
- [ ] No response body contains any key or token (scan `/api/health`,
      `/api/ai/providers`, an error response)
- [ ] Preflight from an unlisted origin returns **403** with no
      `Access-Control-Allow-Origin`

**Function**
- [ ] `POST /api/ai/generate` → 200, `"provider": "gemini"`
- [ ] `POST /api/ai/classify` → 200, valid JSON (proves the `thinkingLevel` fix)
- [ ] `POST /api/ai/summarize` → 200, faithful summary
- [ ] Groq fallback observed: `"provider": "groq"`, `"failover": true`
- [ ] `/api/ai/usage` shows `requests > 0`

**Hygiene**
- [ ] Staging Worker has **no** custom domain or route
- [ ] `.dev.vars.staging` is gitignored and not committed
- [ ] Staging keys can be revoked without affecting production

> The last four "Function" items are **real API calls** and can only be performed
> by you — see `docs/STAGE-6-STAGING-ACCEPTANCE.md` §5, Tier 2. No real Gemini or
> Groq call has ever succeeded from this environment, and none is claimed.

---

## 12. Decisions I need from you before writing code

1. **Option A, B, or C** for the fail-closed conflict (§0). I recommend **C**.
2. **One mechanism or two?** `env.staging` (terminal) or dashboard Git import
   (phone-only). §5.5.
3. **Add `.dev.vars.*` to `.gitignore`?** Recommended regardless (risk 5).
4. **Do you want a true `AUTH_FAIL_CLOSED` env var**, or would you rather
   fail-closed on every non-empty `ENVIRONMENT` except `development`? (Simpler,
   but less explicit.)

Nothing has been changed. No source modified, nothing deployed, PR #2 not merged,
`main` remains `cc63647`, Stage 7 not started.

Awaiting your approval.
