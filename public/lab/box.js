/**
 * A BOX: many stored things in one ordinary file, to keep on any disk the owner has.
 *
 *   JERVIS-BOX 1\n
 *   <bytes of the list>\n
 *   <the list, JSON> <item 1> <item 2> ...
 *
 * Built from Blob parts and read back as slices, so a 2 GB box never has to fit in the
 * phone's memory. Nothing in it is encrypted.
 */
const MAGIC = "JERVIS-BOX 1\n";
const CHUNK = 8 * 1024 * 1024;

const problem = (code) => Object.assign(new Error(code), { code });

/** SHA-256 of the 8 MB pieces, then of those digests: the same answer at any size, in little memory. */
export async function digest(blob) {
  const parts = [];
  for (let at = 0; at === 0 || at < blob.size; at += CHUNK) {
    parts.push(new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.slice(at, at + CHUNK).arrayBuffer())));
  }
  const all = new Uint8Array(await crypto.subtle.digest("SHA-256", await new Blob(parts).arrayBuffer()));
  return [...all].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** @param {Array<{item: object, blob: Blob}>} things */
export function packBox(name, things) {
  const items = things.map(({ item, blob }) => ({ ...item, bytes: blob.size }));
  const list = new Blob([JSON.stringify({ name, items })]);
  return new Blob([MAGIC, `${list.size}\n`, list, ...things.map((t) => t.blob)], { type: "application/octet-stream" });
}

/** @returns {Promise<{name: string, items: Array<{item: object, blob: Blob}>}>} */
export async function openBox(file) {
  const head = await file.slice(0, MAGIC.length + 16).text();
  const size = head.startsWith(MAGIC) && /^(\d{1,12})\n/.exec(head.slice(MAGIC.length));
  if (!size) throw problem("not_a_box");
  const from = MAGIC.length + size[0].length;
  let at = from + Number(size[1]);
  let list;
  try {
    list = JSON.parse(await file.slice(from, at).text());
  } catch {
    throw problem("box_damaged");
  }
  if (!Array.isArray(list?.items)) throw problem("box_damaged");
  const items = list.items.map(({ bytes, ...item }) => {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || typeof item.hash !== "string") throw problem("box_damaged");
    const blob = file.slice(at, (at += bytes), item.mime || "");
    return { item, blob };
  });
  if (at !== file.size) throw problem("box_damaged"); // a copy that stopped half way
  return { name: String(list.name).slice(0, 80), items };
}
