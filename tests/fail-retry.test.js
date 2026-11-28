// FR-* : failure-record reliability (Design Arena round 2, accepted) — a failed
// turn must leave a persistent, actionable trace; nothing vanishes silently.
import { test } from "node:test";
import assert from "node:assert/strict";

import { htmlPage } from "../src/ui/page.js";
import { getCapabilities } from "../src/config/app.js";

function script(page) {
  const match = /<script>([\s\S]*?)<\/script>/i.exec(page);
  assert.ok(match, "the page must contain one inline script block");
  return match[1];
}

const js = () => script(htmlPage());

test("FR-1: the page has persistent failure notes and a manual retry", () => {
  assert.match(js(), /function failNote\(/);
  assert.match(js(), /function attachRetry\(/);
  assert.match(js(), /"↻ ထပ်စမ်း"/, "the retry control must exist");
});

test("FR-2: an empty 200 answer no longer deletes the bubble silently", () => {
  const s = js();
  assert.ok(!/\} else if \(replyEl\.isConnected\) replyEl\.remove\(\);/.test(s),
    "the silent remove on empty completion must be gone");
  assert.match(s, /replyEl\.remove\(\);\s*failNote\("အဖြေ မရပါ/,
    "an empty answer must produce a persistent note");
});

test("FR-3: retry undoes the unanswered user turn and re-sends cleanly", () => {
  const s = js();
  assert.match(s, /history\.length && history\[history\.length - 1\]\.role === "user"\) history\.pop\(\)/);
  assert.match(s, /input\.value = retryText;\s*send\(\);/);
});

test("FR-4: every failure path leaves a record (no bare toast-only errors)", () => {
  const s = js();
  const failNotes = s.match(/failNote\(/g) || [];
  assert.ok(failNotes.length >= 7,
    "expected failNote/attachRetry coverage across HTTP, stream, empty and catch paths, got " + failNotes.length);
  assert.ok((s.match(/attachRetry\(/g) || []).length >= 3,
    "partial-reply paths must offer the retry in place");
});

test("FR-5: the composer stacks on narrow screens with usable touch targets", () => {
  const page = htmlPage();
  assert.match(page, /\.composer\{[^}]*flex-wrap:wrap/, "the composer must wrap");
  assert.match(page, /textarea\{[^}]*min-width:0/, "the textarea must shrink without overflow");
  assert.match(page, /button\{[^}]*min-height:46px/, "buttons keep a 46px touch target");
});

test("FR-6: health capabilities answer 'will JERVIS reply at all' honestly", () => {
  const caps = getCapabilities({});
  assert.strictEqual(typeof caps.ai_keyless.configured, "boolean");
  assert.ok(caps.ai_primary && "configured" in caps.ai_primary);
  assert.ok(caps.ai_fallback && "configured" in caps.ai_fallback);
  const withAi = getCapabilities({ AI: { run() {} } });
  assert.strictEqual(withAi.ai_keyless.configured, true, "a bound AI binding counts as configured");
});
