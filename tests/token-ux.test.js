// TU-* : the token request must be unmissable. The owner reported "API key
// မတောင်းဘူး" while the page only showed a six-second hint — so every path that
// needs the token now leaves a permanent note and opens the panel in view.
// Plus: the probe gains a "web pilot" leg (chat + build-stamp check) so the
// agent can test the live site from the outside without a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { htmlPage } from "../src/ui/page.js";

function js() {
  return /<script>([\s\S]*?)<\/script>/i.exec(htmlPage())[1];
}

test("TU-1: first run without a token opens the panel and leaves a permanent note", () => {
  const s = js();
  assert.match(s, /if \(!token\(\)\) \{\s*setupEl\.hidden = false;\s*failNote\("API token မထည့်ရသေးပါ/);
  assert.ok((s.match(/scrollIntoView/g) || []).length >= 2, "the panel is scrolled into view where it opens");
});

test("TU-2: sending without a token is a persistent request, not a toast", () => {
  const s = js();
  assert.match(s, /if \(!t\) \{[\s\S]{0,300}failNote\("API token မရှိပါ/);
});

test("TU-3: a rejected (401) token scrolls the owner to the fix", () => {
  const s = js();
  const seg = /401[\s\S]{0,400}scrollIntoView/.exec(s);
  assert.ok(seg, "the 401 path must bring the token panel into view");
});

test("TU-4: the probe can test the live site like the phone", () => {
  const yml = readFileSync(".github/workflows/probe.yml", "utf8");
  assert.match(yml, /Talk to the live site like the phone/);
  assert.match(yml, /POST "\$URL\/api\/chat"/);
  assert.match(yml, /skipped:"missing_secrets"/);
  assert.match(yml, /Verify the live UI matches this commit/);
  assert.match(yml, /rm -f probe\/chat-reply\.txt/, "raw answers are never committed — counts only");
});
