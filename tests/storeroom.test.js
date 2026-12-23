import test from "node:test";
import { readFile } from "node:fs/promises";
import { assert, callWorker } from "./helpers.js";
import { digest, openBox, packBox } from "../public/lab/box.js";
import { clues, matches, plain, score } from "../public/lab/find.js";
import { shelfFor } from "../public/lab/store.js";
import { size } from "../public/lab/storeroom.js";
import { resetCompanionRateLimits } from "../src/routes/companion.js";

const thing = async (title, content, type = "text/plain") => {
  const blob = new Blob([content], { type });
  return { item: { title, shelf: "note", mime: type, size: blob.size, hash: await digest(blob), text: plain(title) }, blob };
};

test("box: everything comes back exactly, whatever it was", async () => {
  const bytes = new Uint8Array(9_000_000).map((_, i) => i % 251); // over one digest chunk
  const things = [await thing("မှတ်စု ၁", "မင်္ဂလာပါ\n\n{}"), await thing("empty", ""), await thing("ပုံ", bytes, "image/png")];
  const { name, items } = await openBox(packBox("one", things));
  assert.equal(name, "one");
  for (const [i, { item, blob }] of items.entries()) {
    assert.equal(item.title, things[i].item.title);
    assert.equal(blob.type, things[i].item.mime);
    assert.equal(await digest(blob), things[i].item.hash);
  }
});

test("box: a damaged or cut-short copy is never taken for a good one", async () => {
  const box = packBox("one", [await thing("a", "hello"), await thing("b", "world")]);
  await assert.rejects(openBox(new Blob(["just a photo"])), { code: "not_a_box" });
  await assert.rejects(openBox(box.slice(0, box.size - 1)), { code: "box_damaged" });
  await assert.rejects(openBox(new Blob([box, "x"])), { code: "box_damaged" });
  await assert.rejects(openBox(box.slice(0, 40)), { code: "box_damaged" });
  const raw = new Uint8Array(await box.arrayBuffer());
  raw[raw.length - 1] ^= 1; // one flipped bit in the last item
  const { items } = await openBox(new Blob([raw]));
  assert.notEqual(await digest(items[1].blob), items[1].item.hash);
});

test("shelves: files go where they belong", () => {
  for (const [name, type, shelf] of [
    ["a.jpg", "image/jpeg", "picture"], ["song.mp3", "audio/mpeg", "sound"], ["v.mp4", "video/mp4", "video"],
    ["app.js", "text/javascript", "code"], ["x.py", "", "code"], ["cv.pdf", "application/pdf", "paper"],
    ["စာ.txt", "text/plain", "paper"], ["thing.bin", "application/octet-stream", "other"], ["", "", "other"],
  ]) assert.equal(shelfFor({ name, type }), shelf, name);
});

test("find: typed words must all be there; spoken questions go by what is asked for", () => {
  assert.ok(matches("ကား ၁၂၃", plain("ငါ့ကားနံပါတ် 123")));
  assert.ok(!matches("ကား ၄၅၆", plain("ငါ့ကားနံပါတ် 123")));
  const wanted = clues("သိုလှောင်ခန်းထဲမှာ ကားနံပါတ် ရှာပေး");
  const car = score(wanted, "ကားနံပါတ်", plain("ကားနံပါတ် 1A-2345"));
  assert.ok(car > score(wanted, "ဈေးဝယ်စာရင်း", plain("ကြက်ဥ ဆန် ဆီ")));
  assert.equal(score(wanted, "ဈေးဝယ်စာရင်း", plain("ကြက်ဥ ဆန် ဆီ")), 0);
  assert.deepEqual(clues("သိုလှောင်ခန်းထဲမှာ ရှာပေး"), []);
  assert.deepEqual(clues("find my wifi password in the storeroom"), ["wifi", "password"]);
  assert.equal(size(1_500_000_000), "1.5 GB");
});

test("companion: it answers from what the phone found, and is told when it is locked or empty", async () => {
  const ask = async (stored) => {
    resetCompanionRateLimits();
    let system;
    const AI = {
      async run(_, input) {
        system = input.messages[0].content;
        return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n').body;
      },
    };
    const { res } = await callWorker("/api/companion", {
      method: "POST", env: { AI }, body: { messages: [{ role: "user", content: "သိုလှောင်ခန်းမှာ ရှာပေး" }], stored },
    });
    assert.equal(res.status, 200);
    return system;
  };
  const found = await ask([{ title: "ကား", shelf: "မှတ်စု", text: "1A-2345\n".repeat(500), box: null }, ...Array(9).fill({ title: "more" })]);
  assert.match(found, /1\. ကား, shelf မှတ်စု: 1A-2345/);
  assert.doesNotMatch(found, /\n4\. more/);
  assert.ok(found.length < 9_000, "a huge entry is cut");
  assert.match(await ask([{ title: "ကား", box: "b.jbox" }]), /in the box file b\.jbox/);
  assert.match(await ask([]), /nothing matched/);
  assert.match(await ask("locked"), /locked/);
  assert.doesNotMatch(await ask(undefined), /storeroom (?:was searched|is locked)/);
});

test("page: every id the storeroom uses exists", async () => {
  const file = (p) => readFile(new URL(`../public/${p}`, import.meta.url), "utf8");
  const page = await file("lab.html");
  for (const [, id] of (await file("lab/storeroom.js")).matchAll(/\$\("(\w+)"\)/g)) assert.ok(page.includes(`id="${id}"`), id);
});
