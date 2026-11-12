import { readJsonBody } from "../http/body.js";
import { createSseResponse } from "../http/sse-stream.js";
import { fail } from "../http/response.js";
import { createAi, normalizeRequest } from "../ai/index.js";
import { AiError, AiErrorCode, isAiError } from "../ai/errors.js";
import { requireAuth, createRateLimiter, clientKey } from "../http/auth.js";
import { redactForClient } from "./ai.js";
import { needsSearch, searchWeb, formatSearchContext } from "../tools/web-search.js";
import { containsPhrase, buildSystemPrompt, ownerStatus, ownerName } from "../config/owner.js";

/**
 * POST /api/chat — the streaming endpoint the phone UI actually uses.
 *
 * WHY THIS EXISTS IN ADDITION TO /api/ai/stream
 * `/api/ai/stream` is the provider-oriented endpoint: it emits `meta`, `delta`,
 * `usage` and `done` frames straight from the router. That shape is convenient
 * for a programmatic client and awkward for a chat page, which needs the
 * conversation history applied server-side and a single, simple frame stream.
 *
 * This handler is a thin relay: it enforces auth and rate limiting exactly like
 * the other AI routes, streams the answer as SSE, and shares the same
 * `redactForClient` chokepoint so an error string can never carry key material.
 *
 * It deliberately does NOT accept a models list, a provider override, a system
 * prompt override or a URL. The provider, model and endpoint stay
 * deployment-controlled, so a caller cannot redirect spend or reach a new host.
 *
 * Per-isolate limiter, deliberately separate from the /api/ai/* bucket so that
 * using the chat page does not consume the budget the owner reserves for direct
 * API calls during an acceptance test.
 */
/**
 * The assistant's standing instructions, applied server-side on every request.
 *
 * WHY SERVER-SIDE AND NOT IN THE PAGE
 * The chat endpoint deliberately accepts no system prompt from the caller (that
 * would let anyone rewrite the assistant's behaviour, and the system prompt is
 * deployment policy). Without one, answers drift: Llama 3.3 in particular slides
 * into English after a paragraph or two, which for an owner writing Burmese is
 * the difference between a usable assistant and a frustrating one.
 *
 * The language rule is "match the user's language", not "always Burmese":
 * the owner writes both, and forcing Burmese onto an English question is just as
 * wrong in the other direction.
 */
/**
 * The prompt now lives in src/config/owner.js, because it is two prompts -- a
 * restricted profile and an owner profile -- and the choice between them is a
 * Worker-side access decision, not a chat detail. Keeping the old single
 * constant here would have left a second copy that could silently drift.
 */


/**
 * The owner sets the passphrase, and also decides how it is spoken. This list
 * exists only to strip the phrase itself out of what the model is asked, so the
 * secret is not echoed back into an answer by a model that has just been told it.
 * Ordering matters: longest first, so "သော့ဖွင့်ပါ" is not half-eaten by "သော့".
 */
const UNLOCK_VERBS = [
  "all access unlock",
  "unlock all access",
  "unlock",
  "အားလုံးဖွင့်",
  "သော့ဖွင့်ပါ",
  "ဖွင့်ပါ",
];

/**
 * Removes the passphrase and the surrounding unlock wording from the text that
 * is sent to the provider.
 *
 * WHY THIS MATTERS
 * Without it, saying the phrase sends the phrase to a third-party model as part
 * of the question, and models repeat what they are given -- which would print
 * the secret into the chat transcript, into the phone's localStorage history,
 * and into any screenshot the owner takes. The unlock is verified in the Worker;
 * the provider never needs to see the words.
 */
function stripUnlockWording(text, env) {
  let out = String(text || "");
  const phrase = typeof env.JERVIS_OWNER_PHRASE === "string" ? env.JERVIS_OWNER_PHRASE.trim() : "";
  if (phrase) {
    // Split on whitespace so a phrase typed with different spacing is removed.
    for (const part of new Set([phrase, ...phrase.split(/\s+/)])) {
      if (part && part.length >= 2) out = out.split(part).join(" ");
    }
  }
  const lower = out.toLowerCase();
  for (const verb of UNLOCK_VERBS) {
    const at = lower.indexOf(verb);
    if (at !== -1) {
      out = out.slice(0, at) + " " + out.slice(at + verb.length);
      break;
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * True when any user message in the submitted history carries the phrase.
 *
 * Bounded deliberately: only the messages actually sent are inspected, and they
 * are already capped by LIMITS.MAX_MESSAGES. No unbounded scan, no storage.
 */
function phraseInHistory(messages = [], env = {}) {
  for (const message of messages) {
    if (message?.role !== "user") continue;
    if (typeof message.content === "string" && containsPhrase(message.content, env)) return true;
    if (Array.isArray(message.content)) {
      const text = message.content
        .filter((part) => part && part.type === "text" && typeof part.text === "string")
        .map((part) => part.text)
        .join(" ");
      if (containsPhrase(text, env)) return true;
    }
  }
  return false;
}

const MAX_BODY_BYTES = 750_000;

/** The most recent user message, flattened to text. Used to decide on a search. */
function lastUserMessageText(messages = []) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message?.role !== "user") continue;
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      return message.content
        .filter((part) => part && part.type === "text" && typeof part.text === "string")
        .map((part) => part.text)
        .join(" ");
    }
  }
  return "";
}
const DEFAULT_RATE_LIMIT = 20;

let limiter = null;
let limiterLimit = 0;

function getChatLimiter(env = {}) {
  const parsed = Number(env.AI_RATE_LIMIT);
  const limit = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_RATE_LIMIT;
  if (!limiter || limiterLimit !== limit) {
    limiter = createRateLimiter({ limit, windowMs: 60_000 });
    limiterLimit = limit;
  }
  return limiter;
}

/** Test/diagnostic hook, matching resetRateLimits() in routes/ai.js. */
export function resetChatRateLimits() {
  limiter = null;
  limiterLimit = 0;
}

export async function chatHandler(request, ctx = {}) {
  const { env = {}, options = {} } = ctx;

  // Auth and rate limiting come first: never spend a provider token before
  // establishing that the caller is allowed to ask.
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  const verdict = getChatLimiter(env).check(clientKey(request));
  if (!verdict.allowed) {
    return fail("Rate limit exceeded. Try again shortly.", {
      status: 429,
      code: "rate_limited",
      details: { retry_after: verdict.retryAfterSec },
    });
  }

  let normalized;
  try {
    const body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
    normalized = normalizeRequest(body);
    // Applied after validation so a caller-supplied `system` is replaced, not
    // merged: this is policy, not a default. The profile is chosen below, once
    // the phrase has been checked.
    normalized = { ...normalized, system: "" };
  } catch (error) {
    const aiError = isAiError(error)
      ? error
      : new AiError(AiErrorCode.BAD_REQUEST, "Invalid request");
    return fail(redactForClient(aiError.message, env), {
      status: aiError.httpStatus,
      code: aiError.code,
    });
  }

  /**
   * OWNER UNLOCK — decided here, in the Worker, never by the model.
   *
   * A phrase in the conversation is verified with a constant-time comparison
   * against a Worker secret. Only after that does the owner profile become the
   * system prompt. The page can also unlock explicitly via /api/owner/unlock,
   * which it signals with the X-Jervis-Unlock header; that header is advisory,
   * because a caller could set it too. It is honoured only when the phrase is
   * also present in the text being sent, so the header alone grants nothing.
   */
  const owner = ownerStatus(env);
  let unlocked = false;
  // Told to the page as a frame, so the owner sees that the Worker accepted the
  // phrase -- not the model claiming it did.
  let sendUnlockNotice = false;
  if (owner.state === "available") {
    /**
     * Searched across the whole submitted history rather than only the newest
     * message, so one unlock lasts the conversation: the page sends the last 12
     * turns, and the turn that carried the phrase stays inside that window.
     *
     * There is deliberately no header or cookie that grants the state on its
     * own. The phrase is the only credential, and it is re-checked on every
     * request, in constant time. A caller cannot assert "I am unlocked" --
     * they can only prove it.
     */
    unlocked = phraseInHistory(normalized.messages, env);
    if (unlocked) {
      sendUnlockNotice = true;
      // The phrase is removed before anything leaves for a provider.
      //
      // BOTH shapes are handled. A text-only message and a part array (what the
      // page sends when a photo is attached) are different code paths, and
      // scrubbing only the string case would leave the phrase in every message
      // that happened to carry an image -- which is exactly the kind of gap that
      // looks fixed in a text-only test.
      normalized = {
        ...normalized,
        messages: normalized.messages.map((m) => {
          if (m.role !== "user") return m;
          if (typeof m.content === "string") {
            return { ...m, content: stripUnlockWording(m.content, env) || "မင်္ဂလာပါ" };
          }
          if (Array.isArray(m.content)) {
            return {
              ...m,
              content: m.content.map((part) =>
                part && part.type === "text" && typeof part.text === "string"
                  ? { ...part, text: stripUnlockWording(part.text, env) }
                  : part
              ),
            };
          }
          return m;
        }),
      };
    }
  }

  normalized = { ...normalized, system: buildSystemPrompt(env, unlocked) };

  /**
   * Optional retrieval, before the model runs.
   *
   * BUDGET: the Tavily free tier is 1,000 credits/month and a search costs 1
   * credit, so a search is only done when the question looks like it needs
   * current information. Spending one on "hello" would burn the month in a
   * week.
   *
   * FAILURE: never fatal. If search is unconfigured, rate-limited, or down, the
   * answer proceeds without it and the caller is told the search did not happen
   * — a silent failure here would produce a confident answer with no retrieval,
   * which is the exact outcome this tool exists to prevent.
   */
  let searchInfo = null;
  const lastUserText = lastUserMessageText(normalized.messages);
  if (env.TAVILY_API_KEY && needsSearch(lastUserText)) {
    const startedAt = Date.now();
    try {
      const search = await searchWeb(lastUserText, {
        apiKey: env.TAVILY_API_KEY,
        fetchImpl: options.fetchImpl,
        now: options.now,
      });
      const context = formatSearchContext(search);
      if (context) {
        normalized = { ...normalized, system: buildSystemPrompt(env, unlocked, context) };
        searchInfo = { used: true, results: search.results.length, latency_ms: Date.now() - startedAt };
      } else {
        searchInfo = { used: false, reason: "no_results", latency_ms: Date.now() - startedAt };
      }
    } catch (error) {
      searchInfo = {
        used: false,
        reason: isAiError(error) ? error.code : "search_failed",
        latency_ms: Date.now() - startedAt,
      };
    }
  }

  const { router } = createAi(env, options);

  // The stream ends when the work ends OR when the client disconnects,
  // whichever comes first -- see src/http/sse-stream.js for why the second half
  // matters (it was missing, so a closed tab kept paying for tokens).
  return createSseResponse({
    request,
    externalSignal: options.signal,
    run: async (send, signal) => {
      // Told to the page before the first token so the owner can see whether the
      // answer was based on a live search or on the model's training alone.
      if (sendUnlockNotice) send("unlock", { unlocked: true, owner: ownerName(env) });
      if (searchInfo) send("search", searchInfo);
      for await (const chunk of router.stream(normalized, { signal })) {
        if (chunk.type === "delta") send("delta", { text: chunk.delta });
        else if (chunk.type === "meta") send("meta", chunk);
        else if (chunk.type === "usage") send("usage", chunk);
        else if (chunk.type === "done") send("done", chunk);
        else if (chunk.type === "error") {
          send("error", {
            code: chunk.code,
            message: redactForClient(chunk.message, env),
          });
        }
      }
    },
    onError: (send, error) => {
      const aiError = isAiError(error)
        ? error
        : new AiError(AiErrorCode.UPSTREAM, "AI request failed", { cause: error });
      // Headers are already sent (200), so the only way to report this is a frame.
      send("error", {
        code: aiError.code,
        message: redactForClient(aiError.message, env),
      });
    },
  });
}
