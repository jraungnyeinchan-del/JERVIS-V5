// TH-* : theme switch + build stamp (owner asks: "theme တွေ အစ အကုန် အဆင်ပြေ").
// The light theme must not trade readability for looks: every text pair the
// theme sets is measured against WCAG 4.5:1 with the bridge's contrast tool.
import { test } from "node:test";
import assert from "node:assert/strict";

import { htmlPage } from "../src/ui/page.js";
import { healthHandler } from "../src/routes/system.js";
import { contrast } from "../design-arena-bridge/tools/ui-facts.mjs";

test("TH-1: the page ships a light theme, a toggle and per-device memory", () => {
  const page = htmlPage();
  assert.match(page, /\[data-theme="light"\]\{/, "a light palette block must exist");
  assert.match(page, /id="themeBtn"/, "the theme toggle must exist");
  const js = /<script>([\s\S]*?)<\/script>/i.exec(page)[1];
  assert.match(js, /var THEME_KEY = "jervis\.theme"/);
  assert.match(js, /function applyTheme\(/);
  assert.match(js, /localStorage\.setItem\(THEME_KEY, next\)/);
});

test("TH-2: the light palette keeps every tested pair at 4.5:1 or better", () => {
  const block = /\[data-theme="light"\]\{([^}]*)\}/.exec(htmlPage());
  assert.ok(block, "the light palette block must be parseable");
  const tokens = {};
  for (const match of block[1].matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)) {
    tokens[match[1]] = match[2];
  }
  for (const name of ["bg", "panel", "fg", "dim", "accent"]) {
    assert.ok(tokens[name], "token --" + name + " must be set by the light theme");
  }
  const pairs = [
    ["fg", "bg"], ["fg", "panel"], ["dim", "bg"], ["dim", "panel"], ["accent", "bg"],
  ];
  for (const [a, b] of pairs) {
    const ratio = contrast(tokens[a], tokens[b]);
    assert.ok(ratio >= 4.5, a + " on " + b + " must reach 4.5:1, got " + ratio.toFixed(2));
  }
});

test("TH-3: health reports which UI build is actually deployed", async () => {
  const args = {
    config: { name: "JERVIS V5", version: "5.0.0", environment: "production" },
    capabilities: {},
    routes: [],
    startedAt: Date.now(),
    env: {},
  };
  const first = await (await healthHandler({}, args)).json();
  const second = await (await healthHandler({}, args)).json();
  assert.match(first.build.ui_hash, /^[0-9a-f]{8}$/, "the stamp is a short hex hash");
  assert.strictEqual(first.build.ui_hash, second.build.ui_hash, "the stamp is stable");
});
