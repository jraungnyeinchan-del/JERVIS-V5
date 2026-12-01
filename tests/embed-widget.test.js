// EM-* : embed widget improvements driven by Design Arena round da-2026-11-27-002
// (accepted findings: Burmese typography parity, partial-reply preservation +
// manual retry, IME-safe Enter, conditional auto-follow, responsive composer,
// accessible names).
import { test } from "node:test";
import assert from "node:assert/strict";

import { htmlPage } from "../src/ui/page.js";
import { htmlEmbed } from "../src/ui/embed.js";

function script(page) {
  const match = /<script>([\s\S]*?)<\/script>/i.exec(page);
  assert.ok(match, "the page must contain one inline script block");
  return match[1];
}

test("EM-1: embed typography matches the main page's measured Burmese fix", () => {
  const css = htmlEmbed();
  assert.match(css, /line-break:normal/, "Myanmar syllables must stay whole");
  assert.match(css, /line-height:1\.95/, "stacked consonants need the taller line");
  assert.ok(!/line-break:strict/.test(css), "line-break:strict reintroduces the clipping");
});

test("EM-2: a failed stream keeps the partial reply and offers manual retry", () => {
  const js = script(htmlEmbed());
  assert.match(js, /function markIncomplete\(/);
  assert.match(js, /className = "retry"/, "a persistent retry action must exist");
  assert.match(js, /if \(ok && acc\) historyMsgs\.push/,
    "only completed replies join history; partials must not");
  assert.match(js, /markIncomplete\(reply, acc, text/,
    "both the HTTP-error and catch paths must preserve partial content");
});

test("EM-3: Enter never sends mid-IME on either page", () => {
  for (const [label, page] of [["page", htmlPage()], ["embed", htmlEmbed()]]) {
    const js = script(page);
    // The invariant, not one spelling: an in-flight input method must stop
    // Enter on both surfaces. Both accepted forms guard isComposing and the
    // Android IME keyCode 229 before any send.
    const guarded =
      /[!]e[.]isComposing && e[.]keyCode !== 229/.test(js) ||
      /e[.]isComposing [|][|] e[.]keyCode === 229/.test(js);
    assert.ok(guarded, label + ": Enter must not send while an input method is composing");
  }
});

test("EM-4: embed streaming uses conditional auto-follow", () => {
  const js = script(htmlEmbed());
  assert.match(js, /function nearBottom\(\)/);
  assert.match(js, /function followScroll\(\)/);
  assert.match(js, /renderRich\(reply, acc\);\s*followScroll\(\)/,
    "deltas must follow only near the bottom, with jump-to-latest otherwise");
});

test("EM-5: embed composer adapts to narrow frames and is named", () => {
  const page = htmlEmbed();
  assert.match(page, /@media \(max-width:420px\)/, "narrow frames need wider bubbles");
  assert.match(page, /flex-wrap:wrap/, "the composer must be able to stack");
  assert.match(page, /textarea\{[^}]*min-width:0/, "the textarea must shrink without overflow");
  assert.match(page, /id="input"[^>]*aria-label="/, "the textarea needs a programmatic name");
});

test("EM-6: main page inputs carry accessible names", () => {
  const page = htmlPage();
  assert.match(page, /id="input"[^>]*aria-label="/, "chat composer");
  assert.equal(page.includes('id="phrase"'), false, "the secret phrase field is gone (no-secrets)");
  assert.match(script(page), /input\.setAttribute\("aria-label", title\)/, "sheet input");
});
