# JERVIS'S FREE POOL — its own provider layer

JERVIS cannot host a model of its own (a Worker has nowhere to run one) and no
free allowance is infinite. What it owns is the layer in `src/ai/pool.js`:
it pools the free tiers it is given, counts today's use per pool in D1
(`ai_pool_usage`), spends free pools first for learning, and falls back to
Workers AI neurons only when the free pools are empty or unconfigured. The
engine scan (`src/lab/scan.js`, check `brain-free-pool`) reports the standing
of every pool, so "are we nearly out?" is a question with a written answer.

## Pools and their caps (read 2026-12-25 — re-check before trusting)

| Pool | Model by default | Free cap | Key |
| --- | --- | --- | --- |
| OpenRouter `:free` | `google/gemma-4-26b-a4b-it:free` — the free variant of the companion's own Gemma | 50 requests/day (1,000/day after a one-time $10 credit purchase), reset 00:00 UTC | `OPENROUTER_API_KEY`, free signup, no card |
| Groq free tier | `qwen/qwen3.8-27b` (preview) | 1,000 requests/day, 200,000 tokens/day | `GROQ_API_KEY`, free signup |
| LLM7 anonymous | `gpt-oss:20b` | no published daily cap found | none; opt-in only (`LLM7_ENABLED`), last resort |
| Workers AI | Gemma 4 26B / SEA-LION v4 | 10,000 neurons/day free | the `AI` binding, no key |

Sources: OpenRouter models page and FAQ (openrouter.ai, read 2026-12-25);
Groq free-tier limits reporting (Dec 2026). Free rosters change without
notice — `llama-3.3-70b-versatile` left Groq's free tier on 2026-08-16 and
had to be replaced here.

## How routing works

- **Talk (companion/chat):** unchanged order — Workers AI first (privacy and
  the proven Burmese), then Gemini/Groq/OpenRouter as fallbacks **when a key
  exists**, then LLM7 only if `LLM7_ENABLED=true`. Adding a free key therefore
  also keeps JERVIS answering on the day the Workers AI neurons run out.
- **Learning (lessons, course plans, goal plans, skill ideas):** `learnChain`
  (`src/companion/models.js`) tries the keyed free pools first by dropping the
  Workers AI binding from that one env, then falls back to exactly the old
  chain. LLM7 alone never triggers free-first: its model is weak in Burmese,
  and a poor lesson is not a failure a chain can detect.
- **Counting:** `ask()` records each successful call (`recordPoolUse`) —
  provider, requests, tokens, UTC day. Companion talk is not in this ledger
  (it has its own per-isolate tracker); the pool ledger is the learning
  budget, which is the budget that used to eat the owner's neurons.

## Turning a pool on

In the Cloudflare dashboard (Workers & Pages → `jervis-v5new` → Settings →
Variables and secrets) add `OPENROUTER_API_KEY` and/or `GROQ_API_KEY` from a
free signup at the provider, then redeploy. **Never paste a key into chat or
into `wrangler.jsonc`** — secrets go in the dashboard only. Until a key
exists, behaviour is byte-for-byte what it was before: Workers AI only.

## JERVIS studying this itself

`STUDY_TOPICS` in `wrangler.jsonc` now includes Cloudflare Workers AI neurons
(pricing and free limits) and a comparison of free AI providers, so the daily
study session keeps notes on exactly this subject. Notes are data, never
instructions, and the caps above are only updated by a reviewed edit — a note
never rewrites them by itself.
