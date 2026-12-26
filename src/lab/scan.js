/**
 * ENGINE SCAN — JERVIS looking at its own parts and saying, mechanically, what is wrong.
 *
 * The companion of src/self-check.js, at the level of the running deployment: its
 * brains (the model chain), its ears (speech-in), its mouth (the Athena voice),
 * its veins (the database and what is stored in it), its hands (tools, skills and
 * libraries), its goal (the waiting list) and its learning (the hourly shifts).
 *
 * Nothing here asks a model for an opinion about itself, and nothing here touches
 * the network except an optional HEAD probe of the voice model, or the library
 * refresh the owner asks for. A scan only reads. Repairs are separate
 * (applyScanFixes), only ever run when the owner presses the button, and only do
 * things whose correctness is mechanical: clearing an expired lock, switching off
 * skills beyond the reviewed cap, and taking a newer hand-checked library whose
 * files match their published hashes (takeLibrary checks that before keeping it).
 */

import { COMPANION_BACKUP_MODEL, COMPANION_DEFAULT_MODEL, VOICE_MODEL_URL, talkChain } from "../companion/models.js";
import { AGENT_TOOLS, MAX_AGENT_STEPS } from "../tools/agent.js";
import { MAX_ACTIVE, ensureSchema as ensureSkills, listSkills, switchSkill } from "./skills.js";
import { PROVEN, takeLibrary } from "./open.js";
import { listWants } from "./goal.js";
import { shiftRecord } from "./learn.js";
import { freePoolSpent, poolStatus } from "../ai/pool.js";

const HOUR = 3_600_000;
/** A shift runs hourly outside 02 UTC, resting only once the free pools are spent for the day. */
const STALE_SHIFT_MS = 36 * HOUR;
/** Five tries is where the waiting time between attempts reaches days; worth saying out loud. */
const STUCK_TRIES = 5;

const rows = async (promise) => {
  try {
    return (await promise)?.results || [];
  } catch {
    return null; // a table that has never been created reads as "none yet", never as a crash
  }
};
const age = (ms) => `${Math.round(ms / HOUR)}h`;

async function probeVoice(options) {
  try {
    const fetchImpl = options.fetchImpl || fetch;
    const res = await fetchImpl(VOICE_MODEL_URL, { method: "HEAD", signal: AbortSignal.timeout(8_000) });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

/**
 * One mechanical pass over every engine.
 * @returns {Promise<{state: string, headline: string, counts: object, checks: Array, engines: Array}>}
 */
export async function scanJervis({ env = {}, db = null, options = {}, now = new Date(), probeVoice: probe = false } = {}) {
  const checks = [];
  const add = (engine, id, state, detail, fix = "") => checks.push({ engine, id, state, detail, ...(fix && { fix }) });

  // --- brain ---------------------------------------------------------------------------
  const chain = talkChain(env);
  const first = chain[0]?.WORKERS_AI_MODEL || COMPANION_DEFAULT_MODEL;
  const second = chain[1]?.WORKERS_AI_MODEL || COMPANION_BACKUP_MODEL;
  add(
    "brain", "brain-chain", first && second && first !== second ? "pass" : "fail",
    `Brain chain: ${first} first, ${second} second.${env.COMPANION_MODEL ? " An owner override (COMPANION_MODEL) is set." : ""}`,
    first && second && first !== second ? "" : "The first and second models must differ, so a refusal or outage of one still leaves an answer."
  );
  const cap = Number(env.DAILY_AI_CAP);
  add(
    "brain", "brain-daily-cap", Number.isFinite(cap) && cap > 0 ? "pass" : "fail",
    Number.isFinite(cap) && cap > 0 ? `Daily AI budget is capped at ${cap}.` : "DAILY_AI_CAP is missing, so the daily budget has no ceiling.",
    Number.isFinite(cap) && cap > 0 ? "" : "Set DAILY_AI_CAP in wrangler.jsonc (1000 production) and redeploy."
  );

  // --- ears ----------------------------------------------------------------------------
  add(
    "ears", "ears-whisper", typeof env.AI?.run === "function" ? "pass" : "warn",
    typeof env.AI?.run === "function" ? "Ears ready: speech-in runs on Workers AI (Whisper) when the browser has none." : "No AI binding, so Cloudflare speech-in (Whisper) is unavailable; only the browser's own recognition can hear.",
    typeof env.AI?.run === "function" ? "" : "Bind Workers AI in wrangler.jsonc (\"ai\": { \"binding\": \"AI\" }) and redeploy."
  );

  // --- mouth (Athena) ------------------------------------------------------------------
  if (probe) {
    const ok = await probeVoice(options);
    add(
      "mouth", "mouth-voice-model", ok ? "pass" : "warn",
      ok ? "Voice model reachable (pinned Hugging Face file, served same-origin, SHA-256 checked on the phone)." : "The voice model did not answer a HEAD probe just now. It may still load on the phone; try the companion's own voice button.",
      ok ? "" : "Open /companion and tap the voice button; if it fails there too, check the pinned file at the address in src/companion/models.js."
    );
  } else {
    add("mouth", "mouth-voice-model", "pass", "On-device Burmese voice is served same-origin and checked by SHA-256 on the phone; Athena moods (balanced/bright/calm) shape the device voice. Not probed in this scan.");
  }

  // --- veins: the database -------------------------------------------------------------
  if (!db) {
    add("veins", "veins-database", "warn", "No database bound: memory, skills, libraries, the goal list and learning all do nothing.", "Create the D1 database \"jervis-memory\", put its id in wrangler.jsonc, and redeploy.");
  } else {
    let answers = false;
    try {
      await db.prepare("SELECT 1").all();
      answers = true;
    } catch { /* reported below */ }
    add("veins", "veins-database", answers ? "pass" : "fail", answers ? "The database answered a real query." : "The database is bound but did not answer a test query.", answers ? "" : "Check the D1 binding name (must be exactly DB) and id in wrangler.jsonc.");
  }

  // --- hands: tools, skills, libraries -------------------------------------------------
  const expectedTools = ["search", "knowledge", "open", "remember", "note", "remind"];
  const toolsOk = AGENT_TOOLS.length === expectedTools.length && expectedTools.every((t, i) => AGENT_TOOLS[i] === t);
  add(
    "hands", "hands-tools", toolsOk && MAX_AGENT_STEPS <= 6 ? "pass" : "fail",
    `Agent hands are ${AGENT_TOOLS.join(", ")} (step budget ${MAX_AGENT_STEPS}).`,
    toolsOk && MAX_AGENT_STEPS <= 6 ? "" : "The tool set or step budget drifted from the reviewed shape in src/tools/agent.js; review the change before trusting it."
  );

  if (db) {
    await ensureSkills(db).catch(() => {});
    const skills = await rows(db.prepare("SELECT id, name, passed, active FROM lab_skills ORDER BY active DESC, id DESC LIMIT 60").all()).catch(() => null) || [];
    const active = skills.filter((s) => s.active);
    const activeUnpassed = active.filter((s) => !s.passed);
    add(
      "hands", "hands-skills",
      active.length > MAX_ACTIVE || activeUnpassed.length ? "fail" : active.length === MAX_ACTIVE ? "warn" : "pass",
      `${skills.length} skill version(s) kept; ${active.length} switched on.${activeUnpassed.length ? ` ${activeUnpassed.length} switched on without passing its tests.` : ""}${active.length >= MAX_ACTIVE ? ` The cap is ${MAX_ACTIVE}.` : ""}`,
      active.length > MAX_ACTIVE ? "The lab's \"ပြင်လို့ရတာကို ပြင်မယ်\" button switches the oldest extras off. Nothing is deleted." : ""
    );
    const libs = await rows(db.prepare("SELECT name, version, bad FROM open_libs ORDER BY id DESC").all());
    const bad = (libs || []).filter((l) => l.bad);
    add(
      "hands", "hands-libraries", bad.length ? "warn" : "pass",
      libs === null ? "No open-source library has been taken yet." : `${new Set(libs.map((l) => l.name)).size} open-source librar${libs.length === 1 ? "y" : "ies"} kept by version.${bad.length ? ` ${bad.length} marked as giving wrong answers and excluded.` : ""} Hand-checked ones are refreshed by the lab's repair button when a newer version is published.`,
      bad.length ? "Marked-wrong libraries are already refused at build time; no action needed." : ""
    );
  }

  // --- goal: the waiting list ------------------------------------------------------------
  if (db) {
    const wants = await listWants(db, 100).catch(() => []);
    const waiting = wants.filter((w) => w.state === "waiting");
    const stuck = waiting.filter((w) => (w.tries || 0) >= STUCK_TRIES);
    const locked = await rows(db.prepare("SELECT COUNT(*) AS n FROM goal_wants WHERE busy_until > ?").bind(now.getTime()).all());
    const lockedN = locked?.[0]?.n || 0;
    add(
      "goal", "goal-waiting",
      stuck.length ? "warn" : "pass",
      `${wants.length} line(s) tracked; ${waiting.length} waiting.${stuck.length ? ` ${stuck.length} have been tried ${STUCK_TRIES}+ times and now wait days between tries (their notes say why).` : ""}${lockedN ? ` ${lockedN} being worked on right now.` : ""}`,
      stuck.length ? "Open the goal room: retry a line with \"အခု ဆောက်မယ်\", or remove it if it no longer matters." : ""
    );
  }

  // --- learning ----------------------------------------------------------------------------
  if (db) {
    const { last, learned } = await shiftRecord(db).catch(() => ({ last: null, learned: null }));
    if (!last) {
      add("learn", "learn-shifts", "warn", "No learning shift has been recorded yet, so there is no proof the hourly learning is running.", "Check the cron triggers in wrangler.jsonc, then read /api/companion/learned after the next hour.");
    } else {
      const hours = now.getTime() - Date.parse(last.at);
      const resting = last.note === "pools_spent";
      add(
        "learn", "learn-shifts", hours > STALE_SHIFT_MS ? "warn" : "pass",
        `Last learning shift ${age(hours)} ago${last.ended ? `, ended ${age(now.getTime() - Date.parse(last.ended))} ago` : ", still marked as not ended"}${learned ? `; last lesson ${age(now.getTime() - Date.parse(learned.at))} ago` : "; no lesson recorded yet"}${resting ? ". Resting on purpose: today's free pools are spent, so the timetable works again at the 00:00 UTC reset" : ""}.`,
        hours > STALE_SHIFT_MS ? "Learning looks stale: check the cron triggers and the two Workers sharing this database." : ""
      );
    }
  }

  // --- the free pool: JERVIS's own provider layer over free tiers -------------------------
  if (db) {
    const pool = await poolStatus(db, env, now).catch(() => []);
    // Only keyed pools (OpenRouter/Groq) trigger free-first learning. LLM7 alone
    // is a last resort in the chat chain, so it never counts as "ready" here.
    const keyed = pool.filter((p) => p.id !== "llm7" && p.configured);
    const lastResort = pool.find((p) => p.id === "llm7")?.configured;
    const near = keyed.filter((p) => p.state === "warn");
    const spent = keyed.length > 0 && keyed.every(freePoolSpent);
    add(
      "brain", "brain-free-pool", keyed.length && !near.length ? "pass" : "warn",
      keyed.length
        ? `Free pools configured: ${keyed.map((p) => `${p.label} (${p.requestsToday} request(s) today${p.requestsPerDay ? ` of ${p.requestsPerDay}` : ""})`).join("; ")}. Learning spends these first; Workers AI neurons are the fallback.${near.length ? ` Near a known cap: ${near.map((p) => p.label).join(", ")} — caps are researched, not guaranteed (${pool[0]?.capsNote || ""}).` : ""}${spent ? " Every configured pool is spent today, so the learning timetable is resting until the 00:00 UTC reset." : ""}`
        : `No keyed free pool is configured (OpenRouter or Groq), so learning spends Workers AI neurons only.${lastResort ? " The LLM7 anonymous gateway is on as a last resort for chat and the teach loop, but it does not trigger free-first learning." : ""} Adding a free OPENROUTER_API_KEY (50 requests/day, no card) or GROQ_API_KEY (1,000/day) in the Cloudflare dashboard turns the free pool on; nothing is sent anywhere until a key exists.`,
      keyed.length ? "" : "Cloudflare dashboard → jervis-v5new → Settings → Variables and secrets: add OPENROUTER_API_KEY or GROQ_API_KEY (free signup at the provider), then redeploy. Never paste a key into chat."
    );
  }

  const counts = { pass: 0, warn: 0, fail: 0 };
  for (const c of checks) counts[c.state] += 1;
  const state = counts.fail ? "fail" : counts.warn ? "warn" : "pass";
  const engines = [...new Set(checks.map((c) => c.engine))].map((engine) => {
    const mine = checks.filter((c) => c.engine === engine);
    return { id: engine, state: mine.some((c) => c.state === "fail") ? "fail" : mine.some((c) => c.state === "warn") ? "warn" : "pass", checks: mine.length };
  });
  return {
    state,
    headline: state === "fail" ? `${counts.fail} engine check(s) failed. Each names a fix; repairs run only from the lab button.` : state === "warn" ? `${counts.warn} warning(s), no failures.` : "Every engine checked out.",
    counts,
    engines,
    checks,
    scope: "Mechanical checks over configuration, stored rows and the last learning shift. They cannot judge answer quality, and a green tick here never proves a fact is right.",
  };
}

/**
 * The repairs a scan may apply when the owner presses the button — mechanical only:
 * expired goal locks are cleared, skills beyond the reviewed cap are switched off
 * (never deleted), and hand-checked libraries are refreshed to their newest
 * published version (hash-checked by takeLibrary; old versions stay kept).
 */
export async function applyScanFixes({ db, options = {}, now = new Date() } = {}) {
  const applied = [];
  const skipped = [];
  if (!db) return { applied, skipped, note: "No database, so nothing could be repaired." };

  await listWants(db, 1).catch(() => []); // makes sure the goal tables exist
  const cleared = await db.prepare("UPDATE goal_wants SET busy_until = 0 WHERE state = 'waiting' AND busy_until > 0 AND busy_until < ?").bind(now.getTime()).run().catch(() => null);
  if (cleared?.meta?.changes) applied.push({ action: "cleared_expired_locks", count: cleared.meta.changes });

  const skills = await listSkills(db).catch(() => []);
  const active = skills.filter((s) => s.active); // newest first
  for (const skill of active.slice(MAX_ACTIVE)) {
    if ((await switchSkill(db, skill, false)) === "ok") applied.push({ action: "switched_off_extra_skill", id: skill.id, name: skill.name });
  }

  for (const { name } of PROVEN) {
    const before = (await rows(db.prepare("SELECT version FROM open_libs WHERE name = ? ORDER BY id DESC LIMIT 1").bind(name).all()))?.[0]?.version || null;
    const { lib, problem } = await takeLibrary({ db, options }, name).catch(() => ({ problem: "took too long" }));
    if (lib && lib.version !== before) applied.push({ action: "library_updated", name, from: before, to: lib.version });
    else if (problem) skipped.push({ name, problem });
  }

  return {
    applied,
    skipped,
    note: applied.length
      ? `${applied.length} mechanical repair(s) applied and listed above. Nothing was deleted; configuration faults still need the owner.`
      : "Nothing needed repairing, or nothing here is safe to repair automatically.",
  };
}
