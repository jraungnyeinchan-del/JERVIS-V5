#!/usr/bin/env node
// UI FACTS EXTRACTOR (design-arena-bridge tool)
//
// WHY: the first Design Arena round (da-2026-11-27-001) reviewed only a prose
// description and named "no source/facts supplied" as its top unknown. This
// tool turns the UI sources into a machine-checkable factsheet: design tokens,
// WCAG contrast of the real palette pairs, and an accessibility inventory.
// Future briefs attach this file so specialist advice starts from reality, and
// returned claims can be diffed against it automatically.
//
// Usage: node tools/ui-facts.mjs [--write <path>]
// Prints the factsheet JSON to stdout; --write also saves it.
// Zero dependencies; deterministic output for a given source tree.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", ".."); // repository root (tool lives in design-arena-bridge/tools)

/** WCAG relative luminance of a #rrggbb hex colour. */
export function relLum(hex) {
  const v = hex.replace("#", "");
  const chan = (i) => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan(0) + 0.7152 * chan(2) + 0.0722 * chan(4);
}

/** WCAG contrast ratio between two #rrggbb colours (1..21). */
export function contrast(a, b) {
  const la = relLum(a);
  const lb = relLum(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

export function analyze() {
  // The root page was deleted 2026-12-27 (owner: leave the companion home
  // screen as the original). page.js may not exist any more; tokens then come
  // from the embed widget, the remaining Worker-served UI.
  let page = "";
  try { page = readFileSync(join(ROOT, "src/ui/page.js"), "utf8"); } catch (e) { page = ""; }
  const embed = readFileSync(join(ROOT, "src/ui/embed.js"), "utf8");
  const rich = readFileSync(join(ROOT, "src/ui/rich.js"), "utf8");

  // Design tokens from the :root block (page first, embed as fallback).
  const tokens = {};
  const rootBlock = /:root\{([\s\S]*?)\}/.exec(page) || /:root\{([\s\S]*?)\}/.exec(embed);
  if (rootBlock) {
    for (const m of rootBlock[1].matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)) {
      tokens[m[1]] = m[2].toLowerCase();
    }
  }

  // Contrast pairs that matter on the real page: [label, fg, bg, minimum].
  // fg/bg are token names ("--fg") or literal hex colours.
  const hex = (nameOrHex) =>
    nameOrHex.startsWith("--") ? tokens[nameOrHex.slice(2)] : nameOrHex.toLowerCase();
  const PAIRS = [
    ["body text on page background", "--fg", "--bg", 4.5],
    ["body text on panel", "--fg", "--panel", 4.5],
    ["dim text on page background", "--dim", "--bg", 4.5],
    ["dim text on panel", "--dim", "--panel", 4.5],
    ["accent text on page background", "--accent", "--bg", 4.5],
    ["solid button label on button fill", "--bg", "--fg", 4.5],
    ["error banner text on banner fill", "--bg", "--fg", 4.5],
    ["code text on code block", "--fg", "#101010", 4.5],
    ["codebox text on codebox", "#d6d6d6", "#101010", 4.5],
    ["toast text on toast fill", "--bg", "--fg", 4.5],
  ];
  const contrast_table = PAIRS.map(([label, fg, bg, min]) => {
    const ratio = contrast(hex(fg), hex(bg));
    return { label, fg: hex(fg), bg: hex(bg), ratio, min, pass: ratio >= min };
  });

  const count = (re, s) => (s.match(re) || []).length;
  const inventory = {
    page_bytes: page.length,
    embed_bytes: embed.length,
    rich_bytes: rich.length,
    focus_calls: count(/\.focus\(\)/g, page),
    aria_label_attrs: count(/aria-label=/g, page),
    title_only_icon_buttons: count(/title="[^"]*">[^<]*[🧠🧱📚🗣🩺🏛🔒＋]/gu, page),
    role_dialog_sets: count(/setAttribute\("role", "dialog"\)/g, page),
    scrollDown_calls: count(/scrollDown\(\)/g, page),
    followScroll_calls: count(/followScroll\(\)/g, page),
    sheets_with_focus_restore: count(/opener\.focus\(\)/g, page),
    innerHTML_writes: count(/\.innerHTML\s*=/g, page + embed), // must stay 0
    window_prompt_confirm: count(/window\.(prompt|confirm)/g, page), // must stay 0
  };

  return {
    generated_by: "design-arena-bridge/tools/ui-facts.mjs",
    source: "JERVIS-V5 src/ui (embed.js, rich.js; root page deleted 2026-12-27)",
    note: "Machine-extracted facts. Attach to Design Arena briefs instead of prose guesses.",
    dark_anchor: tokens.bg || null,
    tokens,
    contrast_table,
    inventory,
  };
}

if (process.argv[1] && process.argv[1].endsWith("ui-facts.mjs")) {
  const facts = analyze();
  const outIdx = process.argv.indexOf("--write");
  if (outIdx !== -1 && process.argv[outIdx + 1]) {
    const out = process.argv[outIdx + 1];
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(facts, null, 2) + "\n");
    console.log("written: " + out);
    const fails = facts.contrast_table.filter((p) => !p.pass);
    console.log("contrast: " + (facts.contrast_table.length - fails.length) + "/" + facts.contrast_table.length + " pass");
    for (const f of fails) console.log("  FAIL " + f.label + ": " + f.ratio + " < " + f.min);
  } else {
    console.log(JSON.stringify(facts, null, 2));
  }
}
