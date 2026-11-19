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
import { spawn, spawnSync } from "node:child_process";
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

test("PROBE-3: a failed lookup lists every URL tried, and does not read as 'the Worker is down'", () => {
  // The mistake this guards against actually happened: the probe reported "URL
  // could not be resolved" while the app was healthy, because wrangler.jsonc says
  // "jervis-v5" and the deployed service is "jervis-v5new". An invisible result is
  // worse than a red one, so the candidate list is printed.
  const { markdown } = runReport({
    health: {
      error: "no_url",
      tried: " https://jervis-v5new.abc.workers.dev:530 https://jervis-v5.abc.workers.dev:000",
    },
    ai: { skipped: "missing_secrets" },
  });
  assert.match(markdown, /No candidate URL answered/);
  assert.match(markdown, /not\* the same as the Worker being down/);
  assert.match(markdown, /jervis-v5new\.abc\.workers\.dev.*530/);
  assert.match(markdown, /jervis-v5\.abc\.workers\.dev.*000/);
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

test("PROBE-7: every GITHUB_OUTPUT line is key=value, and every step extracts cleanly", () => {
  // Two real failures this catches, both of which I shipped once:
  //   `echo "tried:$tried" >> $GITHUB_OUTPUT` -> the runner rejects it and the
  //   step dies with a message that does not name the line; and a step body that
  //   only works because a variable is set.
  //
  // So: parse the YAML, pull each `run:` block, and actually execute the ones
  // that do not need a network, asserting exit 0 and a well-formed output file.
  const yml = readFileSync(new URL("../.github/workflows/probe.yml", import.meta.url), "utf8");
  const lines = yml.split("\n");

  // 1. Every GITHUB_OUTPUT write must be `name=value`.
  const bad = lines
    .map((l, i) => ({ l: l.trim(), n: i + 1 }))
    .filter(({ l }) => />>\s*"\$GITHUB_OUTPUT"/.test(l))
    .filter(({ l }) => !/echo\s+"[A-Za-z_][A-Za-z0-9_]*=/.test(l));
  assert.deepEqual(bad, [], `malformed GITHUB_OUTPUT writes: ${JSON.stringify(bad)}`);

  // 2. Execute the steps that are pure shell and offline: the secrets step and
  //    the URL step with no token, which is exactly the state of this repository
  //    today, and the state the first two runs actually failed in.
  const dir = mkdtempSync(join(tmpdir(), "wf-"));
  const outFile = join(dir, "out.txt");
  writeFileSync(outFile, "");

  const steps = [
    { start: "      - name: Which secrets are present" },
    { start: "      - name: Find the Worker URL" },
  ];

  for (const { start } of steps) {
    const from = lines.findIndex((l) => l === start);
    assert.ok(from >= 0, `step not found: ${start}`);
    let to = lines.findIndex((l, i) => i > from && /^      - name: |^      - uses: |^      # ---/.test(l));
    if (to < 0) to = lines.length;

    const block = lines.slice(from, to);
    const runAt = block.findIndex((l) => l.trim() === "run: |");
    assert.ok(runAt >= 0, `no run block in ${start}`);

    let body = block.slice(runAt + 1);
    const indent = body.find((l) => l.trim())?.match(/^ */)[0].length ?? 10;
    body = body.map((l) => l.slice(indent));
    // Substitute the workflow expressions with the values this repo really has.
    const script = body
      .join("\n")
      .replace(/\$\{\{\s*steps\.secrets\.outputs\.\w+\s*\}\}/g, "no");

    const r = spawnSync("bash", ["-eo", "pipefail", "-c", script], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, GITHUB_OUTPUT: outFile, CF_TOKEN: "", CF_ACCOUNT: "", PROBE_URL: "" },
    });
    assert.equal(r.status, 0, `${start} exited ${r.status}\nSTDOUT:\n${r.stdout}\nSTDERR:\n${r.stderr}`);
  }

  // 3. The output file must parse as GitHub's key=value format.
  const written = readFileSync(outFile, "utf8").split("\n").filter(Boolean);
  assert.ok(written.length >= 3, `expected at least token/account/url outputs, got ${written.length}`);
  for (const line of written) {
    assert.match(line, /^[A-Za-z_][A-Za-z0-9_]*=.*/, `not key=value: ${line}`);
  }
  const keys = written.map((l) => l.split("=")[0]);
  assert.ok(keys.includes("token") && keys.includes("account"));
});

/** Extracts one `run:` block from probe.yml, dedented, with expressions resolved. */
function stepScript(startLine) {
  const lines = readFileSync(new URL("../.github/workflows/probe.yml", import.meta.url), "utf8").split("\n");
  const from = lines.findIndex((l) => l === startLine);
  assert.ok(from >= 0, `step not found: ${startLine}`);
  let to = lines.findIndex((l, i) => i > from && /^      - name: |^      - uses: |^      # ---/.test(l));
  if (to < 0) to = lines.length;
  const block = lines.slice(from, to);
  const runAt = block.findIndex((l) => l.trim() === "run: |");
  assert.ok(runAt >= 0);
  const body = block.slice(runAt + 1);
  const indent = body.find((l) => l.trim())?.match(/^ */)[0].length ?? 10;
  return body
    .map((l) => l.slice(indent))
    .join("\n")
    .replace(/\$\{\{\s*steps\.secrets\.outputs\.\w+\s*\}\}/g, "no");
}

test("PROBE-8: a URL committed to probe-target.txt is used with no secret at all", async () => {
  // The GitHub phone app has no screen for repository secrets, so the two-secret
  // set-up is unreachable for the person this app is for. A workers.dev URL is not
  // a credential, so it can be committed -- and then the probe needs no secret.
  const { createServer } = await import("node:http");
  const server = createServer((q, r) => {
    r.writeHead(200, { "content-type": "application/json" });
    r.end('{"ok":true,"memory":{"brain":"durable"}}');
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;

  try {
    const dir = mkdtempSync(join(tmpdir(), "target-"));
    mkdirSync(join(dir, ".github"), { recursive: true });
    writeFileSync(
      join(dir, ".github", "probe-target.txt"),
      `# a comment, and a blank line below\n\nhttps://ignored.invalid\nhttp://127.0.0.1:${port}\n`
    );
    const outFile = join(dir, "out.txt");
    writeFileSync(outFile, "");

    // MUST be async. spawnSync blocks this process's event loop, so the test's own
    // HTTP server can never accept the connection and every candidate times out to
    // "000" -- which looks exactly like a broken workflow and is not one.
    const r = await new Promise((resolve) => {
      const child = spawn("bash", ["-eo", "pipefail", "-c", stepScript("      - name: Find the Worker URL")], {
        cwd: dir,
        env: { ...process.env, GITHUB_OUTPUT: outFile, PROBE_URL: "", CF_TOKEN: "", CF_ACCOUNT: "" },
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(r.status, 0, `exited ${r.status}\n${r.stdout}\n${r.stderr}`);

    const out = Object.fromEntries(
      readFileSync(outFile, "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])
    );
    assert.equal(out.url, `http://127.0.0.1:${port}`, "the reachable candidate must win");
    assert.match(out.tried, /https:\/\/ignored\.invalid:000/, "an unreachable one is recorded, not fatal");
    assert.doesNotMatch(out.tried, /:000000/, "a failure must not print its code twice");
  } finally {
    server.close();
  }
});

test("PROBE-9: no workflow step can be killed by `set -e` on a failed curl", () => {
  // `code=$(curl ...)` under `set -e` aborts the step before anything is written,
  // which is how a run failed with every later step skipped and no explanation.
  // Continuation lines are joined first: the fallback usually sits on the last one.
  const yml = readFileSync(new URL("../.github/workflows/probe.yml", import.meta.url), "utf8");
  const logical = yml
    .replace(/\\\n\s*/g, " ")
    .split("\n")
    .map((l, i) => ({ l: l.trim(), n: i + 1 }));

  const offending = logical
    .filter(({ l }) => /\w=\$?\(?.*\bcurl\b/.test(l) && l.includes("$(curl"))
    .filter(({ l }) => !/\|\|\s*\w+=/.test(l));
  assert.deepEqual(offending, [], `curl assignment without a fallback: ${JSON.stringify(offending)}`);
  assert.doesNotMatch(yml, /\|\|\s*echo\s+"000"/, "curl -w already prints 000; echoing it again doubles it");
});

test("PROBE-10: PROBE-URL.txt at the root works, and a placeholder is never probed", async () => {
  // The GitHub phone app buries dotted directories. A root file is the first thing
  // it shows, so the person this exists for can actually reach it. And an unfilled
  // template must not be probed at all: it would report 000, which reads like a
  // broken deployment instead of "not set up yet".
  const { createServer } = await import("node:http");
  const server = createServer((q, r) => {
    r.writeHead(200, { "content-type": "application/json" });
    r.end('{"ok":true}');
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;

  const run = async (files) => {
    const dir = mkdtempSync(join(tmpdir(), "url-file-"));
    mkdirSync(join(dir, ".github"), { recursive: true });
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
    const outFile = join(dir, "out.txt");
    writeFileSync(outFile, "");
    const r = await new Promise((resolve) => {
      const child = spawn("bash", ["-eo", "pipefail", "-c", stepScript("      - name: Find the Worker URL")], {
        cwd: dir,
        env: { ...process.env, GITHUB_OUTPUT: outFile, PROBE_URL: "", CF_TOKEN: "", CF_ACCOUNT: "" },
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(r.status, 0, `exited ${r.status}\n${r.stdout}\n${r.stderr}`);
    return Object.fromEntries(
      readFileSync(outFile, "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])
    );
  };

  try {
    // The root file is honoured.
    const a = await run({ "PROBE-URL.txt": `# comment\n\nhttp://127.0.0.1:${port}\n` });
    assert.equal(a.url, `http://127.0.0.1:${port}`);

    // The shipped placeholder is skipped entirely -- no candidate, no 000.
    const b = await run({ "PROBE-URL.txt": "https://jervis-v5new.REPLACE-ME.workers.dev\n" });
    assert.equal(b.url, "");
    assert.equal(b.tried.trim(), "", `the placeholder must not be probed, got: ${b.tried}`);

    // The dotted path still works, for anyone who already set it up that way.
    const c = await run({ ".github/probe-target.txt": `http://127.0.0.1:${port}\n` });
    assert.equal(c.url, `http://127.0.0.1:${port}`);
  } finally {
    server.close();
  }
});
