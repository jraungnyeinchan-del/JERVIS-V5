import { clientKey, timingSafeEqual } from "../http/auth.js";

/**
 * THE DOOR — the Main password of the lab and the research room.
 *
 * WHERE THE SLOW HASHING HAPPENS
 * A password needs a deliberately slow hash, and a free Worker has milliseconds of
 * CPU. So the phone does it: PBKDF2, 600,000 rounds (public/lab/key.js), and sends
 * the result. The Worker never sees the password. It stores only a SHA-256 of that
 * already-stretched key, so a copied database still costs an attacker the full
 * 600,000 rounds for every guess.
 *
 * THE FIRST VISITOR SETS IT. There is nothing to prove ownership with before a
 * password exists, so the owner must set it right after the deploy. Recovery (for a
 * forgotten password, or a stranger getting there first) needs the Cloudflare
 * account: run `DELETE FROM lab_main` in the D1 console. See docs/LAB.md.
 */

// A session lives 12 hours from its last use: the lab stays unlocked while the
// owner is working in it and locks itself after half a day idle. Unlocking is
// remembered on the device (public/lab/api.js) until the owner presses lock,
// which deletes the session here — the button, not the clock, ends it.
const SESSION_MS = 12 * 3_600_000;
const WINDOW_MS = 15 * 60_000;
export const MAX_TRIES = 5;

const KEY_SHAPE = /^[0-9a-f]{64}$/;
const SALT_SHAPE = /^[0-9a-f]{32}$/;

const ready = new WeakSet();
async function ensureSchema(db) {
  if (ready.has(db)) return;
  for (const sql of [
    "CREATE TABLE IF NOT EXISTS lab_main (id INTEGER PRIMARY KEY CHECK (id = 1), salt TEXT NOT NULL, verifier TEXT NOT NULL, set_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS lab_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS lab_tries (who TEXT NOT NULL, at INTEGER NOT NULL)",
  ]) {
    await db.prepare(sql).run();
  }
  ready.add(db);
}

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (text) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

export const validKey = (key) => typeof key === "string" && KEY_SHAPE.test(key);
export const validSalt = (salt) => typeof salt === "string" && SALT_SHAPE.test(salt);

async function mainRow(db) {
  await ensureSchema(db);
  return db.prepare("SELECT salt, verifier FROM lab_main WHERE id = 1").first();
}

async function openSession(db, now) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await db.prepare("DELETE FROM lab_sessions WHERE expires_at <= ?").bind(now).run();
  await db
    .prepare("INSERT INTO lab_sessions (token_hash, expires_at) VALUES (?, ?)")
    .bind(await sha256(token), now + SESSION_MS)
    .run();
  return token;
}

/** A whole IPv6 /64 is one household, not 2^64 separate guessers. */
async function caller(request) {
  const key = clientKey(request);
  const v6 = /^ip:([0-9a-f:]*:[0-9a-f:]*)$/i.exec(key);
  return sha256(v6 ? expandPrefix(v6[1]) : key);
}

function expandPrefix(address) {
  const [head, tail = ""] = address.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = address.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return full.slice(0, 4).map((g) => g.padStart(4, "0")).join(":");
}

/**
 * Counts the attempt BEFORE checking it, in one statement, so a burst of parallel
 * guesses cannot all slip under the limit.
 */
async function takeTry(db, who, now) {
  await db.prepare("DELETE FROM lab_tries WHERE at <= ?").bind(now - WINDOW_MS).run();
  const { meta } = await db
    .prepare("INSERT INTO lab_tries (who, at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM lab_tries WHERE who = ?) < ?")
    .bind(who, now, who, MAX_TRIES)
    .run();
  return Boolean(meta?.changes);
}

export async function doorStatus(db, request, now = Date.now()) {
  const row = await mainRow(db);
  return { configured: Boolean(row), salt: row?.salt || null, inside: await isInside(db, request, now) };
}

export async function isInside(db, request, now = Date.now()) {
  const token = request.headers.get("x-lab-session") || "";
  if (!KEY_SHAPE.test(token)) return false;
  await ensureSchema(db);
  const hash = await sha256(token);
  const row = await db.prepare("SELECT expires_at FROM lab_sessions WHERE token_hash = ?").bind(hash).first();
  if (!row || row.expires_at <= now) return false;
  // Sliding renewal, once per half-life at most: an active owner stays unlocked
  // until they press lock; an idle token still dies on its own.
  if (row.expires_at - now < SESSION_MS / 2) {
    await db.prepare("UPDATE lab_sessions SET expires_at = ? WHERE token_hash = ?").bind(now + SESSION_MS, hash).run().catch(() => {});
  }
  return true;
}

/** Sets the first password. Null when one already exists: this can never replace it. */
export async function setMain(db, { salt, key }, now = Date.now()) {
  await ensureSchema(db);
  const { meta } = await db
    .prepare("INSERT OR IGNORE INTO lab_main (id, salt, verifier, set_at) VALUES (1, ?, ?, ?)")
    .bind(salt, await sha256(key), new Date(now).toISOString())
    .run();
  return meta?.changes ? openSession(db, now) : null;
}

/** @returns {Promise<{token?: string, reason?: "locked"|"wrong"|"unset"}>} */
export async function enter(db, request, key, now = Date.now()) {
  const row = await mainRow(db);
  if (!row) return { reason: "unset" };
  const who = await caller(request);
  if (!(await takeTry(db, who, now))) return { reason: "locked" };
  if (!timingSafeEqual(await sha256(key), row.verifier)) return { reason: "wrong" };
  await db.prepare("DELETE FROM lab_tries WHERE who = ?").bind(who).run();
  return { token: await openSession(db, now) };
}

/** Needs the current password even from inside, and signs every other device out. */
export async function changeMain(db, request, { key, salt, newKey }, now = Date.now()) {
  const entered = await enter(db, request, key, now);
  if (!entered.token) return entered;
  const { meta } = await db
    .prepare("UPDATE lab_main SET salt = ?, verifier = ?, set_at = ? WHERE id = 1 AND verifier = ?")
    .bind(salt, await sha256(newKey), new Date(now).toISOString(), await sha256(key))
    .run();
  if (!meta?.changes) return { reason: "wrong" };
  await db.prepare("DELETE FROM lab_sessions").run();
  return { token: await openSession(db, now) };
}

export async function leave(db, request) {
  await ensureSchema(db);
  const token = request.headers.get("x-lab-session") || "";
  await db.prepare("DELETE FROM lab_sessions WHERE token_hash = ?").bind(await sha256(token)).run();
}
