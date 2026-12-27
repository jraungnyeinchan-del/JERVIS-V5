/**
 * POL-* : the embed widget renders rich answers as DOM, and the system prompt
 * asks for a professional, tidy register. (POL-1/POL-2 pinned sheets, typing
 * indicators and toasts on the root page, deleted 2026-12-27. POL-3 used to
 * loop over page + embed; the page half went with the page.)
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { htmlEmbed } from "../src/ui/embed.js";
import { buildSystemPrompt } from "../src/config/owner.js";

function script(page) {
  const match = /<script>([\s\S]*?)<\/script>/i.exec(page);
  assert.ok(match, "the embed must contain one inline script block");
  return match[1];
}

test("POL-3: embed answers render rich text as DOM — createElement only", () => {
  const js = script(htmlEmbed());
  assert.match(js, /var richToTokens = \(function richToTokens/, "embed: the tokenizer must be embedded");
  assert.match(js, /function renderRich\(/, "embed: the renderer must exist");
  assert.ok(!/\.innerHTML\s*=/.test(js), "embed: innerHTML is forbidden");
  assert.ok(!/\beval\s*\(/.test(js), "embed: eval is forbidden");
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
