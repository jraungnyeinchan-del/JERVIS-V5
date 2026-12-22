# The companion ("အဖော်") — /companion

A voice loop: listen → think → speak → listen, until the person taps နားမယ် or says so.
After a silence it speaks first (25 s, then doubling up to 5 min; `checkin` in `persona.js`).

| What | Where |
|---|---|
| Name, character, tones, topics, check-in rhythm | `public/companion/persona.js` (public file: nothing private) |
| Prompt | `src/companion/prompt.js` |
| Endpoints | `src/routes/companion.js` |
| Page | `public/companion.html`, `public/companion/*.js` |
| Model | `COMPANION_MODEL` in `wrangler.jsonc` (production AND staging) |

- **Brain:** SEA-LION v4 on Workers AI, falling back to the normal provider chain only
  if it fails before the first word. Same rate limit and daily cap as `/api/chat`.
- **Ears:** the browser's own recognition; if there is none, a clip goes to Whisper on
  Workers AI. This page therefore CAN send audio off the device, unlike the voice button on
  the main page (OWNER-NOTE rule 7). The settings panel says so. Nothing stores the audio.
- **Voice:** a Burmese voice the browser already has, otherwise MMS-TTS running on the
  phone (one download, about 50 MB with the runtime). Its licence is CC BY-NC 4.0:
  **personal use only, not for a commercial product.**
- **Reminders** are spoken only while the page is open. It cannot wake a closed phone.

## The mirror (/companion/check)

The real model, Whisper and the Burmese voice cannot run on a development machine. The
mirror runs them on the owner's phone: the voice says a line, the ears hear it back, and
the match is scored. A high score proves both work; a low one does not say which failed.
The report is text, to paste to whoever is fixing things.

`npm run rehearse` runs the page locally with SCRIPTED replies. It tests the
conversation loop, never the quality of the AI.
