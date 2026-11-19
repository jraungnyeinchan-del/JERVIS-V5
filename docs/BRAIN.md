# The Brain — memory that works without a database

The owner asked for *"a brain that keeps improving, whichever way works"*. This is
that, built inside the constraint that made it necessary.

## Why it exists

The deployed Worker had **no D1 database**. The binding ships commented out
because a placeholder `database_id` fails the deploy (`MEM-9`), and the consequence
nobody had written down was that memory, facts, style rules and study notes all
silently did nothing.

So the brain is a **Durable Object**. It exists the moment the Worker is deployed,
needs no setup step, no credit card and no dashboard visit, and it is already the
mechanism this project uses for the rate limiter. It is bound as `BRAIN` in both
environments, created by migration tag **v2** (a new tag is required for a new
class — reusing `v1` fails the deploy).

## What it learns, and what it is not allowed to learn

Three things, each one something the Worker can verify:

| Stored | Written by | Cap |
|---|---|---|
| **Facts** — the owner's own statements | Only the owner, via `POST /api/brain` with the passphrase | 60 facts, 300 chars each |
| **Lessons** — a sentence chosen from a fixed table when a counter crosses a threshold | The Worker, by counting outcomes | 8 possible lessons |
| **Counters** — turns, keyed vs provider turns, corrections, failures | The Worker, per turn | 20 recent questions |

### The line that makes "self-improving" safe

A lesson is **not** written by the model. `src/brain/brain.js` contains a table:

```js
{ id: "lookup_fails", when: (s) => s.failures.lookup >= 3, text: "..." }
```

The only input from a turn is a counter name and a boolean. There is no field
anywhere in the API that accepts prose, so a page the assistant read can never
become a standing instruction. `BRAIN-7` feeds it a hostile string and asserts the
text appears only as a quoted recent question, never as a lesson.

### Lessons expire by measurement

A successful lookup resets `failures.lookup`. Without that, one bad afternoon in
November becomes a permanent instruction in March, and the assistant keeps
apologising for a fault it no longer has. `BRAIN-6` asserts the reset.

`POST /api/brain/reset` clears counters and lessons and **keeps the facts** — a
lesson learned in a bad week must be forgettable without destroying what the owner
actually said.

## What is not claimed

- The model's weights do not change. The win is a better **prompt**, not a smarter
  model, and every file says so.
- The brain does not read conversations to invent facts. `POST /api/brain` takes a
  key and a value from a person. There is no ingest endpoint, by design: the
  difference between "the owner told me" and "a model inferred it" is the whole
  difference between a memory that is auditable and one that is not.
- The brain only knows things after the owner tells it. It does not know anything
  yet on a fresh deployment, and it says so with an empty list rather than a
  friendly sentence about how much it has learned.

## A defect the owner found by looking

The first deployed build displayed the 🩺 panel as **one letter per line** —
`.setup` had no `display` rule, so flex children stretched and long checker text
became a vertical column. Fixed: the panel is a scrollable block, `.fact` rows wrap,
and `small` runs full width under its row.

## Verified

Against `wrangler dev --local` with the real binding:

```
GET  /api/health     memory: { brain: "durable", database: "absent" }
GET  /api/brain      scope durable, facts_locked true, counters zero
POST /api/brain      401 without the phrase, 200 with it
GET  /api/brain      facts: [{ key: "city", value: "ရန်ကုန်" }]  (Myanmar round-trips)
POST /api/chat       counters.turns went 0 -> 1
POST /api/brain/reset  facts_kept: 1, counters zeroed
```

`npm test` = **422/422** (`BRAIN-1`…`BRAIN-18`). Dry-run binds `BRAIN` in both
environments: 304.10 KiB / 76.79 KiB gzip.

Not verified: no live provider call (Workers AI does not run in local dev), and the
brain has not run on the deployed Worker until this branch ships.
