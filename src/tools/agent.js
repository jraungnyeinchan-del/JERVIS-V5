/**
 * AGENT — the bounded tool loop. "JERVIS ကို agent တစ်ကောင် ဖြစ်လာစေပါ".
 *
 * WHAT MAKES THIS AN AGENT, AND WHAT KEEPS IT SAFE
 * A chat answers from what the model already knows. An agent ACTS: it may use
 * tools, look at the results, and act again. This module is a loop with a hard
 * frame around it:
 *
 *   1. The tool set is FIXED and small: search, knowledge, remember, note.
 *      The model picks from the menu; it cannot name a tool, a host, or a URL.
 *   2. Steps are BOUNDED (MAX_AGENT_STEPS). A loop that can decide when to stop
 *      is an unattended job with extra steps; this one stops on arithmetic.
 *   3. Every action passes through the ROUTER's `execute(tool, input)` seam —
 *      the route owns effects (network, database), the model owns nothing but a
 *      menu choice and a short input string (capped).
 *   4. The conversation records every step (steps[]), so the owner can audit
 *      what the agent did — the same rule as everything else in this project:
 *      no invisible actions.
 *
 * THE PROTOCOL
 * The model is asked to either answer normally, or emit one action block:
 *
 *   [[ACTION]]{"tool":"search","input":"latest python news"}[[/ACTION]]
 *
 * The same marker style as REMEMBER blocks in owner-facts.js: parseable,
 * strippable, bounded. Malformed JSON is treated as "no action" — the answer
 * still goes through.
 */

import { normalizeRequest } from "../ai/contract.js";
import { isAiError, AiErrorCode } from "../ai/errors.js";
import { createAi } from "../ai/index.js";

/** The only tools that exist. Frozen: the model cannot widen this. */
export const AGENT_TOOLS = Object.freeze(["search", "knowledge", "remember", "note", "remind"]);

/** Hard step ceiling. Three actions is a task; thirty is a runaway. */
export const MAX_AGENT_STEPS = 3;

/** Input cap per action — an input is a short query, never a program. */
export const MAX_ACTION_INPUT_CHARS = 300;

const ACTION_MARKER = Object.freeze({ open: "[[ACTION]]", close: "[[/ACTION]]" });

export const AGENT_PROTOCOL = [
  "You are JERVIS in AGENT MODE. You may use tools before answering, a few steps at a time.",
  "At each turn, EITHER ask for exactly one tool action by emitting exactly this block:",
  '  [[ACTION]]{"tool":"search|knowledge|remember|note|remind","input":"a short query or key=value"}[[/ACTION]]',
  "OR write your final answer to the user with NO action block at all.",
  "Tools: search (web search), knowledge (encyclopaedia lookup), remember (store owner fact as",
  "key=value, only when the user gave a fact), note (store a short study note about what you just",
  "learned), remind (set a reminder; input is exactly note=TEXT | due=+30m or +2h or +3d or +2w",
  "or a date; only when the user asked to be reminded).",
  "Use a tool only when it changes your answer. After tool results arrive, either ask",
  "for the next tool or answer. Never claim a tool ran when no action block was emitted.",
  "When you answer, answer the user's language directly and plainly.",
].join("\n");

/**
 * Parses one action block out of a model reply.
 *
 * @returns {{action: {tool: string, input: string} | null, text: string}}
 *   `text` is the reply with the block removed. A malformed block yields
 *   action:null and the surrounding prose — the reply is never lost.
 */
export function parseAction(text) {
  const source = String(text == null ? "" : text);
  const start = source.indexOf(ACTION_MARKER.open);
  if (start === -1) return { action: null, text: source.trim() };

  const end = source.indexOf(ACTION_MARKER.close, start);
  if (end === -1) {
    return { action: null, text: (source.slice(0, start) + source.slice(start + ACTION_MARKER.open.length)).trim() };
  }

  const inner = source.slice(start + ACTION_MARKER.open.length, end).trim();
  const clean = (source.slice(0, start) + source.slice(end + ACTION_MARKER.close.length)).trim();

  try {
    const parsed = JSON.parse(inner);
    const tool = typeof parsed?.tool === "string" ? parsed.tool.trim().toLowerCase() : "";
    const input = typeof parsed?.input === "string" ? parsed.input.trim().slice(0, MAX_ACTION_INPUT_CHARS) : "";
    if (!AGENT_TOOLS.includes(tool) || !input) return { action: null, text: clean };
    return { action: { tool, input }, text: clean };
  } catch {
    return { action: null, text: clean };
  }
}

/** The main chain for agent turns — same providers and failover as chat. */
export function createAgentRouter(env = {}, options = {}) {
  return createAi(env, options).router;
}

/**
 * Runs one agent turn: up to MAX_AGENT_STEPS tool actions, then an answer.
 *
 * @param {object} deps
 * @param {object} deps.ai the router (createAgentRouter's return)
 * @param {Array} deps.messages the conversation so far ({role, content}[])
 * @param {(tool: string, input: string) => Promise<string>} deps.execute
 *   runs one tool and returns a SHORT result string (the route owns effects)
 * @returns {{answer: string, steps: Array, provider: string, exhausted: boolean}}
 */
export async function runAgentTurn({ ai, messages = [], execute, now = new Date(), maxSteps = MAX_AGENT_STEPS } = {}) {
  const out = { answer: "", steps: [], provider: "", exhausted: false, started_at: now.toISOString() };

  if (!ai || typeof ai.generate !== "function") {
    out.answer = "Agent မုဒ် အလုပ်မလုပ်နိုင်သေးပါ (AI မချိတ်ရသေး)။";
    out.failed = "no_ai";
    return out;
  }
  if (typeof execute !== "function") {
    out.answer = "Agent မုဒ် အလုပ်မလုပ်နိုင်သေးပါ (tools မရှိ)။";
    out.failed = "no_tools";
    return out;
  }

  // The transcript grows only with what was really said and really returned.
  const convo = messages.map((m) => ({ role: m.role, content: String(m.content || "") }));

  for (let step = 0; step < maxSteps; step += 1) {
    let completion;
    try {
      completion = await ai.generate(normalizeRequest({ system: AGENT_PROTOCOL, messages: convo }));
    } catch (error) {
      out.failed =
        isAiError(error) &&
        (error.code === AiErrorCode.NOT_CONFIGURED || error.code === AiErrorCode.UNSUPPORTED)
          ? "no_ai"
          : "ai_failed";
      out.answer = out.answer || "Agent မုဒ် — မော်ဒယ် အဖြေ မရပါ။";
      return out;
    }
    out.provider = completion?.provider || out.provider;

    const { action, text } = parseAction(completion?.text || "");
    if (text) out.answer = text;

    if (!action) {
      // No action block: this was the final answer.
      return out;
    }

    let result;
    try {
      result = String((await execute(action.tool, action.input)) || "(no result)").slice(0, 1_500);
    } catch {
      result = "tool_failed";
    }
    out.steps.push({ step: step + 1, tool: action.tool, input: action.input, result });

    convo.push({ role: "assistant", content: completion.text });
    convo.push({
      role: "user",
      content: `TOOL RESULT (${action.tool}):\n${result}\n\nContinue: either one more [[ACTION]] block, or your final answer.`,
    });
  }

  // Budget spent without a final answer: say so instead of pretending.
  out.exhausted = true;
  if (!out.answer) {
    out.answer = "အဆင့် သုံးဆင့် ပြည့်သွားပါပြီ — အဖြေ မပြီးသေးပါ။ မေးခွန်းကို ပိုတိုအောင် ပြန်မေးပါ။";
  }
  return out;
}
