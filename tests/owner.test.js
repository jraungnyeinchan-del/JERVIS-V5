/**
 * Tests for Stage 6.6 — the owner identity and the unlock passphrase.
 *
 * The property under test is an access decision, so the assertions are written
 * from the attacker's side wherever possible: a wrong phrase, a missing phrase,
 * a phrase in the wrong case, a phrase split across messages, and the phrase
 * never appearing in what is sent to the provider.
 *
 * These are real Worker tests against real code — the only stubs are the
 * outbound provider calls, which is the same seam every other test uses.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { handleRequest } from "../src/index.js";
import { resetChatRateLimits } from "../src/routes/chat.js";
import { resetUnlockRateLimits } from "../src/routes/owner.js";
import {
  containsPhrase,
  phraseMatches,
  buildSystemPrompt,
  ownerStatus,
  ownerName,
  RESTRICTED_PROFILE,
} from "../src/config/owner.js";
import { callWorker, geminiOk, AUTH_TOKEN } from "./helpers.js";

const PHRASE = "kyarr-phone-777";
// A provider key is present and stubbed so the chat tests reach the point where
// the prompt is built. Without it the router correctly answers
// "no provider configured" and never calls out, which would make the prompt
// assertions vacuous rather than false.
const OWNER_ENV = {
  ENVIRONMENT: "production",
  JERVIS_API_TOKEN: AUTH_TOKEN,
  JERVIS_OWNER_PHRASE: PHRASE,
  OWNER_NAME: "Aung",
  GEMINI_API_KEY: "fake-gemini-key-for-tests",
};
const AUTH = { authorization: `Bearer ${AUTH_TOKEN}` };

/** A provider stub that records exactly what was sent to it. */
function recordingProvider() {
  const seen = [];
  return {
    seen,
    fetchImpl: async (url, init) => {
      seen.push(String(init?.body || ""));
      return geminiOk("ok");
    },
    sleep: async () => {},
  };
}

/* ------------------------------- the comparison ------------------------------ */

test("OWNER-1: a phrase is matched regardless of case, spacing, or zero-width joins", () => {
  // Burmese is written without spaces, so "without spaces" and "with spaces"
  // are the same phrase to the person typing it. Refusing one of them would be
  // reported as "the unlock does not work".
  const env = { JERVIS_OWNER_PHRASE: PHRASE };
  assert.equal(phraseMatches(PHRASE, env), true);
  assert.equal(phraseMatches(PHRASE.toUpperCase(), env), true);
  assert.equal(phraseMatches(`  ${PHRASE}  `, env), true);
  assert.equal(phraseMatches("kyarr phone 777", env), true);
  // A zero-width joiner is invisible and arrives free with Burmese IMEs.
  assert.equal(phraseMatches("kyarr-phone-\u200b777", env), true);
});

test("OWNER-2: wrong, empty, truncated and near-miss phrases are all refused", () => {
  const env = { JERVIS_OWNER_PHRASE: PHRASE };
  for (const bad of ["", "kyarr-phone-77", "kyarr-phone-7777", "KYARR-PHONE-778", "nope"]) {
    assert.equal(phraseMatches(bad, env), false, `accepted: ${JSON.stringify(bad)}`);
  }
  // Non-strings never throw and never pass.
  for (const bad of [null, undefined, 42, {}, []]) {
    assert.equal(phraseMatches(bad, env), false);
  }
});

test("OWNER-3: a phrase that is too short to be safe is treated as not configured", () => {
  // Three characters would collide with ordinary conversation and report an
  // unlock the owner never performed. Refusing is the fail-closed choice.
  for (const short of ["abc", "၁၂၃", "", "  "]) {
    assert.equal(phraseMatches("abc", { JERVIS_OWNER_PHRASE: short }), false);
    assert.equal(ownerStatus({ JERVIS_OWNER_PHRASE: short }).state, "not_configured");
  }
});

test("OWNER-4: containsPhrase finds the phrase inside a natural sentence", () => {
  const env = { JERVIS_OWNER_PHRASE: PHRASE };
  // The owner will not send the phrase alone; this is the form they will use.
  assert.equal(containsPhrase(`မင်္ဂလာပါ JERVIS ${PHRASE} ပါ`, env), true);
  assert.equal(containsPhrase(`${PHRASE}`, env), true);
  assert.equal(containsPhrase("မင်္ဂလာပါ", env), false);
  // No phrase configured means nothing can match.
  assert.equal(containsPhrase(PHRASE, {}), false);
});

/* --------------------------------- the status ------------------------------- */

test("OWNER-5: health reports that a phrase exists, never the phrase itself", async () => {
  const { body } = await callWorker("/api/health", { env: OWNER_ENV });
  assert.equal(body.owner.state, "available");
  assert.equal(body.owner.phrase_configured, true);
  assert.equal(body.owner.owner_name_configured, true);

  const serialised = JSON.stringify(body);
  assert.equal(serialised.includes(PHRASE), false, "the phrase must never be in a response");

  /**
   * Length is a hint, so it must not be disclosed either -- but the first version
   * of this assertion searched the WHOLE payload for the string "15", and that is
   * an unsound proxy: `uptime_ms` legitimately takes every value, including 15.
   * It failed roughly one full run in six on a correct system, which is worse than
   * having no assertion at all, because a flaky security test trains you to
   * ignore the one real failure later.
   *
   * The property is about the owner block: nothing in it may be derived from the
   * phrase, including its length. So this checks the block that could leak it,
   * then pins the key set so a new field cannot appear here without someone
   * deciding whether it is safe.
   */
  const ownerBlock = JSON.stringify(body.owner);
  assert.equal(ownerBlock.includes(String(PHRASE.length)), false, "owner block must not disclose the phrase length");
  assert.deepEqual(Object.keys(body.owner).sort(), ["owner_name_configured", "phrase_configured", "state"]);

  const { body: withoutPhrase } = await callWorker("/api/health", {
    env: { JERVIS_API_TOKEN: AUTH_TOKEN },
  });
  assert.equal(withoutPhrase.owner.state, "not_configured");
});

test("OWNER-6: ownerName returns null rather than a placeholder", () => {
  assert.equal(ownerName({ OWNER_NAME: "  Aung  " }), "Aung");
  assert.equal(ownerName({}), null);
  assert.equal(ownerName({ OWNER_NAME: "   " }), null);
  // A missing name must never be invented by the prompt.
  assert.match(buildSystemPrompt({}, true), /do not invent one/);
});

/* ---------------------------------- the prompt ------------------------------ */

test("OWNER-7: the restricted profile forbids guessing the owner's identity", () => {
  // This is the failure that matters: a model that has been told "you have an
  // owner" will happily make up a name for whoever is asking.
  assert.match(RESTRICTED_PROFILE, /LOCKED/);
  assert.match(RESTRICTED_PROFILE, /Never guess a name/);
  assert.match(RESTRICTED_PROFILE, /unverified claim/);

  const locked = buildSystemPrompt({ OWNER_NAME: "Aung" }, false);
  assert.match(locked, /Access state: LOCKED/);
  // The owner's real name must not leak into a locked conversation.
  assert.equal(locked.includes("Aung"), false);
});

test("OWNER-8: the unlocked profile names the owner and states the limits", () => {
  const unlocked = buildSystemPrompt({ OWNER_NAME: "Aung" }, true);
  assert.match(unlocked, /Access state: UNLOCKED/);
  assert.match(unlocked, /The owner's name is Aung/);
  // "All access" must not read as permission to reconfigure the deployment.
  assert.match(unlocked, /cannot change this Worker's configuration/);
  assert.match(unlocked, /honesty rules above still apply/);
});

/* -------------------------------- the endpoint ------------------------------ */

test("OWNER-9: /api/owner/unlock refuses a wrong phrase without revealing anything", async () => {
  resetUnlockRateLimits();
  const { res, body } = await callWorker("/api/owner/unlock", {
    method: "POST",
    body: { phrase: "wrong-phrase" },
    env: OWNER_ENV,
    headers: AUTH,
  });
  assert.equal(res.status, 401);
  assert.equal(body.code, "unlock_failed");
  // The message must not say how close the guess was, or how long the phrase is.
  assert.equal(JSON.stringify(body).includes(PHRASE), false);
  assert.equal(/length|character|closer/i.test(body.error), false);
});

test("OWNER-10: /api/owner/unlock accepts the phrase and grants context only", async () => {
  resetUnlockRateLimits();
  const { res, body } = await callWorker("/api/owner/unlock", {
    method: "POST",
    body: { phrase: PHRASE },
    env: OWNER_ENV,
    headers: AUTH,
  });
  assert.equal(res.status, 200);
  assert.equal(body.unlocked, true);
  assert.equal(body.owner_name, "Aung");
  // The scope is stated so the page cannot imply more than was granted.
  assert.equal(body.scope, "context_only");
  assert.match(body.note, /does not change the Worker's configuration/);
});

test("OWNER-11: unlocking is impossible without the bearer token, even with the right phrase", async () => {
  resetUnlockRateLimits();
  const { res } = await callWorker("/api/owner/unlock", {
    method: "POST",
    body: { phrase: PHRASE },
    env: OWNER_ENV, // no authorization header
  });
  assert.equal(res.status, 401);
});

test("OWNER-12: an unconfigured deployment says so instead of pretending to check", async () => {
  resetUnlockRateLimits();
  const { res, body } = await callWorker("/api/owner/unlock", {
    method: "POST",
    body: { phrase: PHRASE },
    env: { JERVIS_API_TOKEN: AUTH_TOKEN },
    headers: AUTH,
  });
  assert.equal(res.status, 503);
  assert.equal(body.code, "owner_not_configured");
});

test("OWNER-13: repeated wrong guesses are rate limited on their own budget", async () => {
  resetUnlockRateLimits();
  const env = { ...OWNER_ENV, OWNER_UNLOCK_LIMIT: "3" };
  let last;
  for (let i = 0; i < 4; i += 1) {
    last = await callWorker("/api/owner/unlock", {
      method: "POST",
      body: { phrase: `wrong-${i}` },
      env,
      headers: AUTH,
    });
  }
  assert.equal(last.res.status, 429);
  assert.equal(last.body.code, "rate_limited");
});

/* ------------------------------ the chat path ------------------------------- */

test("OWNER-14: the phrase unlocks the owner profile and never reaches the provider", async () => {
  resetChatRateLimits();
  const spy = recordingProvider();
  const { text } = await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: `မင်္ဂလာပါ ${PHRASE} ပါ` }] },
    env: OWNER_ENV,
    headers: AUTH,
    options: { fetchImpl: spy.fetchImpl, sleep: spy.sleep },
  });

  // The page is told by the Worker, not by the model.
  assert.match(text, /event: unlock/);
  assert.match(text, /"owner":"Aung"/);

  // The decisive assertion: the secret is not in the outbound request.
  assert.equal(spy.seen.length > 0, true);
  for (const sent of spy.seen) {
    assert.equal(sent.includes(PHRASE), false, "the passphrase leaked to the provider");
    assert.equal(sent.includes("kyarr"), false);
  }
  // But the owner profile was applied.
  assert.match(spy.seen.join(""), /Access state: UNLOCKED/);
});

test("OWNER-15: without the phrase the provider receives the restricted profile", async () => {
  resetChatRateLimits();
  const spy = recordingProvider();
  const { text } = await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "မင်္ဂလာပါ" }] },
    env: OWNER_ENV,
    headers: AUTH,
    options: { fetchImpl: spy.fetchImpl, sleep: spy.sleep },
  });

  assert.equal(/event: unlock/.test(text), false);
  const sent = spy.seen.join("");
  assert.match(sent, /Access state: LOCKED/);
  assert.equal(sent.includes("Access state: UNLOCKED"), false);
  // The owner's name must not be disclosed in a locked conversation.
  assert.equal(sent.includes("Aung"), false);
});

test("OWNER-16: the unlock survives the next turn without repeating the phrase", async () => {
  resetChatRateLimits();
  // The page sends a rolling window of history, so the turn that carried the
  // phrase is still inside it. Requiring the phrase on EVERY turn would be a
  // different product and a worse one.
  const spy = recordingProvider();
  const { text } = await callWorker("/api/chat", {
    method: "POST",
    body: {
      messages: [
        { role: "user", content: PHRASE },
        { role: "assistant", content: "ဟုတ်ကဲ့" },
        { role: "user", content: "ဒီနေ့ ဘာလုပ်ရမလဲ" },
      ],
    },
    env: OWNER_ENV,
    headers: AUTH,
    options: { fetchImpl: spy.fetchImpl, sleep: spy.sleep },
  });
  assert.match(text, /event: unlock/);
  assert.match(spy.seen.join(""), /Access state: UNLOCKED/);
});

test("OWNER-17: a forged header cannot unlock anything", async () => {
  resetChatRateLimits();
  const spy = recordingProvider();
  const { text } = await callWorker("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "မင်္ဂလာပါ" }] },
    env: OWNER_ENV,
    headers: { ...AUTH, "x-jervis-unlock": "unlocked" },
    options: { fetchImpl: spy.fetchImpl, sleep: spy.sleep },
  });
  // The phrase is the only credential. There is no header, cookie or flag that
  // asserts the state -- a caller can only prove it.
  assert.equal(/event: unlock/.test(text), false);
  assert.match(spy.seen.join(""), /Access state: LOCKED/);
});

test("OWNER-18: a phrase in an assistant message does not count", async () => {
  resetChatRateLimits();
  const spy = recordingProvider();
  // Otherwise a model that echoed the phrase back would unlock the session for
  // whoever is reading the transcript.
  const { text } = await callWorker("/api/chat", {
    method: "POST",
    body: {
      messages: [
        { role: "assistant", content: PHRASE },
        { role: "user", content: "ဆက်ပြောပါ" },
      ],
    },
    env: OWNER_ENV,
    headers: AUTH,
    options: { fetchImpl: spy.fetchImpl, sleep: spy.sleep },
  });
  assert.equal(/event: unlock/.test(text), false);
});

test("OWNER-19: the phrase is stripped even when it is part of a part-array message", async () => {
  resetChatRateLimits();
  const spy = recordingProvider();
  await callWorker("/api/chat", {
    method: "POST",
    body: {
      messages: [
        { role: "user", content: [{ type: "text", text: `unlock ${PHRASE} please` }] },
      ],
    },
    env: OWNER_ENV,
    headers: AUTH,
    options: { fetchImpl: spy.fetchImpl, sleep: spy.sleep },
  });
  const sent = spy.seen.join("");
  assert.match(sent, /Access state: UNLOCKED/);
  assert.equal(sent.includes(PHRASE), false);
});

test("OWNER-20: the page keeps the unlock in memory only, and has no local flag for it", async () => {
  const html = await (await handleRequest(new Request("https://jervis.example/"), {}, {})).text();
  // A phone handed to someone else must not stay unlocked.
  assert.match(html, /var unlockedName = null;/);
  assert.equal(/localStorage\.setItem\([^)]*unlock/i.test(html), false);
  // The page must ask the Worker, never decide for itself.
  assert.match(html, /fetch\("\/api\/owner\/unlock"/);
  assert.match(html, /event === "unlock"/);
});
