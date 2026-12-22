# The lab and the research room — /lab

One Main password opens both. The rest of the site stays open (no-secrets policy); this
is the one place the owner asked to lock (2026-12-22).

| What | Where |
|---|---|
| Password, sessions, try limit | `src/lab/door.js`, `public/lab/key.js` |
| Skills: rules, parsing, versions | `src/lab/skills.js` |
| Research: sources, report checks | `src/lab/study.js` |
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
3. The phone runs the tests in the sandbox. Failures go back to the AI, up to three repairs.
4. Passing skills wait. **The owner switches each one on**; from then on the companion uses it.

Every repair is a new version. Switching an older one on is the undo.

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
