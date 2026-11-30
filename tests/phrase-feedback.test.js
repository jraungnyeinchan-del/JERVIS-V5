// PF-* : explicit right/wrong verdicts (owner requirement: "Key word က မှန်ရင်
// မှန်တယ်၊ မှားရင် မှားတယ် ပြ"). Every confirmable action — phrase unlock,
// token save, AI self-test — leaves a persistent, colour-coded verdict in the
// log. Nothing important lives in a six-second toast anymore.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { htmlPage } from "../src/ui/page.js";

function js() {
  return /<script>([\s\S]*?)<\/script>/i.exec(htmlPage())[1];
}

test("PF-1: verdicts are persistent notes with visible good/bad styling", () => {
  const page = htmlPage();
  assert.match(page, /\.msg\.note\.good\{border-left:4px solid var\(--fg\)\}/);
  assert.match(page, /\.msg\.note\.bad\{background:var\(--fg\); color:var\(--bg\); border-color:var\(--fg\); font-weight:700\}/);
  assert.match(js(), /function resultNote\(good, message\)/);
});

test("PF-2: there is no phrase verdict left to show (no-secrets)", () => {
  const s = js();
  assert.equal(s.includes("သော့စကား မှန်ပါသည်"), false);
  assert.equal(s.includes("သော့စကား မှားပါသည်"), false);
});

test("PF-3: there is no unlock panel to keep open (no-secrets)", () => {
  const s = js();
  assert.equal(s.includes("doUnlock"), false);
  assert.equal(s.includes("unlockPanel"), false);
});

test("PF-4: nothing claims to save or forget a token (no-secrets)", () => {
  const s = js();
  assert.equal(s.includes("✅ token သိမ်းပြီးပါပြီ"), false);
  assert.equal(s.includes("token ဖျက်ပြီးပါပြီ"), false);
});

test("PF-5: the AI self-test result no longer lives in a toast", () => {
  const s = js();
  assert.match(s, /var box = failNote\("AI စမ်းသပ်နေသည်/);
  assert.match(s, /"✅ AI အလုပ်လုပ်သည်/);
  assert.match(s, /"❌ AI မအလုပ်လုပ်ပါ/);
});

test("PF-6: the probe compares bundle-vs-bundle hashes across both workers", () => {
  const yml = readFileSync(".github/workflows/probe.yml", "utf8");
  assert.match(yml, /wrangler deploy --dry-run --outdir probe-build/);
  assert.match(yml, /jervis-v5new\.jr-aungnyeinchan\.workers\.dev/);
  assert.match(yml, /ungnyeinchan\.workers\.dev/);
  assert.match(yml, /probe\/build\.json/);
});
