// CLEAN-* : the owner-directed rebuild of the root page (2026-12-27).
// The old JERVIS page — header icon buttons, memory/builder/study/style/
// self-check panels, status chip, starter chips, photo attach, mic and agent
// buttons — was deleted and replaced with a clean chat page: a log, a
// composer, and two worded doors back to the companion and the lab. These
// tests pin both halves: the clutter stays gone, and the chat core works.
import { test } from "node:test";
import assert from "node:assert/strict";

import { htmlPage } from "../src/ui/page.js";

function script(page) {
  const match = /<script>([\s\S]*?)<\/script>/i.exec(page);
  assert.ok(match, "the page must contain one inline script block");
  return match[1];
}

test("CLEAN-1: none of the deleted page's chrome survives", () => {
  const page = htmlPage();
  const goneIds = [
    "memBtn", "buildBtn", "studyBtn", "styleBtn", "checkBtn", "showBtn",
    "themeBtn", "talkBtn", "labBtn", "status", "attach", "file", "preview",
    "previewImg", "removeImg", "micBtn", "voiceBtn", "agentBtn", "exportBtn",
    "starters", "buildFoot", "selftest", "memPanel", "builderPanel",
    "studyPanel", "stylePanel", "checkPanel", "setup", "sieveList",
    "sieveClear", "sieveHead",
  ];
  for (const id of goneIds) {
    assert.equal(page.includes('id="' + id + '"'), false, id + " belonged to the deleted page");
  }
  // The panels' machinery went with them — no dead code pretending otherwise.
  const js = script(page);
  for (const fn of ["loadFacts", "loadBuilder", "loadStudy", "loadStyle", "runCheck", "sendAgent", "downscale", "checkHealth", "applyTheme"]) {
    assert.equal(js.includes("function " + fn + "("), false, fn + " was deleted with its panel");
  }
});

test("CLEAN-2: the chat core is all that remains", () => {
  const page = htmlPage();
  assert.match(page, /id="log"/, "the conversation log");
  assert.match(page, /id="input"[^>]*aria-label="[^"]+"/, "the composer, labelled");
  assert.match(page, /id="send"/, "the send button");
  assert.match(page, /id="stop"[^>]*hidden/, "the stop button waits hidden");
  assert.match(page, /id="newchat"/, "a new chat stays one tap away");
  assert.match(page, /href="\/companion">အဖော်</, "the companion door, in words");
  assert.match(page, /href="\/lab">ဓာတ်ခွဲခန်း</, "the lab door, in words");
  const js = script(page);
  assert.match(js, /fetch\("\/api\/chat"/, "still the same backend");
  assert.match(js, /function send\(\)/);
  assert.match(js, /function parseFrames\(/);
});

test("CLEAN-3: the page is one small self-contained document", () => {
  const page = htmlPage();
  // The old page was ~110 KB of emitted HTML. A clean chat has no excuse to
  // be anywhere near that; the bound leaves room to grow, not to regrow.
  assert.ok(page.length < 45_000, "clean page stays small, got " + page.length + " bytes");
  assert.equal((page.match(/<script>/g) || []).length, 1, "exactly one inline script");
  assert.equal(/<script[^>]+src=/i.test(page), false, "no external script");
  assert.equal(/<link[^>]+href=["']https?:/i.test(page), false, "no remote stylesheet or font");
});

test("CLEAN-4: answers still arrive as text-built DOM, never as markup", () => {
  const page = htmlPage();
  const js = script(page);
  assert.equal(/\.innerHTML\s*=/.test(js), false, "streamed output is never assigned as HTML");
  assert.match(js, /function renderRich\(/, "markdown still renders as DOM");
  assert.match(js, /container\.textContent = ""/, "re-render clears with text, not markup");
});
