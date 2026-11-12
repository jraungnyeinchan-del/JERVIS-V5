import { ok, fail } from "../http/response.js";
import { readJsonBody } from "../http/body.js";
import { requireAuth } from "../http/auth.js";
import { phraseMatches, ownerStatus } from "../config/owner.js";
import { ensureFactsSchema, rememberFact, listFacts, forgetFact } from "../storage/owner-facts.js";

/**
 * The owner's lifelong memory, as three endpoints.
 *
 *   GET    /api/facts          read everything JERVIS remembers about you
 *   POST   /api/facts          add or correct one fact
 *   DELETE /api/facts          forget one, or everything
 *
 * WHY THE OWNER CAN SEE ALL OF IT
 * A memory feature that the owner cannot inspect is one they cannot trust, and an
 * assistant that misremembers confidently is worse than one that forgets. Every
 * stored fact is readable, correctable and deletable from the page.
 *
 * WHY WRITES REQUIRE THE PASSPHRASE
 * The bearer token is cached in the page, so anyone holding an unlocked phone is
 * already past it. Reading is allowed with the token alone (the facts are the
 * owner's own page), but ADDING or DELETING a lifelong memory needs the phrase:
 * otherwise someone who picked up the phone could quietly write "the owner wants
 * every answer in English" and keep it forever.
 */

const MAX_BODY_BYTES = 4_000;

async function readDb(env) {
  if (!env.DB) return null;
  await ensureFactsSchema(env.DB);
  return env.DB;
}

function requirePhrase(request, env) {
  // The phrase arrives in a header, never in a URL: a query string ends up in
  // logs, in browser history, and in a screenshot of the address bar.
  const provided = request.headers.get("x-jervis-owner-phrase") || "";
  return phraseMatches(provided, env);
}

export async function listFactsHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (!env.DB) {
    return ok({ facts: [], database: { configured: false }, note: "Memory is not configured." });
  }

  const db = await readDb(env);
  const facts = await listFacts(db);
  return ok({
    facts: facts.map((f) => ({
      key: f.fact_key,
      value: f.fact_value,
      learned_at: f.learned_at,
      updated_at: f.updated_at,
    })),
    count: facts.length,
    database: { configured: true },
    owner: ownerStatus(env),
  });
}

export async function addFactHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (ownerStatus(env).state !== "available") {
    return fail("The owner passphrase is not configured, so memory cannot be changed.", {
      status: 503,
      code: "owner_not_configured",
    });
  }
  if (!requirePhrase(request, env)) {
    return fail("The owner passphrase is required to change memory.", {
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

  const db = await readDb(env);
  const result = await rememberFact(db, { key: body?.key, value: body?.value });
  if (!result.saved) {
    return fail(
      result.reason === "empty_key" || result.reason === "empty_value"
        ? "Both a key and a value are required."
        : "The fact could not be saved.",
      { status: 400, code: result.reason || "save_failed" }
    );
  }

  const facts = await listFacts(db);
  return ok({ saved: true, count: facts.length });
}

export async function forgetFactHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (ownerStatus(env).state !== "available") {
    return fail("The owner passphrase is not configured.", {
      status: 503,
      code: "owner_not_configured",
    });
  }
  if (!requirePhrase(request, env)) {
    return fail("The owner passphrase is required to change memory.", {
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

  // A body is optional: no key means "forget everything", which must be one tap.
  let key;
  try {
    const body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
    key = body && Object.prototype.hasOwnProperty.call(body, "key") ? body.key : undefined;
  } catch {
    key = undefined;
  }

  const db = await readDb(env);
  const removed = await forgetFact(db, { key });
  return ok({ removed, key: key === undefined ? "all" : String(key) });
}
