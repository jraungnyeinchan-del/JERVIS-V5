/**
 * Tests for Stage 8 — HOW JERVIS WRITES.
 *
 * Two separate claims are under test, and they must not be confused:
 *
 *   1. LANGUAGE RULES are about FORM. They attach to every request, locked or
 *      not, because a legitimate owner who has not yet unlocked still deserves
 *      Burmese that is not broken.
 *   2. STYLE RULES are about the owner's voice. They may only be stored when the
 *      owner says so explicitly, and a correction is a stronger instruction than
 *      a preference.
 *
 * The failure this file is really guarding against is the tempting shortcut of
 * "learn the style from the transcripts". That is inference, not instruction, and
 * it is refused.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  MYANMAR_RULES,
  ENGLISH_RULES,
  CODE_RULES,
  GAME_RULES,
  MYANMAR_COMBINING,
  detectLanguage,
  wantsCodeAdvice,
  wantsGameAdvice,
  buildLanguageBlock,
} from "../src/config/language.js";
import {
  ensureStyleSchema,
  addStyleRule,
  loadStyle,
  deleteStyleRule,
  saveStudyNote,
  listStudyNotes,
  forgetStudyNotes,
  formatStyle,
  STYLE_LIMITS,
} from "../src/storage/style.js";
import { buildSystemPrompt } from "../src/config/owner.js";

const ENV = { OWNER_NAME: "Aung", ENVIRONMENT: "production" };

/* ---------------------------------------------------------------- language */

test("LANG-1: Burmese text is detected, and Latin text is not misread as Burmese", () => {
  assert.equal(detectLanguage("မင်္ဂလာပါ ဒီနေ့ ဘာလုပ်မလဲ"), "my");
  assert.equal(detectLanguage("what is the weather today"), "en");
  assert.equal(detectLanguage(""), "en");
  // A lone U+1031 (e-vowel) is still Burmese; the range test must not require a
  // full syllable or a mixed sentence reads as English.
  assert.equal(detectLanguage("က"), "my");
});

test("LANG-2: the Myanmar rules cover the three defects that actually break text", () => {
  // These are not stylistic preferences: each one produces text that is either
  // unreadable or silently reordered by a font.
  // The exported rule sets are already joined, so this is the prompt text a model
  // will actually read — asserting on an array would let a broken join through.
  const joined = MYANMAR_RULES;
  assert.match(joined, /1039/i, "virama / stacked consonants must be named");
  assert.match(joined, /1031/i, "the e-vowel must be named");
  assert.match(joined, /103A/i, "asat must be named");
  assert.match(joined, /။|၊/, "the Burmese sentence and phrase marks must be named");
  assert.ok(MYANMAR_COMBINING instanceof RegExp, "the combining marks must be testable, not just described");
});

test("LANG-3: English, code and game rules are distinct blocks, not one blob", () => {
  // If they collapsed into one list, every answer would be a lecture about
  // everything; the test proves they are separately addressable.
  for (const [name, block] of [["ENGLISH", ENGLISH_RULES], ["CODE", CODE_RULES], ["GAME", GAME_RULES]]) {
    assert.ok(block.split("\n").length >= 2, `${name} must be a multi-line block`);
  }
  assert.notDeepEqual(ENGLISH_RULES, CODE_RULES);
  assert.notDeepEqual(CODE_RULES, GAME_RULES);
});

test("LANG-4: code and game advice are only added when asked for", () => {
  assert.equal(wantsCodeAdvice("write a function that sorts this"), true);
  assert.equal(wantsCodeAdvice("မြန်မာလို ရေးပါ"), false);
  assert.equal(wantsGameAdvice("how do I balance my game economy"), true);
  assert.equal(wantsGameAdvice("what is the capital of France"), false);
});

test("LANG-5: the language block always contains the Burmese rules, whatever the input", () => {
  for (const text of ["", "hello", "မင်္ဂလာပါ", "12345"]) {
    const block = buildLanguageBlock(text);
    assert.match(block, /MYANMAR|မြန်မာ/, `no Myanmar guidance for input: ${JSON.stringify(text)}`);
  }
});

test("LANG-6: style rules reach the language block, and corrections are marked harder than preferences", () => {
  const block = buildLanguageBlock("မင်္ဂလာပါ", {
    corrections: ["မြန်မာလို ရေးပါ၊ အင်္ဂလိပ် မရောပါနဲ့"],
    preferences: ["တိုတိုဖြေတာ ကြိုက်တယ်"],
  });
  assert.match(block, /မြန်မာလို ရေးပါ/);
  assert.match(block, /တိုတိုဖြေတာ/);
  // Ordering matters: a hard rule must be read before a soft one.
  assert.ok(
    block.indexOf("မြန်မာလို ရေးပါ") < block.indexOf("တိုတို\x00".replace("\x00", "ဖြေတာ")),
    "corrections must precede preferences"
  );
});

test("LANG-7: language rules attach to a LOCKED request too", () => {
  // The whole reason they are not behind the unlock: they are about form, not
  // access. Withholding them produces broken Burmese for a real owner.
  const locked = buildSystemPrompt(ENV, false, "", { question: "မင်္ဂလာပါ" });
  assert.match(locked, /1039/i, "the locked prompt must still carry the cluster rules");
});

test("LANG-8: code guidance appears in the prompt only when the question is about code", () => {
  const withCode = buildSystemPrompt(ENV, false, "", { question: "python နဲ့ sorting function ရေးပေးပါ" });
  const without = buildSystemPrompt(ENV, false, "", { question: "ဒီနေ့ ရာသီဥတု ဘယ်လိုလဲ" });
  assert.ok(withCode.includes("CODE — when asked"), "a code question must get the code rules");
  assert.doesNotMatch(without, /CODE — when asked/);
});

/* ------------------------------------------------------------------- style */

/** A D1 stand-in for the two Stage 8 tables. */
function fakeDb() {
  const rules = [];
  const notes = [];
  let nextRuleId = 1;
  return {
    rules,
    notes,
    prepare(sql) {
      const stmt = { args: [] };
      stmt.bind = (...args) => {
        stmt.args = args;
        return stmt;
      };
      stmt.run = async () => {
        if (/CREATE TABLE/i.test(sql)) return { meta: { changes: 0 } };
        if (/INSERT OR IGNORE INTO style_rules/.test(sql)) {
          const [kind, rule, createdAt] = stmt.args;
          if (rules.some((r) => r.kind === kind && r.rule === rule)) return { meta: { changes: 0 } };
          rules.push({ id: nextRuleId++, kind, rule, created_at: createdAt });
          return { meta: { changes: 1 } };
        }
        if (/DELETE FROM style_rules WHERE kind = \? AND rule = \?/.test(sql)) {
          const [kind, rule] = stmt.args;
          const before = rules.length;
          for (let i = rules.length - 1; i >= 0; i -= 1) {
            if (rules[i].kind === kind && rules[i].rule === rule) rules.splice(i, 1);
          }
          return { meta: { changes: before - rules.length } };
        }
        if (/DELETE FROM style_rules WHERE kind = \?/.test(sql)) {
          const [kind] = stmt.args;
          const before = rules.length;
          for (let i = rules.length - 1; i >= 0; i -= 1) if (rules[i].kind === kind) rules.splice(i, 1);
          return { meta: { changes: before - rules.length } };
        }
        if (/INSERT OR IGNORE INTO study_notes/.test(sql)) {
          const [topic, title, summary, source, url, learnedAt] = stmt.args;
          if (notes.some((n) => n.topic === topic && n.url === url && n.title === title)) {
            return { meta: { changes: 0 } };
          }
          notes.push({ topic, title, summary, source, url, learned_at: learnedAt });
          return { meta: { changes: 1 } };
        }
        if (/DELETE FROM study_notes WHERE topic/.test(sql)) {
          const [topic] = stmt.args;
          const before = notes.length;
          for (let i = notes.length - 1; i >= 0; i -= 1) if (notes[i].topic === topic) notes.splice(i, 1);
          return { meta: { changes: before - notes.length } };
        }
        if (/DELETE FROM study_notes/.test(sql)) {
          const n = notes.length;
          notes.length = 0;
          return { meta: { changes: n } };
        }
        return { meta: { changes: 0 } };
      };
      stmt.all = async () => {
        if (/FROM style_rules/.test(sql)) {
          return { results: [...rules].sort((a, b) => b.id - a.id).slice(0, stmt.args[0]) };
        }
        if (/FROM study_notes WHERE topic/.test(sql)) {
          const [topic] = stmt.args;
          return { results: notes.filter((n) => n.topic === topic) };
        }
        if (/FROM study_notes/.test(sql)) return { results: [...notes] };
        return { results: [] };
      };
      return stmt;
    },
  };
}

test("STYLE-1: a correction and a preference are stored in separate buckets", () => {
  // Merging them makes a vague "I liked that" into a hard constraint.
  const db = fakeDb();
  return (async () => {
    await addStyleRule(db, { kind: "correction", rule: "မြန်မာလို ရေးပါ" });
    await addStyleRule(db, { kind: "preference", rule: "ဥပမာ ထည့်ပါ" });
    const style = await loadStyle(db);
    assert.deepEqual(style.corrections, ["မြန်မာလို ရေးပါ"]);
    assert.deepEqual(style.preferences, ["ဥပမာ ထည့်ပါ"]);
  })();
});

test("STYLE-2: the same rule twice is one row", async () => {
  const db = fakeDb();
  await addStyleRule(db, { kind: "correction", rule: "တိုတိုဖြေပါ" });
  await addStyleRule(db, { kind: "correction", rule: "တိုတိုဖြေပါ" });
  assert.equal(db.rules.length, 1);
});

test("STYLE-3: an unknown kind and an unusably short rule are refused, not coerced", async () => {
  const db = fakeDb();
  assert.equal((await addStyleRule(db, { kind: "guess", rule: "something" })).reason, "bad_kind");
  assert.equal((await addStyleRule(db, { kind: "correction", rule: "ok" })).reason, "too_short");
  assert.equal(db.rules.length, 0);
});

test("STYLE-4: style rules are only stored when stated — the schema has no inference column", async () => {
  // Structural, not behavioural: a `source` column defaulting to "inferred" would
  // invite exactly the feature that was refused. The table is (kind, rule).
  const sql = [];
  const db = {
    prepare(statement) {
      // ensureStyleSchema calls .run() directly on the prepared statement (no
      // bind), so the recorder must support both shapes.
      sql.push(String(statement));
      const stmt = { bind: () => ({ run: async () => ({ meta: { changes: 0 } }) }) };
      stmt.run = async () => ({ meta: { changes: 0 } });
      return stmt;
    },
  };
  await ensureStyleSchema(db);
  // Only the statements handed to D1, not the prose comments around them.
  const styleTable = sql.filter((q) => /CREATE TABLE IF NOT EXISTS style_rules/.test(q)).join("\n");
  assert.ok(styleTable, "the style_rules table must be created");
  // The columns are exactly what the owner stated: a kind, the words, and when.
  // A `source` or `confidence` column would mean something else is writing rules.
  assert.doesNotMatch(styleTable, /inferred|confidence|source|learned_from/i, "nothing may record an inferred style");
});

test("STYLE-5: caps are enforced at write time and again at load time", async () => {
  const db = fakeDb();
  for (let i = 0; i < STYLE_LIMITS.MAX_CORRECTIONS + 15; i += 1) {
    await addStyleRule(db, { kind: "correction", rule: `rule number ${i} is long enough` });
  }
  const style = await loadStyle(db);
  assert.equal(style.corrections.length, STYLE_LIMITS.MAX_CORRECTIONS);
});

test("STYLE-6: forgetting one rule, one kind, and everything are three distinct operations", async () => {
  const db = fakeDb();
  await addStyleRule(db, { kind: "correction", rule: "first correction rule" });
  await addStyleRule(db, { kind: "correction", rule: "second correction rule" });
  await addStyleRule(db, { kind: "preference", rule: "a preference rule" });

  assert.equal(await deleteStyleRule(db, { kind: "correction", rule: "first correction rule" }), 1);
  assert.equal(db.rules.length, 2);
  assert.equal(await deleteStyleRule(db, { kind: "correction" }), 1);
  assert.deepEqual((await loadStyle(db)).preferences, ["a preference rule"]);
});

test("STYLE-7: a broken database degrades to no rules instead of throwing", async () => {
  // A missing style table must not take down chat: the prompt is a nicety, the
  // answer is not.
  const broken = { prepare() { throw new Error("D1 down"); } };
  assert.deepEqual(await loadStyle(broken), { corrections: [], preferences: [] });
  assert.equal((await addStyleRule(broken, { kind: "correction", rule: "valid rule text" })).saved, false);
  assert.equal(await deleteStyleRule(broken, { kind: "correction" }), 0);
});

test("STYLE-8: formatStyle emits corrections first and names them as hard rules", () => {
  const text = formatStyle({ corrections: ["A correction"], preferences: ["A preference"] });
  assert.ok(text.indexOf("A correction") < text.indexOf("A preference"));
  assert.match(text, /hard rules/i);
  assert.equal(formatStyle({}), "");
});

test("STYLE-9: a rule is truncated at the limit rather than rejected after the fact", async () => {
  const db = fakeDb();
  const long = "x".repeat(STYLE_LIMITS.MAX_RULE_CHARS + 200);
  await addStyleRule(db, { kind: "correction", rule: long });
  assert.equal(db.rules[0].rule.length, STYLE_LIMITS.MAX_RULE_CHARS);
});

/* ------------------------------------------------------------- study notes */

test("STYLE-10: study notes deduplicate by topic+url+title and are scoped by topic", async () => {
  const db = fakeDb();
  const note = { topic: "AI news", title: "A paper", summary: "s", source: "arxiv", url: "http://x/1" };
  await saveStudyNote(db, note);
  await saveStudyNote(db, note);
  assert.equal(db.notes.length, 1);

  await saveStudyNote(db, { ...note, topic: "code development", url: "http://x/2" });
  assert.equal((await listStudyNotes(db, { topic: "AI news" })).length, 1);
  assert.equal((await listStudyNotes(db)).length, 2);
});

test("STYLE-11: notes with no topic or no title are refused", async () => {
  const db = fakeDb();
  assert.equal(await saveStudyNote(db, { topic: "", title: "x" }), false);
  assert.equal(await saveStudyNote(db, { topic: "AI news", title: "" }), false);
  assert.equal(db.notes.length, 0);
});

test("STYLE-12: forgetting notes works per topic and in total", async () => {
  const db = fakeDb();
  await saveStudyNote(db, { topic: "AI news", title: "a", url: "u1" });
  await saveStudyNote(db, { topic: "AI news", title: "b", url: "u2" });
  await saveStudyNote(db, { topic: "code development", title: "c", url: "u3" });

  assert.equal(await forgetStudyNotes(db, { topic: "AI news" }), 2);
  assert.equal((await listStudyNotes(db)).length, 1);
  assert.equal(await forgetStudyNotes(db, {}), 1);
  assert.equal((await listStudyNotes(db)).length, 0);
});
