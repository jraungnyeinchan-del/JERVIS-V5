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
export function createActionFilter() {
  let held = "";
  const actions = [];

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
      const { action } = parseAction(held.slice(0, end + CLOSE.length));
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
