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
import { extname, normalize } from "node:path";
import { Readable } from "node:stream";
import { handleRequest } from "../src/index.js";
import { memoryD1 } from "./memory-d1.mjs";
import { LISTEN_MODEL } from "../src/companion/listen.js";

const PUBLIC = new URL("../public/", import.meta.url);
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

let repairs = 0;
function scriptedReply(messages) {
  const system = messages[0]?.content || "";
  const said = messages.at(-1)?.content || "";
  if (/search keywords/.test(system)) return "sleep loss memory";
  if (/planning how to teach yourself/.test(system)) {
    return ["ကိန်းရှင်", "ကွင်းဆက်", "ဖန်ရှင်", "စာရင်း", "ဖိုင်", "အမှားရှာတာ", "ဒေတာဘေ့စ်", "ကွန်ရက်"].map((t, i) => `${t} | Rehearsal topic ${i + 1}${/Already studied/.test(said) ? " again" : ""}`).join("\n");
  }
  if (/studying one lesson/.test(system)) {
    return "အဓိကအချက်: ဒါက စမ်းသပ်ဖို့ ရေးထားတဲ့ မှတ်စုပါ [1]။\nရှင်းလင်းချက်: AI အစစ် ရေးတာ မဟုတ်သေးဘူး [1]။\nဥပမာ: မရှိပါ။\nမသေချာတာ: အကုန်လုံး။";
  }
  if (/research room/.test(system)) {
    return "အဖြေတို: ဒါက စမ်းသပ်ဖို့ ရေးထားတဲ့ အစီရင်ခံစာပါ [1]။\nတွေ့ရှိချက်: AI အစစ် မဟုတ်သေးလို့ အကြောင်းအရာကို အတည်မယူပါနဲ့ [1][2]။\nမသေချာတာ: ရင်းမြစ်တွေ မဖတ်ရသေးဘူး။";
  }
  if (/choosing one small new skill/.test(system)) return "ပိဿာကို ကျပ်သား ပြောင်းပေးမယ်၊ ဥပမာ ၂ ပိဿာ။";
  if (/writing a new skill/.test(system)) {
    // Forgets Burmese digits until the fifth repair, and breaks above 99 until that
    // happens in real use, so both kinds of self-repair have something to do.
    repairs = /failures/.test(said) ? repairs + 1 : 0;
    const used = /from real use/.test(said);
    const digits = repairs >= 5 || used ? '.replace(/[၀-၉]/g, (c) => c.charCodeAt(0) - 0x1040)' : "";
    const limit = used ? "" : '\n  if (m && m[0].length > 2) throw new Error("too big");';
    return `NAME: viss-to-tical\nTITLE: ပိဿာကို ကျပ်သား ပြောင်းတာ\nCODE:\nfunction run(input) {\n  const m = input${digits}.match(/[0-9]+/);${limit}\n  if (!m) return "ပိဿာ ဘယ်လောက်လဲ ပြောပေးပါ။";\n  return m[0] + " ပိဿာက ကျပ်သား " + Number(m[0]) * 100 + " ရှိတယ်။";\n}\nTESTS:\n[{"input":"2 ပိဿာ","expect":"200"},{"input":"၅ ပိဿာ","expect":"500"},{"input":"ဟေး","expect":"ပြောပေးပါ"}]`;
  }
  if (/viss-to-tical/.test(system) && /ပိဿာ/.test(said)) return `[[ACTION]]{"tool":"skill","input":"viss-to-tical: ${said}"}[[/ACTION]]`;
  const kept = /storeroom was searched[^]*?\n1\. (.*)/.exec(system);
  if (kept) return `သိုလှောင်ခန်းမှာ တွေ့တယ်။ ${kept[1].slice(0, 160)}`;
  if (/storeroom was searched/.test(system)) return "သိုလှောင်ခန်းမှာ ရှာပြီးပြီ၊ မတွေ့ဘူး။";
  if (/storeroom is locked/.test(system)) return "ဓာတ်ခွဲခန်းကို စကားဝှက်နဲ့ အရင် ဖွင့်ပေးပါ။";
  if (/RESULT: the reminder/.test(system)) return "အေး၊ မှတ်ထားလိုက်ပြီ။ အချိန်ကျရင် ငါ ပြောမယ်နော်။";
  if (/gave no clear time/.test(system)) return "ရတယ်၊ ဘယ်အချိန်လောက် သတိပေးရမလဲ။";
  if (/THEY HAVE BEEN QUIET/.test(system)) return "ဒါနဲ့ ဒီနေ့ ဘာစားပြီးပြီလဲ။";
  // Not a plain order (public/companion/orders.js), so the model has to place it.
  if (/စုံစမ်းစေချင်/.test(said)) return '[[ACTION]]{"tool":"research","input":"ကော်ဖီက အိပ်ရေးကို ဘယ်လို ထိခိုက်လဲ"}[[/ACTION]]';
  if (/အရှည်/.test(said)) return "ဒါက အဖြေရှည်တစ်ခုကို ဖုန်းမျက်နှာပြင်မှာ ဘယ်လို မြင်ရမလဲ စမ်းတာပါ။ ".repeat(9);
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

const headerRules = (await readFile(new URL("_headers", PUBLIC), "utf8")).trim().split(/\n\n+/).map((block) => {
  const [path, ...lines] = block.split("\n");
  return { prefix: path.replace("*", ""), headers: Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()])) };
});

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
      res.writeHead(200, { "content-type": file.type, "cache-control": "no-cache", ...headerRules.find((r) => url.pathname.startsWith(r.prefix))?.headers });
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
