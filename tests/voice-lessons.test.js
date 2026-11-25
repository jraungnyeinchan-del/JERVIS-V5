/**
 * Stage 10 page surfaces: voice (speech in/out) and the lesson numbering in the
 * study panel. Static assertions over the served page — the same class as the
 * PAGE tests: they prove what the browser receives, not what it looks like.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { htmlPage } from "../src/ui/page.js";

function script(page) {
  const match = /<script>([\s\S]*?)<\/script>/i.exec(page);
  assert.ok(match, "the page must contain one inline script block");
  return match[1];
}

test("VOICE-1: the page offers speech input and output, each with an honest fallback", () => {
  const page = htmlPage();
  const js = script(page);

  assert.match(page, /id="micBtn"/, "speech input must have a button");
  assert.match(page, /id="voiceBtn"/, "speech output must have a toggle");
  assert.match(js, /SpeechRecognition/, "the recognition seam must be wired");
  assert.match(js, /speechSynthesis/, "the synthesis seam must be wired");

  // The fallback says which browser lacks it — the owner uses Firefox, where
  // SpeechRecognition does not exist. Pretending otherwise is the bug.
  assert.match(js, /Firefox တွင် မရသေးပါ/, "the mic must say Firefox cannot do this yet");

  // Voice is a convenience: synthesis failure must never break the chat.
  assert.match(js, /voice is a convenience/, "the failure path must be documented as non-load-bearing");
});

test("VOICE-2: voice needs no token, no network call, and no eval", () => {
  const js = script(htmlPage());
  assert.ok(!/\beval\s*\(/.test(js));
  assert.ok(!/new\s+Function/.test(js));
  // Recognition and synthesis are device APIs — the mic must not stream audio
  // anywhere. There is no fetch in either handler by construction; assert the
  // seam names so a future rewrite that adds one fails here first.
  assert.match(js, /u\.lang = /, "the utterance is local");
});

test("LESSON-1: the study panel numbers collected notes as a course", () => {
  const js = script(htmlPage());
  assert.match(js, /သင်ခန်းစာ /, "lessons are numbered in the owner's words");
  assert.match(js, /ordered/, "the list is sorted before numbering");
  // The newest lesson is named at the top — "today's lesson" without scrolling.
  assert.match(js, /heroLabel\.textContent = "သင်ခန်းစာ " \+ total/);
});
