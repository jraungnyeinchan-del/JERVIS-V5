import { ok, fail } from "../http/response.js";
import { readJsonBody } from "../http/body.js";
import { requireAuth } from "../http/auth.js";
import { phraseMatches } from "../config/owner.js";
import {
  listReminders,
  createReminder,
  deleteReminder,
  parseDue,
  MAX_REMINDER_CHARS,
} from "../storage/reminders.js";

/**
 * GET    /api/reminders          list every reminder (token only)
 * POST   /api/reminders          create one (token + passphrase)
 * DELETE /api/reminders?id=N     delete one (token + passphrase, strict id)
 *
 * WHY READS NEED NO PHRASE BUT WRITES DO
 * The list shows on the owner's own screen like study notes do, so a token is
 * the same bar the rest of the read API uses. Creating or deleting one is a
 * write that outlives the conversation and touches personal dates — the
 * passphrase is the bar every durable write here already has (builder, style,
 * facts). Deleting is strictly id-gated for the same reason the builder's
 * DELETE learned: a loosely coerced id once meant "row 1".
 *
 * The agent's `remind` tool is the other write path and enforces the same gate.
 */
function phraseOk(request, env) {
  return phraseMatches(request.headers.get("x-jervis-owner-phrase") || "", env);
}

export async function getRemindersHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;
  if (!env.DB) return fail("Memory is not configured.", { status: 503, code: "no_database" });
  const reminders = await listReminders(env.DB).catch(() => []);
  return ok({ reminders });
}

export async function postRemindersHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;
  if (!env.DB) return fail("Memory is not configured.", { status: 503, code: "no_database" });
  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required to set a reminder.", { status: 401, code: "unlock_failed" });
  }

  let body;
  try {
    body = await readJsonBody(request, { maxBytes: 4_096 });
  } catch {
    return fail("Invalid request", { status: 400, code: "bad_request" });
  }

  const note = String(body?.note == null ? "" : body.note).trim().slice(0, MAX_REMINDER_CHARS);
  const dueAt = parseDue(body?.due);
  if (!note) return fail("A reminder needs text.", { status: 400, code: "bad_request" });
  // No default due time, ever: silently choosing one is how a reminder becomes
  // a confidently wrong appointment.
  if (!dueAt) {
    return fail("A due time is required: +30m / +2h / +3d / +2w or a date.", {
      status: 400,
      code: "bad_request",
    });
  }

  const saved = await createReminder(env.DB, { note, dueAt });
  return ok({ saved: 1, id: saved?.id ?? null, note: saved?.note ?? note, due_at: dueAt });
}

export async function deleteRemindersHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;
  if (!env.DB) return fail("Memory is not configured.", { status: 503, code: "no_database" });
  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required to delete a reminder.", { status: 401, code: "unlock_failed" });
  }

  let id = null;
  try {
    const url = new URL(request.url);
    id = url.searchParams.get("id");
    if (id == null) {
      const body = await readJsonBody(request, { maxBytes: 4_096 }).catch(() => ({}));
      id = body?.id;
    }
  } catch {
    return fail("Invalid request", { status: 400, code: "bad_request" });
  }

  const result = await deleteReminder(env.DB, { id });
  if (result.bad_id) {
    return fail("A reminder id must be a positive integer.", { status: 400, code: "bad_request" });
  }
  if (!result.deleted) return fail("No such reminder.", { status: 404, code: "not_found" });
  return ok({ deleted: result.deleted, id: result.id });
}
