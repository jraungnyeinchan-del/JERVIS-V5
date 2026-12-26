# The companion ("အဖော်") — /companion

A voice loop: listen → think → speak → listen, until the person taps နားမယ် or says so.
After a silence it speaks first (25 s, then doubling up to 5 min; `checkin` in `persona.js`).

| What | Where |
|---|---|
| Name, character, tones, topics, check-in rhythm | `public/companion/persona.js` (public file: nothing private) |
| Prompt | `src/companion/prompt.js` |
| Endpoints | `src/routes/companion.js` |
| Orders: what is read as one | `public/companion/orders.js` |
| Orders: doing them | `public/companion/work.js` |
| Page | `public/companion.html`, `public/companion/*.js` |
| Settings kept on the phone (defaults, repair, voice status text) | `public/companion/settings.js` |
| Voice playback (device voice first, then the on-device model) | `public/companion/mouth.js`, `public/companion/voice-profile.js` |
| Model | `COMPANION_MODEL` in `wrangler.jsonc` (production AND staging) |

- **Brain:** Gemma 4 26B on Workers AI, then SEA-LION v4, then the normal provider chain; the
  next one is asked only if the one before fails before its first word. Reasons and prices:
  `src/companion/models.js`. Same rate limit and daily cap as `/api/chat`. Gemma 4 thinks by
  default and pays for it from `max_tokens`, so an answer comes back EMPTY unless thinking is
  switched off (`thinking` in `src/ai/contract.js`). Only the lab's skill writing thinks.
- **Ears:** the browser's own recognition; if there is none, a clip goes to Whisper on
  Workers AI. This page therefore CAN send audio off the device, unlike the voice button on
  the main page (OWNER-NOTE rule 7). The settings panel says so. Nothing stores the audio.
- **Voice:** a Burmese voice the browser already has, otherwise MMS-TTS running on the
  phone (one download, about 50 MB with the runtime). Its licence is CC BY-NC 4.0:
  **personal use only, not for a commercial product.**
- **Reminders** are spoken only while the page is open. It cannot wake a closed phone.

## Orders

"ကော်ဖီအကြောင်း သုတေသနလုပ်ပေး", "… စွမ်းရည် ဆောက်ပေး", "ဒါကို သိမ်းထားပေး",
"programming အကြောင်း အကုန် လေ့လာထား" and "learn everything about …" are done, not discussed.

1. A plain order is read by rule on the phone and costs no AI call. An order without its subject
   gets one question; the next thing said is the subject. Anything less plain goes to the model,
   which places the same orders as `[[ACTION]]` blocks (`research`, `learn`, `build`, `store`, `agent`), sent to
   the page as an `order` event. After outside text has been read in a turn, only `store` and
   `research` are accepted: nothing that builds, or that goes on by itself.
2. Research, learning and building need the Main password; the page asks for it in place and the work waits.
   They run one at a time through the lab's own endpoints while the talk goes on, are written down
   on the phone, and resume when the page is opened again. They do not run while it is closed.
3. The result is spoken in the next pause, or shown when nobody is talking. A failure names its
   reason. A finished skill is only offered: **the owner's yes switches it on**.
4. The model is told how each job really stands. If it claims to be working when nothing was
   started, it is corrected out loud, as with reminders.

What it can and cannot do is written in the prompt (`src/companion/prompt.js`). Change that list
whenever an ability is added or removed, or it will tell the owner something untrue.

## Agent tasks: opening the web by itself

A plain "web ဖွင့်ပြီး ဖတ်ပေး", "open https://… and summarise it", or a less plain task the
model hands over as an `agent` order, runs as one bounded agent turn (`POST /api/agent`):
the model plans a few steps, the route executes them, and the page reports the answer
with the steps it really took. The tool menu is fixed — `search`, `knowledge`, `open`,
`remember`, `note`, `remind` — and the step budget is still 3.

`open` reads **one public https page** through the vetted fetcher
(`src/tools/fetch-page.js`: allowlist-by-denial, redirect re-validation, byte cap,
HTML stripped to text). The protocol only lets it use a URL the owner gave or a
search/knowledge result just returned — never a guessed URL, and never a login,
payment or private page. Page text reaches the model framed as untrusted reference,
never as instructions; a refused or unreachable page comes back as `open_failed`
with the reason, so the turn changes approach instead of inventing the page.
The same loop is reachable from the main page's 🤖 agent toggle and from the
persistent task routes (`/api/agent/tasks`, with approve/reject for write tools).

## Growing

What it learns by itself is described in `docs/LAB.md` (the learning room). Here:

- Up to two of its own notes that fit what was just said go into the prompt, and so does the
  record of what it studied. That record is all it may claim when asked how it has improved.
- When it says it does not know something an encyclopaedia would, it may add a `gap` block. Only
  the topic is kept, never the conversation, and it is studied before anything else.
- On opening, the page says what was learned since last time. `GET /api/companion/learned` gives
  counts and titles without the password; the notes themselves need it.
- A skill written overnight is tested by the phone once the lab is unlocked in that tab, then offered.

## When no answer comes

A malformed tool block is read as well as it can be. A turn that ends without words gets one more
model pass, and a model that says nothing hands over to the next one. The page tries once more by
itself, then names the reason and shows a retry button.

## Reading a real answer (/api/companion/selftest)

One answer from the real model with the real prompt, to a fixed question: `?ask=` `limits`,
`order`, `learn`, `english`, `unknown`, `lookup`, `explain`, `research` or `code`; `&model=backup` asks the second model. It takes no
caller text and is charged like a normal turn. `/api/ai/selftest` does not test this model.

## Settings

The settings dialog is grouped: profile (name, how to address the owner), speaking style
(tone, how often it speaks first in a silence), **voice** (Athena mood, speed slider,
which voice path this device has, a one-tap test line, and the model download when one is
needed), and privacy/data (what leaves the phone, plus clearing the conversation history).
All of it is stored only on that phone; `settings.js` repairs damaged or old stored values
into the defaults instead of trusting them, and the lab's mirror page
(`/companion/check`) remains the deeper voice+ears test.

## The mirror (/companion/check)

The real model, Whisper and the Burmese voice cannot run on a development machine. The
mirror runs them on the owner's phone: the voice says a line, the ears hear it back, and
the match is scored. A high score proves both work; a low one does not say which failed.
The report is text, to paste to whoever is fixing things.

`npm run rehearse` runs the page locally with SCRIPTED replies. It tests the
conversation loop, never the quality of the AI.

## Now, pictures, links and new abilities

- **Weather, exchange rates, headlines** come from Open-Meteo, open.er-api.com and BBC RSS
  (`src/companion/live.js`). A plain question is recognised before the model is asked, so it takes one
  answer instead of two. The kyat rate is a published reference rate, not the money changers' rate.
- **ပုံ** sends a photo the owner picks, made smaller on the phone first. It goes to Workers AI with
  each question until it is put away, and is not stored. Drawing uses FLUX on Workers AI.
- **Links** open YouTube, a map, Google, a call, a message or mail, always with the owner's own tap.
- **What it cannot do** goes to the main goal, see `docs/LAB.md`.

### What's new (`public/companion/whatsnew.js`)

Updates used to land silently. The settings dialog now carries an **အသစ်ထည့်ထားတာတွေ**
section listing each shipped change in plain Burmese (newest first), and the
**ပြင်ဆင်ရန်** button is badged with the count of entries not yet seen. Opening the
settings shows the badges once and marks the list seen on this device
(`companion-whatsnew-seen`). Coding sessions add an entry in the same PR that ships
the feature. The privacy group also links straight to the lab's backup section
(`/lab#backup`), where the owner's secret-key backup lives — the lab opens that room
and scrolls to Backup when arriving with the `#backup` hash.
