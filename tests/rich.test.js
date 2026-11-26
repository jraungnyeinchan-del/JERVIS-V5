/**
 * The rich-text tokenizer (src/ui/rich.js) — the tidy rendering layer.
 *
 * Safety lives HERE: the tokenizer only ever emits plain-string tokens and the
 * page builds DOM with createElement/textContent, so model output can never
 * become markup. These tests pin both the formatting subset and that rule.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { richToTokens, RICH_TOKENIZER_SRC } from "../src/ui/rich.js";

test("RICH-1: block structure — headings, lists, quotes, rules, paragraphs", () => {
  const tokens = richToTokens(
    ["# ခေါင်းစဉ်", "စာပိုဒ် တစ်ခု", "", "- အချက် ၁", "* အချက် ၂", "1. ပထမ", "2) ဒုတိယ", "> ကိုးကား", "---", "နောက်ဆုံး"].join("\n")
  );
  const kinds = tokens.map((t) => t.t);
  assert.deepEqual(kinds, ["h", "p", "li", "li", "li", "li", "quote", "hr", "p"]);
  assert.equal(tokens[0].level, 1);
  assert.equal(tokens[2].ordered, false);
  assert.equal(tokens[4].ordered, true);
  assert.equal(tokens[4].n, "1");
});

test("RICH-2: inline runs — bold, italic, code", () => {
  const [p] = richToTokens("ပုံမှန် **အထူး** နဲ့ *စိတ်* နဲ့ `code` ပါ");
  assert.deepEqual(p.parts, [
    { k: "text", v: "ပုံမှန် " },
    { k: "b", v: "အထူး" },
    { k: "text", v: " နဲ့ " },
    { k: "i", v: "စိတ်" },
    { k: "text", v: " နဲ့ " },
    { k: "c", v: "code" },
    { k: "text", v: " ပါ" },
  ]);
});

test("RICH-3: fenced code is literal — no inline marks inside", () => {
  const [code] = richToTokens("```python\nx = a // b  # comment\n**not bold**\n```");
  assert.equal(code.t, "code");
  assert.equal(code.text, "x = a // b  # comment\n**not bold**");
});

test("RICH-4: an unterminated fence is shown as code, never swallowed", () => {
  const [code] = richToTokens("```\nconsole.log('#n');");
  assert.equal(code.t, "code");
  assert.match(code.text, /console\.log/);
});

test("RICH-5: single newlines inside a paragraph survive (pre-wrap rendering)", () => {
  const [p] = richToTokens("line one\nline two");
  assert.equal(p.t, "p");
  assert.match(p.parts[0].v, /line one\nline two/);
});

test("RICH-6: HTML in model output is always plain text, never markup", () => {
  const [p] = richToTokens('<img src=x onerror="alert(1)"> and <script>evil()</script>');
  for (const part of p.parts) {
    assert.equal(part.k, "text", "HTML must never become an inline run");
  }
  // The token carries the raw string as TEXT; the page assigns it with
  // textContent, so it displays as visible characters and executes nothing.
  assert.match(p.parts.map((x) => x.v).join(""), /<img src=x onerror/);
});

test("RICH-7: unterminated inline markers stay literal", () => {
  const [p] = richToTokens("ပြီးမပြီး **မပါ");
  assert.deepEqual(p.parts, [{ k: "text", v: "ပြီးမပြီး **မပါ" }]);
  const [p2] = richToTokens("odd `tick");
  assert.deepEqual(p2.parts, [{ k: "text", v: "odd `tick" }]);
});

test("RICH-8: the embedded page copy behaves identically to the module", () => {
  // The page embeds RICH_TOKENIZER_SRC; if the two ever drift, the browser and
  // the tests would disagree about what a tidy answer looks like.
  const embedded = new Function("return " + RICH_TOKENIZER_SRC)();
  const sample = "# h\n- item `c` and **b**\n\n```\nx\n```";
  assert.deepEqual(embedded(sample), richToTokens(sample));
});

test("RICH-9: empty and whitespace input produce no tokens", () => {
  assert.deepEqual(richToTokens(""), []);
  assert.deepEqual(richToTokens("  \n\n  "), []);
  assert.deepEqual(richToTokens(null), []);
});
