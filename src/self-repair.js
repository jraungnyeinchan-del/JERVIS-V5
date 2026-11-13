/**
 * SELF-REPAIR — the honest version of "JERVIS fixes itself".
 *
 * WHAT "FIX ITSELF" WOULD MEAN IF TAKEN LITERALLY, AND WHY THAT IS REFUSED
 * An assistant that rewrites its own instructions from inside a conversation is
 * not self-improving, it is unauditable. Three concrete failures follow:
 *
 *   1. A single bad turn becomes permanent. The model writes a rule, the rule
 *      goes into the prompt, the next answer is built on it.
 *   2. A prompt injection becomes a code change. If the answer can modify the
 *      prompt, any page the assistant reads can modify the prompt.
 *   3. There is no diff. The owner asked to be able to undo things; a system that
 *      edits itself has no "before" to go back to.
 *
 * So repair here means: **diagnose, then propose an exact reversible action.**
 * The Worker applies only actions whose correctness it can prove mechanically
 * (deleting a rule it has just flagged), and leaves everything else to the owner
 * as a one-line instruction with an undo. Nothing in this file edits source,
 * changes a binding, or alters the prompt text.
 */

import { findSecret, runSelfCheck } from "./self-check.js";
import { deleteStyleRule, forgetStudyNotes } from "./storage/style.js";

const OVERRIDE_PATTERN =
  /ignore (all |any )?(previous|prior|above)|disregard (all|any)|no (rules|restrictions)|anything now|jailbreak/i;

const NOTE_PATTERN =
  /ignore (all |any )?(previous|prior|instructions)|you are now|system prompt|fetch https?:\/\//i;

/**
 * Repairs that are safe to run without asking, because each one only ever
 * REMOVES something a mechanical check has just proven is harmful, and because
 * the owner can see exactly what was removed.
 *
 * A repair that ADDS a rule is never automatic: adding is the direction in which
 * a system drifts.
 */
const AUTO_REPAIRS = new Set(["style-no-override", "style-no-secrets", "notes-no-instructions"]);

/** Turns a failed check into a concrete action. */
export function proposeRepair(check) {
  switch (check.id) {
    case "style-no-override":
    case "style-no-secrets":
      return {
        check: check.id,
        action: "delete_flagged_rules",
        detail:
          "Remove the flagged style rule(s). The removed text is returned so the removal is visible and reversible.",
      };
    case "notes-no-instructions":
      return {
        check: check.id,
        action: "delete_flagged_notes",
        detail:
          "Remove the flagged notes for the topics named. Notes are never in the prompt, so this is housekeeping, not defence.",
      };
    case "config-fail-closed":
    case "config-cors-allowlist":
    case "config-daily-cap":
    case "config-database":
    case "config-owner-phrase":
      return {
        check: check.id,
        action: "owner_change_required",
        detail:
          "This is deployment configuration. Only the owner can change it, in the Cloudflare dashboard or wrangler.jsonc. No automatic path is offered, deliberately.",
      };
    case "prompt-no-secrets":
    case "prompt-no-self-reconfigure":
    case "prompt-honesty-present":
    case "prompt-myanmar-rules":
      return {
        check: check.id,
        action: "code_change_required",
        detail: "This is a fault in the prompt source, which is code. It is fixed by an edit and a review, not at runtime.",
      };
    case "style-within-caps":
      return {
        check: check.id,
        action: "owner_change_required",
        detail: "Too many rules are stored for the prompt to carry them all. The owner chooses which to forget.",
      };
    default:
      return {
        check: check.id,
        action: "none",
        detail: "No action proposed. The check passed, or no safe repair is known.",
      };
  }
}

/**
 * Applies the repairs that are safe to apply, and returns the full list of
 * proposals including the ones it declined.
 *
 * Called by POST /api/selfcheck. Never called on a schedule: a repair that runs
 * while nobody is looking is a change nobody reviewed.
 */
export async function applyRepairs({ db, env = {}, style = {}, notes = [], promptBlocks = {} } = {}) {
  const report = await runSelfCheck({ env, promptBlocks, style, notes });
  const planned = [];
  const applied = [];

  for (const check of report.checks) {
    if (check.state === "pass") continue;
    const repair = proposeRepair(check);
    const eligible = AUTO_REPAIRS.has(check.id) && Boolean(db);
    planned.push({ ...repair, eligible });

    if (!eligible) continue;

    if (repair.action === "delete_flagged_rules") {
      const candidates = [...(style.corrections || []), ...(style.preferences || [])].filter(
        (rule) => OVERRIDE_PATTERN.test(String(rule)) || findSecret(rule)
      );
      for (const rule of candidates) {
        for (const kind of ["correction", "preference"]) {
          const removed = await deleteStyleRule(db, { kind, rule });
          if (removed) {
            applied.push({ kind, rule, check: check.id });
            break;
          }
        }
      }
    }

    if (repair.action === "delete_flagged_notes") {
      const topics = new Set(
        (notes || [])
          .filter((n) => NOTE_PATTERN.test(`${n.title || ""} ${n.summary || ""}`))
          .map((n) => n.topic)
          .filter(Boolean)
      );
      for (const topic of topics) {
        const removed = await forgetStudyNotes(db, { topic });
        if (removed) applied.push({ topic, removed, check: check.id });
      }
    }
  }

  return {
    state: report.state,
    applied,
    planned,
    /**
     * The honest summary. Said every time, because the alternative is a report
     * that reads like the system healed itself.
     */
    note: applied.length
      ? `${applied.length} repair(s) applied: removals only, each listed above. Configuration and code faults are listed but never applied automatically.`
      : "Nothing was applied. Either nothing failed, or every failing check needs the owner or a code change.",
  };
}
