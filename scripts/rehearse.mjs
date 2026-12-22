/**
 * REHEARSAL — the whole companion on one machine, with a stand-in for the AI.
 *
 *   npm run rehearse        then open http://localhost:8788/companion
 *
 * Workers AI does not exist outside Cloudflare, so the replies here are SCRIPTED
 * and say nothing about how well the real model speaks. Everything else is the
 * real thing: the Worker's own routes, the page, its headers, and a database
 * (in memory). For the real AI, open /companion/check on the deployed site.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { extname, normalize } from "node:path";
import { Readable } from "node:stream";
import { handleRequest } from "../src/index.js";
import { LISTEN_MODEL } from "../src/companion/listen.js";

const PUBLIC = new URL("../public/", import.meta.url);
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

function memoryD1() {
  const db = new DatabaseSync(":memory:");
  const statement = (sql, args = []) => ({
    bind: (...next) => statement(sql, next),
    run: async () => {
      const r = db.prepare(sql).run(...args);
      return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
  });
  return { prepare: (sql) => statement(sql), batch: (list) => Promise.all(list.map((s) => s.run())) };
}

function scriptedReply(messages) {
  const system = messages[0]?.content || "";
  const said = messages.at(-1)?.content || "";
  if (/RESULT: the reminder/.test(system)) return "အေး၊ မှတ်ထားလိုက်ပြီ။ အချိန်ကျရင် ငါ ပြောမယ်နော်။";
  if (/gave no clear time/.test(system)) return "ရတယ်၊ ဘယ်အချိန်လောက် သတိပေးရမလဲ။";
  if (/THEY HAVE BEEN QUIET/.test(system)) return "ဒါနဲ့ ဒီနေ့ ဘာစားပြီးပြီလဲ။";
  if (/[A-Za-z]{3}/.test(said) && !/[\u1000-\u109f]/.test(said)) return "I hear you. This is a rehearsal reply, so the real AI is not answering yet.";
  return `“${said.slice(0, 60)}” လို့ ပြောတာ ကြားတယ်။ ဒါက စမ်းသပ်ဖို့ ရေးထားတဲ့ အဖြေပါ။ AI အစစ် မဟုတ်သေးဘူး။`;
}

const AI = {
  async run(model, input) {
    if (model === LISTEN_MODEL) return { text: "ဒီနေ့ ရာသီဥတု သာယာတယ်။" };
    const words = scriptedReply(input.messages).match(/.{1,6}/gsu);
    if (!input.stream) return { choices: [{ message: { content: words.join("") } }] };
    return Readable.toWeb(
      Readable.from(
        (async function* () {
          for (const w of words) {
            await new Promise((r) => setTimeout(r, 40));
            yield Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`);
          }
          yield Buffer.from("data: [DONE]\n\n");
        })()
      )
    );
  },
};
const env = { AI, DB: memoryD1(), ENVIRONMENT: "local", AI_RATE_LIMIT: "300" };

const headerLines = (await readFile(new URL("_headers", PUBLIC), "utf8")).split("\n").slice(1).filter(Boolean);
const pageHeaders = headerLines.map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()]);

async function asset(path) {
  const clean = normalize(decodeURIComponent(path)).replace(/^\/+/, "");
  if (!clean || clean.startsWith("..") || clean.startsWith("_")) return null;
  for (const name of extname(clean) ? [clean] : [`${clean}.html`]) {
    const body = await readFile(new URL(name, PUBLIC)).catch(() => null);
    if (body) return { body, type: TYPES[extname(name)] || "application/octet-stream" };
  }
  return null;
}

const port = Number(process.env.PORT) || 8788;
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const file = req.method === "GET" && (await asset(url.pathname));
    if (file) {
      res.writeHead(200, { "content-type": file.type, "cache-control": "no-cache", ...Object.fromEntries(pageHeaders) });
      return res.end(file.body);
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(url, {
      method: req.method,
      headers: Object.entries(req.headers).filter(([k]) => !k.startsWith(":")),
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const answer = await handleRequest(request, env, { waitUntil() {} }, {});
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    if (answer.body) Readable.fromWeb(answer.body).on("error", () => res.end()).pipe(res);
    else res.end();
  } catch (error) {
    console.error(error);
    res.writeHead(500).end();
  }
}).listen(port, "0.0.0.0", () => console.log(`rehearsal (scripted replies, not the real AI): http://localhost:${port}/companion`));
