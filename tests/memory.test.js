import test from "node:test";
import assert from "node:assert/strict";

import {
  ensureSchema,
  saveTurn,
  loadRecent,
  searchTurns,
  deleteConversation,
} from "../src/storage/d1-memory.js";

/**
 * A stand-in for the D1 binding, matching the prepare/bind/run/all shape.
 * It records what SQL was issued so the tests can assert on the queries as well
 * as the results -- a query that silently returns everything is a bug a
 * result-only test would miss.
 */
function fakeDb({ throwOnPrepare = false } = {}) {
  const rows = [];
  const statements = [];
  return {
    rows,
    statements,
    prepare(sql) {
      if (throwOnPrepare) throw new Error("D1 unavailable");
      statements.push(sql.replace(/\s+/g, " ").trim());
      const stmt = { args: [] };
      stmt.bind = (...args) => {
        stmt.args = args;
        return stmt;
      };
      stmt.run = async () => {
        if (/INSERT INTO messages/.test(sql)) {
          rows.push({
            id: rows.length + 1,
            conversation_id: stmt.args[0],
            role: stmt.args[1],
            content: stmt.args[2],
            created_at: stmt.args[3],
          });
          return { meta: { changes: 1 } };
        }
        if (/DELETE FROM messages/.test(sql)) {
          const before = rows.length;
          for (let i = rows.length - 1; i >= 0; i -= 1) {
            if (rows[i].conversation_id === stmt.args[0]) rows.splice(i, 1);
          }
          return { meta: { changes: before - rows.length } };
        }
        return { meta: { changes: 0 } };
      };
      stmt.all = async () => {
        if (/LIKE/.test(sql)) {
          const needle = String(stmt.args[0]).replace(/%/g, "");
          return { results: rows.filter((r) => r.content.includes(needle)).slice(-stmt.args[1]) };
        }
        return {
          results: rows.filter((r) => r.conversation_id === stmt.args[0]).slice(-stmt.args[1]),
        };
      };
      return stmt;
    },
  };
}

test("MEM-3: schema creation is idempotent and indexed", async () => {
  const db = fakeDb();
  await ensureSchema(db);
  assert.ok(db.statements.some((s) => /CREATE TABLE IF NOT EXISTS messages/.test(s)));
  // Without the index, "last 20 turns of this conversation" scans the table on
  // every request, and D1 bills row reads.
  assert.ok(db.statements.some((s) => /CREATE INDEX IF NOT EXISTS/.test(s)));
});

test("MEM-4: turns are stored and returned oldest-first", async () => {
  const db = fakeDb();
  await ensureSchema(db);
  await saveTurn(db, { conversationId: "c1", role: "user", content: "first" });
  await saveTurn(db, { conversationId: "c1", role: "assistant", content: "second" });
  await saveTurn(db, { conversationId: "c2", role: "user", content: "other conversation" });

  const recent = await loadRecent(db, { conversationId: "c1", limit: 10 });
  assert.deepEqual(
    recent.map((r) => r.content),
    ["first", "second"],
    "ordering matters: a prompt needs the conversation in the order it happened"
  );
  assert.equal(
    recent.some((r) => r.content === "other conversation"),
    false,
    "conversations must not bleed into each other"
  );
});

test("MEM-5: a failing database never breaks the answer", async () => {
  // The rule from usage accounting, applied to memory: persisting a copy must
  // never cost the owner the reply they are waiting for.
  assert.equal(await saveTurn(null, { conversationId: "x", role: "user", content: "hi" }), false);
  assert.equal(await saveTurn(fakeDb({ throwOnPrepare: true }), { conversationId: "x", role: "user", content: "hi" }), false);
  assert.equal(await saveTurn(fakeDb(), { conversationId: "", role: "user", content: "hi" }), false);
  assert.equal(await saveTurn(fakeDb(), { conversationId: "x", role: "system", content: "hi" }), false);
  assert.equal(await saveTurn(fakeDb(), { conversationId: "x", role: "user", content: "" }), false);
});

test("MEM-6: stored content is truncated, so one huge message cannot fill the database", async () => {
  // D1's free tier is 5 GB. A single pasted log file must not become a permanent
  // 8 MB row that is then re-sent on every subsequent turn.
  const db = fakeDb();
  await ensureSchema(db);
  await saveTurn(db, { conversationId: "c1", role: "user", content: "x".repeat(50_000) });
  assert.ok(db.rows[0].content.length <= 8_000, `stored ${db.rows[0].content.length} chars`);
});

test("MEM-7: search is bounded and refuses a one-character query", async () => {
  // LIKE over a small table beats standing up Vectorize, but an unbounded query
  // string is a bill and an unindexed scan. Two-character minimum, result cap.
  const db = fakeDb();
  await ensureSchema(db);
  await saveTurn(db, { conversationId: "c1", role: "user", content: "invoice for November" });
  await saveTurn(db, { conversationId: "c1", role: "user", content: "invoice for December" });

  assert.deepEqual(await searchTurns(db, { query: "i" }), [], "a 1-char query is refused");
  const hits = await searchTurns(db, { query: "invoice", limit: 1 });
  assert.equal(hits.length, 1, "the limit must be honoured");
});

test("MEM-8: forgetting works — a delete really deletes", async () => {
  // "Forget this conversation" must be a real deletion, not an archive flag.
  // The owner asked for their data to be gone; keeping a copy would be a lie.
  const db = fakeDb();
  await ensureSchema(db);
  await saveTurn(db, { conversationId: "c1", role: "user", content: "secret" });
  await saveTurn(db, { conversationId: "c2", role: "user", content: "keep me" });

  const removed = await deleteConversation(db, { conversationId: "c1" });
  assert.equal(removed, 1);
  assert.equal(db.rows.some((r) => r.conversation_id === "c1"), false);
  assert.equal(db.rows.some((r) => r.conversation_id === "c2"), true, "other conversations survive");
});

test("MEM-9: the D1 binding ships with a real database id — never a placeholder, never silently off", async () => {
  // A placeholder database_id in wrangler.jsonc looks harmless and fails at
  // deploy time, when the owner is on a phone with no way to read the error.
  // The binding used to ship commented out for exactly that reason. Since
  // 2026-11-25 the owner created the database from the Cloudflare dashboard
  // and the binding is ENABLED, so the same protection now enforces the other
  // side: the block must be live and the id must be a real UUID. A placeholder
  // or a dead commented block fails HERE first, before a deploy ever sees it.
  const { readFile } = await import("node:fs/promises");
  const config = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");

  // Only uncommented lines count as shipped config; the staging template may
  // stay commented with its placeholder until a staging database exists.
  const live = config
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n");

  assert.match(live, /^\s*"d1_databases":\s*\[/m, "the prod D1 block must be live");
  const id = live.match(/"database_id":\s*"([^"]+)"/);
  assert.ok(id, "a database_id must be set");
  assert.match(
    id[1],
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    "the id must be a real UUID, not a placeholder"
  );

  // The trap that cost the owner an evening must stay documented in place:
  // `npx wrangler d1 create` cannot run on Android (workerd refuses to load),
  // so the database is created from the dashboard instead.
  assert.match(config, /wrangler d1 create/, "the wrangler path and its failure must stay documented");
  assert.match(config, /dashboard/i, "and the dashboard path that works must be named");

  // The AI binding, by contrast, must be live: it is what makes the keyless
  // provider work at all.
  assert.match(config, /^\s*"ai":\s*\{/m);
});

test("MEM-10: the free-resources page exists and marks what is actually enabled", async () => {
  // The owner asked for everything free. This page is the answer, and it must
  // stay honest: a feature listed as enabled that is not is worse than absent.
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(new URL("../docs/FREE-RESOURCES.md", import.meta.url), "utf8");

  assert.match(doc, /Workers AI/);
  assert.match(doc, /D1/);
  assert.match(doc, /Tavily/);
  assert.match(doc, /ဖွင့်ရန် ၁ ခြေလှမ်းသာ/, "the D1 step must be spelled out");
  assert.match(doc, /မထည့်ဘူး/, "and what was deliberately skipped must be listed");
  assert.match(doc, /Vectorize/, "with the reason, not just the omission");
});

test("MEM-11: the secrets guide names all three secrets exactly as the workflow reads them", async () => {
  // A guide that misspells a secret name costs the owner an hour on a phone and
  // produces a failure message that does not mention the typo. So the names in
  // the doc are checked against the names in the workflow, not against a copy.
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(new URL("../docs/SECRETS-3-STEPS.md", import.meta.url), "utf8");
  const workflow = await readFile(
    new URL("../.github/workflows/deploy.yml", import.meta.url),
    "utf8"
  );

  const used = new Set([...workflow.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]));
  assert.ok(used.size >= 3, "the workflow should reference at least three secrets");

  for (const name of used) {
    assert.ok(doc.includes(`\`${name}\``), `the guide must document ${name}`);
  }

  // And it must not ask the owner to paste a secret into chat.
  assert.match(doc, /မပို့ပါနှင့်/, "the guide must tell the owner not to send secrets in chat");
  assert.match(doc, /staging/);
});

test("MEM-12: the token recipe works with only a shell — no node, no npm", async () => {
  // The first version of the guide told the owner to run `node -e`, on a phone
  // running Termux where node is not installed. It printed "The program node is
  // not installed" and stopped the whole setup. A bootstrap instruction that
  // needs a runtime the device does not have is not an instruction.
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(new URL("../docs/SECRETS-3-STEPS.md", import.meta.url), "utf8");

  // The node one-liner may stay as an alternative, but must not be the only path.
  assert.match(doc, /tr -dc 'A-Za-z0-9'/, "a shell-only recipe must be present");

  // And the doc must not imply node is already there.
  const nodeBlockIsPrimary = /^### .*နည်း ၁[\s\S]*?node -e/m.test(doc.split("## ④")[0] ?? doc);
  assert.equal(nodeBlockIsPrimary, false, "the node recipe must not be the primary path");
});

test("MEM-13: the token recipe prints its own length, so the owner never counts characters", async () => {
  // The owner counted 45 characters instead of 43 and asked whether the key was
  // wrong. Counting a 43-character string by eye on a phone is not a reasonable
  // thing to ask, and the extra characters came from the copy step, not the key.
  // So the recipe now prints the length itself and wraps the key in delimiters.
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(new URL("../docs/SECRETS-3-STEPS.md", import.meta.url), "utf8");

  assert.match(doc, /LENGTH:\$\{#t\}/, "the command must report the length itself");
  assert.match(doc, /START:\$t:END/, "the key must be delimited so the copy boundaries are visible");
  assert.match(doc, /မရေတွက်ရဘဲ|မရေတွက်ဘဲ/, "and the guide must say counting is unnecessary");
});

test("MEM-14: the guide says the GitHub app has no Settings screen", async () => {
  // The owner searched for Secrets and could not find them. The repository is
  // private and the phone app has no repository Settings at all, so the search
  // could never have succeeded. Naming the dead end is the fix, plus a direct
  // URL that skips navigation entirely.
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(new URL("../docs/SECRETS-3-STEPS.md", import.meta.url), "utf8");

  assert.match(
    doc,
    /github\.com\/jraungnyeinchan-del\/JERVIS-V5\/settings\/secrets\/actions/,
    "a direct URL must be given"
  );
  assert.match(doc, /app တွင် \*\*Settings လုံးဝ မရှိပါ\*\*/, "the app dead end must be named");
  assert.match(doc, /Desktop site/, "the mobile-layout workaround must be present");
});

test("MEM-15: the Termux deploy script never writes a credential into the repo", async () => {
  // The whole point of this script is that the owner never has to find a
  // Settings screen again. If it stored the token inside the checkout, a later
  // `git add -A` would publish it -- the exact failure the project must not
  // have. Credentials go to $HOME, with a restrictive mode, or nowhere.
  const { readFile } = await import("node:fs/promises");
  const script = await readFile(new URL("../install/deploy.sh", import.meta.url), "utf8");

  assert.match(script, /CRED="\$HOME\/\.jervis-cf"/, "credentials must live outside the repo");
  assert.equal(/CRED=.*JERVIS-V5/.test(script), false, "never inside the checkout");
  assert.match(script, /chmod 600/, "and must not be world-readable");

  // Refuses rather than deploying with an empty token.
  assert.match(script, /Token မထည့်ပါ/);

  // A bare `wrangler deploy` targets production with only a warning.
  for (const line of script.split("\n")) {
    if (/npx.*wrangler deploy/.test(line)) {
      assert.match(line, /--env/, `a deploy line must name its environment: ${line.trim()}`);
    }
  }
});

test("MEM-16: START-HERE leads with what not to do, and the repo is private", async () => {
  // Three instructions in a row sent the owner into failures: `git clone` on a
  // private repo (asks for a password they do not have), `pkg install nodejs-lts`
  // (an aborted 160 MB download), and an Actions button that does not exist.
  // The cheapest fix is a page whose first section is the list of dead ends,
  // followed by the one path that needs no tooling at all.
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(new URL("../docs/START-HERE.md", import.meta.url), "utf8");

  const stop = doc.indexOf("🛑");
  const go = doc.indexOf("လမ်းတစ်ခုတည်း");
  assert.ok(stop > 0, "there must be a stop-list section");
  assert.ok(go > stop, "the go-path must come after the stop-list");

  for (const dead of ["git clone", "pkg install nodejs-lts", "Run workflow"]) {
    assert.ok(doc.slice(stop, go).includes(dead), `${dead} must be named as a dead end`);
  }

  // The settings that break a deploy must be exact, not paraphrased.
  assert.match(doc, /npx wrangler deploy --env staging/);
  assert.match(doc, /arena\/16acde89-jervis-v5/);
  assert.match(doc, /private/, "the owner must be told the repo is private before cloning it");
});

test("MEM-17: the click-by-click guide matches wrangler.jsonc, not a guess", async () => {
  // The dashboard project name must match the name in wrangler.jsonc or the
  // deploy fails with a message that does not mention naming. The doc must
  // quote the real names, so they are read out of the config here.
  const { readFile } = await import("node:fs/promises");
  const raw = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));

  const doc = await readFile(new URL("../docs/CLOUDFLARE-CLICKS.md", import.meta.url), "utf8");

  assert.ok(doc.includes(config.env.staging.name), "staging name must match the config exactly");
  assert.match(doc, /npx wrangler deploy --env staging/);

  // Picking the Pages tab produces a project that cannot run this Worker, and
  // the mistake is invisible until the build fails.
  assert.match(doc, /`Pages` tab ကို မရွေးပါနှင့်|Pages မဟုတ်/);

  // The default deploy command reaches production; the doc must say so.
  assert.match(doc, /production.*ထိ|prod.*ထိ/);

  // And the secret must be typed Secret, not Text, or it is readable later.
  assert.match(doc, /\*\*Secret\*\*/);
});

test("MEM-18: the guide warns that a build can succeed on a branch without the app", async () => {
  // HISTORY: this test first asserted that main was a 13-file shell and the
  // branch was 61 files, because that made the warning in the doc true. Then
  // PR #2 merged and main IS the branch, so the assertion failed on main -- the
  // tests, not the code, were wrong. Rewriting a test to make it pass is not
  // allowed; rewriting it because the fact it encoded was deliberately changed
  // is, and the fact is recorded here so the next reader knows which happened.
  //
  // What survives is the part that is an invariant regardless of branch layout:
  // the guide must name the failure mode (green build, wrong branch, no chat
  // route) and the way out of it. That stays true after any merge.
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(new URL("../docs/CLOUDFLARE-CLICKS.md", import.meta.url), "utf8");

  assert.match(doc, /arena\/16acde89-jervis-v5/, "the correct branch must be written out");
  assert.match(doc, /Retry build/, "and the recovery step must be named");
  // The specific trap: a successful build is not evidence of a working app.
  assert.match(doc, /Build အောင်ပေမယ့်|green build/i);
  assert.match(doc, /main/, "the wrong branch must be named, since that is what was deployed");
});

test("MEM-19: the rollback guide exists and never recommends a force push", async () => {
  // The owner chose to merge, and asked for it to be easy to undo. Cloudflare
  // keeps every version, so the fastest rollback is the dashboard, not git --
  // but only if the owner knows it is there. The one thing the guide must never
  // suggest is `git reset --hard` + force push, which removes the ability to
  // roll back at all.
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(new URL("../docs/ROLLBACK.md", import.meta.url), "utf8");

  assert.match(doc, /Rollback|Deploy version/, "dashboard rollback must come first");
  assert.match(doc, /git revert/, "the safe git path must be named");

  // Force-push may only appear as a prohibition.
  for (const line of doc.split("\n")) {
    if (/force push|--force/.test(line)) {
      assert.match(line, /မလုပ်ပါနှင့်|never|❌/, `force push must only appear as a warning: ${line.trim()}`);
    }
  }
  assert.equal(/git reset --hard\s*\n?\s*git push/.test(doc), false);

  // And the exact symptom of the most likely failure must be diagnosable.
  assert.match(doc, /503/, "a 503 must be explained as the missing token");
});
