/**
 * AGENT TASKS — the persistent execution layer, in D1.
 *
 * WHY THIS EXISTS
 * The agent loop (src/tools/agent.js) ran entirely inside one request: if the
 * isolate recycled mid-turn, everything about the turn was gone. Tasks and
 * their event log live in D1 so execution state survives restarts, approval
 * pauses are real state (not browser flags), and cancellation is a stored fact
 * the loop must observe — not a client-side AbortController that dies with the
 * tab. D1 is the single source of truth; nothing here keeps a second copy.
 *
 * SCHEMA (created on first use — the same convention as d1-memory.js and
 * reminders.js: no migration step on a phone)
 *
 *   agent_tasks        one row per agent turn/task
 *   agent_task_events  append-only log, ordered by (task_id, seq)
 *
 * STATUS MODEL (explicit and finite — see TASK_STATUS)
 *   queued → running → completed | failed | cancelled
 *                    ↘ waiting_approval → running (approved) | failed (rejected)
 * Terminal statuses never transition again; every write that changes status is
 * guarded with `WHERE status NOT IN (...)` so a concurrent cancel can never be
 * undone by a late "complete".
 *
 * SECRETS
 * Event details pass through redactForClient (the same redaction the AI error
 * surface uses) before they touch D1. API keys, authorization headers and
 * credentials are never persisted — and if one rides inside a tool result by
 * accident, it is stripped here, not at read time.
 */

import { redactForClient } from "../routes/ai.js";

/** The complete, closed set of task statuses. */
export const TASK_STATUS = Object.freeze({
  QUEUED: "queued",
  RUNNING: "running",
  WAITING_APPROVAL: "waiting_approval",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
});

/** Statuses a task can never leave. */
export const TERMINAL_STATUSES = Object.freeze([
  TASK_STATUS.COMPLETED,
  TASK_STATUS.FAILED,
  TASK_STATUS.CANCELLED,
]);

/** The complete, closed set of event names. */
export const TASK_EVENTS = Object.freeze({
  CREATED: "created",
  STARTED: "started",
  TOOL_RESULT: "tool_result",
  APPROVAL_REQUESTED: "approval_requested",
  APPROVED: "approved",
  REJECTED: "rejected",
  CANCEL_REQUESTED: "cancel_requested",
  CANCELLED: "cancelled",
  /** The loop observed a cancellation that /cancel already recorded. */
  CANCEL_OBSERVED: "cancel_observed",
  FAILED: "failed",
  COMPLETED: "completed",
});

const MAX_DETAIL_CHARS = 500;
const MAX_GOAL_CHARS = 300;

function iso(now) {
  return (now instanceof Date ? now : new Date(now)).toISOString();
}

/**
 * Redact one stored string through the project's own chokepoint BEFORE it can
 * reach a column. Empty stays empty (redactForClient would otherwise fall back
 * to its error message). Callers apply their size caps AFTER this, so a cut
 * can never leave a half-redacted secret behind.
 */
function redactStored(text, env = {}) {
  const value = String(text == null ? "" : text);
  return value ? redactForClient(value, env) : "";
}

function requireDb(db) {
  if (!db || typeof db.prepare !== "function") {
    throw new Error("agent task store: no database binding");
  }
}

function rowId(meta) {
  return Number(meta && meta.last_row_id) || 0;
}

/** Schema is created on first use: no migration step on a phone. */
export async function ensureAgentTaskSchema(db) {
  requireDb(db);
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS agent_tasks (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         owner TEXT NOT NULL DEFAULT '',
         status TEXT NOT NULL,
         goal TEXT NOT NULL DEFAULT '',
         current_step INTEGER NOT NULL DEFAULT 0,
         requires_approval INTEGER NOT NULL DEFAULT 0,
         approval_status TEXT NOT NULL DEFAULT 'not_required',
         pending_action TEXT,
         failure TEXT,
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL,
         started_at TEXT,
         completed_at TEXT,
         cancelled_at TEXT
       )`
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_agent_tasks_status ON agent_tasks (status)`
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_agent_tasks_owner ON agent_tasks (owner)`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS agent_task_events (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         task_id INTEGER NOT NULL,
         seq INTEGER NOT NULL,
         event TEXT NOT NULL,
         detail TEXT NOT NULL DEFAULT '',
         created_at TEXT NOT NULL
       )`
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_agent_task_events_task
         ON agent_task_events (task_id, seq)`
    )
    .run();
}

export async function createTask(
  db,
  { owner = "", goal = "", requiresApproval = false, now = new Date(), env = {} } = {}
) {
  requireDb(db);
  await ensureAgentTaskSchema(db);
  const stamp = iso(now);
  const result = await db
    .prepare(
      `INSERT INTO agent_tasks
         (owner, status, goal, requires_approval, approval_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      String(owner || "").slice(0, 120),
      TASK_STATUS.QUEUED,
      redactStored(goal, env).slice(0, MAX_GOAL_CHARS),
      requiresApproval ? 1 : 0,
      "not_required",
      stamp,
      stamp
    )
    .run();
  return getTask(db, rowId(result?.meta));
}

export async function getTask(db, id) {
  requireDb(db);
  const taskId = Number(id);
  if (!Number.isInteger(taskId) || taskId <= 0) return null;
  const out = await db
    .prepare(`SELECT * FROM agent_tasks WHERE id = ? LIMIT 1`)
    .bind(taskId)
    .all();
  return out?.results?.[0] || null;
}

export async function listTasks(db, { limit = 20 } = {}) {
  requireDb(db);
  const cap = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const out = await db
    .prepare(`SELECT * FROM agent_tasks ORDER BY id DESC LIMIT ?`)
    .bind(cap)
    .all();
  return out?.results || [];
}

export async function getTaskEvents(db, id, { limit = 200 } = {}) {
  requireDb(db);
  const taskId = Number(id);
  if (!Number.isInteger(taskId) || taskId <= 0) return [];
  const cap = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const out = await db
    .prepare(
      `SELECT * FROM agent_task_events WHERE task_id = ? ORDER BY seq ASC, id ASC LIMIT ?`
    )
    .bind(taskId, cap)
    .all();
  return out?.results || [];
}

/**
 * Append one event. The detail is redacted with the project's own redaction
 * BEFORE it is stored — secrets never reach D1 through this function.
 */
export async function recordTaskEvent(
  db,
  { taskId, event, detail = "", env = {}, now = new Date() } = {}
) {
  requireDb(db);
  const task_id = Number(taskId);
  if (!Number.isInteger(task_id) || task_id <= 0) return null;
  const name = String(event || "").slice(0, 40);
  const raw = String(detail || "").slice(0, MAX_DETAIL_CHARS);
  // redactForClient collapses newlines and strips known secret values; empty
  // detail stays empty rather than becoming its non-string fallback message.
  const safe = raw ? redactForClient(raw, env) : "";

  let seq = 1;
  try {
    const out = await db
      .prepare(
        `SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM agent_task_events WHERE task_id = ?`
      )
      .bind(task_id)
      .all();
    seq = Number(out?.results?.[0]?.n) || 1;
  } catch {
    seq = 1;
  }

  const result = await db
    .prepare(
      `INSERT INTO agent_task_events (task_id, seq, event, detail, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(task_id, seq, name, safe, iso(now))
    .run();
  return { id: rowId(result?.meta), task_id, seq, event: name, detail: safe };
}

/** queued → running. Guarded at the SQL level: ONLY a queued task may start.
 * waiting_approval is deliberately excluded — leaving the approval pause is
 * exclusively approve/reject/cancel's business, so a racing start can never
 * silently reopen a task that is waiting for its decision. */
export async function startTask(db, id, { now = new Date() } = {}) {
  requireDb(db);
  const stamp = iso(now);
  const result = await db
    .prepare(
      `UPDATE agent_tasks
         SET status = ?, started_at = COALESCE(started_at, ?), updated_at = ?
       WHERE id = ? AND status = ?`
    )
    .bind(
      TASK_STATUS.RUNNING,
      stamp,
      stamp,
      Number(id),
      TASK_STATUS.QUEUED
    )
    .run();
  return result?.meta?.changes > 0;
}

/** Record progress. Never touches status. */
export async function setTaskStep(db, id, step, { now = new Date() } = {}) {
  requireDb(db);
  await db
    .prepare(`UPDATE agent_tasks SET current_step = ?, updated_at = ? WHERE id = ?`)
    .bind(Number(step) || 0, iso(now), Number(id))
    .run();
}

/**
 * Enter the approval pause: status → waiting_approval, the paused action is
 * stored so APPROVED can resume it later — on the server, not in a browser.
 */
export async function savePendingApproval(db, id, pending, { now = new Date(), env = {} } = {}) {
  requireDb(db);
  const stamp = iso(now);
  // Every stored string is redacted first — a tool result inside `convo` can
  // carry fetched content that echoes a configured secret, and this column is
  // persisted D1 state like the event log. Same chokepoint, same rules.
  const json = JSON.stringify({
    tool: redactStored(pending?.tool, env),
    input: redactStored(pending?.input, env).slice(0, 1_500),
    reply: redactStored(pending?.reply, env).slice(0, 4_000),
    convo: Array.isArray(pending?.convo)
      ? pending.convo.slice(-24).map((m) => ({
          role: String(m?.role || "user"),
          content: redactStored(m?.content, env).slice(0, 4_000),
        }))
      : [],
    stepIndex: Number(pending?.stepIndex) || 1,
  });
  const result = await db
    .prepare(
      `UPDATE agent_tasks
         SET status = ?, approval_status = 'waiting', pending_action = ?, updated_at = ?
       WHERE id = ? AND status = ?`
    )
    .bind(TASK_STATUS.WAITING_APPROVAL, json, stamp, Number(id), TASK_STATUS.RUNNING)
    .run();
  return result?.meta?.changes > 0;
}

/**
 * APPROVED: waiting_approval → running. Guarded, so a task that was cancelled
 * or already decided can never be approved by a late request.
 */
export async function approveTask(db, id, { now = new Date() } = {}) {
  requireDb(db);
  const stamp = iso(now);
  const result = await db
    .prepare(
      `UPDATE agent_tasks
         SET status = ?, approval_status = 'approved', updated_at = ?
       WHERE id = ? AND status = ? AND approval_status = 'waiting'`
    )
    .bind(TASK_STATUS.RUNNING, stamp, Number(id), TASK_STATUS.WAITING_APPROVAL)
    .run();
  return result?.meta?.changes > 0;
}

/**
 * REJECTED: waiting_approval → failed (failure "approval_rejected").
 * The rejection is a recorded, deterministic terminal state.
 */
export async function rejectTask(db, id, { now = new Date() } = {}) {
  requireDb(db);
  const stamp = iso(now);
  const result = await db
    .prepare(
      `UPDATE agent_tasks
         SET status = ?, failure = 'approval_rejected', approval_status = 'rejected',
             completed_at = ?, updated_at = ?
       WHERE id = ? AND status = ? AND approval_status = 'waiting'`
    )
    .bind(TASK_STATUS.FAILED, stamp, stamp, Number(id), TASK_STATUS.WAITING_APPROVAL)
    .run();
  return result?.meta?.changes > 0;
}

/**
 * CANCEL: any non-terminal state → cancelled. The WHERE clause is the whole
 * race policy: a completed/failed/cancelled task is immutable.
 */
export async function cancelTask(db, id, { now = new Date() } = {}) {
  requireDb(db);
  const stamp = iso(now);
  const result = await db
    .prepare(
      `UPDATE agent_tasks
         SET status = ?, cancelled_at = ?, updated_at = ?
       WHERE id = ? AND status NOT IN (?, ?, ?)`
    )
    .bind(
      TASK_STATUS.CANCELLED,
      stamp,
      stamp,
      Number(id),
      TASK_STATUS.COMPLETED,
      TASK_STATUS.FAILED,
      TASK_STATUS.CANCELLED
    )
    .run();
  return result?.meta?.changes > 0;
}

/**
 * Terminal transition from a live run (running|queued → completed|failed).
 * Guarded: never overwrites a cancel or a decision that already landed.
 */
export async function finishTask(db, id, status, { failure = null, now = new Date() } = {}) {
  requireDb(db);
  const target = String(status);
  if (target !== TASK_STATUS.COMPLETED && target !== TASK_STATUS.FAILED) {
    throw new Error("finishTask: status must be completed or failed");
  }
  const stamp = iso(now);
  const result = await db
    .prepare(
      `UPDATE agent_tasks
         SET status = ?, failure = ?, completed_at = ?, updated_at = ?
       WHERE id = ? AND status IN (?, ?)`
    )
    .bind(
      target,
      failure == null ? null : String(failure).slice(0, 200),
      stamp,
      stamp,
      Number(id),
      TASK_STATUS.RUNNING,
      TASK_STATUS.QUEUED
    )
    .run();
  return result?.meta?.changes > 0;
}
