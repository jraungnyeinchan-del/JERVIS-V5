# Stage 8.3 — Honesty, and the limits of self-repair

The request, in translation: *"Then be honest. Don't let it be afraid of having
made a mistake. When it finds a mistake, let it put it right — let it be able to
fix itself."*

Three asks, and each has a tempting implementation that is worse than the honest
one. All three tempting versions are refused.

| Ask | Built | Refused |
|---|---|---|
| Be honest | A standing integrity instruction on **every** prompt, plus a mechanical verifier that says which parts of an answer could not be checked | A second model marking the first model's work |
| Don't fear mistakes | The prompt says to name the wrong part, not to apologise, and not to stay consistent with an error | "Be humble" as a mood |
| Fix itself | Diagnosis with an exact fix; automatic **removal** of rules a check has just proven harmful; everything else left to the owner | The model rewriting its own prompt, rules or configuration |

`npm test` = 404/404. New tests: `SELF-1`…`SELF-18`.

## 1. Refusing self-introspection as a quality check

Asking a model "are you sure?" produces "let me reconsider — yes" whether or not
anything was wrong. The check is a function of the text, not of the state of the
system. That is not a philosophical objection; it means the feature would *lower*
the owner's ability to tell a checked answer from an unchecked one.

So verification is mechanical, in `src/ai/verify.js`, on the finished answer:

- a URL to a host that was not read for this request
- a number or year that does not appear in the retrieved text
- "studies show" / "experts say" with nothing named
- a Burmese combining mark orphaned after a space (renders as a dotted circle)
- certainty ("definitely", "guaranteed") with no retrieved context

The result rides along with the stream as a `verify` frame and appears as a small
meta line under the answer. A clean result is not a claim of correctness, and the
payload says so in a `scope` field.

## 2. Honesty is not an owner privilege

`INTEGRITY_INSTRUCTIONS` is pushed in `buildSystemPrompt` **outside** both
profiles, so a locked conversation gets it too. An assistant that admits
uncertainty only to a caller who has proved they are the owner bluffs to everyone
else by default. `SELF-16` asserts both prompts carry it.

## 3. What "fix itself" is allowed to mean

`src/self-check.js` runs 13 mechanical checks over the **actual assembled prompt**,
the stored style rules, the study notes, and the bindings. `GET /api/selfcheck`
returns them, each failure carrying a fix.

`src/self-repair.js` turns a failure into one of four actions:

| Action | Applied automatically? | Why |
|---|---|---|
| `delete_flagged_rules` | **yes** (passphrase, deliberate call) | Removes a rule a check just proved harmful, and the removed text is returned |
| `delete_flagged_notes` | **yes** (passphrase, deliberate call) | Housekeeping; notes are never in the prompt |
| `owner_change_required` | never | Configuration. Only the owner, only in the dashboard |
| `code_change_required` | never | A prompt fault is a code fault; it gets an edit and a review |

Every applied repair is a **removal**. No code path adds a rule, changes a
binding, or rewrites the prompt at runtime — `SELF-10` asserts it structurally,
`SELF-11` asserts a deliberately broken configuration is reported and left alone.

Why the asymmetry matters: a system that can add its own instructions from inside
a conversation has (a) no diff, so nothing to undo, and (b) a path from "a page the
assistant read" to "a permanent instruction".

## 4. Verified by running it, not by reading it

Run against `wrangler dev --local` with a real D1 binding:

```
GET  /                    200, page script parses in Node
GET  /api/health          shield.scope "durable", database.configured true
POST /api/style  (phrase) 200, correction saved
GET  /api/style           200, Burmese text round-trips through D1
40x POST /api/chat        1x200 then 429 — the Durable Object limiter holds
GET  /api/selfcheck       "fail" after a hostile rule is planted
POST /api/selfcheck       applied 1 removal, exactly that rule
GET  /api/selfcheck       "pass"
```

`SELF-18` encodes that whole loop as a test, so the claim cannot rot.

## 5. A defect this work exposed

The D1 binding had been commented out of `wrangler.jsonc` (deliberately — `MEM-9`
explains why a placeholder id fails a deploy). The consequence nobody had written
down: **on a deployed Worker, memory, facts, style and study all silently did
nothing.** No panel said why. The three panels now name the cause and the command,
and `config-database` is a check in the self-report.

## 6. What is still not true

- **No live provider call from this repository**, ever. Every provider test uses mocks.
- The verifier catches *unsupported* answers, not *wrong* ones.
- The self-check does not test answer quality, latency or cost, and says so.
- The cron has run only locally, where outbound TLS is blocked — the run degraded
  to zero notes without crashing, which is the behaviour that matters, but it is
  not a successful study run.

## 7. Undo

- A wrong repair: the removed rule text is returned and can be re-added with `POST /api/style`.
- A bad rule or note: `DELETE /api/style`, `DELETE /api/study`.
- A bad deploy: Cloudflare → Deployments → previous version → **Rollback** (~10 s).
