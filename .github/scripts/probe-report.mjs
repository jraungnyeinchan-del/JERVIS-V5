#!/usr/bin/env node
/**
 * Turns the raw probe output into one small file a person (or an agent with no
 * network route to Cloudflare) can read.
 *
 * WHY A SECOND STEP INSTEAD OF LOGGING IN THE WORKFLOW
 * The workflow log is not readable by the agent that writes this code — the
 * Actions logs endpoint returns an expired-signature error to its token. A file in
 * the repository is. So the report is a FILE, and it is written to be read by
 * someone who cannot run the command.
 *
 * WHAT IT REFUSES TO WRITE
 * No token, no account id, no raw response body from an endpoint that could echo
 * one. The only values that leave here are: HTTP codes, booleans, counts, lengths,
 * and field names the Worker publishes deliberately in /api/health.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";

const OUT_DIR = "probe";
const OUT = `${OUT_DIR}/latest.md`;

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function safe(value) {
  // Anything that looks like a credential is replaced before it can be written.
  return String(value == null ? "" : value).replace(
    /(AIza[0-9A-Za-z_-]{20,}|gsk_[0-9A-Za-z]{20,}|[0-9a-f]{32,})/g,
    "[redacted]"
  );
}

const health = readJson(`${OUT_DIR}/health.json`);
const ai = readJson(`${OUT_DIR}/ai.json`);

const lines = [];
lines.push("# Probe report");
lines.push("");
lines.push(`Generated: ${new Date().toISOString()}`);
lines.push("");
lines.push("Written by `.github/workflows/probe.yml`. It runs on a push to an `arena/**`");
lines.push("branch because the coding agent cannot reach Cloudflare from its sandbox.");
lines.push("It deploys nothing and changes no secret.");
lines.push("");

/* --------------------------------------------------------------- reachability */

lines.push("## Reachability");
lines.push("");
if (!health) {
  lines.push("- `/api/health` — **no response body at all**.");
} else if (health.error === "no_url") {
  lines.push("- **No candidate URL answered.** Every name below was tried; none returned");
  lines.push("  HTTP 200. This is *not* the same as the Worker being down — it can also");
  lines.push("  mean the name changed, so check the list before drawing a conclusion.");
  if (health.tried) {
    lines.push("");
    lines.push("| Candidate | HTTP |");
    lines.push("|---|---|");
    for (const item of String(health.tried).trim().split(/\s+/)) {
      const i = item.lastIndexOf(":");
      lines.push(`| \`${safe(item.slice(0, i))}\` | \`${safe(item.slice(i + 1))}\` |`);
    }
  }
} else if (health.ok === true) {
  lines.push("- `/api/health` — **200, healthy**.");
  lines.push("");
  lines.push("| Field | Value |");
  lines.push("|---|---|");
  const rows = [
    ["service", health.service],
    ["version", health.version],
    ["environment", health.environment],
    ["auth.state", health.auth?.state],
    ["auth.fail_closed", health.auth?.fail_closed],
    ["shield.scope", health.shield?.scope],
    ["shield.durable_objects_bound", health.shield?.durable_objects_bound],
    ["memory.brain", health.memory?.brain],
    ["memory.database", health.memory?.database],
    ["owner.state", health.owner?.state],
    ["ai keyless configured", health.capabilities?.ai_keyless?.configured],
    ["ai primary configured", health.capabilities?.ai_primary?.configured],
  ];
  for (const [k, v] of rows) {
    if (v === undefined) continue;
    lines.push(`| \`${k}\` | \`${safe(v)}\` |`);
  }

  lines.push("");
  lines.push("### What those two memory fields mean");
  lines.push("");
  lines.push("- `memory.brain: durable` — the Durable Object is bound and the brain works");
  lines.push("  **without any database setup**. This is the one that matters on a fresh");
  lines.push("  deployment.");
  lines.push("- `memory.database: absent` — D1 has not been created. Facts, style rules");
  lines.push("  and study notes read from D1, so those stay off until it exists. This is");
  lines.push("  expected, and it is reported as a warning by `/api/selfcheck`.");
} else {
  lines.push(`- \`/api/health\` — **not healthy**. Body begins:`);
  lines.push("");
  lines.push("```");
  lines.push(safe(JSON.stringify(health).slice(0, 400)));
  lines.push("```");
}

/* ------------------------------------------------------------------ workers ai */

lines.push("");
lines.push("## Workers AI");
lines.push("");
if (!ai) {
  lines.push("- No probe result.");
} else if (ai.skipped) {
  lines.push(`- **Skipped**: \`${safe(ai.skipped)}\`. Nothing was called, so this is not`);
  lines.push("  evidence that the model works or does not.");
} else if (ai.success === false) {
  lines.push("- **The API reported failure.** Errors (names only):");
  for (const e of ai.errors || []) lines.push(`  - code ${safe(e.code)}: ${safe(e.message).slice(0, 160)}`);
} else {
  const text = String(ai.result?.response ?? "");
  const burmese = (text.match(/[\u1000-\u109F]/g) || []).length;
  lines.push(`- **Answered.** ${text.length} characters, ${burmese} Burmese.`);
  lines.push(
    burmese > 0
      ? "- The answer came back in Burmese, which is the one thing mocks cannot prove."
      : "- **The answer was not in Burmese.** The model answered, but not in the language"
  );
  if (burmese === 0) lines.push("  the prompt asked for — worth checking before trusting it.");
}

/* ------------------------------------------------------------------- caveats */

lines.push("");
lines.push("## What this report cannot tell you");
lines.push("");
lines.push("- It does not exercise `/api/chat`, because that needs the owner's bearer");
lines.push("  token, and putting a token in a public workflow log would be worse than");
lines.push("  not testing.");
lines.push("- It does not prove a *good* answer, only a non-empty one in the right script.");
lines.push("- A red run means the account, the model name or the deployment needs");
lines.push("  attention; it does not say which.");

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT, lines.join("\n") + "\n", "utf8");

// A machine-readable copy, for the agent to diff between runs.
const summary = {
  generated_at: new Date().toISOString(),
  health_code: health?.ok === true ? 200 : health?.error ? null : "unknown",
  brain: health?.memory?.brain ?? null,
  database: health?.memory?.database ?? null,
  shield: health?.shield?.scope ?? null,
  ai_answered: Boolean(ai?.result?.response),
  ai_burmese_chars: ai?.result?.response
    ? (String(ai.result.response).match(/[\u1000-\u109F]/g) || []).length
    : null,
};
writeFileSync(`${OUT_DIR}/latest.json`, JSON.stringify(summary, null, 2) + "\n", "utf8");

console.log(lines.join("\n"));

// The step summary makes the report visible in the Actions UI too, for the case
// where someone opens the run on a phone.
if (process.env.GITHUB_STEP_SUMMARY && existsSync(OUT)) {
  const fs = await import("node:fs");
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, readFileSync(OUT, "utf8"));
}
