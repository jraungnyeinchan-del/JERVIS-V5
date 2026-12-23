# The lab and the research room — /lab

One Main password opens both. The rest of the site stays open (no-secrets policy); this
is the one place the owner asked to lock (2026-12-22).

| What | Where |
|---|---|
| Password, sessions, try limit | `src/lab/door.js`, `public/lab/key.js` |
| Skills: rules, parsing, versions | `src/lab/skills.js` |
| Research: sources, report checks | `src/lab/study.js` |
| Storeroom | `public/lab/store.js`, `box.js`, `find.js`, `storeroom.js` |
| Endpoints | `src/routes/lab.js` |
| Page | `public/lab.html`, `public/lab/` |
| Where skills run | `public/skill-sandbox.html`, `public/companion/skill-runner.js` |

## The password

- **The first visitor sets it.** Set it right after deploying.
- The phone stretches it (PBKDF2, 600,000 rounds). The server never sees the password and
  stores only a hash of the result. A session lasts 12 hours, in that browser tab.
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
