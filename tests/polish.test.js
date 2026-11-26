/**
 * Stage 11 — the polish contract: the page speaks through sheets and toasts
 * instead of window.prompt/confirm, shows a typing indicator, renders rich
 * answers, and the system prompt asks for a professional, tidy register.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { htmlPage } from "../src/ui/page.js";
import { htmlEmbed } from "../src/ui/embed.js";
import { buildSystemPrompt } from "../src/config/owner.js";

function script(page) {
  const match = /<script>([\s\S]*?)<\/script>/i.exec(page);
  assert.ok(match, "the page must contain one inline script block");
  return match[1];
}

test("POL-1: no browser chrome dialogs remain on the page", () => {
  const js = script(htmlPage());
  assert.ok(!/window\.prompt/.test(js), "window.prompt must be gone — use the in-page sheet");
  assert.ok(!/window\.confirm/.test(js), "window.confirm must be gone — use askConfirm");
  assert.match(js, /function askText\(/, "the sheet dialog must exist");
  assert.match(js, /function askConfirm\(/);
});

test("POL-2: the page shows a typing indicator and toasts", () => {
  const page = htmlPage();
  const js = script(page);
  assert.match(js, /classList\.add\("typing"\)/);
  assert.match(js, /class\.remove\("typing"\)|classList\.remove\("typing"\)/);
  assert.match(js, /"toast"/, "transient messages must be toasts, not transcript clutter");
});

test("POL-3: answers render rich text as DOM — createElement only", () => {
  for (const [label, page] of [["page", htmlPage()], ["embed", htmlEmbed()]]) {
    const js = script(page);
    assert.match(js, /var richToTokens = \(function richToTokens/, `${label}: the tokenizer must be embedded`);
    assert.match(js, /function renderRich\(/, `${label}: the renderer must exist`);
    assert.ok(!/\.innerHTML\s*=/.test(js), `${label}: innerHTML is forbidden`);
    assert.ok(!/\beval\s*\(/.test(js), `${label}: eval is forbidden`);
  }
});

test("POL-4: the system prompt asks for a professional, tidy register", () => {
  const prompt = buildSystemPrompt({ OWNER_NAME: "Aung" }, false, "", {
    question: "hi",
    style: { corrections: [], preferences: [] },
  });
  assert.match(prompt, /professional assistant/);
  assert.match(prompt, /Never one long wall of text/);
  assert.match(prompt, /real code blocks/, "the prompt must tell the model the page renders code");
  assert.match(prompt, /complete sentences/);
  assert.match(prompt, /warm, composed register/);
  // The honesty paragraph is untouched by the tone work.
  assert.match(prompt, /Never invent facts/);
});
