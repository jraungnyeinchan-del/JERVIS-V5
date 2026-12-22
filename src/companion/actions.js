import { parseAction } from "../tools/agent.js";

const OPEN = "[[ACTION]]";
const CLOSE = "[[/ACTION]]";

/**
 * Splits a token stream into words to speak and tool requests to run.
 *
 * The companion's text goes straight to a voice, so a marker that slips through
 * is not a cosmetic bug: it is read out loud. Anything that could still turn into
 * a marker is held back until it cannot.
 */
export function createActionFilter({ skills = [] } = {}) {
  let held = "";
  const actions = [];

  /** A lab skill: {"tool":"skill","input":"NAME: what to give it"}, known names only. */
  function parseSkill(json) {
    try {
      const { tool, input } = JSON.parse(json);
      const m = tool === "skill" && /^\s*([a-z0-9-]+)\s*:([\s\S]*)$/.exec(input);
      return m && skills.includes(m[1]) ? { tool, name: m[1], input: m[2].trim().slice(0, 300) } : null;
    } catch {
      return null;
    }
  }

  function push(delta) {
    held += delta;
    let out = "";
    for (;;) {
      const at = held.indexOf(OPEN);
      if (at === -1) {
        let keep = Math.min(held.length, OPEN.length - 1);
        while (keep > 0 && !OPEN.startsWith(held.slice(-keep))) keep -= 1;
        out += held.slice(0, held.length - keep);
        held = held.slice(held.length - keep);
        return out;
      }
      out += held.slice(0, at);
      held = held.slice(at);
      const end = held.indexOf(CLOSE);
      if (end === -1) return out;
      const action = parseSkill(held.slice(OPEN.length, end)) || parseAction(held.slice(0, end + CLOSE.length)).action;
      if (action) actions.push(action);
      held = held.slice(end + CLOSE.length);
    }
  }

  /** End of stream. An unclosed block is dropped; a lone "[" is ordinary text. */
  function end() {
    const tail = held.startsWith(OPEN) ? "" : held;
    held = "";
    return tail;
  }

  return { push, end, actions };
}
