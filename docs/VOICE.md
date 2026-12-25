# ATHENA — JERVIS's voice

Identity: **JERVIS Athena** — a synthetic young-adult feminine voice: intelligent, warm,
friendly, confident. Burmese clear and naturally paced; English clear neutral US. Moods:
`balanced` (warm, natural), `bright` (a little faster and higher), `calm` (a little slower
and lower). The owner picks the mood in the companion's Settings; it is kept on that device.

The Settings panel's voice section (`public/companion/settings.js` owns the persisted
values; `public/companion/mouth.js` owns playback) shows, in words, which path this
device will take — device voice, downloaded model ready, model cached on the phone, or
no Burmese voice yet — and an **အသံ စမ်းမယ်** (test voice) button speaks one sample line
with the mood and speed currently picked, before anything is saved. Speed is a slider
(0.70×–1.40×, snapped to 0.05 steps) with its value shown beside it; older stored
speeds (0.85 / 1 / 1.15) snap onto the same steps, so nothing resets on update.

## What this honestly is

This is a voice **design brief**, not a trained proprietary voice model, and no real person's
voice is cloned. A truly unique, consistent voice across languages would need a licensed
multilingual base model and licence-clean training data.

What runs instead, on the phone, in order:

1. A **feminine, natural device voice** for the language — chosen by
   `public/companion/voice-profile.js` (e.g. Microsoft Nilar for Burmese, Ava/Jenny for
   English on Edge), shaped by the mood's rate and pitch. Nothing leaves the device.
2. Where the device has **no Burmese voice**, the on-device MMS-TTS model
   (`public/companion/tts-worker.js`): Meta MMS (`facebook/mms-tts-mya`), q8 ONNX,
   **CC BY-NC 4.0 — personal use only**, pinned revision, served same-origin by
   `/api/companion/voice-model` (`src/companion/models.js`) and SHA-256-checked in the page
   before use. The mood's rate shapes playback; pitch cannot be shaped on this path.

## What was not installed, and why

A Python/FastAPI starter using Microsoft Edge's online TTS endpoint was supplied with the
request. It is **not** part of JERVIS: the deployed JERVIS is a Cloudflare Worker with a
static page, so a Python server has nowhere to run for the phone, and the keyless Edge
endpoint is not something this deployment relies on (it has been reported refusing calls).
If a local voice studio is ever wanted on the owner's own computer, that starter belongs
there, behind its own auth — never exposed as-is on the public internet.

## Checking it

Settings’ **အသံ စမ်းမယ်** button is the quick check (does a voice come out at all?).
`/companion/check` (the mirror) speaks three Burmese lines with the voice and hears them
back with the ears, scoring how alike they are. The lab's engine scan
(`/api/companion/selftest?scan=1`, and the lab's **ပန်းတိုင်** room) reports whether the
voice model answers and which path the phone will take.
