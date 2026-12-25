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
export const AGENT_TOOLS = Object.freeze(["search", "knowledge", "open", "remember", "note", "remind"]);

/** Hard step ceiling. Three actions is a task; thirty is a runaway. */
export const MAX_AGENT_STEPS = 3;

/** Input cap per action — an input is a short query, never a program. */
export const MAX_ACTION_INPUT_CHARS = 300;

/**
 * The smallest extensible tool-policy seam: for each tool, does an
 * approval-gated task need an explicit YES before this tool may run?
 *
 * This is NOT a permission framework — it is one frozen map, consulted only
 * when the task itself opted into gating (requires_approval). Future per-tool
 * permissions grow here without touching the loop. A gated action is NEVER
 * silently approved: the loop pauses and waits for the stored decision.
 */
export const TOOL_APPROVAL = Object.freeze({
  search: false,
  knowledge: false,
  open: false,
  remember: true,
  note: true,
  remind: true,
});

/** True when this action must pause for approval on this task. */
export function approvalRequiredFor(tool, taskRequiresApproval) {
  return Boolean(taskRequiresApproval && TOOL_APPROVAL[tool] === true);
}

const ACTION_MARKER = Object.freeze({ open: "[[ACTION]]", close: "[[/ACTION]]" });

/** Results that mean the action did NOT make progress. Used by the repeat
 * guard: the same failing (tool, input) is never executed twice in one turn. */
const NON_PROGRESS_PREFIXES = Object.freeze([
  "tool_failed",
  "bad_input",
  "not_saved",
  "not_unlocked",
  "search_unavailable",
  "knowledge_unavailable",
  "open_failed",
  "open_unavailable",
  "skipped:",
]);

export const AGENT_PROTOCOL = [
  "You are JERVIS in AGENT MODE. You may use tools before answering, a few steps at a time.",
  "At each turn, EITHER ask for exactly one tool action by emitting exactly this block:",
  '  [[ACTION]]{"tool":"search|knowledge|open|remember|note|remind","input":"a short query, a URL, or key=value"}[[/ACTION]]',
  "OR write your final answer to the user with NO action block at all.",
  "Tools: search (web search), knowledge (encyclopaedia lookup), open (read one public https page;", 
  "input is a URL the user gave or a search/knowledge result just returned — never guess a URL, and",
  "never open a login, payment or private page), remember (store owner fact as",
  "key=value, only when the user gave a fact), note (store a short study note about what you just",
  "learned), remind (set a reminder; input is exactly note=TEXT | due=+30m or +2h or +3d or +2w",
  "or a date; only when the user asked to be reminded).",
  "",
  "WORKFLOW — for a request with several parts, think it through in this order:",
  "  UNDERSTAND what the user actually wants; if something essential is missing, ask one short",
  "  question instead of guessing. PLAN the steps briefly (one line each) before the first action.",
  "For a web task: search or knowledge first, then open the single most relevant returned URL.",
  "  EXECUTE one action per turn, choosing the tool that matches the step. VERIFY each tool result",
  "  before relying on it: if a result says the tool failed or was unavailable, change approach —",
  "  never repeat the same failed call. REPORT at the end: say what ran, what was found, and what",
  "  could not be done.",
  "For a simple question that needs no tools, skip all of this and answer directly.",
  "",
  "Use a tool only when it changes your answer. After tool results arrive, either ask",
  "for the next tool or answer. Never claim a tool ran when no action block was emitted.",
  "Your final answer is complete only when it: answers the actual request, matches the tool",
  "results you really received, and names any remaining gap in one line. If a tool failed, say",
  "so plainly instead of inventing what it would have returned.",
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
 * The loop is exactly what it was; the optional `hooks` and `resume` seams add
 * the persistent execution layer (src/storage/agent-tasks.js) without changing
 * behavior for callers that pass none:
 *
 *   hooks.beforeStep({step})            -> "continue" | "stop"
 *        safe boundary: observed before each model call. "stop" ends the turn
 *        as cancelled and NO further tool action runs.
 *   hooks.beforeAction({tool,input,approved}) -> "run" | "pause" | "stop"
 *        safe boundary: observed before each tool execution. "pause" stores
 *        the action for approval (it is NOT executed and NOT in steps[]);
 *        `approved:true` means the action already has a stored decision.
 *   hooks.onToolResult({tool,input,result})   -> void (persisted log)
 *
 * @param {object} deps
 * @param {object} deps.ai the router (createAgentRouter's return)
 * @param {Array} deps.messages the conversation so far ({role, content}[])
 * @param {(tool: string, input: string) => Promise<string>} deps.execute
 *   runs one tool and returns a SHORT result string (the route owns effects)
 * @param {object} [deps.resume] a previously paused, now-approved action:
 *   {tool, input, reply, convo, stepIndex} — executed first, then the loop
 *   continues with the remaining step budget.
 * @returns {{answer: string, steps: Array, provider: string, exhausted: boolean,
 *            paused?: object, cancelled?: boolean}}
 */
export async function runAgentTurn({
  ai,
  messages = [],
  execute,
  now = new Date(),
  maxSteps = MAX_AGENT_STEPS,
  hooks = {},
  resume = null,
} = {}) {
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
  const convo = (resume?.convo?.length ? resume.convo : messages).map((m) => ({
    role: m.role,
    content: String(m.content || ""),
  }));

  // One turn's failure memory (Mission: never repeat a failed action blindly).
  const failedActions = new Set();

  /** One tool execution, with the safe-boundary checks around it. */
  async function runTool(tool, input, approved) {
    if (hooks.beforeAction) {
      let gate;
      try {
        gate = await hooks.beforeAction({ tool, input, approved: Boolean(approved) });
      } catch {
        // Fail CLOSED: a boundary check that errored cannot vouch for approval
        // or cancellation state, so the action does not run.
        gate = "stop";
      }
      if (gate === "stop") return { stop: true };
      if (gate === "pause") return { pause: true };
    }

    // Repeat guard: the exact same action that already failed this turn is
    // refused before execution — the budget is 3 steps, and burning two of them
    // on one identical failure is how a turn produces nothing.
    const key = `${tool}\u0000${input}`;
    if (failedActions.has(key)) {
      const result = "skipped: this exact action already failed earlier in this turn";
      if (hooks.onToolResult) {
        try {
          await hooks.onToolResult({ tool, input, result });
        } catch {
          /* persistence must never break the turn */
        }
      }
      return { result };
    }

    let result;
    try {
      result = String((await execute(tool, input)) || "(no result)").slice(0, 1_500);
    } catch {
      result = "tool_failed";
    }
    if (NON_PROGRESS_PREFIXES.some((prefix) => result.startsWith(prefix))) {
      failedActions.add(key);
    }
    if (hooks.onToolResult) {
      try {
        await hooks.onToolResult({ tool, input, result });
      } catch {
        /* persistence must never break the turn */
      }
    }
    return { result };
  }

  function feedToolResult(conversation, tool, action, result, reply) {
    conversation.push({ role: "assistant", content: reply });
    conversation.push({
      role: "user",
      content: `TOOL RESULT (${tool}):\n${result}\n\nContinue: either one more [[ACTION]] block, or your final answer.`,
    });
    void action;
  }

  // RESUME: the approved action runs first (it was already decided), then the
  // loop continues with whatever step budget remains.
  let startAt = 0;
  if (resume && resume.tool) {
    const done = await runTool(resume.tool, resume.input, true);
    if (done.stop) {
      out.cancelled = true;
      out.answer = out.answer || "Agent မုဒ် — လုပ်ဆောင်ချက် ရပ်ထားပါသည်။";
      return out;
    }
    const stepNo = Number(resume.stepIndex) || 1;
    out.steps.push({ step: stepNo, tool: resume.tool, input: resume.input, result: done.result });
    feedToolResult(convo, resume.tool, resume.input, done.result, resume.reply || "");
    startAt = stepNo;
  }

  for (let step = startAt; step < maxSteps; step += 1) {
    if (hooks.beforeStep) {
      let gate;
      try {
        gate = await hooks.beforeStep({ step: step + 1 });
      } catch {
        // Fail CLOSED, same rule as beforeAction.
        gate = "stop";
      }
      if (gate === "stop") {
        out.cancelled = true;
        out.answer = out.answer || "Agent မုဒ် — လုပ်ဆောင်ချက် ရပ်ထားပါသည်။";
        return out;
      }
    }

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

    const done = await runTool(action.tool, action.input, false);
    if (done.pause) {
      // The action is stored, not executed and not claimed in steps[].
      out.paused = {
        tool: action.tool,
        input: action.input,
        reply: completion?.text || "",
        convo,
        stepIndex: step + 1,
      };
      out.answer = out.answer || "အတည်ပြုချက် စောင့်နေပါသည်။";
      return out;
    }
    if (done.stop) {
      out.cancelled = true;
      out.answer = out.answer || "Agent မုဒ် — လုပ်ဆောင်ချက် ရပ်ထားပါသည်။";
      return out;
    }
    out.steps.push({ step: step + 1, tool: action.tool, input: action.input, result: done.result });

    feedToolResult(convo, action.tool, action.input, done.result, completion.text);
  }

  // Budget spent without a final answer: say so instead of pretending.
  out.exhausted = true;
  if (!out.answer) {
    out.answer = "အဆင့် သုံးဆင့် ပြည့်သွားပါပြီ — အဖြေ မပြီးသေးပါ။ မေးခွန်းကို ပိုတိုအောင် ပြန်မေးပါ။";
  }
  return out;
}
