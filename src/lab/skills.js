import { findSecret } from "../self-check.js";

/**
 * SKILLS — abilities JERVIS writes for itself.
 *
 * A skill is one JavaScript function, `run(input) -> string`, with its own test
 * cases. The Worker writes, stores and hands it out; it NEVER runs one. Skills run
 * on the owner's phone inside a sandboxed frame with no network, no storage and no
 * page (public/skill-sandbox.html), and only after the owner switched them on.
 *
 * Versions are kept: a fix is a new row that points at the one it replaces, so
 * switching an older version back on is the undo button.
 */

export const MAX_CODE = 6_000;
export const MAX_ACTIVE = 12;
const MAX_ROWS = 300;
const NAME = /^[a-z][a-z0-9-]{1,30}$/;

const COLUMNS = "id, name, title, wish, code, tests, passed, active, replaces, tests_changed, created_at";

const ready = new WeakSet();
async function ensureSchema(db) {
  if (ready.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS lab_skills (
         id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, title TEXT NOT NULL,
         wish TEXT NOT NULL, code TEXT NOT NULL, tests TEXT NOT NULL,
         passed INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 0,
         replaces INTEGER, tests_changed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`
    )
    .run();
  ready.add(db);
}

export const SKILL_RULES = [
  "You are JERVIS, writing a new skill for yourself. A skill is one plain JavaScript function.",
  "Answer in EXACTLY this layout, with no markdown fences and nothing else:",
  "",
  "NAME: short-english-name (lowercase letters, digits, hyphens)",
  "TITLE: what it does, in a few everyday Burmese words",
  "CODE:",
  "function run(input) { ... return text; }",
  "TESTS:",
  '[{"input":"...","expect":"..."}]',
  "",
  "RULES",
  "- run() takes ONE string, exactly as a person would say it, and returns ONE short string.",
  "- The returned string is read aloud: one or two sentences of everyday spoken Burmese.",
  "- Input may use Burmese digits (၀-၉) or 0-9 and extra words around the numbers. Handle both.",
  "- When the input makes no sense, return a short Burmese sentence saying what to give it. Never throw.",
  "- No import, export, require, network, storage, DOM or timers: none of them exist there.",
  "- Under 80 lines. Helper functions are fine. Finish every line; no placeholders.",
  "- 3 to 5 tests. `expect` is a piece of text the answer MUST contain, short and certain, such as",
  "  the number itself. Work each one out carefully. One test must be a senseless input.",
  "- Tests must not depend on today's date or on chance.",
].join("\n");

function section(text, from, to) {
  const start = text.search(new RegExp(`^${from}:`, "m"));
  if (start === -1) return "";
  const rest = text.slice(start + from.length + 1);
  const end = to ? rest.search(new RegExp(`^${to}:`, "m")) : -1;
  return (end === -1 ? rest : rest.slice(0, end)).trim();
}

const unfence = (text) => text.replace(/^```\w*[ \t]*\n?/gm, "").trim();

/** Titles reach the companion's prompt, so they are plain words and nothing else. */
const plainTitle = (text) =>
  text.replace(/[^\p{L}\p{M}\p{N} ၊,().-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);

/** @returns {{draft: object} | {problem: string}} */
export function parseDraft(answer) {
  const text = unfence(String(answer || "").replace(/\r/g, ""));
  const name = section(text, "NAME", "TITLE").toLowerCase();
  const title = plainTitle(section(text, "TITLE", "CODE"));
  const code = section(text, "CODE", "TESTS");
  const rawTests = section(text, "TESTS");

  if (!NAME.test(name)) return { problem: "bad NAME" };
  if (!title) return { problem: "missing TITLE" };
  if (!/\brun\b/.test(code)) return { problem: "CODE has no run()" };
  if (code.length > MAX_CODE) return { problem: "CODE is too long" };
  if (findSecret(code)) return { problem: "CODE contains something shaped like a secret" };

  let tests;
  try {
    tests = JSON.parse(rawTests.slice(rawTests.indexOf("["), rawTests.lastIndexOf("]") + 1));
  } catch {
    return { problem: "TESTS is not valid JSON" };
  }
  tests = (Array.isArray(tests) ? tests : [])
    .filter((t) => t && typeof t.input === "string" && typeof t.expect === "string" && t.expect.trim())
    .slice(0, 6)
    .map((t) => ({ input: t.input.slice(0, 300), expect: t.expect.trim().slice(0, 200) }));
  if (tests.length < 2) return { problem: "fewer than two usable tests" };
  return { draft: { name, title, code, tests } };
}

/** `fresh` asks for a new approach, once patching the old one has stopped helping. */
export function fixRequest(skill, failures, fresh = false) {
  const lines = (Array.isArray(failures) ? failures : []).slice(0, 6).map((f) => {
    const cut = (v) => JSON.stringify(String(v ?? "").slice(0, 300));
    // From real use there is no expected answer, only the knowledge that this one is bad.
    if (f?.expect === undefined) {
      return `- input ${cut(f?.input)}, from real use: ${f?.error ? `it failed: ${cut(f.error)}` : `returned ${cut(f?.output)}, which the owner says is WRONG`}. Add a test for it.`;
    }
    return `- input ${cut(f?.input)}: expected to contain ${cut(f?.expect)}, but ${f?.error ? `it failed: ${cut(f.error)}` : `returned ${cut(f?.output)}`}`;
  });
  return [
    `The skill must do this: ${skill.wish}`,
    "",
    "You wrote:",
    `NAME: ${skill.name}`,
    `TITLE: ${skill.title}`,
    "CODE:",
    skill.code,
    "TESTS:",
    JSON.stringify(skill.tests),
    "",
    "Running it gave these failures:",
    ...lines,
    "",
    fresh
      ? "Patching this has not worked. Forget that code and write it again a different, simpler way."
      : "Find the real cause. Usually the code is wrong: fix the code.",
    "Keep every test. Change one only if its expected answer is itself wrong. Return the whole skill",
    "again in the same layout, same NAME.",
  ].join("\n");
}

function toSkill(row) {
  let tests = [];
  try { tests = JSON.parse(row.tests); } catch { /* shown as having none */ }
  return { ...row, tests, passed: Boolean(row.passed), active: Boolean(row.active), tests_changed: Boolean(row.tests_changed) };
}

export async function saveSkill(db, { name, title, wish, code, tests, replaces = null, testsChanged = false }, now = new Date()) {
  await ensureSchema(db);
  const { meta } = await db
    .prepare(
      "INSERT INTO lab_skills (name, title, wish, code, tests, replaces, tests_changed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(name, title, wish, code, JSON.stringify(tests), replaces, testsChanged ? 1 : 0, now.toISOString())
    .run();
  // Old failures fall off the end; anything that ever worked is the owner's to delete.
  await db
    .prepare("DELETE FROM lab_skills WHERE active = 0 AND passed = 0 AND id <= (SELECT MAX(id) FROM lab_skills) - ?")
    .bind(MAX_ROWS)
    .run();
  return getSkill(db, meta.last_row_id);
}

export async function getSkill(db, id) {
  await ensureSchema(db);
  const row = await db.prepare(`SELECT ${COLUMNS} FROM lab_skills WHERE id = ?`).bind(id).first();
  return row ? toSkill(row) : null;
}

export async function listSkills(db) {
  await ensureSchema(db);
  const { results = [] } = await db
    .prepare(`SELECT ${COLUMNS} FROM lab_skills ORDER BY active DESC, id DESC LIMIT 60`)
    .all();
  return results.map(toSkill);
}

export async function activeSkills(db) {
  await ensureSchema(db);
  const { results = [] } = await db
    .prepare(`SELECT ${COLUMNS} FROM lab_skills WHERE active = 1 ORDER BY id LIMIT ?`)
    .bind(MAX_ACTIVE)
    .all();
  return results.map(toSkill);
}

export async function markPassed(db, id, passed) {
  // A version that stops passing cannot stay switched on.
  await db
    .prepare("UPDATE lab_skills SET passed = ?, active = CASE WHEN ? = 1 THEN active ELSE 0 END WHERE id = ?")
    .bind(passed ? 1 : 0, passed ? 1 : 0, id)
    .run();
}

/** @returns {Promise<"ok"|"not_passed"|"too_many">} one version per name is on at a time */
export async function switchSkill(db, skill, on) {
  if (!on) {
    await db.prepare("UPDATE lab_skills SET active = 0 WHERE id = ?").bind(skill.id).run();
    return "ok";
  }
  if (!skill.passed) return "not_passed";
  const others = (await activeSkills(db)).filter((s) => s.name !== skill.name);
  if (others.length >= MAX_ACTIVE) return "too_many";
  await db.prepare("UPDATE lab_skills SET active = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE name = ?").bind(skill.id, skill.name).run();
  return "ok";
}

export async function deleteSkill(db, id) {
  await ensureSchema(db);
  const { meta } = await db.prepare("DELETE FROM lab_skills WHERE id = ?").bind(id).run();
  return meta?.changes || 0;
}
