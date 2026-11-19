/**
 * Tests for the probe report — the only way this repository learns anything about
 * the running Worker.
 *
 * WHY THIS NEEDS TESTS AT ALL
 * The probe writes to a repository that may be public, from a workflow that has a
 * Cloudflare API token in scope. A formatter bug here does not produce a wrong
 * number; it produces a committed credential. So the redaction path is tested with
 * real key shapes, and the output contract (a file a person can read) is asserted
 * rather than assumed.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = new URL("../.github/scripts/probe-report.mjs", import.meta.url).pathname;

/** Runs the report script in an isolated directory with the given probe inputs. */
function runReport({ health, ai }) {
  const dir = mkdtempSync(join(tmpdir(), "probe-"));
  mkdirSync(join(dir, "probe"), { recursive: true });
  mkdirSync(join(dir, ".github", "scripts"), { recursive: true });
  writeFileSync(join(dir, "probe", "health.json"), JSON.stringify(health));
  writeFileSync(join(dir, "probe", "ai.json"), JSON.stringify(ai));

  execFileSync(process.execPath, [SCRIPT], { cwd: dir, stdio: "pipe" });

  return {
    markdown: readFileSync(join(dir, "probe", "latest.md"), "utf8"),
    summary: JSON.parse(readFileSync(join(dir, "probe", "latest.json"), "utf8")),
  };
}

const HEALTHY = {
  ok: true,
  service: "jervis-v5-api",
  version: "5.0.0",
  environment: "production",
  auth: { state: "enforced", fail_closed: true },
  shield: { scope: "durable", durable_objects_bound: true },
  memory: { brain: "durable", database: "absent" },
  owner: { state: "available" },
  capabilities: { ai_keyless: { configured: true }, ai_primary: { configured: false } },
};

test("PROBE-1: a healthy Worker produces a report that distinguishes brain from database", () => {
  const { markdown, summary } = runReport({
    health: HEALTHY,
    ai: { success: true, result: { response: "JERVIS သည် သင့်ကိုယ်ပိုင် AI ဖြစ်ပါသည်။" } },
  });
  assert.match(markdown, /200, healthy/);
  assert.match(markdown, /memory\.brain` \| `durable/);
  assert.match(markdown, /memory\.database` \| `absent/);
  assert.match(markdown, /answered in Burmese|The answer came back in Burmese/);
  assert.equal(summary.brain, "durable");
  assert.equal(summary.database, "absent");
  assert.equal(summary.ai_answered, true);
  assert.ok(summary.ai_burmese_chars > 0);
});

test("PROBE-2: a key shape in the response body never reaches the report", () => {
  // The realistic failure: /api/health echoes an upstream error that contains the
  // key it tried to use. The report is committed, so this is a leak path.
  const { markdown, summary } = runReport({
    health: {
      ok: false,
      error: "AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ1234567 rejected",
      detail: "gsk_abcdefghijklmnopqrstuvwxyz123456",
    },
    ai: { skipped: "missing_secrets" },
  });
  assert.doesNotMatch(markdown, /AIzaSyABCDEFGHIJKLMNOP/);
  assert.doesNotMatch(markdown, /gsk_abcdefghijklmnop/);
  assert.match(markdown, /\[redacted\]/);
  assert.equal(summary.brain, null);
});

test("PROBE-3: 'could not resolve the URL' is reported as no evidence, not as a failure", () => {
  // The distinction that stops a wrong conclusion: a probe that never ran must not
  // read as a Worker that is down.
  const { markdown } = runReport({
    health: { error: "no_url", note: "Could not resolve the Worker URL" },
    ai: { skipped: "missing_secrets" },
  });
  assert.match(markdown, /could not be resolved/);
  assert.match(markdown, /nothing\s+below is evidence/i);
});

test("PROBE-4: a skipped AI probe says so, instead of implying the model works", () => {
  const { markdown, summary } = runReport({
    health: HEALTHY,
    ai: { skipped: "missing_secrets" },
  });
  assert.match(markdown, /Skipped/);
  assert.match(markdown, /not\s+evidence/i);
  assert.equal(summary.ai_answered, false);
});

test("PROBE-5: an English answer is called out, because a working model in the wrong language is still wrong", () => {
  const { markdown, summary } = runReport({
    health: HEALTHY,
    ai: { success: true, result: { response: "JERVIS is your own private AI assistant." } },
  });
  assert.match(markdown, /not in Burmese/i);
  assert.equal(summary.ai_burmese_chars, 0);
});

test("PROBE-6: the workflow itself never prints a body and writes only to its own branch", () => {
  // Structural, because the risk is in the YAML rather than in JS: a `cat` of the
  // raw response would be the leak, and a push back to an arena/** branch would
  // make this workflow trigger itself forever.
  const yml = readFileSync(new URL("../.github/workflows/probe.yml", import.meta.url), "utf8");
  assert.doesNotMatch(yml, /cat\s+probe\/(health|ai)\.json/, "the raw bodies must never be printed");
  assert.match(yml, /git checkout -B probe-report/, "the report goes to a fixed branch");
  assert.match(yml, /branches:\s*\n\s*- "arena\/\*\*"/, "it listens on the agent's branches only");
  assert.doesNotMatch(yml, /--force origin (main|arena\/)/, "it must never force-push a real branch");
});
