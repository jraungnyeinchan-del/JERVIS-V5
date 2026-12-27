// ADV-* : Design Arena findings that still apply after the root page was
// deleted (2026-12-27): the ui-facts extractor now reads the embed widget's
// tokens, and the contrast math stays pinned. (ADV-1..4 pinned the deleted
// page's reading column, auto-follow, sheets and icon buttons.)
import { test } from "node:test";
import assert from "node:assert/strict";

import { analyze, contrast } from "../design-arena-bridge/tools/ui-facts.mjs";

test("ADV-5: ui-facts reports real tokens and honest contrast", () => {
  const facts = analyze();
  assert.strictEqual(facts.dark_anchor, "#0b0f14", "the anchor is now the embed widget's background");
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
