/**
 * RICH TEXT — the tidy rendering layer for chat answers.
 *
 * WHY THIS EXISTS
 * A model answers with headings, lists and ```code blocks```. Shown as one
 * plain text blob the asterisks and hashes are still there: the answer reads
 * like a rough draft even when it is a good answer. This turns that markdown
 * subset into structured blocks and inline runs so the page can build real DOM
 * for it.
 *
 * SAFETY — THE WHOLE POINT OF DOING IT THIS WAY
 * This function NEVER produces HTML. It returns plain-string tokens; the page
 * builds elements with createElement/textContent only. Model output is
 * untrusted, so "<img src=x onerror=...>" must arrive as visible text, and it
 * does — there is no path from a token to markup.
 *
 * SELF-CONTAINED ON PURPOSE
 * The page embeds this function's SOURCE into its inline script (see
 * RICH_TOKENIZER_SRC), so it may not reference anything outside its own body.
 * That constraint is why every helper lives inside it.
 *
 * SUBSET (deliberately small):
 *   # ## ###   headings
 *   - * •      bullet list
 *   1. 2)      numbered list
 *   >          quote
 *   --- ___    horizontal rule
 *   ```        fenced code (no inline parsing inside)
 *   **bold** *italic* _italic_ `code`   inline runs
 * Everything else is paragraph text; single newlines inside a paragraph are
 * preserved (the renderer uses pre-wrap), so the model's own line structure
 * survives instead of being reflowed into a wall.
 */
export function richToTokens(text) {
  var out = [];
  var src = String(text == null ? "" : text);

  // ---- inline parser: returns [{k:"text"|"b"|"i"|"c", v:"..."}] ----
  function inline(line) {
    var parts = [];
    var re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)|(_[^_\n]+_)/g;
    var last = 0;
    var m;
    while ((m = re.exec(line)) !== null) {
      if (m.index > last) parts.push({ k: "text", v: line.slice(last, m.index) });
      if (m[1]) parts.push({ k: "c", v: m[1].slice(1, -1) });
      else if (m[2]) parts.push({ k: "b", v: m[2].slice(2, -2) });
      else parts.push({ k: "i", v: m[0].slice(1, -1) });
      last = m.index + m[0].length;
    }
    if (last < line.length) parts.push({ k: "text", v: line.slice(last) });
    return parts;
  }

  var lines = src.split("\n");
  var para = [];
  var inCode = false;
  var codeBuf = [];

  function flushPara() {
    if (!para.length) return;
    out.push({ t: "p", parts: inline(para.join("\n")) });
    para = [];
  }

  for (var i = 0; i < lines.length; i += 1) {
    var line = lines[i];

    // Fenced code: everything inside is literal until the closing fence.
    if (/^\s*```/.test(line)) {
      if (inCode) {
        out.push({ t: "code", text: codeBuf.join("\n") });
        codeBuf = [];
        inCode = false;
      } else {
        flushPara();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }

    var h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      flushPara();
      out.push({ t: "h", level: h[1].length, parts: inline(h[2]) });
      continue;
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line) || /^\s*(---|___|\*\*\*)\s*$/.test(line)) {
      flushPara();
      out.push({ t: "hr" });
      continue;
    }
    var q = /^>\s?(.*)$/.exec(line);
    if (q) {
      flushPara();
      out.push({ t: "quote", parts: inline(q[1]) });
      continue;
    }
    var li = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (li) {
      flushPara();
      out.push({ t: "li", ordered: false, parts: inline(li[1]) });
      continue;
    }
    var ol = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    if (ol) {
      flushPara();
      out.push({ t: "li", ordered: true, n: ol[1], parts: inline(ol[2]) });
      continue;
    }
    if (/^\s*$/.test(line)) {
      flushPara();
      continue;
    }
    para.push(line);
  }
  // An unterminated fence is shown as the code it was, not swallowed.
  if (inCode && codeBuf.length) out.push({ t: "code", text: codeBuf.join("\n") });
  flushPara();
  return out;
}

/**
 * The function source, for embedding into an inline <script>. It is wrapped in
 * parentheses so it evaluates to the function itself. Self-contained by the
 * rule above, so minification cannot break the embedded copy.
 */
export const RICH_TOKENIZER_SRC = "(" + richToTokens.toString() + ")";
