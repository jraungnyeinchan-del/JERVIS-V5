/**
 * BACKUP & RESTORE — the owner's own copy of everything JERVIS remembers.
 *
 * The rule (owner, 2026-12-26): taking a backup asks for the lab password
 * (the door every lab route already stands behind), then the owner sets a
 * secret key of their own. The bundle is encrypted WITH THAT KEY ON THE
 * PHONE (public/lab/backup-crypto.js, PBKDF2 + AES-GCM: the key itself is
 * never sent to or stored by this Worker), and only the ciphertext envelope
 * is kept here — the newest three — plus the same envelope downloads as a
 * file. Later, in any browser: sign in, type the secret key, and the
 * ciphertext decrypts on that device and is written back table by table.
 *
 * WHAT IS IN A BUNDLE: every table where JERVIS's memory of the owner lives
 * (facts, style, study notes, chat turns, lessons, skills, apps, wants,
 * projects, reports, libraries kept, pool ledger, agent tasks, reminders).
 * WHAT IS NEVER IN IT: the lab door's salt/verifier and sessions — a
 * downloadable file must not carry the keys to the kingdom, and a restore
 * must never replace the password it was unlocked with. Also not in it:
 * phone-local things (the companion storeroom on the device), which never
 * reach this database.
 *
 * HONEST LIMITS, said in docs/LAB.md too: the secret key cannot be reset by
 * anyone, including this code — lose the key and the envelope is a locked
 * box forever, which is exactly why the owner is also offered the file.
 * Restore REPLACES each table's rows (after full validation of the bundle,
 * before anything is written); it is two-tap confirmed on the page.
 */

const ready = new WeakSet();

/** Copied from each module's own CREATE TABLE (IF NOT EXISTS, so both are safe).
 *  Kept here so a restore onto a fresh database can create what it writes. */
const SCHEMA = {
  owner_facts: `CREATE TABLE IF NOT EXISTS owner_facts (
     id INTEGER PRIMARY KEY AUTOINCREMENT, fact_key TEXT NOT NULL UNIQUE,
     fact_value TEXT NOT NULL, learned_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  style_rules: `CREATE TABLE IF NOT EXISTS style_rules (
     id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, rule TEXT NOT NULL,
     created_at TEXT NOT NULL, UNIQUE (kind, rule))`,
  study_notes: `CREATE TABLE IF NOT EXISTS study_notes (
     id INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT NOT NULL, title TEXT NOT NULL,
     summary TEXT NOT NULL, source TEXT NOT NULL, url TEXT NOT NULL,
     learned_at TEXT NOT NULL, UNIQUE (topic, url, title))`,
  messages: `CREATE TABLE IF NOT EXISTS messages (
     id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL,
     role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL)`,
  reminders: `CREATE TABLE IF NOT EXISTS reminders (
     id INTEGER PRIMARY KEY AUTOINCREMENT, note TEXT NOT NULL, due_at TEXT NOT NULL,
     created_at TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0)`,
  learn_courses: `CREATE TABLE IF NOT EXISTS learn_courses (
     id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, topic TEXT NOT NULL,
     state TEXT NOT NULL, touched_at TEXT NOT NULL, created_at TEXT NOT NULL)`,
  learn_lessons: `CREATE TABLE IF NOT EXISTS learn_lessons (
     id INTEGER PRIMARY KEY AUTOINCREMENT, course INTEGER NOT NULL, title TEXT NOT NULL,
     keywords TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting',
     tries INTEGER NOT NULL DEFAULT 0, busy_until INTEGER NOT NULL DEFAULT 0,
     gist TEXT NOT NULL DEFAULT '', report TEXT NOT NULL DEFAULT '',
     sources TEXT NOT NULL DEFAULT '[]', unsupported TEXT NOT NULL DEFAULT '[]', learned_at TEXT)`,
  learn_shifts: `CREATE TABLE IF NOT EXISTS learn_shifts (
     id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, ended TEXT,
     begun INTEGER NOT NULL DEFAULT 0, lessons INTEGER NOT NULL DEFAULT 0,
     note TEXT NOT NULL DEFAULT '')`,
  learn_own_skills: `CREATE TABLE IF NOT EXISTS learn_own_skills (
     skill INTEGER PRIMARY KEY, at TEXT NOT NULL)`,
  lab_skills: `CREATE TABLE IF NOT EXISTS lab_skills (
     id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, title TEXT NOT NULL,
     wish TEXT NOT NULL, code TEXT NOT NULL, tests TEXT NOT NULL,
     passed INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 0,
     replaces INTEGER, tests_changed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
     libs TEXT NOT NULL DEFAULT '[]')`,
  lab_apps: `CREATE TABLE IF NOT EXISTS lab_apps (
     id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
     wish TEXT NOT NULL, html TEXT NOT NULL, created_at TEXT NOT NULL)`,
  goal_main: `CREATE TABLE IF NOT EXISTS goal_main (
     id INTEGER PRIMARY KEY, text TEXT NOT NULL, at TEXT NOT NULL)`,
  goal_wants: `CREATE TABLE IF NOT EXISTS goal_wants (
     id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'waiting', kind TEXT NOT NULL DEFAULT '',
     note TEXT NOT NULL DEFAULT '', uses TEXT NOT NULL DEFAULT '[]',
     app TEXT NOT NULL DEFAULT '', alone INTEGER NOT NULL DEFAULT 0,
     tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0,
     busy_until INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`,
  lab_projects: `CREATE TABLE IF NOT EXISTS lab_projects (
     id INTEGER PRIMARY KEY AUTOINCREMENT, want_id INTEGER NOT NULL DEFAULT 0,
     text TEXT NOT NULL, title TEXT NOT NULL, plan TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'awaiting', approved INTEGER NOT NULL DEFAULT 0,
     note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  lab_reports: `CREATE TABLE IF NOT EXISTS lab_reports (
     id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT NOT NULL, keywords TEXT NOT NULL,
     report TEXT NOT NULL, sources TEXT NOT NULL, notes TEXT NOT NULL, created_at TEXT NOT NULL)`,
  open_libs: `CREATE TABLE IF NOT EXISTS open_libs (
     id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, version TEXT NOT NULL,
     licence TEXT NOT NULL, url TEXT NOT NULL UNIQUE, hash TEXT NOT NULL,
     readme TEXT NOT NULL, code TEXT NOT NULL, at TEXT NOT NULL,
     bad INTEGER NOT NULL DEFAULT 0)`,
  ai_pool_usage: `CREATE TABLE IF NOT EXISTS ai_pool_usage (
     day TEXT NOT NULL, provider TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0,
     tokens INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, provider))`,
  agent_tasks: `CREATE TABLE IF NOT EXISTS agent_tasks (
     id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
     goal TEXT NOT NULL DEFAULT '', current_step INTEGER NOT NULL DEFAULT 0,
     requires_approval INTEGER NOT NULL DEFAULT 0, approval_status TEXT NOT NULL DEFAULT 'not_required',
     pending_action TEXT, failure TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
     started_at TEXT, completed_at TEXT, cancelled_at TEXT)`,
  agent_task_events: `CREATE TABLE IF NOT EXISTS agent_task_events (
     id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, seq INTEGER NOT NULL,
     event TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`,
  builder_artifacts: `CREATE TABLE IF NOT EXISTS builder_artifacts (
     id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, language TEXT NOT NULL,
     task TEXT NOT NULL, code TEXT NOT NULL, checks TEXT NOT NULL, version INTEGER NOT NULL,
     replaces INTEGER, created_at TEXT NOT NULL, UNIQUE (path, version))`,
};

/** Every table a bundle may carry, in restore order (parents before children is
 *  not needed — there are no foreign keys — but a steady order reads better). */
export const BACKUP_TABLES = Object.keys(SCHEMA);
export const BACKUP_VERSION = 1;
const KEEP_BACKUPS = 3;
const MAX_ROWS = 200_000;
const MAX_ENVELOPE_CHARS = 16_000_000;

async function ensure(db) {
  if (ready.has(db)) return;
  for (const sql of Object.values(SCHEMA)) await db.prepare(sql).run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS lab_backups (
         id INTEGER PRIMARY KEY AUTOINCREMENT, envelope TEXT NOT NULL, created_at TEXT NOT NULL)`
    )
    .run();
  ready.add(db);
}

/** The whole memory as one bundle. A table that does not exist yet reads empty. */
export async function collectBackup(db, now = new Date()) {
  await ensure(db);
  const tables = {};
  const counts = {};
  for (const table of BACKUP_TABLES) {
    try {
      const { results = [] } = await db.prepare(`SELECT * FROM ${table}`).all();
      tables[table] = results;
      counts[table] = results.length;
    } catch {
      tables[table] = [];
      counts[table] = 0;
    }
  }
  return { version: BACKUP_VERSION, createdAt: now.toISOString(), tables, counts };
}

/** Shape-check an encrypted envelope before it is stored or used. Ciphertext
 *  only — the server cannot tell a good key from a bad one, and does not try. */
export function checkEnvelope(envelope) {
  if (!envelope || typeof envelope !== "object") return "not an object";
  if (envelope.v !== 1) return "unsupported backup version";
  if (envelope.kdf !== "PBKDF2-SHA256") return "unknown key derivation";
  for (const field of ["salt", "iv", "data"]) {
    if (typeof envelope[field] !== "string" || !envelope[field] || envelope[field].length > MAX_ENVELOPE_CHARS) {
      return `the ${field} is missing or too large`;
    }
  }
  return "";
}

/** Keeps the newest few envelopes; older ones are dropped, never toyed with. */
export async function saveStoredBackup(db, envelope, now = new Date()) {
  await ensure(db);
  const problem = checkEnvelope(envelope);
  if (problem) return { problem };
  const at = now.toISOString();
  const { meta } = await db
    .prepare("INSERT INTO lab_backups (envelope, created_at) VALUES (?, ?)")
    .bind(JSON.stringify(envelope), at)
    .run();
  await db
    .prepare("DELETE FROM lab_backups WHERE id NOT IN (SELECT id FROM lab_backups ORDER BY id DESC LIMIT ?)")
    .bind(KEEP_BACKUPS)
    .run();
  return { backup: { id: meta.last_row_id, createdAt: at } };
}

/** The newest envelope on the server, or null. Ciphertext: safe to hand out
 *  behind the door, useless without the owner's secret key. */
export async function latestStoredBackup(db) {
  await ensure(db);
  const row = await db.prepare("SELECT envelope, created_at FROM lab_backups ORDER BY id DESC LIMIT 1").first();
  if (!row) return null;
  try {
    return { envelope: JSON.parse(row.envelope), createdAt: row.created_at };
  } catch {
    return null;
  }
}

/** Just the date of the newest stored backup, for the page to show. */
export async function latestBackupMeta(db) {
  await ensure(db);
  const row = await db.prepare("SELECT id, created_at FROM lab_backups ORDER BY id DESC LIMIT 1").first();
  return row ? { id: row.id, createdAt: row.created_at } : null;
}

const COLUMN = /^[a-z_][a-z0-9_]*$/;

/** Validates a whole bundle before a single row is touched.
 *  @returns {string} "" when sound, else why not */
function checkBundle(bundle) {
  if (!bundle || typeof bundle !== "object") return "the backup is not readable";
  if (bundle.version !== BACKUP_VERSION) return "this backup was made by a different version";
  if (!bundle.tables || typeof bundle.tables !== "object") return "the backup has no tables";
  let total = 0;
  for (const [table, rows] of Object.entries(bundle.tables)) {
    if (!BACKUP_TABLES.includes(table)) return `unknown table ${table}`;
    if (!Array.isArray(rows)) return `${table} is not a list`;
    total += rows.length;
    if (total > MAX_ROWS) return "the backup is too large";
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) return `${table} has a row that is not a record`;
      for (const [key, value] of Object.entries(row)) {
        if (!COLUMN.test(key)) return `${table} has a bad column name`;
        if (value !== null && typeof value !== "string" && typeof value !== "number") {
          return `${table} has a value that is not text or a number`;
        }
      }
    }
  }
  return "";
}

/**
 * Replaces the rows of every table the bundle carries. Tables absent from the
 * bundle are left untouched. All validation happens first; writes then run
 * table by table (D1 batches each table's statements atomically).
 * @returns {{counts} | {problem}}
 */
export async function restoreBackup(db, bundle) {
  const problem = checkBundle(bundle);
  if (problem) return { problem };
  await ensure(db);
  const counts = {};
  for (const table of BACKUP_TABLES) {
    if (!(table in bundle.tables)) continue;
    const rows = bundle.tables[table];
    const statements = [db.prepare(`DELETE FROM ${table}`)];
    for (const row of rows) {
      const columns = Object.keys(row);
      if (!columns.length) continue;
      statements.push(
        db
          .prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
          .bind(...columns.map((c) => row[c]))
      );
    }
    for (let i = 0; i < statements.length; i += 200) {
      await db.batch(statements.slice(i, i + 200));
    }
    counts[table] = rows.length;
  }
  return { counts };
}
