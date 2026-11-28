// WD-* : the composer can never die quietly. A stalled stream (VPN, mobile
// handoff) once hung read() forever — busy stayed true, the send button stayed
// disabled, and every later message vanished with no trace. The watchdog turns
// that into a visible, retryable failure, and no early-return stays silent.
import { test } from "node:test";
import assert from "node:assert/strict";

import { htmlPage } from "../src/ui/page.js";

function js() {
  return /<script>([\s\S]*?)<\/script>/i.exec(htmlPage())[1];
}

test("WD-1: a 90-second stream watchdog exists and kills the connection", () => {
  const s = js();
  assert.match(s, /watchdogFail = new Promise/);
  assert.match(s, /90000/);
  assert.match(s, /ကွန်ရက် ပြတ်နေသည် — ၉၀ စက္ကန့် အဖြေ မလာပါ/);
  assert.match(s, /inflight\.abort\(\)/, "the stalled connection is aborted, not just abandoned");
});

test("WD-2: the read loop races the watchdog and re-arms on every chunk", () => {
  const s = js();
  assert.match(s, /Promise\.race\(\[pump\(\), watchdogFail\]\)/);
  assert.match(s, /decoder\.decode\(r\.value, \{ stream: true \}\);\s*watchdogArm\(\);/,
    "bytes arriving reset the timer — only a true stall trips it");
});

test("WD-3: a watchdog failure keeps partial answers and offers the retry", () => {
  const s = js();
  // The watchdog rejects into the normal catch, whose partial path keeps the
  // text and attaches the retry; the empty path shows a persistent failure.
  assert.match(s, /replyEl\.isConnected && replyText\) \{[\s\S]{0,160}attachRetry\(replyEl, text\)/);
  assert.match(s, /failNote\("ဆက်သွယ်မှု မအောင်မြင်ပါ · " \+ msg, text\)/);
});

test("WD-4: no busy-return is silent anywhere", () => {
  const s = js();
  const blocks = s.match(/note\("ဖြေဆဲ ဖြစ်နေသည်/g) || [];
  assert.ok(blocks.length >= 3,
    "send, retry and new-chat each say something when busy, found " + blocks.length);
});

test("WD-5: the agent request times out and reports failures persistently", () => {
  const s = js();
  assert.match(s, /agentCtl = new AbortController\(\)/);
  assert.match(s, /agentTimer = setTimeout\(function \(\) \{ agentCtl\.abort\(\); \}, 90000\)/);
  assert.match(s, /signal: agentCtl\.signal/);
  assert.match(s, /failNote\("Agent · " \+ o\.s/);
  assert.match(s, /failNote\("ဆက်သွယ်၍ မရပါ — ကွန်ရက်\/VPN/);
  assert.match(s, /clearTimeout\(agentTimer\)/);
});
