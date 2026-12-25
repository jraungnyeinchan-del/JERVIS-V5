import { parseAction } from "../tools/agent.js";
import { LIVE, makeLink } from "./live.js";

const OPEN = "[[ACTION]]";
const CLOSE = "[[/ACTION]]";
// Small models close it in several ways. All of them mean the same.
const ANY_CLOSE = /\[{1,2}\s*\/\s*ACTION\s*\]{1,2}|\[\[ACTION\]\]/i;
const FENCE_START = /`{1,3}\w{0,10}\s*$/;

/** Work the page does with the owner's key: the server only hands the order over. */
const ORDERS = ["research", "build", "store", "learn", "agent", "cannot"];
const SAME = { study: "learn", teach: "learn", save: "store", search_wikipedia: "knowledge", wikipedia: "knowledge", rate: "rates", currency: "rates", image: "draw", picture: "draw", make: "build", open: "link" };

/** What a block asks for, also when its JSON is a little broken: that must not lose the order. */
function readBlock(json) {
  let tool;
  let input;
  try {
    ({ tool, input } = JSON.parse(json));
  } catch {
    // A line break or a quote mark inside the text, or a missing brace at the end.
    const m = /"tool"\s*:\s*"(\w+)"\s*,\s*"input"\s*:\s*"([^]*?)"?\s*\}?\s*$/.exec(json);
    if (!m) return null;
    [, tool, input] = m;
    input = input.replace(/\\n/g, " ").replace(/\\"/g, '"');
  }
  if (input && typeof input === "object") input = Object.entries(input).map(([k, v]) => `${k}=${v}`).join(" | ");
  if (typeof tool !== "string" || !["string", "number"].includes(typeof input)) return null;
  tool = tool.trim().toLowerCase();
  return { tool: SAME[tool] || tool, input: String(input).trim() };
}

/**
 * Splits a token stream into words to speak and tool requests to run.
 *
 * The companion's text goes straight to a voice, so a marker that slips through
 * is not a cosmetic bug: it is read out loud. Anything that could still turn into
 * a marker is held back until it cannot.
 */
export function createActionFilter({ skills = [], orders = true } = {}) {
  let held = "";
  let closed = false; // just after a block: what is left of its closing mark is not speech
  const actions = [];

  /** An order, a gap, or a lab skill: {"tool":"skill","input":"NAME: what to give it"}, known names only. */
  function take(json) {
    const block = readBlock(json);
    if (block && !block.input && Object.hasOwn(LIVE, block.tool)) block.input = "now"; // "the news" needs no more
    if (!block?.input) return;
    const { tool, input } = block;
    if (ORDERS.includes(tool)) {
      if (orders) actions.push({ tool, input: input.slice(0, 600), order: true });
    } else if (tool === "draw") {
      if (orders) actions.push({ tool, input: input.slice(0, 1_000), order: true });
    } else if (tool === "link") {
      const link = orders && makeLink(input);
      if (link) actions.push({ tool, input: input.slice(0, 300), link, order: true });
    } else if (Object.hasOwn(LIVE, tool) || tool === "opensource") {
      actions.push({ tool, input: input.slice(0, 120), live: true });
    } else if (tool === "gap") {
      if (orders) actions.push({ tool, input: input.slice(0, 120), gap: true });
    } else if (tool === "skill") {
      const m = /^\s*([a-z0-9-]+)\s*:([\s\S]*)$/.exec(input);
      if (m && skills.includes(m[1])) actions.push({ tool, name: m[1], input: m[2].trim().slice(0, 300) });
    } else {
      const { action } = parseAction(`${OPEN}${JSON.stringify(block)}${CLOSE}`);
      if (action) actions.push(action);
    }
  }

  function push(delta) {
    held += delta;
    let out = "";
    for (;;) {
      if (closed) {
        held = held.replace(/^[\]`\s]+/, "");
        if (!held) return out;
        closed = false;
        if (out) out += " ";
      }
      const at = held.indexOf(OPEN);
      if (at === -1) {
        let keep = Math.min(held.length, OPEN.length - 1);
        while (keep > 0 && !OPEN.startsWith(held.slice(-keep))) keep -= 1;
        // A code fence may be the wrapping of a block that is still to come.
        keep += FENCE_START.exec(held.slice(0, held.length - keep))?.[0].length || 0;
        out += held.slice(0, held.length - keep);
        held = held.slice(held.length - keep);
        return out;
      }
      out += held.slice(0, at).replace(FENCE_START, "");
      held = held.slice(at);
      const inside = held.slice(OPEN.length);
      const end = ANY_CLOSE.exec(inside);
      if (!end) return out;
      take(inside.slice(0, end.index));
      held = inside.slice(end.index + end[0].length);
      closed = true;
    }
  }

  /** End of stream. An unclosed block still counts if it can be read; a lone "[" is ordinary text. */
  function end() {
    const tail = held;
    held = "";
    if (!tail.startsWith(OPEN)) return closed ? "" : tail.replace(FENCE_START, "");
    take(tail.slice(OPEN.length).replace(/\[+\/?[A-Z]*\]*\s*$/, ""));
    return "";
  }

  return { push, end, actions };
}
