/**
 * THE STOREROOM. Everything is kept on the owner's own device, in the browser's
 * database; nothing is uploaded and nothing is rented. What does not fit any more goes
 * into boxes (box.js) on disks the owner has, while the catalogue stays here, so a thing
 * in a box can still be found. The room grows with every disk added.
 */
import { digest, openBox, packBox } from "./box.js";
import { clues, matches, plain, score } from "./find.js";

export const SHELVES = {
  note: "မှတ်စု", study: "သုတေသန", skill: "စွမ်းရည်", code: "ကုဒ်", paper: "စာရွက်စာတမ်း",
  picture: "ပုံ", sound: "အသံ", video: "ဗီဒီယို", other: "အခြား",
};
const SEARCHED = 20_000; // characters of a text that searching looks at
const BOX_BYTES = 2_000_000_000; // under the 4 GB limit of a FAT32 card
const CODE = /\.(?:js|mjs|ts|jsx|tsx|py|java|kt|c|h|cpp|cs|go|rs|rb|php|sh|sql|css|html?|json|xml|ya?ml|toml)$/i;
const PAPER = /\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|epub|csv|txt|md)$/i;

/** Which shelf a file belongs on, by what it is. */
export function shelfFor({ name = "", type = "" }) {
  if (type.startsWith("image/")) return "picture";
  if (type.startsWith("audio/")) return "sound";
  if (type.startsWith("video/")) return "video";
  if (CODE.test(name)) return "code";
  if (PAPER.test(name) || type.startsWith("text/") || type === "application/pdf") return "paper";
  return "other";
}

const done = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const finished = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = tx.onerror = () => reject(tx.error);
  });

let opening = null;
function open() {
  opening ||= new Promise((resolve, reject) => {
    const request = indexedDB.open("jervis-storeroom", 1);
    request.onupgradeneeded = () => {
      const items = request.result.createObjectStore("items", { keyPath: "id", autoIncrement: true });
      items.createIndex("hash", "hash", { unique: true });
      items.createIndex("shelf", "shelf");
      request.result.createObjectStore("data"); // item id -> Blob; absent once it lives in a box
      request.result.createObjectStore("shelves", { keyPath: "name" });
      request.result.createObjectStore("origins"); // JERVIS's own work already brought in
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => (request.result.close(), (opening = null));
      resolve(request.result);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}
async function use(stores, mode = "readonly") {
  const tx = (await open()).transaction(stores, mode);
  return { tx, at: (name) => tx.objectStore(name) };
}

/** Walks the catalogue, newest first. `each` returns false to stop. */
async function walk(each) {
  const { at } = await use("items");
  return new Promise((resolve, reject) => {
    const request = at("items").openCursor(null, "prev");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || each(cursor.value) === false) return resolve();
      cursor.continue();
    };
  });
}

/**
 * Puts one thing in its place. The same thing twice is kept once.
 * @returns {Promise<{id: number, isNew: boolean}>}
 */
export async function put({ title, blob, shelf, text = "", origin = null, at = new Date().toISOString() }) {
  const hash = await digest(blob);
  const { tx, at: store } = await use(["items", "data", "origins"], "readwrite");
  const end = finished(tx);
  let id = await done(store("items").index("hash").getKey(hash));
  const isNew = id === undefined;
  if (isNew) {
    const item = { title: title.slice(0, 200), shelf, mime: blob.type, size: blob.size, hash, at, text: text.slice(0, SEARCHED), here: true, box: null };
    id = await done(store("items").add(item));
    store("data").put(blob, id);
  }
  if (origin) store("origins").put(id, origin);
  await end;
  return { id, isNew };
}

export function putNote(text) {
  const title = text.trim().split("\n")[0].slice(0, 80);
  return put({ title, text, blob: new Blob([text.trim()], { type: "text/plain" }), shelf: "note" });
}

export async function putFile(file) {
  const shelf = shelfFor(file);
  const readable = /^text\/|json$/.test(file.type) || CODE.test(file.name) || /\.(?:txt|md|csv)$/i.test(file.name);
  const text = readable ? await file.slice(0, SEARCHED * 4).text() : "";
  return put({ title: file.name || "ဖိုင်", text, blob: file, shelf });
}

/** JERVIS's own work comes in by itself, once: something taken out again stays out. */
export async function bringIn(works) {
  for (const { origin, title, shelf, text, at } of works) {
    const { at: store } = await use("origins");
    if ((await done(store("origins").getKey(origin))) !== undefined) continue;
    await put({ title, shelf, text, at, origin, blob: new Blob([text], { type: "text/plain" }) });
  }
}

/** @returns {Promise<{items: object[], more: boolean}>} */
export async function list({ shelf = "", query = "", limit = 30 } = {}) {
  const items = [];
  let more = false;
  await walk((item) => {
    if (shelf && item.shelf !== shelf) return true;
    if (query.trim() && !matches(query, plain(`${item.title} ${item.text}`))) return true;
    more = items.length === limit;
    if (!more) items.push(item);
    return !more;
  });
  return { items, more };
}

/** The best few things for a spoken question, with the part that matches. */
export async function recall(question, limit = 3) {
  const wanted = clues(question);
  if (!wanted.length) return [];
  let best = [];
  await walk((item) => {
    const points = score(wanted, item.title, plain(item.text));
    if (!points) return;
    best = [...best, { item, points }].sort((a, b) => b.points - a.points).slice(0, limit);
  });
  return best.map(({ item }) => {
    const found = wanted.map((c) => item.text.toLowerCase().indexOf(c)).filter((i) => i >= 0);
    const from = found.length ? Math.max(0, Math.min(...found) - 150) : 0;
    return { title: item.title, shelf: SHELVES[item.shelf] || item.shelf, text: item.text.slice(from, from + 600), box: item.box && !item.here ? item.box : null };
  });
}

export async function counts() {
  const all = {};
  const sum = { items: 0, bytes: 0, boxed: 0, unboxed: 0 };
  await walk((item) => {
    all[item.shelf] = (all[item.shelf] || 0) + 1;
    sum.items += 1;
    if (item.here) sum.bytes += item.size;
    if (!item.here) sum.boxed += 1;
    if (!item.box) sum.unboxed += 1;
  });
  return { shelves: all, ...sum };
}

export async function shelves() {
  const { at } = await use("shelves");
  return (await done(at("shelves").getAll())).map((s) => s.name);
}
export async function addShelf(name) {
  const { tx, at } = await use("shelves", "readwrite");
  at("shelves").put({ name });
  await finished(tx);
}

export async function read(id) {
  const { at } = await use("data");
  return done(at("data").get(id));
}

async function change(id, edit) {
  const { tx, at } = await use(["items", "data"], "readwrite");
  const end = finished(tx);
  const item = await done(at("items").get(id));
  if (item) edit(item, at);
  await end;
}
export const move = (id, shelf) => change(id, (item, at) => at("items").put({ ...item, shelf }));
export const remove = (id) => change(id, (_, at) => (at("items").delete(id), at("data").delete(id)));

// --- space ------------------------------------------------------------------------

/** What the browser allows, and whether it promised not to clear it when space runs low. */
export async function space() {
  const { usage = 0, quota = 0 } = (await navigator.storage?.estimate?.()) || {};
  return { usage, free: Math.max(0, quota - usage), kept: Boolean(await navigator.storage?.persisted?.()) };
}
export const askToKeep = async () => Boolean(await navigator.storage?.persist?.());

// --- boxes ------------------------------------------------------------------------

/** Packs what is not in any box yet, oldest first. @returns {Promise<{name, file, count, left}|null>} */
export async function pack() {
  const waiting = [];
  await walk((item) => void (item.here && !item.box && waiting.unshift(item)));
  const things = [];
  let bytes = 0;
  for (const { id, here, box, ...item } of waiting) {
    if (things.length && bytes + item.size > BOX_BYTES) break;
    const blob = await read(id);
    if (!blob) continue;
    things.push({ item, blob });
    bytes += item.size;
  }
  if (!things.length) return null;
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const name = `JERVIS-box-${stamp}.jbox`;
  return { name, file: packBox(name, things), count: things.length, left: waiting.length - things.length };
}

/**
 * Opens a box the owner picked and compares it, byte for byte by digest, with what is
 * here. Only this makes a thing "in a box": handing over a download proves nothing.
 */
export async function inspect(file, onProgress = () => {}) {
  const box = await openBox(file);
  const found = { name: box.name, blobs: new Map(), here: [], away: [] };
  for (const [i, { item, blob }] of box.items.entries()) {
    onProgress(i + 1, box.items.length);
    if ((await digest(blob)) !== item.hash) throw Object.assign(new Error("box_damaged"), { code: "box_damaged" });
  }
  // Only now: a box that fails on its last item must not vouch for its first.
  for (const { item, blob } of box.items) {
    found.blobs.set(item.hash, blob);
    const { at } = await use("items");
    const mine = await done(at("items").index("hash").get(item.hash));
    if (mine) await change(mine.id, (now, store) => store("items").put({ ...now, box: box.name }));
    if (mine?.here) found.here.push(mine.id);
    else found.away.push({ item, blob });
  }
  return found;
}

/** Frees this device of things just seen inside a box. The catalogue keeps them. */
export async function letGo(ids) {
  for (const id of ids) {
    await change(id, (item, at) => {
      if (!item.box) return;
      at("items").put({ ...item, here: false });
      at("data").delete(id);
    });
  }
}

/** Puts a box's things back on this device, including ones it has never seen. */
export async function takeBack({ name, away }) {
  for (const { item, blob } of away) {
    const { tx, at } = await use(["items", "data", "shelves"], "readwrite");
    const end = finished(tx);
    const mine = await done(at("items").index("hash").get(item.hash));
    const { title, shelf, mime, size, hash, at: when, text } = item;
    const id = await done(at("items").put({ ...(mine || { title, shelf, mime, size, hash, at: when, text }), here: true, box: name }));
    at("data").put(blob, id);
    if (!mine && !SHELVES[shelf]) at("shelves").put({ name: shelf });
    await end;
  }
}
