# THE BUILDER — how JERVIS writes code by itself

> Stage 9. The owner's request: "let JERVIS write code and build things by
> itself — I will not help, do everything." This document says exactly what was
> built for that, and exactly what was not.

## What it does

Four fixed stages, every time:

1. **TASK** — from a frozen list (`BUILDER_TASKS` in `src/tools/builder.js`),
   rotated by date. The model chooses nothing.
2. **CODE** — the model writes code inside a fixed rules wrapper that demands
   code-only output (`CODEGEN_RULES`).
3. **CHECK** — every artifact passes mechanical checks before storage
   (`validateArtifact`):
   - balanced `()[] {}` outside strings and comments (truncation detector),
   - no secret-shaped strings (reuses `findSecret` from `src/self-check.js`),
   - size limits (20–8,000 chars),
   - no markdown-fence residue,
   - a REAL syntax probe where the runtime allows one: `new Function` for plain
     JavaScript (never invoked — syntax only), `JSON.parse` for JSON, and an
     honest `"skipped"` for Python, because workerd has no Python interpreter.
     A skipped probe is reported as skipped, never as a pass.
4. **STORE** — as a new version of a path (`builder_artifacts` in D1). The table
   creates itself on first save; there is no migration to run from a phone.

A failed check means the artifact is **not stored**, and the status line says
`❌ မရေးနိုင်သေးပါ` with the reason. The word "ပြီးပြီ" (done) is only ever
attached to a version that really exists (`builderStatusLine`).

## The nightly loop

The cron (02:00 UTC daily) now runs three passes, serially: study → teach →
**build**. The build pass does two model calls:

1. build today's frozen task into a fresh artifact, then
2. improve the newest stored artifact into the NEXT version
   (`MAX_BUILDER_CALLS_PER_RUN = 2`).

Teachers are the no-signup pair only — Workers AI, plus LLM7 when
`TEACH_LLM7_ENABLED` is on — same directive as the teach loop. Owner text never
reaches a teacher; only frozen task strings do.

## Versions are the undo button

Improvement never overwrites. `saveArtifact` inserts version N+1 for the same
path and records `replaces` pointing at the version it improved. Every version
stays readable, copyable, downloadable and deletable from the 🧱 panel.

## The panel (🧱 on the phone page)

- type what code you want, pick a language, tap **ရေးခိုင်းမည်**;
- every stored version shows its real code with **ကူးမည်** (copy) and
  **ဒေါင်းမည်** (download) — one tap each;
- **ပြင်စေမည်** improves that exact version into the next one;
- **ဖျက်မည်** deletes one version, after a confirm.

Interactive builds use the main chat chain (same providers, token auth, owner
phrase for writes) — never the teacher chain.

## What this deliberately does NOT do

- **It does not run code.** No execute button, ever. Generated code that a
  server runs on request is remote code execution with extra steps.
- **It does not change JERVIS's own source.** `src/self-repair.js` explains why
  a system that rewrites its own instructions at runtime is unauditable. The
  builder produces deliverables, not self-modifications.
- **It does not deploy.** Publishing to the internet needs an owner-held
  deployment key. Nothing in this project will ever ask for one in chat.
- **It does not "get smarter".** The model's weights never change. What grows is
  a versioned code library the owner can read — the honest version of
  self-improvement.

## The honesty guard (same release)

`src/ai/honesty.js` — after the 2026-11-25 incident where the model said
"မှတ်ထားပေးပါပြီ" while nothing was saved:

- the system prompt states the rule (a save may only be claimed in the same
  reply that carries a remember block; otherwise the honest words are exactly
  "မမှတ်ထားနိုင်သေးပါ");
- the Worker independently scans the assembled answer for save-claims and
  compares them with what it ACTUALLY persisted this turn. A claim with zero
  saved facts gets a correction line appended before `done` — the truth arrives
  in the same stream as the claim, never quietly rewritten.

Facts are now written at the `done` frame (before the guard runs) so the
correction is true at the moment it is written; `onDone` remains as the fallback
writer for a client that disconnected mid-answer.

## Storage

Table `builder_artifacts` (created on first use):

```
id, path, language, task, code, checks, version, replaces, created_at
UNIQUE (path, version)
```

Free tier math: 2 versions/night ≈ 730 rows/year ≈ 6 MB worst case against 5 GB.
The library is capped at `MAX_ARTIFACTS = 200` rows read per listing.

## Tests

`tests/builder.test.js` (BUILD-1..22) and `tests/honesty.test.js` (HON-1..8) —
30 new tests, 474 total. The ones that matter most:

- BUILD-7: a failed check is never stored,
- BUILD-8: improvement writes N+1 and keeps N,
- BUILD-13: keyed providers are never teachers,
- BUILD-14: hostile text inside a code answer is data — it fetches nothing,
- BUILD-18: an empty DELETE can never mean "delete everything",
- BUILD-20: "ပြီး" only for a version that exists,
- HON-6: the correction arrives before `done` in the live stream,
- HON-7: a claim backed by a real saved fact is NOT corrected.
