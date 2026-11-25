import { ok, fail } from "../http/response.js";
import { readJsonBody } from "../http/body.js";
import { requireAuth, createRateLimiter, clientKey } from "../http/auth.js";
import { phraseMatches, containsPhrase } from "../config/owner.js";
import { createBrain } from "../brain/brain.js";
import { runAgentTurn, createAgentRouter, AGENT_TOOLS, MAX_AGENT_STEPS } from "../tools/agent.js";
import { createReminder, parseDue } from "../storage/reminders.js";
import { searchWeb, formatSearchContext } from "../tools/web-search.js";
import { lookupKnowledge, formatKnowledgeContext } from "../tools/knowledge.js";
import { rememberFact } from "../storage/owner-facts.js";
import { saveStudyNote } from "../storage/style.js";

/**
 * POST /api/agent — one bounded agent turn (see src/tools/agent.js).
 *
 * THE EXECUTE SEAM LIVES HERE, NOT IN THE MODEL'S REACH
 * The engine asks for `tool + input`; this route is the only thing that turns
 * that into an effect. The four tools are fixed:
 *
 *   search    web search through the vetted tool (Tavily) — a QUERY only,
 *             never a URL. No key configured -> the step reports that plainly.
 *   knowledge the vetted scholarly lookup — same shape.
 *   remember  store an owner fact. Requires the owner passphrase (a write that
 *             outlives the conversation). Writes to the Brain first (works
 *             without a database) and to D1 owner_facts when present.
 *   note      store a short study note (topic "agent-notes"), deletable from
 *             the study panel like every other note.
 *
 * RATE LIMIT: same per-client limiter as the AI routes (30/min default), plus
 * the loop's own step cap. An agent turn costs up to MAX_AGENT_STEPS model
 * calls, which is why this route is limited like a paid endpoint.
 */

const MAX_BODY_BYTES = 64_000;
const MAX_MESSAGES = 24;

const limiters = new Map();
function getLimiter(env) {
  const limit = Number(env?.AI_RATE_LIMIT) || 30;
  if (!limiters.has(limit)) {
    limiters.set(limit, createRateLimiter({ limit, windowMs: 60_000 }));
  }
  return limiters.get(limit);
}

/** Test hook: clears limiter buckets (same contract as routes/ai.js). */
export function resetAgentRateLimits() {
  limiters.clear();
}

function phraseOk(request, env) {
  return phraseMatches(request.headers.get("x-jervis-owner-phrase") || "", env);
}

/**
 * The phrase may also arrive INSIDE the conversation, exactly like /api/chat:
 * the owner types it once and the turn is theirs. The header alone still grants
 * nothing that the text does not — both paths hit the same constant-time check.
 */
function phraseInMessages(messages, env) {
  for (const m of messages) {
    const content = typeof m?.content === "string" ? m.content : "";
    if (content && containsPhrase(content, env)) return true;
  }
  return false;
}

/** "key=value" -> {key, value}, or null. One pair, no parsing games. */
function parseKeyEquals(input) {
  const text = String(input || "").trim();
  const at = text.indexOf("=");
  if (at < 1) return null;
  const key = text.slice(0, at).trim();
  const value = text.slice(at + 1).trim();
  if (!key || !value) return null;
  return { key, value };
}

export async function agentHandler(request, ctx = {}) {
  const { env = {}, options = {} } = ctx;

  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  const verdict = getLimiter(env).check(clientKey(request));
  if (!verdict.allowed) {
    return fail("Rate limit exceeded. Try again shortly.", {
      status: 429,
      code: "rate_limited",
      details: { retry_after: verdict.retryAfterSec },
    });
  }

  let body;
  try {
    body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  } catch {
    return fail("Invalid request", { status: 400, code: "bad_request" });
  }

  const messages = Array.isArray(body?.messages) ? body.messages.slice(-MAX_MESSAGES) : [];
  if (!messages.length || !messages.some((m) => m && typeof m.content === "string" && m.content.trim())) {
    return fail("Send at least one message.", { status: 400, code: "bad_request" });
  }

  const unlocked = phraseOk(request, env) || phraseInMessages(messages, env);

  /**
   * The tool implementations. Each returns a SHORT string — the step log is a
   * record, not a second content channel.
   */
  async function execute(tool, input) {
    if (!AGENT_TOOLS.includes(tool)) return "tool_unavailable";

    if (tool === "search") {
      try {
        const results = await searchWeb(input, {
          fetchImpl: options.fetchImpl,
          apiKey: env.TAVILY_API_KEY,
          timeoutMs: Number(env?.AI_TIMEOUT_MS) || 8_000,
        });
        return formatSearchContext(results).slice(0, 1_200) || "no_results";
      } catch {
        return "search_unavailable: web search is not configured on this deployment";
      }
    }

    if (tool === "knowledge") {
      try {
        const results = await lookupKnowledge(input, { fetchImpl: options.fetchImpl });
        return formatKnowledgeContext(results).slice(0, 1_200) || "no_results";
      } catch {
        return "knowledge_unavailable";
      }
    }

    if (tool === "remember") {
      if (!unlocked) return "not_unlocked: the owner passphrase is required to store facts";
      const pair = parseKeyEquals(input);
      if (!pair) return "bad_input: expected key=value";
      let saved = false;
      const brain = createBrain(env);
      if (brain.scope === "durable") {
        const r = await brain.remember(pair.key, pair.value).catch(() => null);
        saved = Boolean(r && r.saved);
      }
      if (env.DB) {
        const r = await rememberFact(env.DB, pair).catch(() => null);
        saved = saved || Boolean(r && r.saved);
      }
      return saved ? `saved: ${pair.key}=${pair.value}` : "not_saved: no memory store is configured";
    }

    if (tool === "remind") return executeRemind(input);

    // tool === "note"
    if (!env.DB) return "not_saved: no database is configured";
    const text = String(input || "").trim().slice(0, 500);
    const saved = await saveStudyNote(env.DB, {
      topic: "agent-notes",
      title: text.slice(0, 80) || "agent note",
      summary: text.slice(0, 1_000),
      source: "agent",
      url: "",
    }).catch(() => false);
    return saved ? "saved" : "not_saved";
  }

  /**
   * tool === "remind" — set a reminder. Same gate as remember: a deadline is
   * personal, so the passphrase is required before anything is stored.
   * The input is parsed as two key=value pairs, never executed: "note=... |
   * due=+3d". A missing time is reported back, not defaulted — silently choosing
   * a time is how a reminder becomes a wrong appointment.
   */
  async function executeRemind(input) {
    if (!unlocked) return "not_unlocked: the owner passphrase is required to set reminders";
    if (!env.DB) return "not_saved: no database is configured";
    const parts = String(input || "")
      .split("|")
      .map((p) => parseKeyEquals(p))
      .filter(Boolean);
    const note = (parts.find((p) => p.key === "note") || {}).value || "";
    const dueRaw = (parts.find((p) => p.key === "due") || {}).value || "";
    const dueAt = parseDue(dueRaw);
    if (!note.trim()) return "bad_input: expected note=TEXT | due=+3d";
    if (!dueAt) return "bad_input: due must be +30m / +2h / +3d / +2w or a date";
    const now = options.now != null ? new Date(options.now) : new Date();
    const saved = await createReminder(env.DB, { note: note.trim(), dueAt, now }).catch(() => null);
    return saved ? `reminder #${saved.id} due ${dueAt.slice(0, 10)}` : "not_saved";
  }

  let router = null;
  try {
    router = createAgentRouter(env, options);
  } catch {
    router = null;
  }

  const run = await runAgentTurn({
    ai: router,
    messages,
    execute,
    now: new Date(),
    maxSteps: MAX_AGENT_STEPS,
  });

  return ok({
    answer: run.answer,
    steps: run.steps,
    provider: run.provider,
    exhausted: run.exhausted,
    failed: run.failed || null,
    note: "Every step above is exactly what ran. Nothing else was executed.",
  });
}
