/**
 * BUILDER ARTIFACTS — where the code JERVIS writes by itself is kept.
 *
 * WHY A SEPARATE TABLE, NOT STUDY NOTES
 * A study note is a short lesson: 1,000 characters, one paragraph, data for the
 * prompt. A code artifact is the opposite: it can be thousands of characters, it
 * has a language and a version history, and it is a DELIVERABLE the owner copies
 * or downloads. It is never replayed into the prompt — that fence is deliberate:
 * generated code entering the system prompt would be a prompt-injection channel
 * with extra steps.
 *
 * VERSIONS ARE THE UNDO BUTTON
 * Improvement never overwrites. `saveArtifact` always inserts a new row with the
 * next version number for the same path, and an improved copy records `replaces`
 * pointing at the version it improved. The owner can therefore always get back
 * to the previous code — the same requirement self-repair.js states for rules.
 *
 * SCHEMA ON FIRST USE
 * `CREATE TABLE IF NOT EXISTS` runs on first save, exactly like style.js and
 * d1-memory.js. The owner never runs a migration from a phone; nothing in this
 * project will ever require that again after the wrangler-on-Android dead end.
 */

/** Code longer than this is refused, not truncated: a cut program is a lie. */
export const MAX_CODE_CHARS = 8_000;

/** Enough history to be useful, small enough that the table stays cheap. */
export const MAX_ARTIFACTS = 200;

export async function ensureBuilderSchema(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS builder_artifacts (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         path TEXT NOT NULL,
         language TEXT NOT NULL,
         task TEXT NOT NULL,
         code TEXT NOT NULL,
         checks TEXT NOT NULL,
         version INTEGER NOT NULL,
         replaces INTEGER,
         created_at TEXT NOT NULL,
         UNIQUE (path, version)
       )`
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_builder_artifacts_path
         ON builder_artifacts (path, version)`
    )
    .run();
}

function requireDb(db) {
  return Boolean(db && typeof db.prepare === "function");
}

/**
 * Saves one artifact as the next version of its path.
 *
 * @returns {{saved: true, id: number, version: number} | {saved: false, reason: string}}
 */
export async function saveArtifact(
  db,
  { path, language, task, code, checks = "{}", replaces = null, now = new Date() } = {}
) {
  if (!requireDb(db)) return { saved: false, reason: "no_database" };
  const p = String(path || "").trim();
  const lang = String(language || "").trim();
  const text = String(code == null ? "" : code);
  if (!p || !lang || !text) return { saved: false, reason: "bad_input" };
  if (text.length > MAX_CODE_CHARS) return { saved: false, reason: "too_large" };

  try {
    await ensureBuilderSchema(db);
    const { results } = await db
      .prepare(`SELECT COALESCE(MAX(version), 0) AS v FROM builder_artifacts WHERE path = ?`)
      .bind(p)
      .all();
    const version = (Array.isArray(results) && results[0] ? Number(results[0].v) || 0 : 0) + 1;

    const { meta } = await db
      .prepare(
        `INSERT OR IGNORE INTO builder_artifacts
           (path, language, task, code, checks, version, replaces, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        p,
        lang,
        String(task || "").slice(0, 500),
        text,
        typeof checks === "string" ? checks : JSON.stringify(checks),
        version,
        replaces == null ? null : Number(replaces),
        now.toISOString()
      )
      .run();
    if (!meta || !meta.changes) return { saved: false, reason: "write_failed" };
    return { saved: true, id: meta.last_row_id ?? version, version };
  } catch {
    return { saved: false, reason: "write_failed" };
  }
}

/** Newest first. Code is included: this is a library, not an index. */
export async function listArtifacts(db, { limit = 20 } = {}) {
  if (!requireDb(db)) return [];
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, MAX_ARTIFACTS));
  try {
    const { results } = await db
      .prepare(
        `SELECT id, path, language, task, code, checks, version, replaces, created_at
           FROM builder_artifacts ORDER BY id DESC LIMIT ?`
      )
      .bind(safeLimit)
      .all();
    return Array.isArray(results) ? results : [];
  } catch {
    return [];
  }
}

/** One artifact by id, or null. */
export async function getArtifact(db, { id } = {}) {
  if (!requireDb(db) || id == null) return null;
  try {
    const { results } = await db
      .prepare(
        `SELECT id, path, language, task, code, checks, version, replaces, created_at
           FROM builder_artifacts WHERE id = ?`
      )
      .bind(Number(id))
      .all();
    return Array.isArray(results) && results.length ? results[0] : null;
  } catch {
    return null;
  }
}

/**
 * The newest version of one path. Used by the improve pass so it always
 * improves the latest code, never a version the owner already replaced.
 */
export async function latestArtifact(db, { path } = {}) {
  if (!requireDb(db) || !path) return null;
  try {
    const { results } = await db
      .prepare(
        `SELECT id, path, language, task, code, checks, version, replaces, created_at
           FROM builder_artifacts WHERE path = ? ORDER BY version DESC LIMIT 1`
      )
      .bind(String(path))
      .all();
    return Array.isArray(results) && results.length ? results[0] : null;
  } catch {
    return null;
  }
}

/** Forgetting must be as easy as building. One version, or the whole path. */
export async function deleteArtifact(db, { id, path } = {}) {
  if (!requireDb(db)) return 0;
  try {
    if (id != null) {
      const { meta } = await db.prepare(`DELETE FROM builder_artifacts WHERE id = ?`).bind(Number(id)).run();
      return meta?.changes ?? 0;
    }
    if (path) {
      const { meta } = await db
        .prepare(`DELETE FROM builder_artifacts WHERE path = ?`)
        .bind(String(path))
        .run();
      return meta?.changes ?? 0;
    }
    const { meta } = await db.prepare(`DELETE FROM builder_artifacts`).run();
    return meta?.changes ?? 0;
  } catch {
    return 0;
  }
}
