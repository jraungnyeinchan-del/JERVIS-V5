/**
 * Tests for the Brain Showroom (/showroom) and the anywhere-embed chat page
 * (/embed) — the two "chat everywhere" surfaces.
 *
 * What these tests pin:
 *   - the frame policy is exactly as designed: the showroom cannot be framed
 *     (clickjacking a page that shows the owner's facts is a real risk) while
 *     /embed exists precisely TO be framed — and every other security header
 *     is identical between the two, because one accidental difference there
 *     is how "embeddable" quietly turns into "insecure";
 *   - the embed token travels in the URL fragment only. The fragment is never
 *     sent to the server; the page moves it into localStorage once and strips
 *     it from the address bar. The HTML itself therefore contains NO token;
 *   - both inline scripts are valid JavaScript (same failure class as PAGE-6:
 *     a `\n` inside the page template literal becomes a real newline in the
 *     browser's JS string and kills the script);
 *   - neither page uses innerHTML, eval or new Function — the showroom shows
 *     DB content and the embed shows model output; both are untrusted text.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { callWorker, AUTH_TOKEN } from "./helpers.js";

const AUTH = { authorization: `Bearer ${AUTH_TOKEN}` };

function checkInlineScripts(html, label) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 1, `${label}: page must contain an inline script`);
  return scripts.map((m) => m[1]);
}

async function assertParses(js, label) {
  const { writeFileSync, unlinkSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const tmp = new URL(`./.inline-${process.pid}-${Math.random().toString(36).slice(2, 7)}.mjs`, import.meta.url);
  writeFileSync(tmp, js);
  try {
    const result = spawnSync(process.execPath, ["--check", tmp.pathname], { encoding: "utf8" });
    assert.equal(result.status, 0, `${label}: invalid JS: ${result.stderr}`);
  } finally {
    try { unlinkSync(tmp); } catch { /* already gone */ }
  }
}

test("SHOW-1: /showroom serves the Brain Showroom, framed by nobody", async () => {
  const { res, text } = await callWorker("/showroom");
  assert.equal(res.status, 200);
  const csp = res.headers.get("content-security-policy") || "";
  assert.match(csp, /frame-ancestors 'none'/, "the showroom must refuse to be framed");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.match(text, /Brain Showroom/);
  assert.match(text, /state\(\)/, "the state contract must be explained");
  assert.match(text, /context\(\)/, "the context contract must be explained");
  assert.match(text, /facts_locked/, "locked mode must be stated, not hidden");
});

test("SHOW-2: /embed is the same page security-wise except for framing", async () => {
  const shop = await callWorker("/showroom");
  const emb = await callWorker("/embed");
  assert.equal(emb.res.status, 200);

  const csp = emb.res.headers.get("content-security-policy") || "";
  assert.match(csp, /frame-ancestors \*/, "the embed page must accept frames");
  assert.ok(!/frame-ancestors 'none'/.test(csp));
  assert.equal(emb.res.headers.get("x-frame-options"), null, "no frame denial on /embed");

  // Everything else must be byte-identical between the two policies.
  const normalize = (s) => s.replace(/frame-ancestors [^;]+;?/, "").replace(/\s+/g, " ").trim();
  assert.equal(normalize(csp), normalize(shop.res.headers.get("content-security-policy") || ""));
  for (const h of ["content-type-options", "referrer-policy", "permissions-policy", "cross-origin-opener-policy"]) {
    assert.equal(emb.res.headers.get(h), shop.res.headers.get(h), `${h} must match`);
  }
});

test("SHOW-3: the embed token lives in the fragment and never in the HTML", async () => {
  const { res, text } = await callWorker("/embed#t=secret-token-value");
  assert.equal(res.status, 200);
  // A hash is not sent to the server, so the response cannot echo it — prove it.
  assert.ok(!text.includes("secret-token-value"), "the fragment token must never reach the HTML");
  assert.match(text, /#t=/, "the fragment mechanism must be implemented");
  assert.match(text, /replaceState/, "the page must strip the fragment from the address bar");
  assert.match(text, /localStorage/, "the token must be kept locally afterwards");
});

test("SHOW-4: both inline scripts are valid JS and never assign untrusted HTML", async () => {
  const shop = await callWorker("/showroom");
  const emb = await callWorker("/embed");
  for (const [label, page] of [["showroom", shop.text], ["embed", emb.text]]) {
    for (const js of checkInlineScripts(page, label)) {
      await assertParses(js, label);
      assert.ok(!/\.innerHTML\s*=/.test(js), `${label}: innerHTML assignment is forbidden`);
      assert.ok(!/\beval\s*\(/.test(js), `${label}: eval is forbidden`);
      assert.ok(!/new\s+Function/.test(js), `${label}: new Function is forbidden`);
      assert.ok(!/document\.write/.test(js), `${label}: document.write is forbidden`);
    }
  }
});

test("SHOW-5: the showroom explains the chat-everywhere mechanism honestly", async () => {
  const { text } = await callWorker("/showroom");
  assert.match(text, /embed#t=/, "the usage form must be shown");
  assert.match(text, /iframe/);
  assert.match(text, /fragment/, "why the fragment is used must be said");
  assert.match(text, /ကိုယ်ပိုင် စာမျက်နှာများတွင်သာ/, "the risk boundary must be stated in the owner's words");
});
