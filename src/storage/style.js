/**
 * STYLE MEMORY — the part that makes JERVIS improve on its own.
 *
 * WHAT "IMPROVE" CAN HONESTLY MEAN HERE
 * The model's weights do not change. Nothing in a Worker can fine-tune Llama. So
 * "self-improving" cannot mean "gets smarter"; anyone claiming otherwise about a
 * deployment like this is selling something.
 *
 * What CAN improve, and does, is the CONTEXT the model is given:
 *
 *   - corrections  the owner's own edits, replayed as instructions
 *   - preferences  answers the owner marked good, as short style notes
 *   - curated notes  what the scheduled study produced, which the owner kept
 *
 * That is a real improvement in output for one person's use, it is inspectable,
 * and it is deletable. It is also honest: the win is in the prompt, not in a
 * magic model.
 *
 * WHAT IS DELIBERATELY NOT STORED
 * No raw conversation was used to derive these. A rule is only stored when the
 * owner states it explicitly ("say it like this", "don't do that again", a thumbs
 * up on an answer with a reason). Inferring style from transcripts would produce
 * rules nobody asked for and nobody can audit -- which is how an assistant starts
 * sounding like a different person than the one who owns it.
 */

const MAX_CORRECTIONS = 40;
const MAX_PREFERENCES = 20;
const MAX_RULE_CHARS = 240;
const MAX_NOTE_CHARS = 1_000;

export async function ensureStyleSchema(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS style_rules (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         kind TEXT NOT NULL,
         rule TEXT NOT NULL,
         created_at TEXT NOT NULL,
         UNIQUE (kind, rule)
       )`
    )
    .run();
  // Study notes are a separate table because they are long, they are the output
  // of a scheduled job rather than a thing the owner said, and they are read by
  // topic rather than replayed on every request.
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS study_notes (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         topic TEXT NOT NULL,
         title TEXT NOT NULL,
         summary TEXT NOT NULL,
         source TEXT NOT NULL,
         url TEXT NOT NULL,
         learned_at TEXT NOT NULL,
         UNIQUE (topic, url, title)
       )`
    )
    .run();
}

function normalizeRule(rule) {
  return String(rule == null ? "" : rule)
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, MAX_RULE_CHARS);
}

/**
 * Records one correction or preference.
 *
 * `UNIQUE (kind, rule)` means the same correction saved twice is one row: the
 * failure mode otherwise is a prompt that repeats the same instruction forty
 * times and crowds out everything else.
 */
export async function addStyleRule(db, { kind, rule, now = new Date() } = {}) {
  if (!db || typeof db.prepare !== "function") return { saved: false, reason: "no_database" };
  if (kind !== "correction" && kind !== "preference") {
    return { saved: false, reason: "bad_kind" };
  }
  const text = normalizeRule(rule);
  if (text.length < 3) return { saved: false, reason: "too_short" };

  try {
    await db
      .prepare(`INSERT OR IGNORE INTO style_rules (kind, rule, created_at) VALUES (?, ?, ?)`)
      .bind(kind, text, now.toISOString())
      .run();
    return { saved: true };
  } catch {
    return { saved: false, reason: "write_failed" };
  }
}

/**
 * Loads the rules for the prompt.
 *
 * Capped per kind at load time as well as at write time: a database that predates
 * a cap must not be able to flood the prompt.
 */
export async function loadStyle(db) {
  if (!db || typeof db.prepare !== "function") return { corrections: [], preferences: [] };
  try {
    const { results } = await db
      .prepare(
        `SELECT kind, rule FROM style_rules
         ORDER BY id DESC LIMIT ?`
      )
      .bind(MAX_CORRECTIONS + MAX_PREFERENCES)
      .all();
    const rows = Array.isArray(results) ? results : [];
    return {
      corrections: rows.filter((r) => r.kind === "correction").slice(0, MAX_CORRECTIONS).map((r) => r.rule),
      preferences: rows.filter((r) => r.kind === "preference").slice(0, MAX_PREFERENCES).map((r) => r.rule),
    };
  } catch {
    return { corrections: [], preferences: [] };
  }
}

/** Forgetting a rule must be as easy as adding one. */
export async function deleteStyleRule(db, { kind, rule } = {}) {
  if (!db || typeof db.prepare !== "function") return 0;
  try {
    if (rule === undefined) {
      const { meta } = await db.prepare(`DELETE FROM style_rules WHERE kind = ?`).bind(String(kind)).run();
      return meta?.changes ?? 0;
    }
    const { meta } = await db
      .prepare(`DELETE FROM style_rules WHERE kind = ? AND rule = ?`)
      .bind(String(kind), normalizeRule(rule))
      .run();
    return meta?.changes ?? 0;
  } catch {
    return 0;
  }
}

/* ------------------------------- study notes ------------------------------ */

export async function saveStudyNote(db, { topic, title, summary, source, url, learnedAt } = {}) {
  if (!db || typeof db.prepare !== "function") return false;
  const t = String(topic || "").slice(0, 60);
  const ti = String(title || "").slice(0, 300);
  if (!t || !ti) return false;
  try {
    await db
      .prepare(
        `INSERT OR IGNORE INTO study_notes (topic, title, summary, source, url, learned_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(
        t,
        ti,
        String(summary || "").slice(0, MAX_NOTE_CHARS),
        String(source || "").slice(0, 100),
        String(url || "").slice(0, 500),
        (learnedAt || new Date().toISOString()).toString()
      )
      .run();
    return true;
  } catch {
    return false;
  }
}

export async function listStudyNotes(db, { topic, limit = 20 } = {}) {
  if (!db || typeof db.prepare !== "function") return [];
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
  try {
    const statement = topic
      ? db.prepare(`SELECT * FROM study_notes WHERE topic = ? ORDER BY learned_at DESC LIMIT ?`).bind(String(topic), safeLimit)
      : db.prepare(`SELECT * FROM study_notes ORDER BY learned_at DESC LIMIT ?`).bind(safeLimit);
    const { results } = await statement.all();
    return Array.isArray(results) ? results : [];
  } catch {
    return [];
  }
}

export async function forgetStudyNotes(db, { topic } = {}) {
  if (!db || typeof db.prepare !== "function") return 0;
  try {
    const { meta } = topic
      ? await db.prepare(`DELETE FROM study_notes WHERE topic = ?`).bind(String(topic)).run()
      : await db.prepare(`DELETE FROM study_notes`).run();
    return meta?.changes ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Formats style rules for the prompt.
 *
 * Corrections and preferences are separated because they are instructions of
 * different strength: a correction is "you got this wrong", a preference is "I
 * liked this". Merging them makes the model treat a vague like as a hard rule.
 */
export function formatStyle(style = {}) {
  const blocks = [];
  if (style.corrections?.length) {
    blocks.push(
      [
        "CORRECTIONS the owner has made before. These are hard rules; apply them without being asked:",
        ...style.corrections.map((c) => `- ${c}`),
      ].join("\n")
    );
  }
  if (style.preferences?.length) {
    blocks.push(
      [
        "PREFERENCES the owner has expressed. Softer than corrections; follow them when they do not",
        "conflict with a correction:",
        ...style.preferences.map((p) => `- ${p}`),
      ].join("\n")
    );
  }
  return blocks.join("\n\n");
}

export const STYLE_LIMITS = Object.freeze({
  MAX_CORRECTIONS,
  MAX_PREFERENCES,
  MAX_RULE_CHARS,
  MAX_NOTE_CHARS,
});
