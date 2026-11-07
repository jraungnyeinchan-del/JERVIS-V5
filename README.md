# JERVIS V5

Independent AI agent backend on Cloudflare Workers.

**Current stage:** verified backend foundation (routes, config, tests).
The agent features (planning, tools, memory, research) are **not built yet**.

## Status — verified, not assumed

| Check | Result |
|---|---|
| Unit tests (`npm test`) | ✅ 7/7 pass |
| Build (`wrangler deploy --dry-run`) | ✅ 4.90 KiB bundle |
| Live runtime (`wrangler dev` + curl) | ✅ `/` 200, `/api/health` 200, unknown 404, wrong method 405 |
| Deployed to Cloudflare | ❌ not yet |

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | Landing payload — confirms the Worker is alive |
| `GET` | `/api/health` | Health JSON: version, uptime, which capabilities are configured |

`/api/health` reports secrets as **booleans only** (`configured: true/false`).
It never returns an API key.

## Layout

```
src/
  index.js            Worker entry point + top-level error boundary
  http/response.js    JSON response helpers (ok / fail / notFound)
  http/router.js      explicit method+path router
  config/app.js       non-secret config + capability flags
  routes/system.js    GET / and GET /api/health
tests/worker.test.js  node:test suite, runs against the real fetch handler
docs/AUDIT.md         repository audit report
wrangler.jsonc        Worker configuration
```

## Local development

```bash
npm install
npm test          # run tests
npm run dev       # local server on http://localhost:8787
npm run check     # syntax check all source
npm run deploy:dry  # verify the bundle builds
```

## Secrets

Secrets are **never** committed. `.gitignore` blocks `.dev.vars` and `.env*`.

**Local:** copy `.dev.vars.example` to `.dev.vars` and fill in values.

**Production:** use Cloudflare secrets, not files:

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put TAVILY_API_KEY
```

## Not yet implemented

D1 database, KV cache, R2 storage bindings; Gemini/Groq AI client; Tavily search;
memory; tool execution; planning loop; Cloudflare Pages frontend.

See `docs/AUDIT.md` for the full audit, findings and next stages.
