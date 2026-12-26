# The lab and the research room — /lab

One Main password opens both. The rest of the site stays open (no-secrets policy); this
is the one place the owner asked to lock (2026-12-22).

| What | Where |
|---|---|
| Password, sessions, try limit | `src/lab/door.js`, `public/lab/key.js` |
| Skills: rules, parsing, versions | `src/lab/skills.js` |
| Research: sources, report checks | `src/lab/study.js` |
| Learning: plans, lessons, gaps, shifts | `src/lab/learn.js` |
| Storeroom | `public/lab/store.js`, `box.js`, `find.js`, `storeroom.js` |
| Endpoints | `src/routes/lab.js` |
| Page | `public/lab.html`, `public/lab/` |
| Where skills run | `public/skill-sandbox.html`, `public/companion/skill-runner.js` |

## The password

- **The first visitor sets it.** Set it right after deploying.
- The phone stretches it (PBKDF2, 600,000 rounds). The server never sees the password and
  stores only a hash of the result. The session token is kept on the owner's device
  until they press the lock button at the top of the lab (🔓), which deletes it on the
  server too; a session that sits idle for 12 hours still expires on its own (it renews
  while used, in `isInside`).
- Five wrong tries lock that network out for 15 minutes.
- **Forgotten, or a stranger set it first:** Cloudflare dashboard → D1 → the JERVIS database
  → Console, run `DELETE FROM lab_sessions`, then `DELETE FROM lab_main`, then set a new one on
  `/lab`. Skills and reports are kept.

## The lab: how JERVIS builds itself

1. The owner says what it should learn, or JERVIS picks something itself.
2. The AI writes one function, `run(text) -> text`, and its tests.
3. The phone runs the tests in the sandbox. Failures go back to the AI **until everything
   passes; there is no limit** (owner's decision, 2026-12-22). After the same failure twice,
   and every fourth attempt, it starts over a different way.
4. Passing skills wait. **The owner switches each one on**; from then on the companion uses it.

Versions that passed are kept; switching an older one on is the undo. Attempts that never
worked are replaced.

**When a skill goes wrong later, it repairs that itself too** (`public/lab/repair.js`): if it
crashes while the companion uses it, or the owner taps "ဒီအဖြေ မှားတယ်". That input becomes
part of the check. The repaired version replaces the one in use by itself, but only if the
owner had switched that one on and every test it was approved with is still there.

Jobs are written down on the phone. Repairing runs while the lab or companion page is open and
the lab is unlocked in that tab; otherwise it waits and carries on next time. Out of AI for the
day: it tries again every 15 minutes. Repairs share the daily AI allowance with the companion,
so a wish that cannot be met can use it up: "ရပ်မယ်" stops it.

It adds abilities. It does not edit the JERVIS source, and cannot: `src/self-repair.js`
explains why. A skill has no internet, storage or page, and is stopped after 3 seconds, so
it can calculate, convert and rearrange text, and nothing else. JERVIS writes both the code
and the tests, so "passed" means it agrees with itself: try it before switching it on.

If you edit `public/skill-sandbox.html`, its hash in `public/_headers` must change too;
`tests/lab.test.js` prints the new one.

## The research room

Burmese question → English keywords → Wikipedia, OpenAlex, arXiv, Crossref, GitHub → a
Burmese report citing `[n]`. The source list comes from the APIs, never from the model.
Code removes citations to sources that do not exist and warns about numbers the sources do
not contain. It cannot tell whether a sentence represents its source fairly: open the link.
It reads abstracts, not whole papers.

## The learning room

"Learn everything about X" becomes a plan of eight short lessons. The page studies three at once;
after that the cron goes on by itself (`wrangler.jsonc`: every hour except 02 UTC; two small jobs
every hour until the free pools are spent for the day, then resting — spending nothing — until
the 00:00 UTC reset, `freePoolGate` in `src/ai/pool.js`; with no keyed pool configured the
Workers AI fallback carries the shifts instead) and plans a deeper stage when one runs out, up to about 64 lessons per subject. Each lesson
reads the whole start of its Wikipedia article plus abstracts, and is kept only if it cites a source.

- **"Learning" is notes and skills. The AI model underneath does not change.**
- The next lesson comes from the owner's subject, a plan made from it, or a topic it admitted not
  knowing. Never from anything it has read: that would let a stranger's page steer an unattended job.
- At 17 UTC it may write one skill, at most one a week while the last is unused. It is untested until
  a phone runs it, and only the owner switches it on.
- Every shift is written down before it starts (`learn_shifts`, the last 200), so the record can tell
  resting, out of AI, cut short and stopped apart. `public/lab/alive.js` says it in one line: here, in
  the companion's settings, and in its answers. `GET /api/companion/learned` has it as `work`.
- Two Workers (`jervis-v5new` and the older `jervis-v5`) are built from this repository and share one
  database (seen 2026-12-23), so the first to write the hour's shift has it and the other goes back to sleep.
- If no subject was ever named, the first shift begins with "programming". Deleting it is final.
- Shifts are charged to the same daily budget as everything else and stop when the AI runs out.
- Six subjects may be active. Pausing keeps the notes; deleting (two taps) removes them.
- The site is open, so a stranger talking to the companion could add gap topics. At most 20 wait,
  and the owner can delete them here.

## The storeroom

The owner does not want rented storage (2026-12-22), so nothing here uses R2 or D1. Things
live in IndexedDB on the owner's device, up to what the browser allows, and each goes on a
shelf by its type. Finished skills and research reports are copied in by themselves; one that
is deleted from the storeroom stays out.

**No storage is infinite. This one grows with the disks the owner has:** things are packed in
box files (up to about 2 GB each, any number) and moved to an SD card, a computer or an old
phone. The catalogue, including up to 20,000 characters of each text, stays and is searched.
An opened box is read directly, without copying it back.

- Things may leave the device only after the owner opens the box file again and every item in
  it matches by SHA-256. A download that was merely handed over proves nothing.
- Boxes are not encrypted, and after removal a box is the only copy.
- Clearing the browser's data erases what is on the device and the catalogue. Opening the
  boxes on any device restores both.
- Each browser has its own storeroom. Boxes are how things move between them.
- The Main password gates the page, not the bytes: it does not encrypt what is on the device.
- The companion looks here only when told to ("သိုလှောင်ခန်း", "သိမ်းထား") and only with the lab
  unlocked in that tab. It then sends the AI at most three pieces of 600 characters.
  Told to ("ဒါကို သိမ်းထားပေး"), it also puts notes here. Adding needs no password; looking does.

## The main goal: what it cannot do yet, it learns to do

`src/lab/goal.js`. Every time the companion has to say it cannot do something, that becomes a line
on a list. Each line is planned (skill, app, a subject to learn, already possible, or impossible for
a web page), open source and open data are looked for, it is built, and a phone tests it. With the
lab unlocked this happens at once; otherwise the hourly shifts do it, one line at a time, also during
a rest. A failed draft is tried again after 1, 4, 16 hours and so on, never dropped. The owner can
change the goal, see how far each line really is, and remove one, in the lab's **ပန်းတိုင်** room.

- **A new skill is never switched on by itself.** The owner is asked.
- At most 12 waiting lines come from talk, since anyone with the companion's link can talk to it.
- "Blocked" is an answer, not a failure: the reason and the nearest possible thing are given.

### Where it takes things from (`src/lab/open.js`)

| What | From | Rule |
| --- | --- | --- |
| Libraries | npm, through jsDelivr | free licence only, one fixed version, each file checked against its published SHA-256, kept in D1 (`open_libs`) |
| Live data | the hosts listed in `DATA`, all without keys | a skill names addresses in `need(input)`; the Worker reads listed hosts only |
| Searching | GitHub, npm, Hugging Face | names, licences and links, for the companion's `opensource` tool |

A library runs in the same sealed frame as the skill, never in the Worker. **Popular is not the same
as right:** `mycal` 2.2.0 (MIT) is two days off its own README. So the first test of a skill must be
a known answer, and a repair that finds the library at fault marks it and takes another one. `PROVEN` lists the few checked by hand, with facts to test
against; they are tried before any search and cannot be marked wrong.

Hugging Face models are found and linked, not run: this Worker has no place to run them.

### Apps (`src/lab/apps.js`)

One HTML file, served from `/app?s=` with a `sandbox` header: no origin, no network except libraries
from jsDelivr. The phone opens it unseen, collects errors and has it repaired until it opens cleanly
(`public/lab/app-check.js`). That proves it opens without errors, not that every button is right.
Anyone with the link can open an app. The newest 60 are kept.

### Checking it live

`/api/companion/selftest?want=calendar|equation|quake|snake|alarm|repair` does one fixed request whole and
shows the result (`&plan` for the plan only). Measured 2026-12-25: a skill about 12 s, a game 46 s,
a skill that needs thinking first about 160 s. `ask=weather|rates|news|game|cannot|link|open|picture`
shows single answers. These use the daily AI allowance.

### Engine scan (`src/lab/scan.js`)

The lab's **ပန်းတိုင်** room (and `GET /api/companion/selftest?scan=1`, counts only) runs one
mechanical pass over every engine: the brain chain and daily cap, the ears (Workers AI
binding), the Athena mouth (the pinned voice model answers a HEAD probe), the database
answering a real query, the agent tools, stored skills (past the cap of 24 switched on, or
switched on without passing), kept libraries (and any marked wrong), the goal list (lines
tried 5+ times, locks held), and the learning shifts (fresh, or stale after 36 hours).
Nothing is asked of a model, and a scan changes nothing.

The **ပြင်လို့ရတာကို ပြင်မယ်** button applies only what is mechanical: expired goal locks are
cleared, skills beyond the cap are switched off (never deleted), and hand-checked (`PROVEN`)
libraries are refreshed to their newest published version — hash-checked by `takeLibrary`
before keeping, old versions kept alongside. Configuration faults are reported, never
"fixed" from inside.

A repair that fails only on a guessed expected answer no longer loops: when a hand-checked
library is in use and a known-fact test passes, `withoutGuesses` (`src/lab/make.js`) removes
the guessed tests in code, flags the new version `tests_changed`, and spends no AI call.

### Projects: whole jobs, planned milestone by milestone (`src/lab/project.js`)

A skill is one pure function and an app is one page; neither is an AI brain. When the ask is
a whole system ("AI brain တစ်ခု ဆောက်မယ်"), the lab plans it as a **project** instead:
a goal, the questions to answer first, the stack (grounded in this repo's own shape —
provider router with failover, Workers AI plus the free pools, D1 memory, `node --test`
with fakes, VS Code devcontainer) and a milestone checklist. When no model answers, a
template plan for the detected domain (brain/voice/memory/game/app) is used, and labelled
as a template in everything it produces.

Projects live in `lab_projects` (D1), one per ask. **Nothing advances without the owner's
yes**: each milestone is approved in the lab ("ခွင့်ပြုမယ်") before the next becomes
current, exactly like switching a skill on. The companion routes a whole-system build
order to the same builder and reports the plan back by voice.

The deliverable is a **handoff pack** (`POST /api/lab/project/pack`, one text bundle):
split it at the `### path` headings into `README.md`, `docs/PLAN.md` (milestones ticked
as approved), `docs/DECISIONS.md` (stack choices and risks), and a starter module whose
pure logic is real and whose embedded tests pass (`node --test` — the pack says so and
the lab tests it). The pack's run instructions are this repo's own: open in VS Code or
the devcontainer, then `npm run check`, `npm test`, `npm run deploy:dry`.

The honest boundary, written in the pack itself: JERVIS runs in a Worker with no shell,
git or filesystem, and must never push or deploy code by itself. So a project is planned,
decided and packed by JERVIS, and the last step — opening the pack in VS Code and landing
the changes — is the owner's (or a coding session's). No secret belongs in a pack.

### Backup & restore: the owner's own copy (`src/lab/backup.js`)

In the goal room, **Backup** seals everything JERVIS remembers — facts, style, study notes,
chat turns, lessons and courses, skills, apps, wants, projects, reports, libraries kept, the
pool ledger, agent tasks, reminders — under a **secret key the owner sets at backup time**.
The sealing happens on the phone (`public/lab/backup-crypto.js`: PBKDF2-SHA256, 210k rounds,
AES-GCM), so the key is never sent to or stored by the Worker; only the ciphertext envelope
is kept (`lab_backups`, newest three) and the same envelope downloads as a file. Both need
the lab password first (every lab route stands behind the door) and then the secret key.

**Restore** in any browser: sign in, type the secret key (or pick the backup file), and the
envelope opens on that device; only the opened bundle is sent back and written table by
table, replacing each table it carries. The whole bundle is validated before anything is
written, unknown tables are refused, and the lab door's own tables (password verifier,
sessions) are never in a backup and never touched by a restore — so a restore can never
lock the owner out of the lab they restored into. A wrong key fails on the device and sends
nothing.

Honest limits: the secret key cannot be reset by anyone — lose it and that backup stays
sealed forever (keep the file and the key in different safe places). Phone-local things
(the companion storeroom on the device) never reach this database and so are not in a
backup.
The secret-key fields are plain text inputs masked with CSS dots (with a show tick),
so the owner's Burmese IME works in them — password inputs keep it out on his keyboard.
Static pages carry `Cache-Control: no-cache` in `public/_headers` (etag revalidation),
so the installed companion app always opens the newest build instead of a cached page. The newest stored backup's date shows in the goal room whenever the owner signs in.
