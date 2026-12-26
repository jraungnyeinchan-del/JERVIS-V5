import test from "node:test";
import { readFile } from "node:fs/promises";
import { assert, callWorker } from "./helpers.js";
import { memoryD1 } from "../scripts/memory-d1.mjs";
import { resetCompanionRateLimits } from "../src/routes/companion.js";
import { ensureFactsSchema, rememberFact, listFacts } from "../src/storage/owner-facts.js";
import { BACKUP_TABLES, collectBackup, latestStoredBackup, restoreBackup, saveStoredBackup } from "../src/lab/backup.js";
import { decryptBackup, encryptBackup } from "../public/lab/backup-crypto.js";

const SECRET = "my own secret key 123";

test("backup crypto: sealed with the owner's key, opened only with it", async () => {
  const envelope = await encryptBackup(SECRET, JSON.stringify({ hello: "မှတ်ဉာဏ်" }));
  assert.deepEqual([envelope.v, envelope.kdf, envelope.app], [1, "PBKDF2-SHA256", "jervis-backup"]);
  assert.ok(!JSON.stringify(envelope).includes("မှတ်ဉာဏ်"), "the plaintext is not in the envelope");
  assert.equal(JSON.parse(await decryptBackup(SECRET, envelope)).hello, "မှတ်ဉာဏ်");
  await assert.rejects(decryptBackup("wrong secret key 999", envelope), "a wrong key cannot open it");
  const tampered = { ...envelope, data: envelope.data.slice(0, -4) + "AAAA" };
  await assert.rejects(decryptBackup(SECRET, tampered), "a tampered envelope cannot open either");
});

test("backup: a bundle carries the memory and never the door", async () => {
  const db = memoryD1();
  await collectBackup(db); // creates every table, empty
  await rememberFact(db, { key: "city", value: "Yangon" });
  await db
    .prepare("INSERT INTO learn_courses (kind, topic, state, touched_at, created_at) VALUES ('topic', 'programming', 'active', '2026-12-26', '2026-12-26')")
    .run();
  await db.prepare("INSERT INTO goal_main (id, text, at) VALUES (1, 'Help well', '2026-12-26')").run();
  const bundle = await collectBackup(db);
  assert.equal(bundle.version, 1);
  assert.equal(bundle.counts.owner_facts, 1);
  assert.equal(bundle.counts.learn_courses, 1);
  assert.equal(bundle.counts.goal_main, 1);
  for (const secretTable of ["lab_main", "lab_sessions", "lab_tries", "lab_backups"]) {
    assert.ok(!(secretTable in bundle.tables), `${secretTable} is never in a backup`);
  }
  assert.deepEqual(Object.keys(bundle.tables).sort(), [...BACKUP_TABLES].sort());
});

test("backup: restore into a fresh database brings every row back, by table", async () => {
  const from = memoryD1();
  await collectBackup(from);
  await rememberFact(from, { key: "name", value: "Aung" });
  await rememberFact(from, { key: "city", value: "Yangon" });
  await from
    .prepare("INSERT INTO learn_courses (kind, topic, state, touched_at, created_at) VALUES ('topic', 'programming', 'active', '2026-12-26', '2026-12-26')")
    .run();
  const bundle = await collectBackup(from);

  const to = memoryD1();
  const { counts, problem } = await restoreBackup(to, bundle);
  assert.equal(problem, undefined);
  assert.deepEqual([counts.owner_facts, counts.learn_courses], [2, 1]);
  assert.deepEqual((await listFacts(to)).map((f) => [f.fact_key, f.fact_value]), [["name", "Aung"], ["city", "Yangon"]]);

  // A second restore with fewer rows replaces, it does not merge.
  bundle.tables.owner_facts = bundle.tables.owner_facts.slice(0, 1);
  await restoreBackup(to, bundle);
  assert.equal((await listFacts(to)).length, 1);
});

test("backup: a junk bundle changes nothing, and tables it omits are left alone", async () => {
  const db = memoryD1();
  await collectBackup(db);
  await rememberFact(db, { key: "keep", value: "me" });
  const before = (await listFacts(db)).length;

  assert.match((await restoreBackup(db, { version: 1, tables: { lab_main: [{ id: 1 }] } })).problem, /unknown table/);
  assert.match((await restoreBackup(db, { version: 99, tables: {} })).problem, /different version/);
  assert.match(
    (await restoreBackup(db, { version: 1, tables: { owner_facts: [{ "x; DROP TABLE owner_facts": "v" }] } })).problem,
    /bad column/
  );
  assert.match(
    (await restoreBackup(db, { version: 1, tables: { owner_facts: [{ fact_key: ["not", "text"] }] } })).problem,
    /not text or a number/
  );
  assert.equal((await listFacts(db)).length, before, "nothing was written");

  const { counts } = await restoreBackup(db, { version: 1, tables: { goal_wants: [] } });
  assert.deepEqual(counts, { goal_wants: 0 });
  assert.equal((await listFacts(db)).length, before, "a table the bundle omits keeps its rows");
});

test("backup routes: behind the door — collect, seal-store, latest, import, meta", async () => {
  resetCompanionRateLimits();
  const db = memoryD1();
  const env = { DB: db };
  const call = async (method, path, body, token = "") => {
    const { res, text } = await callWorker(`/api/lab${path}`, { method, body, env, headers: token ? { "x-lab-session": token } : {} });
    return { status: res.status, ...JSON.parse(text) };
  };
  for (const path of ["/backup", "/backup/store", "/backup/latest", "/backup/import"]) {
    assert.equal((await call("POST", path, {})).code, "signed_out", `${path} is shut without the door`);
  }

  const token = (await call("POST", "/main", { salt: "0".repeat(32), key: "a".repeat(64) })).token;
  await ensureFactsSchema(db);
  await rememberFact(db, { key: "city", value: "Yangon" });

  const { bundle } = await call("POST", "/backup", {}, token);
  assert.equal(bundle.tables.owner_facts[0].fact_value, "Yangon");

  const envelope = await encryptBackup(SECRET, JSON.stringify(bundle));
  const stored = await call("POST", "/backup/store", { envelope }, token);
  assert.ok(stored.backup.id, "the sealed envelope is stored");
  assert.equal((await saveStoredBackup(db, { v: 2 })).problem.includes("version"), true, "a bad envelope is refused");

  const latest = await call("POST", "/backup/latest", {}, token);
  assert.deepEqual(latest.envelope, envelope, "the ciphertext comes back exactly as sealed");
  assert.equal((await latestStoredBackup(db)).envelope.data, envelope.data);

  const goals = await call("GET", "/goal", undefined, token);
  assert.equal(goals.backup.createdAt.slice(0, 10), new Date().toISOString().slice(0, 10), "the page can show the last backup");

  // Wipe the fact, then restore from the opened envelope: it comes back.
  await call("POST", "/backup/import", { bundle: { version: 1, tables: { owner_facts: [] } } }, token);
  assert.equal((await listFacts(db)).length, 0);
  const opened = JSON.parse(await decryptBackup(SECRET, latest.envelope));
  const imported = await call("POST", "/backup/import", { bundle: opened }, token);
  assert.equal(imported.counts.owner_facts, 1);
  assert.equal((await listFacts(db))[0].fact_value, "Yangon");
});

test("backup page: the lab offers backup and restore by secret key", async () => {
  const html = await readFile(new URL("../public/lab.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../public/lab/app.js", import.meta.url), "utf8");
  for (const id of ["backupKey", "backupKey2", "backupGo", "restoreKey", "restoreGo", "restoreFile", "backupMeta"]) {
    assert.ok(html.includes(`id="${id}"`), `#${id} is on the page`);
  }
  assert.match(app, /encryptBackup\(secret, JSON\.stringify\(bundle\)\)/, "the bundle is sealed on the device with the typed key");
  assert.match(app, /decryptBackup\(secret, envelope\)/, "the envelope is opened on the device with the typed key");
  assert.match(app, /\/backup\/import/, "only the opened bundle goes back to be written");
});

test("backup page: secret keys take Burmese typing, and pages never serve stale from the phone's cache", async () => {
  const html = await readFile(new URL("../public/lab.html", import.meta.url), "utf8");
  const css = await readFile(new URL("../public/lab/lab.css", import.meta.url), "utf8");
  const app = await readFile(new URL("../public/lab/app.js", import.meta.url), "utf8");
  // Password inputs keep the Burmese IME out on the owner's Android keyboard,
  // so the fields are text masked by CSS dots, with a show tick like the door's.
  for (const id of ["backupKey", "backupKey2", "restoreKey"]) {
    assert.match(html, new RegExp(`id="${id}" type="text" class="masked"`), `#${id} is a masked text field, so Burmese IME works`);
  }
  assert.ok(!/id="(backupKey|backupKey2|restoreKey)" type="password"/.test(html), "no secret-key field is a password input");
  assert.ok(html.includes('id="showKeys"') && html.includes('id="showRestoreKey"'), "each field has its show tick");
  assert.match(css, /\.masked \{ -webkit-text-security: disc; \}/, "the dots come from CSS, not the input type");
  assert.match(app, /\$\("showKeys"\)\.onchange/, "the tick drops the dots");

  const headers = await readFile(new URL("../public/_headers", import.meta.url), "utf8");
  assert.equal((headers.match(/Cache-Control: no-cache/g) || []).length >= 3, true, "pages revalidate on every open (etag 304 when unchanged)");
  assert.match(headers, /Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'/, "the companion CSP survives the cache rule");
  assert.match(headers, /Cross-Origin-Embedder-Policy: require-corp/, "the COOP/COEP rules survive too");
});
