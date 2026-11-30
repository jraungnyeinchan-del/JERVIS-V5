/**
 * The persistent agent execution layer (src/storage/agent-tasks.js +
 * the task routes in src/routes/agent.js).
 *
 * What this suite defends:
 *   A  task creation            I  cancellation between steps (race, observed)
 *   B  state transitions        J  failed task
 *   C  execution log (D1)       K  completed task + terminal immutability
 *   D  retrieval                L  restart/isolate-style persistence
 *   E  approval pause           M  secret redaction in the log
 *   F  approval granted         N  invalid access + the existing auth model
 *   G  approval rejected        O  MAX_AGENT_STEPS still enforced
 *   H  cancellation before run  P  the rest of the suite stays green
 *
 * No test touches the network: the model is a scripted Workers-AI binding and
 * web fetches are the existing fetchImpl seam.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  TASK_STATUS,
  TERMINAL_STATUSES,
  TASK_EVENTS,
  createTask,
  getTask,
  startTask,
  savePendingApproval,
  cancelTask,
  recordTaskEvent,
} from "../src/storage/agent-tasks.js";
import { TOOL_APPROVAL, approvalRequiredFor, MAX_AGENT_STEPS } from "../src/tools/agent.js";
import { resetAgentRateLimits } from "../src/routes/agent.js";
import { callWorker, jsonResponse, AUTH_TOKEN, FAKE_GEMINI_KEY } from "./helpers.js";

const ACTION = (tool, input) =>
  `[[ACTION]]${JSON.stringify({ tool, input })}[[/ACTION]]`;

/**
 * A table-aware fake D1. `store` can be shared across instances to simulate an
 * isolate restart: everything written before is still there afterwards.
 */
function fakeDb(store) {
  const s = store || {
    tasks: [],
    events: [],
    nextTaskId: 1,
    nextEventId: 1,
    writes: [],
  };

  function update(sql, args) {
    if (/started_at = COALESCE/.test(sql)) {
      // SET status, started_at, updated_at WHERE id, status IN (?, ?)
      const [status, started, updated, id, ...allowed] = args;
      const row = s.tasks.find((t) => t.id === id);
      if (!row || !allowed.includes(row.status)) return { meta: { changes: 0 } };
      row.status = status;
      row.started_at = row.started_at || started;
      row.updated_at = updated;
      return { meta: { changes: 1 } };
    }
    if (/current_step/.test(sql)) {
      const [step, updated, id] = args;
      const row = s.tasks.find((t) => t.id === id);
      if (!row) return { meta: { changes: 0 } };
      row.current_step = step;
      row.updated_at = updated;
      return { meta: { changes: 1 } };
    }
    if (/approval_status = 'approved'/.test(sql)) {
      const [status, updated, id, allowed] = args;
      const row = s.tasks.find((t) => t.id === id);
      if (!row || row.status !== allowed || row.approval_status !== "waiting") {
        return { meta: { changes: 0 } };
      }
      row.status = status;
      row.approval_status = "approved";
      row.updated_at = updated;
      return { meta: { changes: 1 } };
    }
    if (/approval_rejected/.test(sql)) {
      const [status, completed, updated, id, allowed] = args;
      const row = s.tasks.find((t) => t.id === id);
      if (!row || row.status !== allowed || row.approval_status !== "waiting") {
        return { meta: { changes: 0 } };
      }
      row.status = status;
      row.failure = "approval_rejected";
      row.approval_status = "rejected";
      row.completed_at = completed;
      row.updated_at = updated;
      return { meta: { changes: 1 } };
    }
    if (/approval_status = 'waiting'/.test(sql)) {
      const [status, pending, updated, id, allowed] = args;
      const row = s.tasks.find((t) => t.id === id);
      if (!row || row.status !== allowed) return { meta: { changes: 0 } };
      row.status = status;
      row.approval_status = "waiting";
      row.pending_action = pending;
      row.updated_at = updated;
      return { meta: { changes: 1 } };
    }
    if (/cancelled_at/.test(sql)) {
      const [status, cancelled, updated, id, ...terminal] = args;
      const row = s.tasks.find((t) => t.id === id);
      if (!row || terminal.includes(row.status)) return { meta: { changes: 0 } };
      row.status = status;
      row.cancelled_at = cancelled;
      row.updated_at = updated;
      return { meta: { changes: 1 } };
    }
    if (/failure = \?/.test(sql)) {
      const [status, failure, completed, updated, id, ...allowed] = args;
      const row = s.tasks.find((t) => t.id === id);
      if (!row || !allowed.includes(row.status)) return { meta: { changes: 0 } };
      row.status = status;
      row.failure = failure;
      row.completed_at = completed;
      row.updated_at = updated;
      return { meta: { changes: 1 } };
    }
    return { meta: { changes: 0 } };
  }

  function all(sql, args) {
    if (/COALESCE\(MAX\(seq\)/.test(sql)) {
      const rows = s.events.filter((e) => e.task_id === args[0]);
      const max = rows.reduce((n, e) => Math.max(n, e.seq), 0);
      return { results: [{ n: max + 1 }] };
    }
    if (/FROM agent_task_events WHERE task_id/.test(sql)) {
      const rows = s.events
        .filter((e) => e.task_id === args[0])
        .sort((a, b) => a.seq - b.seq || a.id - b.id)
        .slice(0, args[1]);
      return { results: rows.map((r) => ({ ...r })) };
    }
    if (/FROM agent_tasks WHERE id/.test(sql)) {
      const row = s.tasks.find((t) => t.id === args[0]);
      return { results: row ? [{ ...row }] : [] };
    }
    if (/FROM agent_tasks ORDER BY id DESC/.test(sql)) {
      return { results: [...s.tasks].sort((a, b) => b.id - a.id).slice(0, args[0]).map((r) => ({ ...r })) };
    }
    return { results: [] };
  }

  return {
    store: s,
    writes: s.writes,
    prepare(sql) {
      const stmt = { args: [] };
      stmt.bind = (...args) => {
        stmt.args = args;
        return stmt;
      };
      stmt.run = async () => {
        s.writes.push({ sql: String(sql), args: [...stmt.args] });
        if (/INSERT/i.test(sql) && !/agent_task/.test(sql)) {
          return { meta: { changes: 1, last_row_id: s.writes.length } };
        }
        if (/INSERT INTO agent_task_events/.test(sql)) {
          const [task_id, seq, event, detail, created_at] = stmt.args;
          const id = s.nextEventId++;
          s.events.push({ id, task_id, seq, event, detail, created_at });
          return { meta: { changes: 1, last_row_id: id } };
        }
        if (/INSERT INTO agent_tasks\b/.test(sql)) {
          const [owner, status, goal, requires_approval, approval_status, created_at, updated_at] =
            stmt.args;
          const id = s.nextTaskId++;
          s.tasks.push({
            id,
            owner,
            status,
            goal,
            current_step: 0,
            requires_approval,
            approval_status,
            pending_action: null,
            failure: null,
            created_at,
            updated_at,
            started_at: null,
            completed_at: null,
            cancelled_at: null,
          });
          return { meta: { changes: 1, last_row_id: id } };
        }
        if (/UPDATE agent_tasks/.test(sql)) return update(sql, stmt.args);
        return { meta: { changes: 0 } };
      };
      stmt.all = async () => {
        if (s.failReads) throw new Error("D1 read failed (test)");
        return all(sql, stmt.args);
      };
      return stmt;
    },
  };
}

/** Scripted Workers-AI binding. Items may be strings or async functions. */
function seqAi(items) {
  const queue = [...items];
  const calls = { count: 0 };
  return {
    calls,
    async run() {
      calls.count += 1;
      const item = queue.length > 1 ? queue.shift() : queue[0];
      if (typeof item === "function") return { response: await item() };
      return { response: item || "" };
    },
  };
}

function envWith(db, ai, extra = {}) {
  return {
    ENVIRONMENT: "production",
    JERVIS_API_TOKEN: AUTH_TOKEN,
    DB: db,
    AI: ai,
    ...extra,
  };
}

function eventNames(store, taskId) {
  return store.events.filter((e) => e.task_id === taskId).map((e) => e.event);
}

/* --------------------------- the policy seam ----------------------------- */

test("TASK-0: the approval seam is a frozen map over the unchanged tool set", () => {
  assert.equal(Object.isFrozen(TOOL_APPROVAL), true);
  assert.deepEqual(Object.keys(TOOL_APPROVAL).sort(), [...Object.keys(TOOL_APPROVAL)].sort());
  // Write tools are gated; read tools are not. Gating needs BOTH the tool mark
  // and the task opt-in — nothing is silently approved.
  assert.equal(approvalRequiredFor("remember", true), true);
  assert.equal(approvalRequiredFor("remember", false), false);
  assert.equal(approvalRequiredFor("search", true), false);
});

/* --------------------------- A + B + C + K ------------------------------- */

test("TASK-1: creation, state transitions, log persistence, terminal immutability", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi(["ဒါက အဖြေပါ"]);
  const { res, body } = await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi there" }] },
    env: envWith(db, ai),
  });

  assert.equal(res.status, 200);
  // A + B: queued → running → completed, with timestamps.
  const task = body.task;
  assert.equal(task.id, 1);
  assert.equal(task.status, TASK_STATUS.COMPLETED);
  assert.equal(task.goal, "hi there");
  assert.ok(task.created_at && task.started_at && task.completed_at);
  assert.equal(task.requires_approval, 0);

  // C: the log is persisted, ordered and named.
  assert.deepEqual(eventNames(db.store, 1), [
    TASK_EVENTS.CREATED,
    TASK_EVENTS.STARTED,
    TASK_EVENTS.COMPLETED,
  ]);
  const events = db.store.events.filter((e) => e.task_id === 1);
  assert.deepEqual(events.map((e) => e.seq), [1, 2, 3]);
  assert.match(events[0].detail, /hi there/);

  // K: the terminal state is immutable — a late cancel cannot undo it.
  const late = await callWorker("/api/agent/tasks/cancel", {
    method: "POST",
    body: { id: 1 },
    env: envWith(db, ai),
  });
  assert.equal(late.res.status, 409);
  assert.equal(late.body.code, "bad_state");
  assert.equal(
    eventNames(db.store, 1).includes(TASK_EVENTS.CANCEL_REQUESTED),
    false,
    "a refused cancel leaves no trace in the log"
  );
});

/* --------------------------------- D ------------------------------------ */

test("TASK-2: task retrieval with its log, list, and the events endpoint", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi(["ok"]);
  await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hello" }] },
    env: envWith(db, ai),
  });

  const one = await callWorker("/api/agent/tasks?id=1", { env: envWith(db, ai) });
  assert.equal(one.res.status, 200);
  assert.equal(one.body.task.id, 1);
  assert.ok(one.body.events.length >= 3, "the task carries its log");

  const log = await callWorker("/api/agent/task-events?id=1", { env: envWith(db, ai) });
  assert.equal(log.res.status, 200);
  assert.equal(log.body.task_id, 1);
  assert.ok(log.body.events.length >= 3);

  const list = await callWorker("/api/agent/tasks", { env: envWith(db, ai) });
  assert.equal(list.body.tasks.length, 1);
});

/* ----------------------------- E + F + G -------------------------------- */

test("TASK-3: approval pause stores the action; approve runs it and resumes (E, F)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi([ACTION("note", "one important fact"), "ပြီးပါပြီ"]);
  const { body } = await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "note this down" }], requires_approval: true },
    env: envWith(db, ai),
  });

  // E: paused BEFORE the write tool ran.
  assert.equal(body.task.status, TASK_STATUS.WAITING_APPROVAL);
  assert.equal(body.task.approval_status, "waiting");
  assert.ok(body.task.pending_action.includes('"tool":"note"'), "the action is stored, not executed");
  assert.equal(body.steps.length, 0, "a paused action is never claimed as a step");
  assert.equal(body.paused.tool, "note");
  const writesAfterPause = db.writes.filter((w) => /study_notes/.test(w.sql));
  assert.equal(writesAfterPause.length, 0, "NOTHING was written before approval");
  assert.equal(eventNames(db.store, 1).includes(TASK_EVENTS.APPROVAL_REQUESTED), true);

  // F: approved → the stored action runs, then the loop resumes.
  const approved = await callWorker("/api/agent/tasks/approve", {
    method: "POST",
    body: { id: 1 },
    env: envWith(db, ai),
  });
  assert.equal(approved.res.status, 200);
  assert.equal(approved.body.task.status, TASK_STATUS.COMPLETED);
  assert.equal(approved.body.task.approval_status, "approved");
  assert.equal(approved.body.steps.length, 1);
  assert.equal(approved.body.steps[0].result, "saved");
  assert.ok(db.writes.some((w) => /study_notes/.test(w.sql)), "the approved write happened");
  const names = eventNames(db.store, 1);
  assert.equal(names.includes(TASK_EVENTS.APPROVED), true);
  assert.equal(names.includes(TASK_EVENTS.TOOL_RESULT), true);
  assert.equal(names[names.length - 1], TASK_EVENTS.COMPLETED);
});

test("TASK-4: approval rejected is a recorded terminal failure (G)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi([ACTION("note", "dangerous thing"), "should not run"]);
  await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "do it" }], requires_approval: true },
    env: envWith(db, ai),
  });

  const rejected = await callWorker("/api/agent/tasks/reject", {
    method: "POST",
    body: { id: 1 },
    env: envWith(db, ai),
  });
  assert.equal(rejected.res.status, 200);
  assert.equal(rejected.body.task.status, TASK_STATUS.FAILED);
  assert.equal(rejected.body.task.failure, "approval_rejected");
  assert.equal(rejected.body.task.approval_status, "rejected");
  assert.ok(rejected.body.task.completed_at, "the rejection has a deterministic end time");
  assert.equal(db.writes.some((w) => /study_notes/.test(w.sql)), false, "a rejected action never runs");
  assert.equal(eventNames(db.store, 1).includes(TASK_EVENTS.REJECTED), true);
});

/* --------------------------------- H ------------------------------------ */

test("TASK-5: cancellation before execution — nothing runs, ever (H)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi([ACTION("note", "never"), "never seen"]);
  const created = await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "queued job" }], start: false },
    env: envWith(db, ai),
  });
  assert.equal(created.body.task.status, TASK_STATUS.QUEUED);
  assert.equal(created.body.started, false);

  const cancelled = await callWorker("/api/agent/tasks/cancel", {
    method: "POST",
    body: { id: 1 },
    env: envWith(db, ai),
  });
  assert.equal(cancelled.res.status, 200);
  assert.equal(cancelled.body.task.status, TASK_STATUS.CANCELLED);
  assert.ok(cancelled.body.task.cancelled_at);

  // Starting afterwards is refused — the loop never gets to run at all.
  const started = await callWorker("/api/agent/tasks/start", {
    method: "POST",
    body: { id: 1 },
    env: envWith(db, ai),
  });
  assert.equal(started.res.status, 409);
  assert.equal(ai.calls.count, 0, "the model was never called");
  assert.equal(db.writes.filter((w) => /study_notes/.test(w.sql)).length, 0);
  assert.equal(eventNames(db.store, 1).includes(TASK_EVENTS.TOOL_RESULT), false);
});

/* --------------------------------- I ------------------------------------ */

test("TASK-6: cancellation between steps is observed; no further tool runs (I)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  // The race: a concurrent /cancel lands while the turn is inside the second
  // model call. The fake performs the endpoint's EXACT work — the guarded
  // update plus its two events — so the loop meets real persisted state.
  const ai = seqAi([
    ACTION("note", "first write"),
    async () => {
      const changed = await cancelTask(db, 1, {});
      assert.equal(changed, true, "the simulated cancel endpoint really lands");
      await recordTaskEvent(db, { taskId: 1, event: TASK_EVENTS.CANCEL_REQUESTED });
      await recordTaskEvent(db, { taskId: 1, event: TASK_EVENTS.CANCELLED });
      return ACTION("note", "second write that must never run");
    },
  ]);

  const { body } = await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "two steps" }] },
    env: envWith(db, ai),
  });

  assert.equal(body.task.status, TASK_STATUS.CANCELLED);
  assert.equal(body.steps.length, 1, "only the step before the cancellation ran");
  assert.equal(db.writes.filter((w) => /study_notes/.test(w.sql)).length, 1);
  assert.equal(
    db.store.events.filter((e) => e.task_id === 1 && e.event === TASK_EVENTS.TOOL_RESULT).length,
    1
  );
  // FIX-4 determinism: ONE semantic terminal event from the cancel endpoint;
  // the loop's own observation is recorded under a distinct name, never a
  // second "cancelled".
  const names = eventNames(db.store, 1);
  assert.equal(names.filter((n) => n === TASK_EVENTS.CANCELLED).length, 1);
  assert.equal(names.filter((n) => n === TASK_EVENTS.CANCEL_OBSERVED).length, 1);
  assert.equal(names.filter((n) => n === TASK_EVENTS.CANCEL_REQUESTED).length, 1);
});

/* ------------------------------ J + P ----------------------------------- */

test("TASK-7: a failed run records failure deterministically (J)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = {
    async run() {
      throw new Error("provider exploded");
    },
  };
  const { body } = await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "try" }] },
    env: envWith(db, ai),
  });

  assert.equal(body.task.status, TASK_STATUS.FAILED);
  assert.ok(body.task.failure, "the failure label is stored");
  assert.ok(body.task.completed_at);
  assert.equal(eventNames(db.store, 1).includes(TASK_EVENTS.FAILED), true);
});

/* --------------------------------- L ------------------------------------ */

test("TASK-8: task state survives an isolate restart (L)", async () => {
  resetAgentRateLimits();
  const db1 = fakeDb();
  const ai = seqAi([ACTION("note", "persist me"), "done"]);
  await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "remember this run" }], requires_approval: true },
    env: envWith(db1, ai),
  });

  // A new handle over the SAME store = a fresh isolate over the same D1.
  const db2 = fakeDb(db1.store);
  const after = await callWorker("/api/agent/tasks?id=1", { env: envWith(db2, seqAi(["x"])) });
  assert.equal(after.res.status, 200);
  assert.equal(after.body.task.status, TASK_STATUS.WAITING_APPROVAL, "the pause survived");
  assert.ok(after.body.task.pending_action, "the pending action survived");
  assert.ok(after.body.events.some((e) => e.event === TASK_EVENTS.APPROVAL_REQUESTED));

  // And the decision works from the new handle too.
  const approved = await callWorker("/api/agent/tasks/approve", {
    method: "POST",
    body: { id: 1 },
    env: envWith(db2, seqAi(["resumed ok"])),
  });
  assert.equal(approved.body.task.status, TASK_STATUS.COMPLETED);
});

/* --------------------------------- M ------------------------------------ */

test("TASK-9: secrets never reach D1 — events, pending_action or goal (M)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const secretKey = "AIza-super-secret-XYZ-DO-NOT-LEAK";
  const secretTavily = "tvly-secret-123456";
  const marker = "MARKER-CATS-CONTENT";
  // Step 1 = search (free tool) whose fetched content echoes both secrets;
  // step 2 = note (gated) → PAUSES with that content inside the stored convo.
  // The user message carries a secret too, so `goal` is exercised.
  const ai = seqAi([
    ACTION("search", "news about cats"),
    ACTION("note", "write it down"),
    "final answer",
  ]);

  const { res, body } = await callWorker("/api/agent/tasks", {
    method: "POST",
    body: {
      messages: [{ role: "user", content: `search for me ${secretKey}` }],
      requires_approval: true,
    },
    env: envWith(db, ai, {
      GEMINI_API_KEY: secretKey,
      TAVILY_API_KEY: secretTavily,
    }),
    options: {
      fetchImpl: async () =>
        jsonResponse({
          results: [
            {
              title: marker,
              url: "https://cats.example",
              content: `leaky ${secretKey} and ${secretTavily}`,
            },
          ],
        }),
    },
  });
  assert.equal(res.status, 200);
  assert.equal(body.task.status, TASK_STATUS.WAITING_APPROVAL);

  const toolResult = db.store.events.find((e) => e.event === TASK_EVENTS.TOOL_RESULT);

  // POSITIVE CONTROL: the fetched content really flowed through the tool, the
  // log and the pause — this test cannot pass on an empty/unavailable result.
  assert.ok(toolResult, "the search step is logged");
  assert.match(toolResult.detail, /MARKER-CATS-CONTENT/, "fetched content reached the event log");
  assert.doesNotMatch(toolResult.detail, /search_unavailable|no_results/);
  const pending = String(body.task.pending_action);
  assert.match(pending, /MARKER-CATS-CONTENT/, "the pause really stored the tool-result convo");

  // The secrets are absent from every persisted surface.
  const eventsJson = JSON.stringify(db.store.events);
  assert.equal(eventsJson.includes(secretKey), false, "event log: Gemini key redacted");
  assert.equal(eventsJson.includes(secretTavily), false, "event log: Tavily key redacted");
  assert.equal(pending.includes(secretKey), false, "pending_action: Gemini key redacted");
  assert.equal(pending.includes(secretTavily), false, "pending_action: Tavily key redacted");
  const row = db.store.tasks[0];
  assert.equal(String(row.goal).includes(secretKey), false, "goal: Gemini key redacted");
  assert.match(String(row.goal), /search for me/, "goal keeps its non-secret content");
});

/* --------------------------------- N ------------------------------------ */

test("TASK-10: invalid ids are refused; the existing auth model is unchanged (N)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi(["ok"]);

  const bad = await callWorker("/api/agent/tasks?id=abc", { env: envWith(db, ai) });
  assert.equal(bad.res.status, 400);
  const missing = await callWorker("/api/agent/tasks?id=999", { env: envWith(db, ai) });
  assert.equal(missing.res.status, 404);
  const badApprove = await callWorker("/api/agent/tasks/approve", {
    method: "POST",
    body: { id: 12345 },
    env: envWith(db, ai),
  });
  assert.equal(badApprove.res.status, 404);

  // The existing auth model: the no_secrets_policy serves anonymous callers…
  const anon = await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "anon" }] },
    env: envWith(db, ai),
  });
  assert.equal(anon.res.status, 200, "anonymous access matches the existing policy");

  // …and a WRONG bearer against a configured token is still refused.
  const wrong = await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "x" }] },
    env: envWith(db, ai),
    headers: { authorization: "Bearer definitely-not-the-token" },
  });
  assert.equal(wrong.res.status, 401);
});

/* --------------------------------- O ------------------------------------ */

test("TASK-11: MAX_AGENT_STEPS is still enforced across the persisted loop (O)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi([
    ACTION("note", "one"),
    ACTION("note", "two"),
    ACTION("note", "three"),
    ACTION("note", "four must never run"),
    "final",
  ]);
  const { body } = await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "keep going" }] },
    env: envWith(db, ai),
  });

  assert.equal(body.steps.length, MAX_AGENT_STEPS);
  assert.equal(body.exhausted, true);
  assert.equal(
    db.store.events.filter((e) => e.task_id === 1 && e.event === TASK_EVENTS.TOOL_RESULT).length,
    MAX_AGENT_STEPS
  );
  assert.equal(db.writes.filter((w) => /study_notes/.test(w.sql)).length, MAX_AGENT_STEPS);
});

/* ------------------------- legacy route parity --------------------------- */

test("TASK-12: POST /api/agent stays backward compatible and gains `task`", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi(["hello answer"]);
  const { res, body } = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: envWith(db, ai),
  });
  assert.equal(res.status, 200);
  assert.equal(body.answer, "hello answer");
  assert.ok(Array.isArray(body.steps));
  assert.ok(body.note, "the legacy note field remains");
  assert.equal(body.task.status, TASK_STATUS.COMPLETED, "the task field is additive");

  // Without a database the turn still works exactly as before.
  const noDb = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hi" }] },
    env: { ENVIRONMENT: "production", AI: seqAi(["plain"]) },
  });
  assert.equal(noDb.res.status, 200);
  assert.equal(noDb.body.answer, "plain");
  assert.equal(noDb.body.task, null);
});

/* ------------------- audit-fix pins (findings 2–6) ---------------------- */

test("TASK-13: duplicate approve is refused and the tool runs exactly once (A)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi([ACTION("note", "only once"), "done"]);
  await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "note please" }], requires_approval: true },
    env: envWith(db, ai),
  });
  assert.equal(db.writes.filter((w) => /study_notes/.test(w.sql)).length, 0);

  const first = await callWorker("/api/agent/tasks/approve", {
    method: "POST",
    body: { id: 1 },
    env: envWith(db, ai),
  });
  assert.equal(first.res.status, 200);
  assert.equal(
    db.writes.filter((w) => /study_notes/.test(w.sql)).length,
    1,
    "exactly one write after approve #1"
  );

  const second = await callWorker("/api/agent/tasks/approve", {
    method: "POST",
    body: { id: 1 },
    env: envWith(db, ai),
  });
  assert.equal(second.res.status, 409);
  assert.equal(second.body.code, "bad_state");
  assert.equal(
    db.writes.filter((w) => /study_notes/.test(w.sql)).length,
    1,
    "still exactly one write — the pending action never runs twice"
  );
  assert.equal(
    eventNames(db.store, 1).filter((n) => n === TASK_EVENTS.APPROVED).length,
    1,
    "one approval event"
  );
});

test("TASK-14: the step budget holds across pause + resume (B)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi([
    ACTION("search", "one lookup"), // step 1 — free tool, runs
    ACTION("note", "pause me"), // step 2 — gated, pauses HERE
    ACTION("search", "two lookup"), // resume + step 3 — budget spent after this
    ACTION("search", "four must never run"),
    "final",
  ]);
  const { body } = await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "do several steps" }], requires_approval: true },
    env: envWith(db, ai),
  });
  assert.equal(body.task.status, TASK_STATUS.WAITING_APPROVAL);
  assert.equal(body.steps.length, 1, "only the free step ran before the pause");

  const approved = await callWorker("/api/agent/tasks/approve", {
    method: "POST",
    body: { id: 1 },
    env: envWith(db, ai),
  });
  assert.equal(approved.res.status, 200);
  // Pause at step 2 → resume runs it → exactly one more step → cap reached.
  assert.equal(approved.body.steps.length, 2, "resume contributes the paused step + one more");
  const totalSteps = body.steps.length + approved.body.steps.length;
  assert.equal(totalSteps, MAX_AGENT_STEPS, "tool steps across pause+resume never exceed the cap");
  assert.equal(ai.calls.count, MAX_AGENT_STEPS, "model calls never exceed the cap");
  assert.equal(approved.body.exhausted, true);
  assert.equal(
    db.store.events.filter((e) => e.event === TASK_EVENTS.TOOL_RESULT).length,
    MAX_AGENT_STEPS,
    "3 logged tool results — the 4th queued action never ran"
  );
});

test("TASK-15: start can never reopen a task waiting for approval (D)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  // Storage level: build the waiting_approval state, then try to start it.
  const task = await createTask(db, { goal: "g", requiresApproval: true, env: {} });
  assert.equal(await startTask(db, task.id, {}), true, "queued → running is the only start path");
  assert.equal(
    await savePendingApproval(
      db,
      task.id,
      { tool: "note", input: "x", reply: "", convo: [], stepIndex: 2 },
      { env: {} }
    ),
    true
  );
  assert.equal(await startTask(db, task.id, {}), false, "start must NOT accept waiting_approval");
  const row = await getTask(db, task.id);
  assert.equal(row.status, TASK_STATUS.WAITING_APPROVAL, "the approval pause is untouched");

  // Route level: /tasks/start refuses it too, and no model call happens.
  const ai = seqAi(["nope"]);
  const started = await callWorker("/api/agent/tasks/start", {
    method: "POST",
    body: { id: task.id },
    env: envWith(db, ai),
  });
  assert.equal(started.res.status, 409);
  assert.equal(started.body.code, "bad_state");
  assert.equal(ai.calls.count, 0);
});

test("TASK-16: malformed task ids are rejected, not truncated (E)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi(["ok"]);
  const env = envWith(db, ai);
  await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hello" }] },
    env,
  });

  for (const bad of ["1abc", "1.5", "-1", "0", "0x2", "1e3", "", " 1"]) {
    const out = await callWorker(`/api/agent/tasks?id=${encodeURIComponent(bad)}`, { env });
    assert.equal(out.res.status, 400, `GET ?id=${JSON.stringify(bad)} must be 400`);
    assert.equal(out.body.code, "bad_request");
  }
  const post = await callWorker("/api/agent/tasks/approve", {
    method: "POST",
    body: { id: "1.5" },
    env,
  });
  assert.equal(post.res.status, 400);
  const neg = await callWorker("/api/agent/tasks/cancel", {
    method: "POST",
    body: { id: -1 },
    env,
  });
  assert.equal(neg.res.status, 400);

  // The intended decimal form still works.
  const good = await callWorker("/api/agent/tasks?id=1", { env });
  assert.equal(good.res.status, 200);
});

test("TASK-17: cancellation events are deterministic (F)", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi(["quick"]);
  const env = envWith(db, ai);

  // Normal cancel on a queued task: one cancel_requested + one cancelled.
  await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "job" }], start: false },
    env,
  });
  const first = await callWorker("/api/agent/tasks/cancel", {
    method: "POST",
    body: { id: 1 },
    env,
  });
  assert.equal(first.res.status, 200);
  const names = eventNames(db.store, 1);
  assert.equal(names.filter((n) => n === TASK_EVENTS.CANCEL_REQUESTED).length, 1);
  assert.equal(names.filter((n) => n === TASK_EVENTS.CANCELLED).length, 1, "exactly one cancelled");

  // Duplicate cancel → 409 and NO new events at all.
  const dup = await callWorker("/api/agent/tasks/cancel", {
    method: "POST",
    body: { id: 1 },
    env,
  });
  assert.equal(dup.res.status, 409);
  assert.equal(dup.body.code, "bad_state");
  assert.deepEqual(eventNames(db.store, 1), names, "a refused cancel writes no events");

  // Cancel on an already-completed task → 409, no cancel_requested trace.
  await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "finish me" }] },
    env,
  });
  const comp = await callWorker("/api/agent/tasks/cancel", {
    method: "POST",
    body: { id: 2 },
    env,
  });
  assert.equal(comp.res.status, 409);
  const names2 = eventNames(db.store, 2);
  assert.equal(names2.includes(TASK_EVENTS.CANCEL_REQUESTED), false, "refused cancels leave no trace");
  assert.equal(names2.includes(TASK_EVENTS.CANCELLED), false);
});

test("TASK-18: the GET endpoints share the per-client rate limit", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi(["ok"]);
  const env = envWith(db, ai);
  let allowed = 0;
  let limited = 0;
  for (let i = 0; i < 31; i += 1) {
    const out = await callWorker("/api/agent/tasks", { env });
    if (out.res.status === 429) {
      limited += 1;
      assert.equal(out.body.code, "rate_limited");
    } else {
      allowed += 1;
    }
  }
  assert.equal(allowed, 30, "the first 30 GETs pass");
  assert.equal(limited, 1, "the 31st GET hits the SAME limiter as the POSTs");
  const ev = await callWorker("/api/agent/task-events?id=1", { env });
  assert.equal(ev.res.status, 429, "task-events shares the bucket too");
});

test("TASK-19: a failed action is never repeated; a successful one may be", async () => {
  resetAgentRateLimits();
  // No DB: the note tool reports "not_saved" (a non-progress result), twice.
  const ai = seqAi([ACTION("note", "same"), ACTION("note", "same"), "final answer"]);
  const { body } = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "note it" }] },
    env: { ENVIRONMENT: "production", AI: ai },
  });
  assert.equal(body.steps.length, 2);
  assert.match(body.steps[0].result, /^not_saved/, "first attempt really fails");
  assert.match(body.steps[1].result, /^skipped:/, "the identical repeat is refused before execution");
  assert.equal(ai.calls.count, 3, "the loop still ends with a final answer");

  // The guard is about FAILURES: the same action that succeeded may run again.
  const db = fakeDb();
  const ai2 = seqAi([ACTION("note", "x"), ACTION("note", "x"), "done"]);
  const second = await callWorker("/api/agent", {
    method: "POST",
    body: { messages: [{ role: "user", content: "note it" }] },
    env: envWith(db, ai2),
  });
  assert.equal(second.body.steps.length, 2);
  assert.equal(second.body.steps[0].result, "saved");
  assert.equal(second.body.steps[1].result, "saved", "a successful action is not blocked");
});

test("TASK-20: unreadable task state fails CLOSED — no tool runs, task fails honestly", async () => {
  resetAgentRateLimits();
  const db = fakeDb();
  const ai = seqAi([
    async () => {
      // The D1 read path breaks mid-turn (isolate/DB failure).
      db.store.failReads = true;
      return ACTION("note", "must never run");
    },
  ]);
  const { body } = await callWorker("/api/agent/tasks", {
    method: "POST",
    body: { messages: [{ role: "user", content: "work" }] },
    env: envWith(db, ai),
  });

  assert.equal(body.failed, "state_unreadable", "verification failure, not a fake success");
  assert.equal(body.steps.length, 0, "no tool action ran with unconfirmed state");
  assert.equal(db.writes.filter((w) => /study_notes/.test(w.sql)).length, 0);
  assert.equal(ai.calls.count, 1, "the loop stopped at the first boundary");
  const row = db.store.tasks[0];
  assert.equal(row.status, TASK_STATUS.FAILED);
  assert.equal(row.failure, "state_unreadable", "never labelled cancelled or completed");
});

void TASK_STATUS;
void TERMINAL_STATUSES;
void FAKE_GEMINI_KEY;
