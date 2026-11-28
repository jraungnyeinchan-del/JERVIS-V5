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
  assert.match(page, /\.msg\.note\.good\{border-left:3px solid var\(--ok\)\}/);
  assert.match(page, /\.msg\.note\.bad\{border-left:3px solid var\(--err\)\}/);
  assert.match(js(), /function resultNote\(good, message\)/);
});

test("PF-2: the phrase verdict says right or wrong, in words, and stays", () => {
  const s = js();
  assert.match(s, /✅ သော့စကား မှန်ပါသည်/);
  assert.match(s, /❌ သော့စကား မှားပါသည်/);
  assert.match(s, /resultNote\(true, "✅ သော့စကား/);
  assert.match(s, /resultNote\(false, "❌ သော့စကား/);
});

test("PF-3: the unlock panel stays open until the verdict arrives", () => {
  const s = js();
  const doUnlock = /function doUnlock\(\) \{([\s\S]*?)\n  \}/.exec(s);
  assert.ok(doUnlock, "doUnlock must exist");
  assert.ok(!/unlockPanel\.hidden = true/.test(doUnlock[1]),
    "doUnlock must not close the panel before the answer");
  assert.match(s, /setLockUI\("unlocked"\);[\s\S]{0,120}unlockPanel\.hidden = true;/,
    "the success path closes the panel after the verdict");
  assert.match(s, /မှားပါသည်[\s\S]{0,80}phraseEl\.focus\(\)/,
    "a wrong phrase keeps the panel open and focuses the input for retry");
});

test("PF-4: saving and forgetting the token confirm themselves persistently", () => {
  const s = js();
  assert.match(s, /resultNote\(true, "✅ token သိမ်းပြီးပါပြီ/);
  assert.match(s, /resultNote\(false, "❌ ရိုက်ထားတာ token မဟုတ်ပါ/);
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
