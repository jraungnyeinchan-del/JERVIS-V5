/**
 * Stage 10 self-check additions: the surfaces the review added (agent budget,
 * database readability). These are the checks that can FAIL on a real
 * deployment — a binding that is present but broken, or a tool set that
 * drifted from what was reviewed.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { auditSurfaces, auditDatabase, runSelfCheck } from "../src/self-check.js";
import { AGENT_TOOLS, MAX_AGENT_STEPS } from "../src/tools/agent.js";

test("SURF-1: the agent budget tripwire matches the reviewed contract", () => {
  const checks = auditSurfaces({});
  const budget = checks.find((c) => c.id === "agent-budget");
  assert.ok(budget, "the agent-budget check must exist");
  assert.equal(budget.state, "pass", JSON.stringify(budget));
  assert.deepEqual([...AGENT_TOOLS], ["search", "knowledge", "open", "remember", "note", "remind"]);
  assert.equal(MAX_AGENT_STEPS, 3);
});

test("SURF-2: database-answers distinguishes bound-but-broken from working", async () => {
  // No binding: reported as unchecked, not as a failure.
  const none = await auditDatabase({});
  assert.equal(none[0].state, "pass");

  // A placeholder binding (a test fixture shape): also not a verdict.
  const placeholder = await auditDatabase({ DB: {} });
  assert.equal(placeholder[0].state, "pass");

  // A database that answers.
  const working = await auditDatabase({
    DB: { prepare: () => ({ all: async () => ({ results: [] }) }) },
  });
  assert.equal(working[0].state, "pass");

  // A database bound but broken: a WARN naming the fix, never a silent pass.
  const broken = await auditDatabase({
    DB: {
      prepare: () => ({
        all: async () => {
          throw new Error("no such table: reminders");
        },
      }),
    },
  });
  assert.equal(broken[0].state, "warn");
  assert.match(broken[0].detail, /no such table/);
  assert.ok(broken[0].fix);
});

test("SURF-3: runSelfCheck includes the new checks and stays fail-free on a healthy env", async () => {
  const report = await runSelfCheck({ env: { DAILY_AI_CAP: "10", DB: {} } });
  const ids = report.checks.map((c) => c.id);
  assert.ok(ids.includes("agent-budget"));
  assert.ok(ids.includes("database-answers"));
  // The prompt-less healthy env may WARN on config, but neither new check fails.
  for (const check of report.checks.filter((c) => c.id === "agent-budget" || c.id === "database-answers")) {
    assert.notEqual(check.state, "fail");
  }
});
