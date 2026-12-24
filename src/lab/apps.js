import { ask } from "./make.js";
import { codeChain } from "../companion/models.js";
import { findSecret } from "../self-check.js";

/**
 * APPS — small apps, games and web pages JERVIS writes whole, as one HTML file.
 *
 * An app is served from /app with a header that puts it in a sealed page of its own: it has
 * no origin, so it can read nothing of JERVIS, and it can reach nothing but the open-source
 * CDN its libraries come from. Whoever has its link can open it, so a link can be shared.
 */

const MAX_HTML = 80_000;
const KEPT = 60;

export const APP_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "sandbox allow-scripts allow-modals allow-forms allow-pointer-lock; default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net/npm/; " +
    "style-src 'unsafe-inline' https://cdn.jsdelivr.net/npm/; img-src data: blob:; media-src data: blob:; font-src data: https://cdn.jsdelivr.net/npm/; worker-src blob:",
  "cross-origin-embedder-policy": "require-corp",
  "cross-origin-resource-policy": "cross-origin",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
  "cache-control": "no-cache",
};

/** Known to run from a plain script tag; anything found by searching is added to these. */
const LIBRARIES = [
  "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.min.js (3D, global THREE)",
  "https://cdn.jsdelivr.net/npm/phaser@3.80.1/dist/phaser.min.js (2D games, global Phaser)",
  "https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.js (charts, global Chart)",
  "https://cdn.jsdelivr.net/npm/matter-js@0.20.0/build/matter.min.js (physics, global Matter)",
];

const RULES = [
  "You are JERVIS, building a small app, game or web page as ONE complete HTML file for a phone.",
  "Answer with the file only: from <!doctype html> to </html>, no markdown fences, no explanation.",
  "- It must really work: every button does its job, every screen can be reached, nothing is a placeholder.",
  "- Labels in everyday Burmese unless they ask for another language. A short Burmese <title>.",
  "- Phone first: <meta name=viewport>, works at 360px wide, no sideways scrolling, touch and mouse both,",
  "  buttons at least 44px. For a game: on-screen controls, a score, a clear end and a restart button.",
  "- Look finished: one deliberate colour scheme that suits the subject, clear hierarchy, generous spacing,",
  "  visible focus and pressed states. Draw pictures with CSS, SVG or canvas.",
  "- There is no internet in it: no fetch, no outside images, fonts or links. Never pretend to load live data.",
  "- localStorage works while it is open but is not kept; do not promise that anything is saved.",
  "- Plain JavaScript is best. If a library truly helps, use a <script src> from this list and no other address:",
].join("\n");

const ready = new WeakSet();
async function ensureSchema(db) {
  if (ready.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS lab_apps (
         id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, wish TEXT NOT NULL,
         html TEXT NOT NULL, created_at TEXT NOT NULL)`
    )
    .run();
  ready.add(db);
}

/** @returns {{html: string, title: string} | {problem: string}} */
export function parseApp(answer) {
  const text = String(answer || "");
  const from = text.search(/<!doctype html|<html[\s>]/i);
  const to = text.toLowerCase().lastIndexOf("</html>");
  if (from === -1) return { problem: "no HTML came back" };
  if (to < from) return { problem: "the file is cut off before its end" };
  const html = text.slice(from, to + 7);
  if (html.length > MAX_HTML) return { problem: "the file is too long" };
  if (findSecret(html)) return { problem: "it contains something shaped like a secret" };
  const foreign = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["']?(https?:)?\/\/([^"'\s>]+)/gi)].find((m) => !m[2].startsWith("cdn.jsdelivr.net/npm/"));
  if (foreign) return { problem: `it loads from ${foreign[2].slice(0, 60)}, which is not allowed` };
  const title = (/<title[^>]*>([^<]*)/i.exec(html)?.[1] || "").replace(/\s+/g, " ").trim().slice(0, 80);
  return { html, title: title || "App" };
}

/** Writes an app, or repairs `previous` after the phone saw `errors`. The link stays the same. */
export async function draftApp(ctx, { wish, libraries = [], previous = null, errors = [] }) {
  const prompt = previous
    ? [
        `The app must do this: ${wish}`, "", "You wrote:", previous.html, "", "Opening it on the phone showed:",
        ...errors.slice(0, 5).map((e) => `- ${String(e).slice(0, 300)}`), "", "Find the cause, fix it, and return the whole file again.",
      ].join("\n")
    : `Build this: ${wish}`;
  const answer = await ask(ctx, {
    system: [RULES, ...LIBRARIES.concat(libraries).map((l) => `  ${l}`)].join("\n"),
    prompt, maxTokens: 12_000, temperature: previous ? 0.2 : 0.5, long: true, chain: codeChain,
  });
  return parseApp(answer);
}

export async function makeApp(ctx, order) {
  const { html, title, problem } = await draftApp(ctx, order);
  if (problem) return { problem };
  const { db } = ctx;
  await ensureSchema(db);
  if (order.previous) {
    await db.prepare("UPDATE lab_apps SET html = ?, title = ? WHERE id = ?").bind(html, title, order.previous.id).run();
    return { app: { id: order.previous.id, slug: order.previous.slug, title } };
  }
  const slug = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const { meta } = await db
    .prepare("INSERT INTO lab_apps (slug, title, wish, html, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(slug, title, order.wish, html, new Date().toISOString())
    .run();
  await db.prepare("DELETE FROM lab_apps WHERE id <= ?").bind(meta.last_row_id - KEPT).run();
  return { app: { id: meta.last_row_id, slug, title } };
}

export async function getApp(db, { id, slug }) {
  await ensureSchema(db);
  return db.prepare(`SELECT id, slug, title, wish, html FROM lab_apps WHERE ${slug ? "slug" : "id"} = ?`).bind(slug || id).first();
}

export async function listApps(db) {
  await ensureSchema(db);
  return (await db.prepare("SELECT id, slug, title, wish, created_at FROM lab_apps ORDER BY id DESC LIMIT 60").all()).results || [];
}

export async function deleteApp(db, id) {
  await ensureSchema(db);
  return (await db.prepare("DELETE FROM lab_apps WHERE id = ?").bind(id).run()).meta?.changes || 0;
}

/**
 * Runs before the app's own code: gives it a localStorage that a sealed page does not have,
 * and tells the page that is trying it out (public/lab/app-check.js) what went wrong.
 */
const FIRST = `<script>(()=>{
const kept={};const store={getItem:(k)=>kept[k]??null,setItem:(k,v)=>{kept[k]=String(v)},removeItem:(k)=>{delete kept[k]},clear:()=>{for(const k in kept)delete kept[k]},key:(i)=>Object.keys(kept)[i]??null,get length(){return Object.keys(kept).length}};
for(const n of["localStorage","sessionStorage"])try{window[n].length}catch{Object.defineProperty(window,n,{value:store})}
if(parent===window)return;
const tell=(m)=>parent.postMessage({app:true,...m},"*");
addEventListener("error",(e)=>tell({error:e.message?e.message+(e.lineno?" (line "+e.lineno+")":""):"could not load "+(e.target?.src||e.target?.href||"something")}),true);
addEventListener("unhandledrejection",(e)=>tell({error:String(e.reason?.message||e.reason)}));
addEventListener("load",()=>setTimeout(()=>{const b=document.body;const seen=b&&(b.innerText.trim().length>1||b.querySelector("canvas,svg,img,button,input"));
const wide=document.documentElement.scrollWidth-innerWidth;
if(!seen)tell({error:"the page is empty: nothing is shown"});if(wide>4)tell({error:"it is "+wide+"px wider than the phone screen"});tell({loaded:true})},1200));
})()</script>`;

/** The line numbers in an error count this script, so it is kept on lines of its own. */
export function serveApp(html) {
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + FIRST) : html.replace(/(<html[^>]*>|<!doctype html>)(?![^]*<html)/i, (m) => m + FIRST);
}
