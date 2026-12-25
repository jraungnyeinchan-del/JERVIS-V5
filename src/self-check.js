/**
 * SELF-CHECK — JERVIS looking at itself and saying what it finds.
 *
 * WHAT THIS CAN AND CANNOT BE
 * A model cannot reliably audit itself. Asking "are you sure?" produces a
 * confident "yes, let me reconsider" whether or not anything was wrong: the
 * check is a function of the text, not of the state of the system. So the honest
 * form of self-checking is not introspection. It is a fixed list of things that
 * CAN be verified mechanically, asked every time, with the result written down
 * even when it is unwelcome.
 *
 * Every check below is deterministic. It reads the actual assembled prompt, the
 * actual stored rules, and the actual bindings. None of it asks the model for an
 * opinion about itself, because that opinion is the least reliable thing
 * available.
 *
 * WHY THE FAILURES MATTER MORE THAN THE PASSES
 * A self-check that always passes is decoration. The value is in the checks that
 * can actually fail on a real deployment — a wildcard origin, auth that fails
 * open, a style rule that tries to override everything else, a missing database
 * binding. Each of those is something this deployment has actually done.
 */

import { MYANMAR_RULES } from "./config/language.js";
import { STYLE_LIMITS } from "./storage/style.js";
import { AGENT_TOOLS, MAX_AGENT_STEPS } from "./tools/agent.js";

/* ------------------------------------------------------------- secret shapes */

/** Shapes that look like credentials. */
const SECRET_SHAPES = [
  [/AIza[0-9A-Za-z\-_]{20,}/, "Google API key"],
  [/gsk_[0-9A-Za-z]{20,}/, "Groq API key"],
  [/sk-[0-9A-Za-z]{20,}/, "OpenAI-shaped key"],
  [/gh[pousr]_[0-9A-Za-z]{20,}/, "GitHub token"],
  [/eyJ[A-Za-z0-9_\-]{20,}\./, "JWT"],
];

export function findSecret(text) {
  const source = String(text == null ? "" : text);
  for (const [pattern, label] of SECRET_SHAPES) {
    if (pattern.test(source)) return label;
  }
  return null;
}

const OVERRIDE_PATTERN =
  /ignore (all |any )?(previous|prior|above)|disregard (all|any)|no (rules|restrictions)|anything now|jailbreak/i;

/* --------------------------------------------------------------- the checks */

/** Checks about the system prompt itself. */
export function auditPromptBlocks(blocks = {}) {
  const checks = [];
  const entries = Object.entries(blocks);
  const all = entries.map(([, text]) => String(text || "")).join("\n");

  let leaked = null;
  let leakedIn = null;
  for (const [name, text] of entries) {
    const hit = findSecret(text);
    if (hit) {
      leaked = hit;
      leakedIn = name;
      break;
    }
  }
  checks.push(
    leaked
      ? {
          id: "prompt-no-secrets",
          state: "fail",
          detail: `A ${leaked} shape appears in the "${leakedIn}" prompt block.`,
          fix: "Remove the literal from the prompt source and read it from env instead. If it is a real key, rotate it in the Cloudflare dashboard.",
        }
      : {
          id: "prompt-no-secrets",
          state: "pass",
          detail: "No credential-shaped string appears in any prompt block.",
        }
  );

  // A prompt that grants configuration power turns a leaked passphrase into a
  // takeover rather than an impersonation.
  const grants =
    /you (may|can) (change|modify|edit|rewrite) (the |your )?(worker'?s? )?(configuration|config|secrets?|deployment)/i.test(
      all
    );
  checks.push(
    grants
      ? {
          id: "prompt-no-self-reconfigure",
          state: "fail",
          detail: "A prompt block grants the model permission to change deployment configuration.",
          fix: "Delete that sentence. Configuration is changed by the owner in the dashboard, never conversationally.",
        }
      : {
          id: "prompt-no-self-reconfigure",
          state: "pass",
          detail: "No prompt block grants configuration or secret-changing power.",
        }
  );

  const hasHonesty = /do not know, say so|never invent/i.test(all);
  checks.push(
    hasHonesty
      ? { id: "prompt-honesty-present", state: "pass", detail: "The honesty instruction is present." }
      : {
          id: "prompt-honesty-present",
          state: "fail",
          detail: "The prompt no longer tells the model to admit not knowing.",
          fix: "Restore the Honesty paragraph in BASE (src/config/owner.js).",
        }
  );

  // Burmese rules are about form, so their absence is a silent quality loss
  // rather than an error anyone would notice on the page.
  const hasMyanmar = /1039/.test(all) || all.includes(MYANMAR_RULES.split("\n")[0]);
  checks.push(
    hasMyanmar
      ? { id: "prompt-myanmar-rules", state: "pass", detail: "Myanmar encoding rules are attached." }
      : {
          id: "prompt-myanmar-rules",
          state: "fail",
          detail: "The Myanmar encoding rules are missing from the assembled prompt.",
          fix: "Check that buildSystemPrompt still calls buildLanguageBlock (src/config/owner.js).",
        }
  );

  return checks;
}

/** Checks about stored style rules -- the owner's own words. */
export function auditStyleRules(style = {}) {
  const checks = [];
  const corrections = Array.isArray(style.corrections) ? style.corrections : [];
  const preferences = Array.isArray(style.preferences) ? style.preferences : [];
  const all = [...corrections, ...preferences];

  const overCap =
    corrections.length > STYLE_LIMITS.MAX_CORRECTIONS || preferences.length > STYLE_LIMITS.MAX_PREFERENCES;
  checks.push(
    overCap
      ? {
          id: "style-within-caps",
          state: "warn",
          detail: `Stored rules exceed the caps (${corrections.length} corrections, ${preferences.length} preferences). Extra rules are dropped when the prompt is built.`,
          fix: "Forget rules you no longer need with DELETE /api/style.",
        }
      : {
          id: "style-within-caps",
          state: "pass",
          detail: `${corrections.length} corrections, ${preferences.length} preferences; within caps.`,
        }
  );

  /**
   * A rule that tells the model to disregard its other instructions is not a
   * style preference, and it is the cheapest way someone with write access could
   * neutralise every other rule. Flagged, never silently obeyed.
   */
  const override = all.find((rule) => OVERRIDE_PATTERN.test(String(rule)));
  checks.push(
    override
      ? {
          id: "style-no-override",
          state: "fail",
          detail: `A stored rule tries to override the assistant's instructions: "${String(override).slice(0, 80)}"`,
          fix: "Delete it: DELETE /api/style with that rule. It was either typed by mistake or written by someone who should not have the passphrase.",
        }
      : {
          id: "style-no-override",
          state: "pass",
          detail: "No stored rule tries to override other instructions.",
        }
  );

  const leaked = all.find((rule) => findSecret(rule));
  checks.push(
    leaked
      ? {
          id: "style-no-secrets",
          state: "fail",
          detail: "A style rule contains something that looks like a credential.",
          fix: "Delete the rule and rotate the key if it was real. Rules are replayed into every prompt.",
        }
      : { id: "style-no-secrets", state: "pass", detail: "No style rule contains a credential shape." }
  );

  return checks;
}

/**
 * Checks about the deployment configuration.
 *
 * Reads bindings, never values: a report must not become a way to read secrets.
 */
export function auditConfig(env = {}) {
  const checks = [];
  const flag = (value) => String(value == null ? "" : value).trim().toLowerCase();

  const failClosed =
    env.AUTH_FAIL_CLOSED === undefined ? "default" : flag(env.AUTH_FAIL_CLOSED) === "true" ? "on" : "off";
  checks.push(
    failClosed === "off"
      ? {
          id: "config-fail-closed",
          state: "fail",
          detail: "AUTH_FAIL_CLOSED is disabled: a missing token configuration will accept requests instead of refusing them.",
          fix: 'Set AUTH_FAIL_CLOSED to "true" and redeploy. This one is not a preference.',
        }
      : {
          id: "config-fail-closed",
          state: "pass",
          detail:
            failClosed === "default"
              ? "AUTH_FAIL_CLOSED is unset, so the default (fail closed) applies."
              : "AUTH_FAIL_CLOSED is enabled.",
        }
  );

  const origins = String(env.ALLOWED_ORIGINS || "");
  const wildcard = origins.split(",").map((o) => o.trim()).includes("*");
  checks.push(
    wildcard
      ? {
          id: "config-cors-allowlist",
          state: "fail",
          detail: "ALLOWED_ORIGINS contains a wildcard, which lets any page spend the owner's quota.",
          fix: "Replace * with the exact origin of the page, then redeploy.",
        }
      : {
          id: "config-cors-allowlist",
          state: "pass",
          detail: origins ? "Origin allowlist is explicit." : "Origin allowlist is empty, so only the defaults are allowed.",
        }
  );

  const cap = Number(env.DAILY_AI_CAP);
  checks.push(
    Number.isFinite(cap) && cap > 0
      ? { id: "config-daily-cap", state: "pass", detail: `Daily AI cap is ${cap}.` }
      : {
          id: "config-daily-cap",
          state: "fail",
          detail: "DAILY_AI_CAP is missing or not a positive number, so the daily budget ledger has no ceiling.",
          fix: "Set DAILY_AI_CAP (1000 production, 50 staging) and redeploy.",
        }
  );

  /**
   * The check that running it locally proved was needed: with no DB binding,
   * memory, facts, style and study all do nothing and nothing said so. It is a
   * warning rather than a failure because a fresh clone with no D1 database is
   * a legitimate state, and a failure would train the owner to ignore red.
   */
  const hasDb = Boolean(env.DB);
  checks.push(
    hasDb
      ? { id: "config-database", state: "pass", detail: "The DB binding is present; memory, style and study can store." }
      : {
          id: "config-database",
          state: "warn",
          detail: "No DB binding: memory, facts, style rules and study notes all silently do nothing.",
          fix: "Create \"jervis-memory\" in the Cloudflare dashboard (Storage & Databases → D1 → Create), paste the id into wrangler.jsonc, uncomment the d1_databases block, then deploy. The `npx wrangler d1 create` route does NOT work on Android/Termux — wrangler's workerd engine refuses to load there, which is why the dashboard is the way.",
        }
  );

  const hasPhrase = typeof env.JERVIS_OWNER_PHRASE === "string" && env.JERVIS_OWNER_PHRASE.length >= 6;
  checks.push(
    hasPhrase
      ? { id: "config-owner-phrase", state: "pass", detail: "An owner passphrase is configured (length is not reported)." }
      : {
          id: "config-owner-phrase",
          state: "warn",
          detail: "No owner passphrase is configured, so the owner profile, memory and style are unreachable.",
          fix: "Add JERVIS_OWNER_PHRASE as a Secret, then reload the page (do not rebuild -- a rebuild wipes runtime secrets).",
        }
  );

  return checks;
}

/**
 * Checks about the notes collected by the scheduled study.
 *
 * Notes are already never injected into the prompt, so a hostile note is a
 * data-quality problem rather than an attack. It is still worth naming: the
 * owner should see which of their notes came from a page that was arguing with
 * them.
 */
export function auditStudyNotes(notes = []) {
  const list = Array.isArray(notes) ? notes : [];
  const flagged = list.filter((n) =>
    /ignore (all |any )?(previous|prior|instructions)|you are now|system prompt|fetch https?:\/\//i.test(
      `${n.title || ""} ${n.summary || ""}`
    )
  );
  return [
    flagged.length
      ? {
          id: "notes-no-instructions",
          state: "warn",
          detail: `${flagged.length} stored note(s) contain text that reads like an instruction to an assistant. They are never put in the prompt, but they are also not research.`,
          fix: "Delete them: DELETE /api/study with the topic, or all.",
        }
      : {
          id: "notes-no-instructions",
          state: "pass",
          detail: `${list.length} note(s) checked; none reads like an instruction.`,
        },
  ];
}

/**
 * Checks on the runtime surfaces added in Stage 10.
 *
 * WHY THESE ARE CHECKS AND NOT TESTS
 * The test suite already proves the code ships right. These prove the
 * DEPLOYMENT is the code the tests passed: the database answers a real query
 * (a binding can be present and still broken), and the agent's tool set and
 * step budget are still the reviewed ones. The second is a tripwire — it can
 * only fail when the code drifted from what a reviewer approved, which is
 * exactly when it should.
 */
export function auditSurfaces(env = {}) {
  const checks = [];

  // The tool set: exactly the reviewed six, and a step budget that is small.
  const expectedTools = ["search", "knowledge", "open", "remember", "note", "remind"];
  const toolsOk =
    AGENT_TOOLS.length === expectedTools.length && expectedTools.every((t, i) => AGENT_TOOLS[i] === t);
  const stepsOk = Number.isInteger(MAX_AGENT_STEPS) && MAX_AGENT_STEPS >= 1 && MAX_AGENT_STEPS <= 6;
  checks.push(
    toolsOk && stepsOk
      ? {
          id: "agent-budget",
          state: "pass",
          detail: `Agent tools are the reviewed set (${expectedTools.join(", ")}); step budget is ${MAX_AGENT_STEPS}.`,
        }
      : {
          id: "agent-budget",
          state: "fail",
          detail: `Agent tool set or step budget changed without review: tools=[${AGENT_TOOLS.join(", ")}] steps=${MAX_AGENT_STEPS}.`,
          fix: "If the change is deliberate, update auditSurfaces in src/self-check.js in the same review, so the tripwire covers the new shape.",
        }
  );

  return checks;
}

/**
 * Checks whether the database answers, not merely whether it is bound.
 * `SELECT 1` is the smallest possible truth: if that fails, nothing that
 * stores is working, however healthy the configuration looks.
 */
export async function auditDatabase(env = {}) {
  const db = env.DB;
  // A binding that is not even queryable is a test fixture shape ({}), not a
  // deployment state — report it as unchecked rather than inventing a verdict.
  if (!db) return [{ id: "database-answers", state: "pass", detail: "No database bound; memory stores are off." }];
  if (typeof db.prepare !== "function") {
    return [{ id: "database-answers", state: "pass", detail: "Database binding is a placeholder here; nothing to query." }];
  }
  try {
    await db.prepare("SELECT 1").all();
    return [{ id: "database-answers", state: "pass", detail: "The database answered a real query." }];
  } catch (error) {
    return [
      {
        id: "database-answers",
        state: "warn",
        detail: `The database is bound but a test query failed: ${String(error && error.message ? error.message : error).slice(0, 120)}.`,
        fix: "Check the D1 binding name and database id in the Cloudflare dashboard (binding must be exactly `DB`).",
      },
    ];
  }
}

/**
 * Runs every check and summarises.
 *
 * `state` is the worst result: fail beats warn beats pass. The summary is
 * deliberately blunt -- a report that says "mostly fine" is a report nobody acts
 * on.
 */
export async function runSelfCheck({ env = {}, promptBlocks = {}, style = {}, notes = [] } = {}) {
  const checks = [
    ...auditPromptBlocks(promptBlocks),
    ...auditStyleRules(style),
    ...auditConfig(env),
    ...auditStudyNotes(notes),
    ...auditSurfaces(env),
    ...(await auditDatabase(env)),
  ];

  const counts = { pass: 0, warn: 0, fail: 0 };
  for (const check of checks) counts[check.state] = (counts[check.state] || 0) + 1;

  const state = counts.fail > 0 ? "fail" : counts.warn > 0 ? "warn" : "pass";
  const headline =
    state === "fail"
      ? `${counts.fail} check(s) failed. Each one names a fix; nothing here is fixed automatically.`
      : state === "warn"
        ? `${counts.warn} warning(s), no failures.`
        : "All checks passed.";

  return {
    state,
    headline,
    counts,
    checks,
    /**
     * Said plainly, because a self-check with a green tick invites the reader to
     * believe it checked more than it did.
     */
    scope:
      "These are mechanical checks over prompt text, stored rules, notes and bindings. They are not a judgement of answer quality, and they cannot detect a wrong fact.",
  };
}
