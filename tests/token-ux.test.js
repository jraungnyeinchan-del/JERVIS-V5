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

test("TU-1: first run asks for nothing at all (no-secrets)", () => {
  const s = js();
  assert.equal(s.includes("API token"), false, "the page never demands a token");
  assert.equal(s.includes("if (!token())"), false, "nothing is blocked on a token");
});

test("TU-2: sending without a token just sends (no-secrets)", () => {
  const s = js();
  assert.match(s, /function token\(\) \{ return ""; \}/);
  assert.equal(s.includes("API token မရှိပါ"), false);
});

test("TU-3: a 401 is reported persistently, with no panel to hunt for", () => {
  const s = js();
  assert.match(s, /res\.status === 401/);
  assert.match(s, /စာပို့ခွင့် မရပါ \(401\)/);
  assert.equal(s.includes("setupEl.hidden = false"), false, "no panel opens");
});

test("TU-4: the probe can test the live site like the phone", () => {
  const yml = readFileSync(".github/workflows/probe.yml", "utf8");
  assert.match(yml, /Talk to the live site like the phone/);
  assert.match(yml, /POST "\$URL\/api\/chat"/);
  assert.match(yml, /skipped:"missing_secrets"/);
  assert.match(yml, /Verify the live UI matches this commit/);
  assert.match(yml, /rm -f probe\/chat-reply\.txt/, "raw answers are never committed — counts only");
});
