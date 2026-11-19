import { ok, fail } from "../http/response.js";
import { readJsonBody } from "../http/body.js";
import { requireAuth } from "../http/auth.js";
import { phraseMatches, ownerStatus } from "../config/owner.js";
import { createBrain } from "../brain/brain.js";

/**
 * THE BRAIN, as four endpoints.
 *
 *   GET    /api/brain        what it holds: facts, counters, which lessons are active
 *   POST   /api/brain        remember one fact (owner passphrase required)
 *   DELETE /api/brain        forget one fact, or everything (passphrase required)
 *   POST   /api/brain/reset  clear the counters and lessons, keep the facts
 *
 * WHY THE BRAIN NEEDS NO SETUP AND THE DATABASE DOES
 * A Durable Object exists the moment the Worker is deployed. D1 does not: it has
 * to be created by hand, and on this deployment it has not been. So this is the
 * memory that actually works today, and the route says `scope: "durable"` or
 * `"disabled"` rather than pretending either way.
 *
 * WHY IT CANNOT LEARN FROM THE TRANSCRIPT
 * POST accepts one thing: key and value, given by a person. There is deliberately
 * no endpoint that ingests a conversation, because the difference between "the
 * owner told me" and "a model inferred it" is the whole difference between a
 * memory the owner can trust and one they cannot audit.
 */

const MAX_BODY_BYTES = 8_000;

function phraseOk(request, env) {
  return phraseMatches(request.headers.get("x-jervis-owner-phrase") || "", env);
}

export async function getBrainHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  const brain = createBrain(env);
  if (brain.scope !== "durable") {
    return ok({
      scope: "disabled",
      facts: [],
      counters: null,
      lessons: [],
      note: "The brain binding is not present on this deployment.",
    });
  }

  const state = await brain.state();
  if (!state) {
    return fail("The brain did not answer.", { status: 503, code: "brain_unavailable" });
  }

  /**
   * Facts are owner-only. The counters and the active lesson ids are not: they
   * describe the deployment, and withholding them would make a working system look
   * broken. This mirrors the rule the policy block enforces on the chat path.
   */
  const unlocked = ownerStatus(env).state === "available" && phraseOk(request, env);
  return ok({
    ...state,
    facts: unlocked ? state.facts : [],
    facts_locked: !unlocked,
    scope: "durable",
    note: unlocked
      ? "Stored facts are shown. Delete any of them at any time."
      : "Counters and lessons are shown. Facts are hidden until the owner passphrase is given.",
  });
}

export async function rememberBrainHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (ownerStatus(env).state !== "available") {
    return fail("The owner passphrase is not configured.", { status: 503, code: "owner_not_configured" });
  }
  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required to change memory.", { status: 401, code: "unlock_failed" });
  }

  let body;
  try {
    body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  } catch {
    return fail("Invalid request", { status: 400, code: "bad_request" });
  }

  const brain = createBrain(env);
  const result = await brain.remember(body?.key, body?.value);
  if (!result.saved) {
    const messages = {
      too_short: "Both the label and the value need at least a couple of characters.",
      full: "The brain is full. Delete something first.",
      brain_unavailable: "The brain binding is not present on this deployment.",
    };
    return fail(messages[result.reason] || "Could not save.", {
      status: result.reason === "full" ? 409 : 400,
      code: result.reason || "save_failed",
    });
  }
  return ok(result);
}

export async function forgetBrainHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (ownerStatus(env).state !== "available") {
    return fail("The owner passphrase is not configured.", { status: 503, code: "owner_not_configured" });
  }
  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required to change memory.", { status: 401, code: "unlock_failed" });
  }

  let body = {};
  try {
    body = (await readJsonBody(request, { maxBytes: MAX_BODY_BYTES })) || {};
  } catch {
    body = {};
  }

  const brain = createBrain(env);
  // `all` must be explicit. A typos key silently deleting everything is the one
  // mistake this endpoint must not make possible.
  const all = body.all === true;
  if (!all && typeof body.key !== "string") {
    return fail("Give a key, or set all: true.", { status: 400, code: "key_required" });
  }
  const removed = await brain.forget(body.key, all);
  return ok({ removed, scope: all ? "all" : body.key });
}

/**
 * POST /api/brain/reset — clear counters and lessons, keep facts.
 *
 * This exists because a lesson learned in a bad week should be forgettable. It is
 * separate from DELETE so that clearing a mistaken lesson cannot destroy what the
 * owner actually told the assistant.
 */
export async function resetBrainHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (ownerStatus(env).state !== "available") {
    return fail("The owner passphrase is not configured.", { status: 503, code: "owner_not_configured" });
  }
  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required.", { status: 401, code: "unlock_failed" });
  }

  const brain = createBrain(env);
  const ns = env.BRAIN;
  if (!ns || typeof ns.get !== "function") {
    return fail("The brain binding is not present.", { status: 503, code: "brain_disabled" });
  }
  try {
    const stub = ns.get(ns.idFromName("owner"));
    const body = await (await stub.fetch("https://brain.local/reset", { method: "POST" })).json();
    return ok({
      reset: true,
      facts_kept: body.facts_kept,
      note: "Counters and lessons cleared. Facts kept.",
    });
  } catch {
    return fail("The brain did not answer.", { status: 503, code: "brain_unavailable" });
  }
}
