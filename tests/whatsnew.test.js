import test from "node:test";
import { readFile } from "node:fs/promises";
import { assert } from "./helpers.js";
import { WHATS_NEW, markWhatsNewSeen, readSeenWhatsNew, unseenWhatsNew } from "../public/companion/whatsnew.js";

const fakeStorage = () => {
  const kept = new Map();
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
};

test("what's new: every shipped change the owner was promised is on the list, newest first", () => {
  const ids = WHATS_NEW.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique (seen state keys on them)");
  for (const promised of ["backup-secret-key", "learning-pools", "project-builder"]) {
    assert.ok(ids.includes(promised), `${promised} is listed`);
  }
  const dates = WHATS_NEW.map((e) => e.date);
  assert.deepEqual(dates, [...dates].sort().reverse(), "newest first");
  for (const entry of WHATS_NEW) {
    assert.ok(entry.title.length >= 4 && entry.lines.length >= 1 && entry.lines.every((l) => l.length >= 8), `${entry.id} says something real`);
  }
  assert.match(WHATS_NEW.find((e) => e.id === "backup-secret-key").lines.join(" "), /Secret key/);
});

test("what's new: unseen until opened, then seen — and damaged storage reads as unseen", () => {
  const storage = fakeStorage();
  assert.equal(unseenWhatsNew(readSeenWhatsNew(storage)).length, WHATS_NEW.length, "first run: everything is new");
  assert.equal(unseenWhatsNew(null).length, WHATS_NEW.length, "no seen list at all: everything is new");
  markWhatsNewSeen(storage);
  assert.equal(unseenWhatsNew(readSeenWhatsNew(storage)).length, 0, "after opening settings once, nothing is new");
  storage.setItem("companion-whatsnew-seen", "{broken json");
  assert.equal(unseenWhatsNew(readSeenWhatsNew(storage)).length, WHATS_NEW.length, "damaged storage forgets nothing into a crash");
  assert.equal(readSeenWhatsNew(null).length, 0);
});

test("what's new surfaces: the companion shows the list and badges the button; the lab is one tap from the companion", async () => {
  const html = await readFile(new URL("../public/companion.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../public/companion/app.js", import.meta.url), "utf8");
  assert.ok(html.includes('id="whatsNew"'), "the settings dialog has the list");
  assert.match(html, /href="\/lab#backup"/, "the privacy group links straight to the backup section");
  assert.match(app, /from "\.\/whatsnew\.js"/, "the companion loads the list");
  assert.match(app, /unseenWhatsNew\(readSeenWhatsNew\(localStorage\)\)/, "the button is badged from the seen state");
  assert.match(app, /markWhatsNewSeen\(localStorage\)/, "opening settings marks the list seen");

  const labHtml = await readFile(new URL("../public/lab.html", import.meta.url), "utf8");
  const labApp = await readFile(new URL("../public/lab/app.js", import.meta.url), "utf8");
  assert.match(labHtml, /id="backup"/, "the backup section has the anchor the companion links to");
  assert.match(labHtml, /Secret key/, "the heading names the secret key the owner could not find");
  assert.match(labApp, /location\.hash === "#backup"/, "arriving with #backup opens the goal room at the backup section");
});

test("pages connected: the companion's own screen doors to the lab, backup, check and home — and back", async () => {
  const html = await readFile(new URL("../public/companion.html", import.meta.url), "utf8");
  const doors = html.slice(html.indexOf('class="row doors"'), html.indexOf("</nav>"));
  assert.ok(doors.length > 0, "the door row is on the companion's main screen, above the flame");
  for (const href of ['href="/lab"', 'href="/lab#backup"', 'href="/companion/check"', 'href="/"']) {
    assert.ok(doors.includes(href), `the door row links ${href} without opening settings`);
  }
  const labHtml = await readFile(new URL("../public/lab.html", import.meta.url), "utf8");
  assert.match(labHtml, /href="\/companion">← အဖော်ဆီ ပြန်သွားမယ်/, "the lab's top door goes back to the companion");
  // The root JERVIS page was deleted (2026-12-27): the companion is the
  // home screen now, so `/` redirects straight to it — the door row's home
  // link lands on the companion itself.
  const system = await readFile(new URL("../src/routes/system.js", import.meta.url), "utf8");
  assert.match(system, /const HOME_PATH = "\/companion"/, "home is the companion");
  assert.match(system, /homeRedirectHandler/, "the root redirects instead of serving a page");
});
