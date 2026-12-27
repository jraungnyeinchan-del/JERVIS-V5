// ADV-* : Stage 12 polish driven by Design Arena round da-2026-11-27-001
// (accepted findings: reading column, conditional auto-follow, sheet a11y,
// labeled controls) plus the ui-facts extractor that future briefs attach.
import { test } from "node:test";
import assert from "node:assert/strict";

import { htmlPage } from "../src/ui/page.js";
import { analyze, contrast } from "../design-arena-bridge/tools/ui-facts.mjs";

function script(page) {
  const match = /<script>([\s\S]*?)<\/script>/i.exec(page);
  assert.ok(match, "the page must contain one inline script block");
  return match[1];
}

test("ADV-1: wide screens get a centred reading column", () => {
  const page = htmlPage();
  assert.match(
    page,
    /main\{\s*padding-inline:max\(14px, calc\(\(100% - 920px\) \/ 2\)\);\s*\}/,
    "the message column must be capped and centred on wide screens"
  );
});

test("ADV-2: streaming auto-follow is conditional, with jump-to-latest", () => {
  const js = script(htmlPage());
  assert.match(js, /function nearBottom\(\)/);
  assert.match(js, /function followScroll\(\)/);
  assert.match(js, /className = "jump"/, "the jump-to-latest control must exist");
  assert.match(js, /renderRich\(replyEl, replyText\);\s*followScroll\(\)/,
    "stream deltas must use followScroll, not the forced scrollDown");
  // explicit user actions keep the forced scroll
  assert.match(js, /activeReply = \{[\s\S]{0,400}?scrollDown\(\)/);
});

test("ADV-4: every control on the clean page carries an accessible name", () => {
  const page = htmlPage();
  // Text-bearing controls name themselves; the textarea and the jump control
  // (built at runtime) carry explicit labels.
  for (const id of ["send", "stop", "newchat"]) {
    assert.match(page, new RegExp('id="' + id + '"[^>]*>[^<]+<'), id + " has visible text");
  }
  assert.match(page, /id="input"[^>]*aria-label="[^"]+"/, "composer needs a programmatic name");
  assert.match(script(page), /setAttribute\("aria-label", "အောက်ဆုံးသို့ သွားမည်"\)/, "jump control is labelled");
});

test("ADV-5: ui-facts reports real tokens and honest contrast", () => {
  const facts = analyze();
  assert.strictEqual(facts.dark_anchor, "#0a0a0a", "the dark anchor must match the code");
  assert.ok(facts.tokens.fg && facts.tokens.bg && facts.tokens.accent);
  assert.ok(facts.contrast_table.length >= 10);
  for (const row of facts.contrast_table) {
    assert.ok(row.ratio > 1 && row.ratio <= 21, row.label + ": impossible ratio");
    assert.strictEqual(row.pass, row.ratio >= row.min, row.label + ": pass flag must match math");
  }
  assert.strictEqual(facts.inventory.innerHTML_writes, 0, "innerHTML stays forbidden");
  assert.strictEqual(facts.inventory.window_prompt_confirm, 0, "browser chrome dialogs stay gone");
});

test("ADV-6: contrast math is correct on known pairs", () => {
  assert.strictEqual(contrast("#ffffff", "#000000"), 21);
  assert.strictEqual(contrast("#000000", "#000000"), 1);
  // #777777 on white is the classic 4.48-ish near-miss; verify the formula moves
  assert.ok(contrast("#767676", "#ffffff") >= 4.5);
  assert.ok(contrast("#787878", "#ffffff") < 4.5);
});
