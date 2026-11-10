import { AiError, AiErrorCode } from "../ai/errors.js";

/**
 * Conversation memory on D1 — the free SQLite at Cloudflare's edge.
 *
 * WHY THIS EXISTS
 * The page keeps its transcript in localStorage so a reload does not lose it.
 * That covers the common case and nothing else: clear site data, switch from the
 * phone to a tablet, or open the page in a private tab, and every conversation is
 * gone. There is also no way to search what was discussed last month, which is
 * most of the value of a personal assistant.
 *
 * D1's free tier is 5M row reads/day, 100K row writes/day and 5 GB — far beyond
 * one person's chat history. A year of heavy use at 40 messages/day is ~15,000
 * rows, i.e. 0.3% of the write allowance.
 *
 * DESIGN CONSTRAINT: ONE SHARED TOKEN, ONE OWNER
 * This Worker is protected by a single bearer token, so there is no user id to
 * key on. Conversations are therefore scoped to the token's owner implicitly, and
 * the table has no user column. If this ever grows to multiple users, that is the
 * first thing to change — it is recorded here rather than discovered later.
 *
 * WHAT IS STORED
 * Only text. Image data is deliberately never persisted: it is the largest thing
 * in a request by two orders of magnitude, it would exhaust 5 GB in weeks, and
 * the 750 kB body limit means a stored photo could never be replayed anyway.
 */

const MAX_CONTENT_CHARS = 8_000;

/** Schema is created on first use: no migration step on a phone. */
export async function ensureSchema(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS messages (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         conversation_id TEXT NOT NULL,
         role TEXT NOT NULL,
         content TEXT NOT NULL,
         created_at TEXT NOT NULL
       )`
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_messages_conversation
         ON messages (conversation_id, id)`
    )
    .run();
}

function requireDb(db) {
  if (!db || typeof db.prepare !== "function") {
    throw new AiError(AiErrorCode.NOT_CONFIGURED, "Memory is not configured (no D1 binding)", {
      provider: "d1",
    });
  }
}

/**
 * Appends one turn.
 *
 * Returns false instead of throwing when memory is unavailable or a write fails.
 * Losing a stored copy must never lose the answer the owner is waiting for -- the
 * same rule as usage accounting.
 */
export async function saveTurn(db, { conversationId, role, content }) {
  if (!db) return false;
  if (typeof conversationId !== "string" || !conversationId) return false;
  if (role !== "user" && role !== "assistant") return false;
  if (typeof content !== "string" || !content) return false;

  try {
    await db
      .prepare(
        `INSERT INTO messages (conversation_id, role, content, created_at)
         VALUES (?, ?, ?, ?)`
      )
      .bind(conversationId, role, content.slice(0, MAX_CONTENT_CHARS), new Date().toISOString())
      .run();
    return true;
  } catch {
    return false;
  }
}

/** Most recent turns, oldest first, so they can be prepended to a prompt. */
export async function loadRecent(db, { conversationId, limit = 20 }) {
  requireDb(db);
  if (typeof conversationId !== "string" || !conversationId) return [];

  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 100));
  const { results } = await db
    .prepare(
      `SELECT role, content, created_at FROM (
         SELECT role, content, created_at, id FROM messages
         WHERE conversation_id = ?
         ORDER BY id DESC
         LIMIT ?
       ) ORDER BY id ASC`
    )
    .bind(conversationId, safeLimit)
    .all();

  return Array.isArray(results)
    ? results.map((r) => ({ role: r.role, content: r.content, created_at: r.created_at }))
    : [];
}

/**
 * Cheap relevance search over stored turns.
 *
 * Deliberately NOT embeddings. Vectorize's free tier is 5M stored dimensions,
 * which is ~3,900 vectors at 1,280 dims -- months of chat, but a second system to
 * populate, keep in sync and pay attention to. SQL LIKE over a small table
 * answers "what did I say about the invoice" well enough, and this project's rule
 * is to prefer the simpler mechanism until a measurement says otherwise.
 *
 * If recall quality turns out to be the limiting factor, this is the function to
 * replace with Vectorize; the call site does not change.
 */
export async function searchTurns(db, { query, limit = 10 }) {
  requireDb(db);
  const q = String(query || "").trim();
  if (q.length < 3) return [];

  const safeLimit = Math.max(1, Math.min(Number(limit) || 10, 50));
  const { results } = await db
    .prepare(
      `SELECT role, content, created_at FROM messages
       WHERE content LIKE ?
       ORDER BY id DESC
       LIMIT ?`
    )
    .bind(`%${q.slice(0, 100)}%`, safeLimit)
    .all();

  return Array.isArray(results) ? results : [];
}

/** Deletes a conversation. Required so "forget this" is actually possible. */
export async function deleteConversation(db, { conversationId }) {
  requireDb(db);
  if (typeof conversationId !== "string" || !conversationId) return 0;
  const { meta } = await db
    .prepare(`DELETE FROM messages WHERE conversation_id = ?`)
    .bind(conversationId)
    .run();
  return meta?.changes ?? 0;
}
