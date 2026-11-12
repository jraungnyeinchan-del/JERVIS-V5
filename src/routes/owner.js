import { ok, fail } from "../http/response.js";
import { readJsonBody } from "../http/body.js";
import { requireAuth, createRateLimiter, clientKey } from "../http/auth.js";
import { phraseMatches, ownerStatus } from "../config/owner.js";

/**
 * POST /api/owner/unlock — verify the owner passphrase, in the Worker.
 *
 * WHY A DEDICATED ENDPOINT AND NOT A KEYWORD IN /api/chat
 * The phrase has to be checked somewhere that is not the model, and the check
 * has to be rate-limited on its own budget. Folding it into the chat stream
 * would mean a wrong guess costs a generated answer (an expensive way to learn
 * that a word was misspelled) and that guesses and questions share one limiter,
 * so an attacker could exhaust the owner's chat budget by guessing.
 *
 * WHAT THIS ENDPOINT DOES NOT DO
 * It does not set a cookie and it does not persist anything, because there is no
 * database in this deployment and a cookie would be a second credential to
 * protect. It answers one question -- "is this phrase right?" -- and the page
 * keeps the answer in memory for that tab only. Nothing survives a reload,
 * which is the correct default on a phone that might be handed to someone else.
 *
 * FAILURE IS UNINFORMATIVE ON PURPOSE
 * A wrong phrase returns 401 with the same message and the same body whether the
 * phrase was close, empty, or for a different deployment. Anything more would
 * turn this endpoint into an oracle. The owner still gets an actionable message
 * on screen, because the page knows what it asked.
 */

const MAX_BODY_BYTES = 4_000;
const DEFAULT_UNLOCK_LIMIT = 5;
const UNLOCK_WINDOW_MS = 10 * 60_000;

let limiter = null;
let limiterLimit = 0;

function getUnlockLimiter(env = {}) {
  const parsed = Number(env.OWNER_UNLOCK_LIMIT);
  const limit = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_UNLOCK_LIMIT;
  if (!limiter || limiterLimit !== limit) {
    limiter = createRateLimiter({ limit, windowMs: UNLOCK_WINDOW_MS });
    limiterLimit = limit;
  }
  return limiter;
}

/** Test hook, matching resetChatRateLimits(). */
export function resetUnlockRateLimits() {
  limiter = null;
  limiterLimit = 0;
}

export async function unlockHandler(request, ctx = {}) {
  const { env = {} } = ctx;

  // Same bearer gate as every other expensive route: an unauthenticated caller
  // must not even learn whether a passphrase is configured.
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  const status = ownerStatus(env);
  if (status.state !== "available") {
    return fail(
      "The owner passphrase is not configured on this deployment. " +
        "Set JERVIS_OWNER_PHRASE in the Cloudflare dashboard to enable unlocking.",
      { status: 503, code: "owner_not_configured" }
    );
  }

  const verdict = getUnlockLimiter(env).check(clientKey(request));
  if (!verdict.allowed) {
    return fail("Too many attempts. Try again later.", {
      status: 429,
      code: "rate_limited",
      details: { retry_after: verdict.retryAfterSec },
    });
  }

  let phrase;
  try {
    const body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
    phrase = body && typeof body.phrase === "string" ? body.phrase : "";
  } catch {
    return fail("Invalid request", { status: 400, code: "bad_request" });
  }

  if (!phraseMatches(phrase, env)) {
    return fail("Incorrect passphrase", { status: 401, code: "unlock_failed" });
  }

  // No token, no cookie, no stored grant. The success itself is the payload.
  return ok({
    unlocked: true,
    owner_name: status.owner_name_configured ? String(env.OWNER_NAME).trim() : null,
    // Said explicitly so the page never has to imply more than was granted.
    scope: "context_only",
    note:
      "Unlocked for this tab. This does not change the Worker's configuration, " +
      "secrets, or deployment -- those stay in the Cloudflare dashboard.",
  });
}
