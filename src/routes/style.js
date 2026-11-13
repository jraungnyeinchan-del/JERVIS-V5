import { ok, fail } from "../http/response.js";
import { readJsonBody } from "../http/body.js";
import { requireAuth } from "../http/auth.js";
import { phraseMatches, ownerStatus } from "../config/owner.js";
import {
  ensureStyleSchema,
  addStyleRule,
  loadStyle,
  deleteStyleRule,
  listStudyNotes,
  forgetStudyNotes,
} from "../storage/style.js";

/**
 * The improvement loop, as four endpoints.
 *
 *   GET    /api/style          what JERVIS has learned about how to write for you
 *   POST   /api/style          record a correction or a preference
 *   DELETE /api/style          forget one kind, or everything
 *   GET    /api/study          notes collected on a schedule
 *   DELETE /api/study          forget notes, per topic or all
 *
 * WHY WRITES NEED THE PASSPHRASE, READS DO NOT
 * Same reasoning as facts: the token is cached in the page, so the person holding
 * the phone can already read. Writing is different -- a correction is replayed
 * into every future prompt, so an attacker who can write one can permanently
 * change how the assistant talks, which is a quieter and more durable attack than
 * stealing a single answer.
 */

const MAX_BODY_BYTES = 8_000;

async function db(env) {
  if (!env.DB) return null;
  await ensureStyleSchema(env.DB);
  return env.DB;
}

function phraseOk(request, env) {
  return phraseMatches(request.headers.get("x-jervis-owner-phrase") || "", env);
}

export async function getStyleHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (!env.DB) {
    return ok({
      corrections: [],
      preferences: [],
      database: { configured: false },
      note: "Memory is not configured.",
    });
  }

  const database = await db(env);
  const style = await loadStyle(database);
  return ok({
    corrections: style.corrections,
    preferences: style.preferences,
    counts: { corrections: style.corrections.length, preferences: style.preferences.length },
    database: { configured: true },
    owner: ownerStatus(env),
    // Said in the payload so nobody has to infer it from behaviour.
    note: "These change HOW JERVIS writes, not what it knows. The model itself is unchanged.",
  });
}

export async function addStyleHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (ownerStatus(env).state !== "available") {
    return fail("The owner passphrase is not configured, so style cannot be changed.", {
      status: 503,
      code: "owner_not_configured",
    });
  }
  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required to change style.", {
      status: 401,
      code: "unlock_failed",
    });
  }
  if (!env.DB) {
    return fail("Memory is not configured on this deployment.", {
      status: 503,
      code: "memory_not_configured",
    });
  }

  let body;
  try {
    body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  } catch {
    return fail("Invalid request", { status: 400, code: "bad_request" });
  }

  const database = await db(env);
  const result = await addStyleRule(database, { kind: body?.kind, rule: body?.rule });
  if (!result.saved) {
    return fail(
      result.reason === "too_short" ? "The rule is too short to be useful." : "The rule could not be saved.",
      { status: 400, code: result.reason || "save_failed" }
    );
  }
  const style = await loadStyle(database);
  return ok({ saved: true, counts: { corrections: style.corrections.length, preferences: style.preferences.length } });
}

export async function forgetStyleHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (ownerStatus(env).state !== "available") {
    return fail("The owner passphrase is not configured.", {
      status: 503,
      code: "owner_not_configured",
    });
  }
  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required to change style.", {
      status: 401,
      code: "unlock_failed",
    });
  }
  if (!env.DB) {
    return fail("Memory is not configured on this deployment.", {
      status: 503,
      code: "memory_not_configured",
    });
  }

  let body = {};
  try {
    body = (await readJsonBody(request, { maxBytes: MAX_BODY_BYTES })) || {};
  } catch {
    body = {};
  }

  const database = await db(env);
  const kind = body.kind === "correction" || body.kind === "preference" ? body.kind : null;
  if (!kind) {
    // Forgetting everything is two calls rather than a magic value, so a typo in
    // `kind` can never silently wipe both lists.
    const a = await deleteStyleRule(database, { kind: "correction" });
    const b = await deleteStyleRule(database, { kind: "preference" });
    return ok({ removed: a + b, scope: "all" });
  }
  const removed = await deleteStyleRule(database, { kind, rule: body.rule });
  return ok({ removed, scope: body.rule === undefined ? kind : "one" });
}

export async function getStudyHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (!env.DB) {
    return ok({ notes: [], database: { configured: false } });
  }

  const url = new URL(request.url);
  const topic = url.searchParams.get("topic") || undefined;
  const database = await db(env);
  const notes = await listStudyNotes(database, { topic, limit: 30 });
  return ok({
    notes: notes.map((n) => ({
      topic: n.topic,
      title: n.title,
      summary: n.summary,
      source: n.source,
      url: n.url,
      learned_at: n.learned_at,
    })),
    count: notes.length,
    database: { configured: true },
    note: "Collected on a schedule from a fixed topic list. Records, not instructions.",
  });
}

export async function forgetStudyHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (ownerStatus(env).state !== "available") {
    return fail("The owner passphrase is not configured.", { status: 503, code: "owner_not_configured" });
  }
  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required.", { status: 401, code: "unlock_failed" });
  }
  if (!env.DB) {
    return fail("Memory is not configured.", { status: 503, code: "memory_not_configured" });
  }

  let body = {};
  try {
    body = (await readJsonBody(request, { maxBytes: MAX_BODY_BYTES })) || {};
  } catch {
    body = {};
  }

  const database = await db(env);
  const removed = await forgetStudyNotes(database, { topic: body.topic });
  return ok({ removed, scope: body.topic || "all" });
}

/* -------------------------------------------------------------- self-check */

/**
 * GET  /api/selfcheck   — what JERVIS finds when it looks at itself
 * POST /api/selfcheck   — apply the repairs that are provably safe
 *
 * WHY APPLYING NEEDS THE PASSPHRASE AND A DELIBERATE CALL
 * Every automatic repair is a REMOVAL that an attacker with a write path would
 * love to trigger: delete the owner's correction, delete the notes. So it is not
 * on a schedule, it is not part of chat, and it is not reachable without the
 * phrase. The owner asks for it, sees what was removed, and can put it back.
 */
export async function getSelfCheckHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  const { runSelfCheck } = await import("../self-check.js");
  const { buildSystemPrompt } = await import("../config/owner.js");
  const { loadStyle, listStudyNotes } = await import("../storage/style.js");

  let style = { corrections: [], preferences: [] };
  let notes = [];
  if (env.DB) {
    const database = await db(env);
    style = await loadStyle(database);
    notes = await listStudyNotes(database, { limit: 50 });
  }

  // The ACTUAL assembled prompt, not a copy of what it is supposed to contain.
  // Checking a rebuilt approximation would pass while the real one drifted.
  const prompt = buildSystemPrompt(env, false, "", { question: "", style });
  const report = await runSelfCheck({ env, style, notes, promptBlocks: { system: prompt } });
  return ok(report);
}

export async function applySelfCheckHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (ownerStatus(env).state !== "available") {
    return fail("The owner passphrase is not configured.", { status: 503, code: "owner_not_configured" });
  }
  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required to apply repairs.", { status: 401, code: "unlock_failed" });
  }
  if (!env.DB) {
    return fail("Memory is not configured, so there is nothing to repair.", {
      status: 503,
      code: "memory_not_configured",
    });
  }

  const { applyRepairs } = await import("../self-repair.js");
  const { buildSystemPrompt } = await import("../config/owner.js");
  const { loadStyle, listStudyNotes } = await import("../storage/style.js");

  const database = await db(env);
  const style = await loadStyle(database);
  const notes = await listStudyNotes(database, { limit: 50 });
  const prompt = buildSystemPrompt(env, false, "", { question: "", style });

  const result = await applyRepairs({ db: database, env, style, notes, promptBlocks: { system: prompt } });
  return ok(result);
}
