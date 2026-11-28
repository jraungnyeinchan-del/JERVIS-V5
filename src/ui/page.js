/**
 * JERVIS V5 — the browser UI, served as one self-contained HTML document.
 *
 * WHY ONE FILE, NO FRAMEWORK, NO BUILD STEP
 * The owner uses an Android phone through the Cloudflare dashboard. A bundler
 * or a Pages deployment would add a second thing to maintain, a second place to
 * put the API token, and a second origin to add to CORS. This page is served by
 * the same Worker that answers the API, so:
 *   - there is no build step and nothing to publish separately,
 *   - the browser calls `/api/chat` on the SAME origin (no CORS preflight),
 *   - an update is just a new Worker deployment.
 *
 * SECURITY NOTES (these are load-bearing, not decoration)
 *  1. The bearer token lives in the phone's localStorage only. It is never
 *     embedded in this HTML, never sent anywhere except this origin, and can be
 *     wiped with the "sign out" button.
 *  2. All model output is written with `textContent`, never `innerHTML`. Model
 *     output is untrusted text; assigning it as HTML would be script injection.
 *  3. There is no `eval`, no `new Function`, no dynamic import.
 *  4. The response sends a strict Content-Security-Policy, so even a mistake
 *     above could not load remote script.
 */

/** Escapes text for safe inclusion in HTML text nodes. */
import { RICH_TOKENIZER_SRC } from "./rich.js";

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const STYLES = `
:root{
  --bg:#0b0f14; --panel:#131a23; --panel-2:#1a2431; --line:#243040;
  --fg:#e6edf6; --dim:#8b9bb0; --accent:#4da3ff; --ok:#3ecf8e;
  --warn:#ffb020; --err:#ff5f6d; --user:#1d2b3d;
}
/* Light theme: same tokens, different values. The pairs below were picked to
   keep 4.5:1 or better (fg/bg, dim/bg, fg/panel, dim/panel, accent/bg), so
   switching themes never changes which text passes WCAG. The higher-specificity
   attribute selectors also beat later equal-shorthand rules (header background,
   .rich strong/em, .msg.user border) that hardcode dark colors. */
[data-theme="light"]{
  --bg:#f4f6f9; --panel:#ffffff; --panel-2:#eaeef4; --line:#c9d2de;
  --fg:#1c2733; --dim:#56667a; --accent:#1f6fd0; --ok:#0e7a4d;
  --warn:#8a5a00; --err:#c22b3a; --user:#dce8f7;
}
[data-theme="light"] header{background:rgba(244,246,249,.95)}
[data-theme="light"] .rich strong{color:#101820}
[data-theme="light"] .rich em{color:#3b4a5c}
[data-theme="light"] .msg.user{border-color:#b9c7d8}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
/* Author styles beat the UA sheet, so any element given a display value stayed
   visible even with the hidden attribute set. .preview is display:flex, so the
   empty preview box (border, broken image, delete button) sat on the page from
   load until this rule existed. Measured with getComputedStyle before the fix:
   preview.hidden=true, display=flex. */
[hidden]{display:none !important}
html,body{margin:0;height:100%}
body{
  background:var(--bg); color:var(--fg);
  font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans Myanmar",sans-serif;
  display:flex; flex-direction:column;
  padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
}
header{
  display:flex; align-items:center; gap:10px; justify-content:space-between;
  padding:12px 14px; border-bottom:1px solid var(--line);
  background:rgba(11,15,20,.95); position:sticky; top:0; z-index:5;
  backdrop-filter:blur(8px);
}
h1{margin:0; font-size:17px; letter-spacing:.5px; font-weight:650}
h1 b{color:var(--accent); font-weight:650}
.chip{
  font-size:11.5px; padding:4px 9px; border-radius:999px;
  border:1px solid var(--line); color:var(--dim); white-space:nowrap;
}
.chip.on{color:var(--ok); border-color:#1f4d3a; background:#0e2018}
.chip.off{color:var(--warn); border-color:#4d3d1f; background:#201860}
.chip.err{color:var(--err); border-color:#4d1f24; background:#200e10}
.chip.lock{cursor:pointer; font-family:inherit; background:none; padding:4px 8px}
.chip.lock.on{color:var(--ok); border-color:#1f4d3a; background:#0e2018}
.fb{display:flex; gap:6px; align-self:flex-start; margin-top:-6px}
.fb button{background:none; border:1px solid var(--line); border-radius:8px; color:var(--dim);
  font-size:13px; padding:2px 8px; cursor:pointer; font-family:inherit}
.fb button:hover{color:var(--fg); border-color:#3a4b62}
.fact{display:flex; gap:8px; align-items:baseline; padding:6px 0; border-bottom:1px solid var(--line); font-size:13.5px}
.fact b{color:var(--accent); font-weight:600; flex:0 0 auto}
.fact span{flex:1; overflow-wrap:anywhere}
.fact small{color:var(--dim); font-size:11px}
.fact button{background:none; border:0; color:var(--err); cursor:pointer; font-size:15px; padding:0 4px}
#unlockPanel{border:1px solid var(--line); border-radius:12px; padding:10px; display:flex; flex-direction:column; gap:8px}
main{
  flex:1; overflow-y:auto; padding:14px;
  display:flex; flex-direction:column; gap:12px;
  -webkit-overflow-scrolling:touch;
}
.msg{
  max-width:92%; padding:11px 14px; border-radius:16px;
  white-space:pre-wrap; word-wrap:break-word; overflow-wrap:anywhere;
  animation:pop .16s ease-out;
}

/* ---- Myanmar typography ---------------------------------------------------
   Measured on the owner's phone before this block existed: an answer with a
   tall stacked consonant (က္က, န္တ) lost the top of the stack into the line
   above, and a long Burmese answer was unreadable because Burmese has no
   spaces to break on and the inherited 1.55 line-height is tight for a script
   where a tone mark sits above a consonant that itself carries a vowel sign
   below.

   line-break:normal is the important one. With 'anywhere' inherited from the
   rule above, the browser is allowed to break a cluster between a consonant
   and its vowel sign, which renders as a dotted circle and an orphaned mark.
   Burmese clusters must stay whole; the language simply wraps later.

   The two extra line-heights are scoped to the surfaces that carry Burmese
   prose, not to the chrome, so the header and buttons keep their density. */
/* Applied to every bubble rather than gated on [lang="my"]. The page has no
   per-message language attribute -- a reply mixes both scripts in one paragraph
   routinely -- so a lang-scoped selector would never match and the rule would be
   dead CSS that looks like a fix. The cost of applying it to English too is a
   slightly airier line, which is not a cost. */
.msg{
  line-height:1.95;
  line-break:normal;
  word-break:normal;
  overflow-wrap:break-word;
}
/* Block-start padding: on Android, the top of a stacked consonant is clipped by
   the scroll container's padding, not by the bubble. */
main{ padding-block-start:18px; }
/* Noto Sans Myanmar is not on every Android build; the local() stack in body
   already prefers it where present. This only widens the fallback list so a
   device without it lands on a font that has the script rather than on a
   missing-glyph box. No web font is downloaded -- the CSP forbids it and a
   22-character Myanmar font file is not worth the 400 kB. */
@keyframes pop{from{opacity:0; transform:translateY(4px)}to{opacity:1;transform:none}}
.msg.user{align-self:flex-end; background:var(--user); border:1px solid #27384f; border-bottom-right-radius:6px}
.msg.bot{align-self:flex-start; background:var(--panel); border:1px solid var(--line); border-bottom-left-radius:6px}
.msg.note{
  align-self:center; background:#201318; border:1px solid #4d1f24;
  color:#ffc2c6; font-size:13.5px; max-width:100%;
}
.msg.note code{color:#fff; background:#00000055; padding:1px 5px; border-radius:5px}
/* Explicit result feedback: the owner asked that a correct phrase SAY correct
   and a wrong one SAY wrong — visibly, not in a six-second toast. */
.msg.note.good{border-left:3px solid var(--ok)}
.msg.note.bad{border-left:3px solid var(--err)}
.meta{
  align-self:flex-start; font-size:11px; color:var(--dim);
  margin:-6px 0 0 6px; letter-spacing:.2px;
}
.composer{
  display:flex; flex-wrap:wrap; gap:8px; padding:10px 12px 14px; align-items:flex-end;
  border-top:1px solid var(--line); background:var(--panel);
}
.attach{
  min-width:46px; width:46px; height:46px; padding:0; border-radius:13px;
  background:var(--panel-2); color:var(--dim); border:1px solid var(--line);
  font-size:19px; line-height:1; display:grid; place-items:center;
}
.attach.on{color:var(--accent); border-color:var(--accent)}
.composer button.ghost.on{color:var(--accent); border-color:var(--accent)}
button.stop{
  background:var(--err); color:#fff; border:0; border-radius:10px;
  padding:0 12px; font:inherit; font-weight:600;
}
.preview{
  display:flex; gap:8px; padding:0 12px 8px; background:var(--panel);
}
.preview img{
  width:58px; height:58px; object-fit:cover; border-radius:10px;
  border:1px solid var(--line);
}
.preview .rm{
  align-self:center; background:transparent; border:0; color:var(--err);
  font-size:12.5px; padding:4px 6px; min-width:0;
}
.msg img.photo{
  display:block; max-width:100%; border-radius:10px; margin-top:6px;
}
textarea{
  flex:1; min-width:0; resize:none; min-height:46px; max-height:140px;
  background:var(--panel-2); color:var(--fg);
  border:1px solid var(--line); border-radius:13px;
  padding:12px 13px; font:inherit; outline:none;
}
textarea:focus{border-color:var(--accent)}
button{
  font:inherit; font-weight:600; border:0; border-radius:13px;
  padding:0 18px; background:var(--accent); color:#04121f;
  min-width:76px; min-height:46px; cursor:pointer;
}
button:disabled{opacity:.45; cursor:default}
button.ghost{background:transparent; color:var(--dim); border:1px solid var(--line); min-width:0; padding:0 12px; font-size:13px}
/* Panel layout. The header row and the text use display:flex with wrap; the
   defect this replaces had NO display rule at all, so every child of each .fact
   row stretched to full width and a paragraph of checker text appeared as one
   word per line -- the whole panel looked vertical on a phone. */
.setup{
  padding:12px 14px; border-top:1px solid var(--line); background:#12181f;
  font-size:13.5px; color:var(--dim);
  display:block; overflow-y:auto; max-height:42vh;
}
.setup > div{margin-bottom:6px}
.setup #checkList, .setup #styleList, .setup #studyList, .setup #memList, .setup #buildList{margin:6px 0}
.setup .fact{flex-wrap:wrap}
.setup .fact small{flex:1 1 100%; margin-top:3px; line-height:1.45; overflow-wrap:anywhere; word-break:break-word}
.setup input{
  width:100%; margin:8px 0; background:var(--panel-2); color:var(--fg);
  border:1px solid var(--line); border-radius:11px; padding:11px 12px; font:inherit;
}
.setup .row{display:flex; gap:8px; align-items:center}
.chips{display:flex; flex-wrap:wrap; gap:6px; margin:6px 0}
.chips button{
  background:var(--panel-2); color:var(--fg); border:1px solid var(--line);
  border-radius:999px; padding:6px 12px; font-size:12.5px; min-width:0; font-weight:600;
}
.chips button.on{border-color:var(--accent); color:var(--accent)}
.setup select{
  width:100%; margin:8px 0; background:var(--panel-2); color:var(--fg);
  border:1px solid var(--line); border-radius:11px; padding:11px 12px; font:inherit;
}
.codebox{flex:1 1 100%; margin-top:6px}
.codebox pre{
  margin:0; padding:10px; background:#0b0f14; border:1px solid var(--line);
  border-radius:10px; overflow-x:auto; font-size:12px; line-height:1.5;
  white-space:pre; color:#c9e4ff; max-height:40vh;
}
.codebox .row{margin-top:6px}
.hint{font-size:12px; color:var(--dim); line-height:1.5}

/* ---- Stage 11 — the polished surfaces ------------------------------------
   Rich text, sheet dialogs and toasts. The chat used to show raw markdown
   asterisks inside plain bubbles and ask questions through browser dialogs:
   functional, but rough. Everything below is presentation only — the content
   itself still arrives as text nodes built by renderRich. */
.msg{box-shadow:0 2px 12px rgba(0,0,0,.22)}
::selection{background:var(--accent); color:#fff}
:focus-visible{outline:2px solid var(--accent); outline-offset:2px}
button:active{transform:scale(.97)}
.buildfoot{position:fixed; left:10px; bottom:6px; font-size:10px; opacity:.55; z-index:4; pointer-events:none}
.msg.bot{background:var(--panel); border:1px solid var(--line)}
.msg.user{background:var(--user); border:1px solid #2a3c54}
.rich{display:flex; flex-direction:column; gap:7px}
.rich p{margin:0; white-space:pre-wrap}
.rich h3,.rich h4,.rich h5{margin:4px 0 0; line-height:1.6; font-weight:650}
.rich h3{font-size:16px}
.rich h4{font-size:15px}
.rich h5{font-size:14px; color:var(--dim)}
.rich strong{color:#fff; font-weight:650}
.rich em{font-style:italic; color:#d7e6f7}
.rich code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:13px;
  background:rgba(77,163,255,.12); border:1px solid rgba(77,163,255,.25);
  border-radius:6px; padding:1px 5px}
.rich pre{margin:2px 0; padding:10px 12px; background:#0a1119; border:1px solid var(--line);
  border-radius:10px; overflow-x:auto}
.rich pre code{background:none; border:0; padding:0; font-size:12.5px; line-height:1.7; color:#bfe3ff}
.rich .uli,.rich .oli{display:flex; gap:8px; align-items:baseline}
.rich .uli .mark,.rich .oli .mark{color:var(--accent); flex:0 0 auto; font-weight:600}
.rich blockquote{margin:2px 0; padding:2px 0 2px 12px; border-left:3px solid var(--accent); color:var(--dim)}
.rich hr{border:0; border-top:1px solid var(--line); margin:6px 0; width:100%}
.msg.typing::after{content:"…"; color:var(--dim); animation:blink 1.1s infinite}
@keyframes blink{0%,100%{opacity:.25}50%{opacity:1}}
button{transition:border-color .15s, background .15s, color .15s, transform .05s}
button:active{transform:translateY(1px)}
button:focus-visible{outline:2px solid var(--accent); outline-offset:2px}
.sheet-back{position:fixed; inset:0; background:rgba(4,8,14,.55); z-index:50;
  display:flex; align-items:flex-end; justify-content:center;
  backdrop-filter:blur(3px); animation:fadein .15s ease-out}
.sheet{width:100%; max-width:520px; background:var(--panel); border:1px solid var(--line);
  border-radius:18px 18px 0 0; padding:18px 16px calc(18px + env(safe-area-inset-bottom));
  display:flex; flex-direction:column; gap:12px; animation:rise .18s ease-out}
@media (min-width:560px){.sheet-back{align-items:center}.sheet{border-radius:18px}}
.sheet-title{font-size:15px; font-weight:650; line-height:1.6}
.sheet-input{width:100%; font:inherit; color:var(--fg); background:var(--panel-2);
  border:1px solid var(--line); border-radius:12px; padding:11px 12px; outline:none}
.sheet-input:focus{border-color:var(--accent)}
@keyframes fadein{from{opacity:0}to{opacity:1}}
@keyframes rise{from{transform:translateY(14px); opacity:.6}to{transform:none; opacity:1}}
.toast{position:fixed; left:50%; bottom:calc(82px + env(safe-area-inset-bottom));
  transform:translateX(-50%) translateY(10px); opacity:0;
  background:#1c2a3c; color:var(--fg); border:1px solid var(--line);
  padding:10px 16px; border-radius:12px; font-size:13.5px; z-index:60;
  max-width:86vw; text-align:center; transition:opacity .22s, transform .22s;
  box-shadow:0 6px 24px rgba(0,0,0,.35)}
.toast.show{opacity:1; transform:translateX(-50%) translateY(0)}
/* ---- Stage 12 -- specialist-advice polish -------------------------------
   Accepted findings from Design Arena round da-2026-11-27-001. The message
   column is capped and centred on wide screens (prose past ~90ch is tiring to
   read), and a jump-to-latest control backs conditional auto-follow. The dark
   anchor stays #0b0f14. */
main{ padding-inline:max(14px, calc((100% - 920px) / 2)); }
.jump{position:fixed; left:50%; transform:translateX(-50%);
  bottom:calc(84px + env(safe-area-inset-bottom)); z-index:40;
  background:var(--panel-2); color:var(--fg); border:1px solid var(--accent);
  border-radius:999px; padding:8px 14px; font-size:12.5px; font-weight:600;
  cursor:pointer; min-width:0; box-shadow:0 6px 20px rgba(0,0,0,.4)}
`;

/**
 * The page. Kept as a function so the caller controls status codes and headers,
 * and so the token can never be interpolated into the document.
 */
/**
 * Web app manifest. Served as JSON with the page, so the Worker stays one
 * deployment with no static assets to keep in sync.
 */
export function webManifest() {
  return {
    name: "JERVIS V5",
    short_name: "JERVIS",
    description: "JERVIS V5 — ကိုယ်ပိုင် AI",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0b0f14",
    theme_color: "#0b0f14",
    lang: "my",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}

/**
 * App icon, inline as SVG.
 *
 * WHY SVG AND NOT PNG: a PNG would be a binary blob in the repository that
 * nobody can edit and that has to be re-cut for every size. This is 300 bytes of
 * text, renders crisply at every density, and Android accepts it for a home
 * screen shortcut. It draws the same "J" as the header.
 */
export function appIcon() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192">
<rect width="192" height="192" rx="40" fill="#0b0f14"/>
<rect x="24" y="24" width="144" height="144" rx="28" fill="#131a23" stroke="#243040" stroke-width="2"/>
<text x="96" y="132" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif"
 font-size="96" font-weight="700" fill="#4da3ff" text-anchor="middle">J</text>
</svg>`;
}

export function htmlPage() {
  // NOTE: everything between the script tags is served as-is. It contains no
  // backticks so this outer template literal stays unambiguous.
  return `<!doctype html>
<html lang="my">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta name="referrer" content="no-referrer">
<title>JERVIS V5</title>
<!-- Home-screen install. The owner will add this to an Android home screen on
     day one; without a manifest and a theme colour the icon is a generic globe
     and the status bar is white on a dark page. -->
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#0b0f14">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon.svg">
<style>${STYLES}</style>
</head>
<body>
<header>
  <h1>JERVIS <b>V5</b></h1>
  <button class="ghost" id="newchat">အသစ်</button>
  <button class="ghost" id="memBtn" title="မှတ်ဉာဏ်" aria-label="မှတ်ဉာဏ်">🧠</button>
  <button class="ghost" id="buildBtn" title="ကုဒ် တည်ဆောက်" aria-label="ကုဒ် တည်ဆောက်">🧱</button>
  <button class="ghost" id="studyBtn" title="လေ့လာထားသည်" aria-label="လေ့လာထားသည်">📚</button>
  <button class="ghost" id="styleBtn" title="ကိုယ်ပိုင်စကားပြောဟန်" aria-label="ကိုယ်ပိုင်စကားပြောဟန်">🗣</button>
  <button class="ghost" id="checkBtn" title="ကိုယ့်ကိုယ်ကို စစ်ဆေး" aria-label="ကိုယ့်ကိုယ်ကို စစ်ဆေး">🩺</button>
  <button class="ghost" id="showBtn" title="ဦးနှောက် ပြခန်း" aria-label="ဦးနှောက် ပြခန်း">🏛</button>
  <button class="ghost" id="themeBtn" title="theme ပြောင်း" aria-label="theme ပြောင်း">🎨</button>
  <div class="chip" id="status">စစ်ဆေးနေသည်…</div>
  <!-- Lock state is shown as its own control, not folded into the health chip:
       health is about the deployment, this is about who is typing. Two
       different questions deserve two indicators. -->
  <button class="chip lock" id="lock" aria-label="သော့" hidden>🔒</button>
</header>

<main id="log">
  <div class="msg bot">မင်္ဂလာပါ။ ကျွန်ုပ်က JERVIS V5 ဖြစ်ပါသည်။<br>မြန်မာ သို့မဟုတ် English ဖြင့် မေးနိုင်ပါသည်။</div>
</main>

<section class="setup" id="checkPanel" hidden>
  <div><b>ကိုယ့်ကိုယ်ကို စစ်ဆေးချက်</b></div>
  <div class="hint" id="checkNote">စက်ပိုင်းဆိုင်ရာ စစ်ဆေးချက်များ။ အဖြေ အရည်အသွေးကို မစစ်ပါ။</div>
  <div class="hint" id="sieveHead">error ဇကာ</div>
  <div id="sieveList"></div>
  <div class="row">
    <button class="ghost" id="sieveClear">ဇကာ ရှင်းမည်</button>
  </div>
  <div id="checkList"></div>
  <div class="row">
    <button class="ghost" id="checkRun">စစ်မည်</button>
    <button class="ghost" id="checkFix">ပြင်နိုင်တာ ပြင်မည်</button>
    <button class="ghost" id="checkClose">ပိတ်</button>
  </div>
</section>

<section class="setup" id="stylePanel" hidden>
  <div><b>ကိုယ်ပိုင်စကားပြောဟန်</b></div>
  <div class="hint" id="styleNote">ပြင်ဆင်ချက်နဲ့ နှစ်သက်ချက်များ။</div>
  <div id="styleList"></div>
  <div class="row">
    <button class="ghost" id="styleReload">ပြန်ဖတ်</button>
    <button class="ghost" id="styleClose">ပိတ်</button>
  </div>
</section>

<section class="setup" id="studyPanel" hidden>
  <div><b>လေ့လာထားသည်</b></div>
  <div class="hint" id="studyNote">ရင်းမြစ် ၄ ခုမှ နေ့စဉ် စုဆောင်းထားသည်။</div>
  <div id="studyList"></div>
  <div class="row">
    <button class="ghost" id="studyReload">ပြန်ဖတ်</button>
    <button class="ghost" id="studyClose">ပိတ်</button>
  </div>
</section>

<section class="setup" id="memPanel" hidden>
  <div><b>မှတ်ဉာဏ် — သင့်အကြောင်း</b></div>
  <div class="hint" id="memNote">ဖွင့်ထားမှ ကြည့်နိုင်မည်။</div>
  <div id="brainStats"></div>
  <div id="memList"></div>
  <div class="hint">အသစ် ထည့်ရန် — ခေါင်းစဉ် နဲ့ တန်ဖိုး</div>
  <input id="memKey" placeholder="ခေါင်းစဉ် · ဥပမာ city" autocomplete="off">
  <input id="memVal" placeholder="တန်ဖိုး · ဥပမာ ရန်ကုန်" autocomplete="off">
  <div class="row">
    <button id="memAdd">သိမ်းမည်</button>
    <button class="ghost" id="memAll">အားလုံး ဖျက်မည်</button>
    <button class="ghost" id="memClose">ပိတ်</button>
  </div>
</section>

<section class="setup" id="builderPanel" hidden>
  <div><b>JERVIS Code Room — ကုဒ်ရေးခန်း</b></div>
  <div class="hint" id="buildNote">JERVIS ကိုယ်တိုင် ကုဒ် ရေးပြီး စစ်ဆေး သိမ်းပေးပါမည်။ ညတိုင်း ကုဒ်အသစ် ထပ်ရေးပြီး အဟောင်းကိုလည်း ဗားရှင်းအသစ်အဖြစ် ပြင်ပေးပါမည်။ အဟောင်းကို မဖျက်ပါ — ပြန်ယူလို့ ရပါသည်။</div>
  <div class="hint">အဆင့် ၁ — function အမျိုးအစား ရွေးပါ (သို့) ကိုယ်တိုင် ရေးပါ</div>
  <div class="chips" id="buildPresets"></div>
  <textarea id="buildPrompt" rows="3" placeholder="ဘာ function လိုချင်လဲ · ဥပမာ စာရင်း တွက်ပေးတဲ့ function"></textarea>
  <select id="buildLang">
    <option value="python">Python</option>
    <option value="javascript">JavaScript</option>
    <option value="json">JSON</option>
  </select>
  <div class="hint">အဆင့် ၂ — ရေးခိုင်းမည် နှိပ်ပါ · အဆင့် ၃ — ရလဒ်ကို ကူး/ဒေါင်းပါ</div>
  <div id="buildList"></div>
  <div class="row">
    <button id="buildGo">ရေးခိုင်းမည်</button>
    <button class="ghost" id="buildReload">ပြန်ဖတ်</button>
    <button class="ghost" id="buildClose">ပိတ်</button>
  </div>
</section>

<section class="setup" id="unlockPanel" hidden>
  <div><b>ပိုင်ရှင် သော့စကား</b></div>
  <div class="hint">သင့်ဖုန်းထဲတွင်သာ သိမ်းထားမည်။ Reload လုပ်ရင် ပြန်ဖွင့်ရမည်။</div>
  <input id="phrase" type="password" autocomplete="off" spellcheck="false" placeholder="သော့စကား" aria-label="သော့စကား">
  <div class="row">
    <button id="unlockGo">ဖွင့်မည်</button>
    <button class="ghost" id="unlockCancel">မလုပ်တော့</button>
  </div>
</section>

<section class="setup" id="setup" hidden>
  <div><b>API token လိုအပ်ပါသည်</b></div>
  <button class="ghost" id="selftest" style="margin-top:8px">AI စမ်းသပ်စစ်ဆေး</button>
<div class="hint">
    Cloudflare Dashboard → Workers &amp; Pages → သင့် Worker → Settings →
    Variables and Secrets မှ <code>JERVIS_API_TOKEN</code> တန်ဖိုးကို ထည့်ပါ။
    ဤဖုန်းထဲတွင်သာ သိမ်းထားမည်။
  </div>
  <input id="token" type="password" autocomplete="off" spellcheck="false" placeholder="Bearer token">
  <div class="row">
    <button id="save">သိမ်းမည်</button>
    <button class="ghost" id="forget">ဖျက်မည်</button>
  </div>
</section>

<div class="preview" id="preview" hidden>
  <img id="previewImg" alt="">
  <button class="rm" id="removeImg">ဖျက်မည်</button>
</div>

<div class="chips" id="starters" style="padding:8px 12px 0">
  <button class="ghost" data-fill="ဒီနေ့ ဘာတွေ လေ့လာခဲ့လဲ ပြောပြပါ">🧠 လေ့လာချက်</button>
  <button class="ghost" data-fill="Python function တစ်ခု ရေးပေးပါ">🧱 code ရေးခိုင်း</button>
  <button class="ghost" data-fill="ကျွန်တော့် အကြောင်း ဘာတွေ မှတ်ထားလဲ">💭 မှတ်ထားချက်</button>
  <button class="ghost" id="voiceBtn" title="အဖြေများကို အသံဖြင့် ဖတ်ပြ">🔊</button>
  <button class="ghost" id="exportBtn" title="စကားဝိုင်း ဖိုင်အဖြစ် သိမ်းမည်">⇩ သိမ်းမည်</button>
</div>

<div class="composer">
  <button class="attach" id="attach" aria-label="ပုံ ထည့်">＋</button>
  <input id="file" type="file" accept="image/png,image/jpeg,image/webp" hidden>
  <textarea id="input" rows="1" placeholder="မေးခွန်း ရေးပါ…" aria-label="မေးခွန်း ရေးပါ"></textarea>
  <button class="attach" id="micBtn" title="အသံဖြင့် ပြောမည်">🎤</button>
  <button id="agentBtn" class="ghost" title="Agent မုဒ် — အလုပ်လုပ်ပြီးမှ ဖြေမည်">🤖</button>
  <button id="send">ပို့</button>
  <button id="stop" class="stop" hidden>ရပ်</button>
</div>
<div class="buildfoot" id="buildFoot">build …</div>

<script>
(function () {
  "use strict";

  /* ---- Theme: dark by default, light optional ----------------------------
     The palette itself lives in CSS custom properties; this only flips the
     data-theme attribute and remembers the choice per device, like the token.
     No flash of the wrong theme: applyTheme runs before anything is rendered. */
  var THEME_KEY = "jervis.theme";
  function applyTheme(name) {
    var root = document.documentElement;
    if (name === "light") root.setAttribute("data-theme", "light");
    else root.removeAttribute("data-theme");
  }
  var savedTheme = "dark";
  try { savedTheme = localStorage.getItem(THEME_KEY) || "dark"; } catch (e) { /* ignore */ }
  applyTheme(savedTheme);
  var themeBtn = document.getElementById("themeBtn");
  if (themeBtn) {
    themeBtn.addEventListener("click", function () {
      var next = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
      applyTheme(next);
      try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* ignore */ }
    });
  }

  var TOKEN_KEY = "jervis.token";
  var log = document.getElementById("log");
  var input = document.getElementById("input");
  var sendBtn = document.getElementById("send");
  var stopBtn = document.getElementById("stop");
  // Holds the AbortController for the answer currently being received, so the
  // owner can stop it and so a finished request never leaves a live controller.
  var inflight = null;
  // Generation counter for the answer currently being received. Pressing stop
  // bumps it, so frames still in the pipeline from the abandoned request cannot
  // write into a new bubble, and the abandoned promise chain cannot re-enable
  // the composer a second time.
  var gen = 0;
  var activeReply = null;
  var statusEl = document.getElementById("status");
  var setupEl = document.getElementById("setup");
  var tokenEl = document.getElementById("token");

  var history = [];
  var busy = false;

  /**
   * Conversation persistence.
   *
   * On a phone the tab is killed constantly -- switching apps is enough -- and a
   * page reload used to erase the whole conversation with no warning. The
   * history is kept in localStorage so reopening the page restores it, images
   * included (they were already pruned to fit, see pruneHistory).
   *
   * Stored under the same-origin localStorage the token already uses, so nothing
   * new leaves the device. A corrupt or oversized entry is discarded rather than
   * crashing the page: losing the transcript is annoying, a blank screen is worse.
   */
  var HISTORY_KEY = "jervis.history";
  var HISTORY_KEEP = 40;      // turns kept on disk
  var HISTORY_STORE_MAX = 900 * 1024;

  function saveHistory() {
    try {
      var trimmed = history.slice(-HISTORY_KEEP);
      // Text only: an unsent image can be re-sent, and a stored one would crowd
      // the body limit that pruneHistory exists to respect.
      var plain = trimmed.map(function (m) {
        var text = typeof m.content === "string"
          ? m.content
          : m.content.filter(function (p) { return p.type === "text"; })
              .map(function (p) { return p.text; }).join(" ");
        return { role: m.role, content: text };
      });
      var json = JSON.stringify(plain);
      if (json.length > HISTORY_STORE_MAX) return;
      localStorage.setItem(HISTORY_KEY, json);
    } catch (e) { /* private mode or quota: session only */ }
  }

  function loadHistory() {
    try {
      var raw = localStorage.getItem(HISTORY_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      for (var i = 0; i < parsed.length; i += 1) {
        var m = parsed[i];
        if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") continue;
        history.push({ role: m.role, content: m.content });
        // Rebuild the transcript as real DOM from tokens. Never innerHTML.
        bubble(m.content, m.role === "user" ? "user" : "bot", true);
      }
      if (history.length) scrollDown();
    } catch (e) { history.length = 0; }
  }

  function clearHistory() {
    history.length = 0;
    try { localStorage.removeItem(HISTORY_KEY); } catch (e) { /* ignore */ }
    // Keep the greeting bubble, drop everything else.
    while (log.children.length > 1) log.removeChild(log.lastChild);
  }

  /**
   * A token is an ASCII HTTP header value, and the browser enforces that before
   * the request leaves the phone. A single non-ASCII character makes fetch throw
   * a TypeError that names no field:
   *
   *   Window.fetch: Cannot convert value in record<ByteString, ByteString> ...
   *   because the character at index 7 has value 4116 which is greater than 255
   *
   * 4116 is U+1014 "န" -- a Myanmar letter. It gets in easily: a phone keyboard
   * still set to Myanmar, a paste that picked up the sentence around the token,
   * or an autocomplete. The owner cannot act on that sentence, and the offending
   * character is invisible on screen, so the error is repaired here instead of
   * being reported.
   *
   * Every character a real token can contain is kept and everything else is
   * dropped. Whitespace goes too, which covers the trailing-newline paste that
   * produces a silent 401. A token that sanitizes to nothing is refused rather
   * than sent, so a typo can never turn into a 401 that reads like a wrong
   * password.
   */
  var TOKEN_ALLOWED = /[^A-Za-z0-9._~+/=:-]/g;

  function sanitizeToken(raw) {
    var v = String(raw == null ? "" : raw);
    // This page adds its own "Bearer " prefix. A pasted one would be doubled
    // into "Bearer Bearer ab12...", which is a 401 with no visible cause.
    // Both backslashes are doubled on purpose: this block lives inside a
    // template literal, so a lone \s is read as a plain "s" and the served
    // regex becomes /^s*bearers+/ -- which strips the six letters "bearer"
    // from a token that happens to start with them. Verified by inspecting the
    // string htmlPage() actually returns, not by reading this file.
    v = v.replace(/^\\s*bearer\\s+/i, "");
    return v.replace(TOKEN_ALLOWED, "");
  }

  // Set when a stored token had to be repaired, so the owner is told once rather
  // than left wondering why the key they saved is not the key that is used.
  var tokenWasRepaired = false;

  function token() {
    try {
      var raw = localStorage.getItem(TOKEN_KEY) || "";
      var clean = sanitizeToken(raw);
      // Repair on read, not just on save: tokens stored before this rule existed
      // are already in the phone, and re-typing them is exactly the step this
      // owner must not have to perform.
      if (clean !== raw) {
        tokenWasRepaired = Boolean(clean);
        if (clean) localStorage.setItem(TOKEN_KEY, clean);
        else localStorage.removeItem(TOKEN_KEY);
      }
      return clean;
    } catch (e) { return ""; }
  }
  function setToken(v) {
    var clean = sanitizeToken(v);
    try {
      if (clean) localStorage.setItem(TOKEN_KEY, clean);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* private mode: session only */ }
    return clean;
  }

  // Untrusted text goes in as a text node, never as HTML. Rich formatting
  // (bold, lists, code blocks) is built as real DOM from plain-string tokens —
  // see src/ui/rich.js for why the tokenizer never produces markup.
  var richToTokens = ${RICH_TOKENIZER_SRC};

  function partNodes(parts) {
    var nodes = [];
    (parts || []).forEach(function (p) {
      if (p.k === "b") {
        var strong = document.createElement("strong");
        strong.textContent = p.v;
        nodes.push(strong);
      } else if (p.k === "i") {
        var em = document.createElement("em");
        em.textContent = p.v;
        nodes.push(em);
      } else if (p.k === "c") {
        var code = document.createElement("code");
        code.textContent = p.v;
        nodes.push(code);
      } else {
        nodes.push(document.createTextNode(p.v));
      }
    });
    return nodes;
  }

  function renderRich(container, text) {
    container.textContent = "";
    var rich = document.createElement("div");
    rich.className = "rich";
    var tokens = richToTokens(text);
    tokens.forEach(function (tk) {
      var el = null;
      if (tk.t === "h") {
        el = document.createElement("h" + Math.min(tk.level + 2, 5));
      } else if (tk.t === "code") {
        el = document.createElement("pre");
        var code = document.createElement("code");
        code.textContent = tk.text;
        el.appendChild(code);
        rich.appendChild(el);
        return;
      } else if (tk.t === "li") {
        el = document.createElement("div");
        el.className = tk.ordered ? "oli" : "uli";
        var mark = document.createElement("span");
        mark.className = "mark";
        mark.textContent = tk.ordered ? (tk.n || "1") + "." : "•";
        el.appendChild(mark);
        var body = document.createElement("span");
        partNodes(tk.parts).forEach(function (n) { body.appendChild(n); });
        el.appendChild(body);
        rich.appendChild(el);
        return;
      } else if (tk.t === "quote") {
        el = document.createElement("blockquote");
      } else if (tk.t === "hr") {
        el = document.createElement("hr");
        rich.appendChild(el);
        return;
      } else {
        el = document.createElement("p");
      }
      partNodes(tk.parts).forEach(function (n) { el.appendChild(n); });
      rich.appendChild(el);
    });
    container.appendChild(rich);
  }

  function bubble(text, kind, rich) {
    var el = document.createElement("div");
    el.className = "msg " + (kind || "bot");
    if (rich) renderRich(el, text);
    else el.textContent = text;
    if (kind === "user") stampTime(el);
    log.appendChild(el);
    return el;
  }

  /** HH:MM under a finished message. Bot replies are stamped when the stream
   *  ends, because the streaming path rewrites textContent on every delta and
   *  would wipe any child added earlier. */
  function clock() {
    try { return new Date().toTimeString().slice(0, 5); } catch (e) { return ""; }
  }
  function stampTime(el) {
    var t = document.createElement("div");
    t.className = "meta";
    t.textContent = clock();
    el.appendChild(t);
  }

  /* --------------------------- chat polish (Stage 9.5) --------------------
   * Standard-chat affordances the owner asked for: starter prompts, copy per
   * answer, and exporting the conversation. All client-side; nothing new
   * leaves the device. */
  var startersEl = document.getElementById("starters");
  var startChips = [];
  for (var si = 0; si < startersEl.children.length; si += 1) {
    if (startersEl.children[si].id !== "exportBtn") startChips.push(startersEl.children[si]);
  }
  function hideStarters() {
    startChips.forEach(function (c) { c.hidden = true; });
  }
  startChips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      input.value = chip.getAttribute("data-fill") || "";
      input.focus();
    });
  });

  function exportChat() {
    if (!history.length) {
      note("စကားဝိုင်း မရှိသေးပါ။");
      return;
    }
    var lines = history.map(function (m) {
      var content = typeof m.content === "string"
        ? m.content
        : (m.content || []).filter(function (p) { return p && p.type === "text"; })
            .map(function (p) { return p.text; }).join(" ");
      return (m.role === "user" ? "YOU: " : "JERVIS: ") + content;
    });
    var blob = new Blob([lines.join("\\n\\n")], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "jervis-chat-" + new Date().toISOString().slice(0, 10) + ".txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    note("စကားဝိုင်း သိမ်းပါမည်။");
  }

  /* -------------------------------- voice (Stage 10) ----------------------
   * Speech in, speech out — via the browser's own Web Speech API. No key, no
   * server round-trip, no audio ever sent to JERVIS: recognition and synthesis
   * both happen on the device the owner is holding.
   *
   * HONEST LIMITS, SAID ON THE BUTTON PRESS, NOT HIDDEN:
   *   - speech INPUT needs SpeechRecognition, which Firefox (the owner's
   *     browser) does not implement. When it is missing the mic says so and
   *     points at the keyboard instead of pretending to listen.
   *   - speech OUTPUT needs speechSynthesis and a system voice for the
   *     language. Burmese voices are rare on desktops; the answer is still
   *     spoken with whatever voice exists, and text always remains on screen.
   * Voice is a convenience layer. Nothing here is load-bearing. */
  var voiceBtn = document.getElementById("voiceBtn");
  var micBtn = document.getElementById("micBtn");
  var speakAnswers = false;
  var Recognizer = window.SpeechRecognition || window.webkitSpeechRecognition;

  function speak(text) {
    if (!speakAnswers || !window.speechSynthesis || !text) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(String(text).slice(0, 600));
      // Myanmar script check — speak Burmese text as Burmese when a voice exists.
      u.lang = /[က-႟]/.test(text) ? "my" : "en";
      window.speechSynthesis.speak(u);
    } catch (e) { /* voice is a convenience; a failure must never break the chat */ }
  }

  micBtn.addEventListener("click", function () {
    if (!Recognizer) {
      note("ဒီ browser က အသံ ဖမ်းခြင်း မထောက်ပံ့ပါ — ကီးဘုတ်ဖြင့် ရေးပါ (Firefox တွင် မရသေးပါ)။");
      return;
    }
    var rec = new Recognizer();
    rec.lang = "my";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = function (ev) {
      var said = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : "";
      if (said) {
        input.value = said;
        send();
      }
    };
    rec.onerror = function () {
      micBtn.classList.remove("on");
      note("အသံ ဖမ်း၍ မရပါ — ကီးဘုတ်ဖြင့် ရေးပါ။");
    };
    rec.onend = function () { micBtn.classList.remove("on"); };
    try {
      rec.start();
      micBtn.classList.add("on");
    } catch (e) {
      note("အသံဖမ်း စတင်၍ မရပါ။");
    }
  });

  voiceBtn.addEventListener("click", function () {
    if (!window.speechSynthesis) {
      speakAnswers = false;
      voiceBtn.classList.remove("on");
      note("ဒီ browser က အသံဖြင့် ဖတ်ပြခြင်း မထောက်ပံ့ပါ။");
      return;
    }
    speakAnswers = !speakAnswers;
    voiceBtn.classList.toggle("on", speakAnswers);
    var voiceMsg = speakAnswers ? "အဖြေများကို အသံဖြင့် ဖတ်ပြပါမည် 🔊" : "အသံ ပိတ်ပြီ 🔇";
    note(voiceMsg);
  });

  /* ------------------------------ agent mode ------------------------------
   * The 🤖 toggle sends the turn to /api/agent instead of /api/chat: JERVIS
   * may then use its bounded tools (search, knowledge, remember, note) and the
   * page shows the STEP TRAIL before the answer — every action visible, as the
   * agent contract requires. The phrase rides along when the session has one,
   * so the remember tool can write; without it the step honestly reports
   * "not_unlocked". */
  var agentMode = false;
  var agentBtn = document.getElementById("agentBtn");

  function sendAgent(text, t) {
    busy = true;
    gen += 1;
    var myGen = gen;
    sendBtn.disabled = true;
    input.value = "";
    input.style.height = "auto";
    hideStarters();
    bubble(text, "user");
    history.push({ role: "user", content: text });
    saveHistory();
    var wait = bubble("", "bot", true);
    wait.classList.add("typing");
    scrollDown();

    var headers = {
      "content-type": "application/json",
      authorization: "Bearer " + t
    };
    if (memPhrase) headers["x-jervis-owner-phrase"] = memPhrase;

    var agentCtl = new AbortController();
    var agentTimer = setTimeout(function () { agentCtl.abort(); }, 90000);
    fetch("/api/agent", {
      method: "POST",
      headers: headers,
      body: JSON.stringify({ messages: history.slice(-12) }),
      signal: agentCtl.signal
    })
      .then(function (res) { return res.json().then(function (b) { return { s: res.status, b: b }; }); })
      .then(function (o) {
        if (myGen !== gen) return;
        wait.remove();
        if (o.s !== 200) {
          failNote("Agent · " + o.s + " · " + ((o.b && (o.b.error || o.b.message)) || "မလုပ်နိုင်ပါ"), text);
          scrollDown();
          return;
        }
        (o.b.steps || []).forEach(function (st) {
          meta("🔧 " + st.tool + " · " + String(st.input || "").slice(0, 60) +
               " → " + String(st.result || "").slice(0, 90));
        });
        var replyEl = bubble(o.b.answer || "", "bot", true);
        if (o.b.answer) {
          history.push({ role: "assistant", content: o.b.answer });
          saveHistory();
          attachFeedback(replyEl);
        }
        stampTime(replyEl);
        speak(o.b.answer || "");
        scrollDown();
      })
      .catch(function () {
        if (myGen !== gen) return;
        wait.remove();
        failNote("ဆက်သွယ်၍ မရပါ — ကွန်ရက်/VPN စစ်ပြီး ထပ်စမ်းပါ", text);
        scrollDown();
      })
      .then(function () {
        clearTimeout(agentTimer);
        if (myGen !== gen) return;
        busy = false;
        sendBtn.disabled = false;
      });
  }

  /**
   * Feedback on an answer — the only honest form of "getting better".
   *
   * The model's weights do not change. What changes is what the next prompt says,
   * so the two controls here are deliberately different in kind:
   *   👍  records a preference, in the owner's words
   *   ✎   records a correction: "this is how it should have been said"
   * Both need the passphrase, because a correction is replayed into every future
   * answer and is therefore a durable change to how JERVIS talks.
   */
  function attachFeedback(bubbleEl) {
    var row = document.createElement("div");
    row.className = "fb";
    var good = document.createElement("button");
    good.textContent = "👍";
    good.title = "ကောင်းတယ် — မှတ်ထားမည်";
    var fix = document.createElement("button");
    fix.textContent = "✎";
    fix.title = "ပြင်ချင်တယ်";
    var copy = document.createElement("button");
    copy.textContent = "⧉";
    copy.title = "အဖြေ ကူးမည်";
    copy.addEventListener("click", function () {
      var text = bubbleEl.textContent || "";
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          function () { copy.textContent = "✓"; },
          function () { copy.textContent = "⧉"; }
        );
      }
    });
    good.addEventListener("click", function () {
      askText("ဘာကို ကောင်းတယ်လို့ ထင်လဲ?", "ဥပမာ: ဒီလို တိုတိုဖြေတာ ကောင်းတယ်")
        .then(function (rule) { if (rule) postStyle("preference", rule); });
    });
    fix.addEventListener("click", function () {
      askText("ဘယ်လို ဖြေသင့်လဲ?", "ဥပမာ: မြန်မာလို ရေးပြီး အင်္ဂလိပ်စကားလုံး မရောပါနဲ့")
        .then(function (rule) { if (rule) postStyle("correction", rule); });
    });
    row.appendChild(good);
    row.appendChild(fix);
    row.appendChild(copy);
    // Inserted after the bubble, not inside it: model output is a text node and
    // nothing else may live in it.
    bubbleEl.insertAdjacentElement("afterend", row);
    return row;
  }

  function postStyle(kind, rule) {
    var t = token();
    if (!t) return;
    askPhrase("မှတ်ထားရန် သော့စကား ရိုက်ပါ").then(function (p) {
      if (!p) return;
      fetch("/api/style", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + t,
          "x-jervis-owner-phrase": p
        },
        body: JSON.stringify({ kind: kind, rule: rule })
      })
        .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
        .then(function (o) {
          if (o.s === 200) note("မှတ်ထားပြီ။ နောက်အဖြေမှာ လိုက်နာမည်။");
          else if (o.s === 401) note("သော့စကား မမှန်ပါ။");
          else note("မှတ်၍ မရပါ။");
        })
        .catch(function () { note("ဆက်သွယ်၍ မရပါ။"); });
    });
  }

  /** Loads the style list. A missing database is named, not implied. */
  function loadStyle() {
    var t = token();
    if (!t) return;
    fetch("/api/style", { headers: { authorization: "Bearer " + t } })
      .then(function (r) { return r.json(); })
      .then(function (b) {
        if (!b) return;
        if (!b.database || !b.database.configured) {
          styleNote.textContent =
            "D1 database မရှိသေးလို့ ပြင်ဆင်ချက်တွေ သိမ်း၍ မရပါ။ " +
            "Cloudflare Dashboard → Storage & Databases → D1 → Create (jervis-memory) ဖန်တီးပြီး binding ဖွင့်ပါ။";
          return;
        }
        styleList.textContent = "";
        var c = b.corrections || [];
        var p = b.preferences || [];
        styleNote.textContent = "ပြင်ဆင်ချက် " + c.length + " ခု · နှစ်သက်ချက် " + p.length + " ခု";
        c.concat(p).forEach(function (rule) {
          var row = document.createElement("div");
          row.className = "fact";
          var span = document.createElement("span");
          span.textContent = rule;
          row.appendChild(span);
          styleList.appendChild(row);
        });
      })
      .catch(function () { styleNote.textContent = "ဖတ်၍ မရပါ။"; });
  }

  /**
   * The self-check, shown as it is.
   *
   * A failing check is displayed WITH its fix, not folded into a generic error:
   * the point is that the owner can see the fault and act on it. Applying repairs
   * is a separate press, because every repair is a deletion.
   */
  function renderCheck(report) {
    checkList.textContent = "";
    checkNote.textContent = (report && report.headline) || "";
    ((report && report.checks) || []).forEach(function (c) {
      if (c.state === "pass") return;
      var row = document.createElement("div");
      row.className = "fact";
      var badge = document.createElement("b");
      badge.textContent = c.state === "fail" ? "✕ " : "! ";
      var what = document.createElement("span");
      what.textContent = c.detail;
      row.appendChild(badge);
      row.appendChild(what);
      checkList.appendChild(row);
      if (c.fix) {
        var fix = document.createElement("small");
        // textContent: a fix line can contain a command the owner will copy, and
        // the page must never interpret text that came from a check.
        fix.textContent = c.fix;
        row.appendChild(fix);
      }
    });
    if (!checkList.children.length) {
      var clean = document.createElement("div");
      clean.className = "fact";
      clean.textContent = "အားလုံး ကောင်းနေတယ်။ စစ်ဆေးချက် အားလုံး အောင်တယ်။";
      checkList.appendChild(clean);
    }
    if (report && report.scope) {
      var scope = document.createElement("small");
      scope.textContent = report.scope;
      checkList.appendChild(scope);
    }
  }

  function runCheck(apply) {
    var t = token();
    if (!t) return;
    var ready = apply ? askPhrase("ပြင်ဆင်ရန် သော့စကား ရိုက်ပါ") : Promise.resolve(null);
    ready.then(function (p) {
      if (apply && !p) return;
      var headers = { authorization: "Bearer " + t };
      var init = { method: apply ? "POST" : "GET", headers: headers };
      if (apply) {
        headers["content-type"] = "application/json";
        headers["x-jervis-owner-phrase"] = p;
        init.body = "{}";
      }
      return fetch("/api/selfcheck", init)
        .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
        .then(function (o) {
          if (o.s !== 200) {
            checkNote.textContent = "စစ်၍ မရပါ (" + o.s + ") · " + ((o.b && o.b.error) || "");
            return;
          }
          if (apply && o.b.applied) {
            checkNote.textContent = o.b.note || "";
            runCheck(false);
            return;
          }
          renderCheck(o.b);
        })
        .catch(function () { checkNote.textContent = "ဆက်သွယ်၍ မရပါ။"; });
    });
  }

  /** Loads the stored style rules. A missing database is named, not implied. */
  function loadStyle() {
    var t = token();
    if (!t) return;
    fetch("/api/style", { headers: { authorization: "Bearer " + t } })
      .then(function (r) { return r.json(); })
      .then(function (b) {
        if (!b) return;
        if (!b.database || !b.database.configured) {
          styleNote.textContent =
            "D1 database မရှိသေးလို့ ပြင်ဆင်ချက်တွေ သိမ်း၍ မရပါ။ " +
            "Cloudflare Dashboard → Storage & Databases → D1 → Create (jervis-memory) ဖန်တီးပြီး binding ဖွင့်ပါ။";
          return;
        }
        styleList.textContent = "";
        var c = b.corrections || [];
        var pp = b.preferences || [];
        styleNote.textContent = "ပြင်ဆင်ချက် " + c.length + " ခု · နှစ်သက်ချက် " + pp.length + " ခု";
        c.concat(pp).forEach(function (rule) {
          var row = document.createElement("div");
          row.className = "fact";
          var span = document.createElement("span");
          // textContent, never innerHTML: a rule is text the owner typed, and the
          // page must not become an interpreter for it.
          span.textContent = rule;
          row.appendChild(span);
          styleList.appendChild(row);
        });
        if (!c.length && !pp.length) {
          styleNote.textContent = "ဘာမှ မမှတ်ထားသေးပါ။ အဖြေတစ်ခုအောက်က ✎ ကို နှိပ်ပါ။";
        }
      })
      .catch(function () { styleNote.textContent = "ဖတ်၍ မရပါ။"; });
  }

  function loadStudy() {
    var t = token();
    if (!t) return;
    fetch("/api/study", { headers: { authorization: "Bearer " + t } })
      .then(function (r) { return r.json(); })
      .then(function (b) {
        studyList.textContent = "";
        var notes = (b && b.notes) || [];
        if (!b.database || !b.database.configured) {
          studyNote.textContent =
            "D1 database မရှိသေးလို့ လေ့လာမှု မှတ်စု သိမ်း၍ မရပါ။ " +
            "Cloudflare Dashboard → Storage & Databases → D1 → Create (jervis-memory) ဖန်တီးပြီး binding ဖွင့်ပါ။";
          return;
        }
        if (!notes.length) {
          studyNote.textContent = "ဘာမှ မစုဆောင်းရသေးပါ။ နေ့စဉ် ၀၈:၃၀ (ရန်ကုန်) တွင် ကိုယ်တိုင် လေ့လာမည်။";
          return;
        }
        studyNote.textContent = notes.length + " ခု · လေ့လာထားသည်";
        // D — lessons: every collected note IS a lesson from the nightly teach
        // loop, so the list is numbered like a course. Oldest is lesson 1; the
        // newest is named at the top so "today's lesson" needs no scrolling.
        var ordered = notes.slice().sort(function (a, b) {
          return String(a.learned_at || "").localeCompare(String(b.learned_at || ""));
        });
        var total = ordered.length;
        if (total) {
          var hero = document.createElement("div");
          hero.className = "fact";
          var heroLabel = document.createElement("b");
          heroLabel.textContent = "သင်ခန်းစာ " + total;
          var heroTitle = document.createElement("span");
          heroTitle.textContent = (ordered[total - 1].title || "").slice(0, 90);
          hero.appendChild(heroLabel);
          hero.appendChild(heroTitle);
          studyList.appendChild(hero);
        }
        ordered.forEach(function (n, i) {
          var row = document.createElement("div");
          row.className = "fact";
          var topic = document.createElement("b");
          topic.textContent = "သင်ခန်းစာ " + (i + 1);
          var title = document.createElement("span");
          title.textContent = (n.topic || "") + " — " + (n.title || "");
          var when = document.createElement("small");
          when.textContent = String(n.learned_at || "").slice(0, 10);
          row.appendChild(topic);
          row.appendChild(title);
          row.appendChild(when);
          studyList.appendChild(row);
        });
      })
      .catch(function () { studyNote.textContent = "ဖတ်၍ မရပါ။"; });
  }

  function meta(text) {
    var el = document.createElement("div");
    el.className = "meta";
    el.textContent = text;
    log.appendChild(el);
    return el;
  }

  /* --------------------------------- dialogs ------------------------------
   * Every prompt and confirmation is an in-page sheet — the old prompt() and
   * confirm() browser chrome is unstyleable and freezes the whole tab
   * view on mobile, which is exactly what "rough" feels like. Same questions,
   * same answers, a proper surface. */
  function askText(title, placeholder, opts) {
    return new Promise(function (resolve) {
      var opener = document.activeElement;
      var back = document.createElement("div");
      back.className = "sheet-back";
      var sheet = document.createElement("div");
      sheet.className = "sheet";
      sheet.setAttribute("role", "dialog");
      sheet.setAttribute("aria-modal", "true");
      sheet.setAttribute("aria-label", title);
      var h = document.createElement("div");
      h.className = "sheet-title";
      h.textContent = title;
      var input = document.createElement("input");
      input.className = "sheet-input";
      input.placeholder = placeholder || "";
      input.setAttribute("aria-label", title);
      if (opts && opts.secret) {
        input.type = "password";
        input.autocomplete = "off";
      }
      var row = document.createElement("div");
      row.className = "row";
      var ok = document.createElement("button");
      ok.textContent = "OK";
      var cancel = document.createElement("button");
      cancel.className = "ghost";
      cancel.textContent = "မလုပ်တော့ပါ";
      function done(value) {
        if (back.parentNode) back.parentNode.removeChild(back);
        if (opener && opener.focus) { try { opener.focus(); } catch (e) { /* gone */ } }
        resolve(value);
      }
      ok.addEventListener("click", function () { done(input.value); });
      cancel.addEventListener("click", function () { done(null); });
      input.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" && !ev.isComposing && ev.keyCode !== 229) done(input.value);
      });
      /* Sheet-level keys (ARIA APG modal dialog pattern): Escape closes, Tab
         cycles inside the sheet. Listened on the backdrop so the keys work no
         matter which control holds focus, and focus returns to the opener. */
      back.addEventListener("keydown", function (ev) {
        if (ev.key === "Escape") { ev.preventDefault(); done(null); return; }
        if (ev.key !== "Tab") return;
        var list = sheet.querySelectorAll("button, input");
        if (!list.length) return;
        var first = list[0];
        var last = list[list.length - 1];
        if (!sheet.contains(document.activeElement)) { ev.preventDefault(); first.focus(); }
        else if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
        else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
      });
      row.appendChild(ok);
      row.appendChild(cancel);
      sheet.appendChild(h);
      sheet.appendChild(input);
      sheet.appendChild(row);
      back.appendChild(sheet);
      back.addEventListener("click", function (ev) { if (ev.target === back) done(null); });
      document.body.appendChild(back);
      input.focus();
    });
  }

  function askConfirm(title) {
    return new Promise(function (resolve) {
      var opener = document.activeElement;
      var back = document.createElement("div");
      back.className = "sheet-back";
      var sheet = document.createElement("div");
      sheet.className = "sheet";
      sheet.setAttribute("role", "dialog");
      sheet.setAttribute("aria-modal", "true");
      sheet.setAttribute("aria-label", title);
      var h = document.createElement("div");
      h.className = "sheet-title";
      h.textContent = title;
      var row = document.createElement("div");
      row.className = "row";
      var yes = document.createElement("button");
      yes.textContent = "ဟုတ်ကဲ့၊ ဖျက်မည်";
      var no = document.createElement("button");
      no.className = "ghost";
      no.textContent = "မလုပ်တော့ပါ";
      function done(value) {
        if (back.parentNode) back.parentNode.removeChild(back);
        if (opener && opener.focus) { try { opener.focus(); } catch (e) { /* gone */ } }
        resolve(value);
      }
      yes.addEventListener("click", function () { done(true); });
      no.addEventListener("click", function () { done(false); });
      /* Same modal-key contract as askText: Escape cancels, Tab stays inside. */
      back.addEventListener("keydown", function (ev) {
        if (ev.key === "Escape") { ev.preventDefault(); done(false); return; }
        if (ev.key !== "Tab") return;
        var list = sheet.querySelectorAll("button, input");
        if (!list.length) return;
        var first = list[0];
        var last = list[list.length - 1];
        if (!sheet.contains(document.activeElement)) { ev.preventDefault(); first.focus(); }
        else if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
        else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
      });
      row.appendChild(yes);
      row.appendChild(no);
      sheet.appendChild(h);
      sheet.appendChild(row);
      back.appendChild(sheet);
      back.addEventListener("click", function (ev) { if (ev.target === back) done(false); });
      document.body.appendChild(back);
      // Initial focus on the least destructive action (ARIA APG alert-dialog
      // guidance): confirming here destroys data, cancelling does not.
      no.focus();
    });
  }

  function note(text) {
    var el = document.createElement("div");
    el.className = "toast";
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(function () { el.classList.add("show"); }, 10);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 6000);
    return el;
  }

  /* Persistent failure record + manual retry (accepted finding, Design Arena
     round da-2026-11-27-002): a transient toast must never be the only trace of
     a failed turn, and a silently vanished bubble is worse than an error.
     /api/chat is a stateless completion relay (no tools, no stored side
     effects), so a retry cannot repeat an action -- it only spends tokens
     again, which is the owner's call. The unanswered user turn is popped so the
     retry is one clean turn in the history. */
  function attachRetry(anchor, retryText) {
    var b = document.createElement("button");
    b.className = "ghost";
    b.style.marginTop = "8px";
    b.setAttribute("aria-label", "ထပ်စမ်းမည်");
    b.textContent = "↻ ထပ်စမ်း";
    b.addEventListener("click", function () {
      if (busy) {
        note("ဖြေဆဲ ဖြစ်နေသည် — ခဏစောင့်ပါ။");
        return;
      }
      if (history.length && history[history.length - 1].role === "user") history.pop();
      input.value = retryText;
      send();
    });
    anchor.appendChild(b);
    return b;
  }

  function failNote(message, retryText) {
    var el = bubble(message, "note", false);
    sieve("ယို", message);
    if (retryText) attachRetry(el, retryText);
    scrollDown();
    return el;
  }

  /* Persistent verdict: right says right, wrong says wrong (owner requirement).
     Same channel as failNote — the conversation log — because that is the only
     surface that does not disappear while the owner is still looking at it. */
  function resultNote(good, message) {
    var el = bubble(message, good ? "note good" : "note bad", false);
    if (!good) sieve("ယို", message);
    scrollDown();
    return el;
  }

  /* ---- ERROR SIEVE (ဇကာ) ------------------------------------------------
     One funnel that catches errors by itself, as the owner asked. failNote and
     resultNote(false) both pour into it, so every failure that reached the
     owner's eyes is listed below with a time and a kind — and the list is a
     live diagnostic, not an audit log: it lives as long as the tab does. */
  var SIEVE_MAX = 40;
  var sieveLog = [];
  var buildHash = "?";
  function sieve(kind, message) {
    try {
      sieveLog.push({
        t: new Date().toTimeString().slice(0, 8),
        k: kind,
        m: String(message).slice(0, 140)
      });
      if (sieveLog.length > SIEVE_MAX) sieveLog.shift();
      renderSieve();
    } catch (e) { /* the sieve must never break the page */ }
  }
  function renderSieve() {
    var list = document.getElementById("sieveList");
    if (!list) return;
    list.textContent = "";
    if (!sieveLog.length) {
      var none = document.createElement("div");
      none.className = "hint";
      none.textContent = "အမှား မရှိပါ — စိမ်းစို";
      list.appendChild(none);
    }
    for (var i = sieveLog.length - 1; i >= 0; i -= 1) {
      var row = document.createElement("div");
      row.className = "hint";
      row.textContent = sieveLog[i].t + " · " + sieveLog[i].k + " · " + sieveLog[i].m;
      list.appendChild(row);
    }
    var head = document.getElementById("sieveHead");
    if (head) head.textContent = "error ဇကာ · build " + buildHash + " · " + sieveLog.length + " ခု";
  }

  /**
   * Keeps the conversation history inside the Worker's body limit.
   *
   * MEASURED DEFECT THIS FIXES
   * Each photo is up to 600 kB of base64 and was kept in the history array
   * forever, and that array is resent on every turn. Two photos put the request body at
   * 1,229,038 characters against a 750,000-byte limit, so from then on EVERY
   * message failed with 413 -- including plain text questions -- and the error
   * blamed the image the owner had not sent. The chat was permanently broken
   * with no way back except reloading the page.
   *
   * Old images are replaced with a short placeholder rather than dropped: the
   * shape of the conversation stays (the model still sees that a picture was
   * sent and what was asked about it), only the pixels go. The newest turns are
   * never touched, so following up on the photo just sent always works.
   */
  // 640 KiB of history plus the question text and JSON wrapper stays under the
  // Worker's 750,000-byte limit. One full-size photo (600 KiB before base64,
  // ~614 kB of characters) fits; two never can, which is the point.
  var HISTORY_BUDGET = 640 * 1024;

  function historySize() {
    return JSON.stringify(history).length;
  }

  function pruneHistory(keepFrom) {
    if (historySize() <= HISTORY_BUDGET) return false;
    var changed = false;
    for (var i = 0; i < history.length - keepFrom; i += 1) {
      var m = history[i];
      if (!m || !Array.isArray(m.content)) continue;
      var hasImage = false;
      for (var j = 0; j < m.content.length; j += 1) {
        if (m.content[j] && m.content[j].type === "image") hasImage = true;
      }
      if (!hasImage) continue;
      m.content = m.content.map(function (part) {
        return part && part.type === "image" ? { type: "text", text: "[ပုံ · နေရာလွတ်ရန် ဖျက်လိုက်သည်]" } : part;
      });
      changed = true;
      if (historySize() <= HISTORY_BUDGET) break;
    }
    return changed;
  }

  function scrollDown() {
    log.scrollTop = log.scrollHeight;
  }

  /* Conditional auto-follow (accepted finding, Design Arena round
     da-2026-11-27-001): the stream used to yank the view to the bottom on every
     token, which threw away the place of anyone reading an earlier message.
     Follow only while the reader is already near the bottom; otherwise hold
     their place and offer a jump control. */
  function nearBottom() {
    return log.scrollHeight - log.scrollTop - log.clientHeight < 96;
  }
  var jumpEl = null;
  function showJump() {
    if (!jumpEl) {
      jumpEl = document.createElement("button");
      jumpEl.className = "jump";
      jumpEl.setAttribute("aria-label", "အောက်ဆုံးသို့ သွားမည်");
      jumpEl.textContent = "⬇ အောက်ဆုံး သို့";
      jumpEl.addEventListener("click", function () { scrollDown(); hideJump(); });
      document.body.appendChild(jumpEl);
    }
    jumpEl.hidden = false;
  }
  function hideJump() { if (jumpEl) jumpEl.hidden = true; }
  function followScroll() {
    if (nearBottom()) { scrollDown(); hideJump(); } else { showJump(); }
  }
  log.addEventListener("scroll", function () { if (nearBottom()) hideJump(); });

  function setChip(text, cls) {
    statusEl.textContent = text;
    statusEl.className = "chip" + (cls ? " " + cls : "");
  }

  /**
   * Owner unlock, client side.
   *
   * The phrase is verified by the Worker at /api/owner/unlock; nothing here can
   * grant access even if the code is edited in devtools, because the server
   * re-checks the phrase on every /api/chat request. This block only remembers
   * the result so the UI can stop asking and the next messages can be sent
   * already unlocked.
   *
   * Kept in MEMORY, not localStorage: a phone that is handed to someone else
   * must not stay unlocked. Reloading costs one phrase, which is the point.
   */
  var unlockedName = null;
  var unlockAvailable = false;
  var lockEl = document.getElementById("lock");
  var unlockPanel = document.getElementById("unlockPanel");
  var phraseEl = document.getElementById("phrase");

  function setLockUI(state) {
    if (!unlockAvailable) { lockEl.hidden = true; return; }
    lockEl.hidden = false;
    if (state === "unlocked") {
      lockEl.textContent = "🔓" + (unlockedName ? " " + unlockedName : "");
      lockEl.className = "chip lock on";
      lockEl.title = "ပိုင်ရှင် ဖွင့်ပြီး";
    } else {
      lockEl.textContent = "🔒";
      lockEl.className = "chip lock";
      lockEl.title = "သော့စကား ဖွင့်ရန်";
    }
  }

  function unlockWith(phrase) {
    var t = token();
    if (!t) { setupEl.hidden = false; return Promise.resolve(false); }
    return fetch("/api/owner/unlock", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + t },
      body: JSON.stringify({ phrase: phrase })
    })
      .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
      .then(function (o) {
        if (o.s === 200 && o.b && o.b.unlocked) {
          unlockedName = o.b.owner_name || null;
          setLockUI("unlocked");
          unlockPanel.hidden = true;
          phraseEl.value = "";
          resultNote(true, "✅ သော့စကား မှန်ပါသည် — ပိုင်ရှင် ဖွင့်ပြီးပါပြီ။");
          return true;
        }
        if (o.s === 429) { resultNote(false, "❌ ကြိုးစားမှု များလွန်းသည်။ ခဏစောင့်ပြီး ပြန်ကြိုးစားပါ။"); return false; }
        if (o.s === 503) { resultNote(false, "❌ ဒီ deployment မှာ သော့စကား မသတ်မှတ်ရသေးပါ။"); return false; }
        resultNote(false, "❌ သော့စကား မှားပါသည် — စာလုံး ပြန်စစ်ပြီး ထပ်ကြိုးစားပါ။");
        phraseEl.focus();
        return false;
      })
      .catch(function () { resultNote(false, "❌ ဆက်သွယ်၍ မရပါ။ အင်တာနက် စစ်ပြီး ပြန်ကြိုးစားပါ။"); return false; });
  }

  /* ----------------------------- memory (facts) -----------------------------
   * The owner's lifelong memory, shown as a list they can correct and delete.
   *
   * The passphrase is asked for again here even when the tab is unlocked: writing
   * a fact that outlives every conversation is a different act from asking a
   * question, and it is the one that would let whoever is holding the phone
   * rewrite the owner's persistent memory. It is held in this function's variable
   * for one request only -- never stored, never logged.
   */
  var checkPanel = document.getElementById("checkPanel");
  var checkList = document.getElementById("checkList");
  var checkNote = document.getElementById("checkNote");
  var stylePanel = document.getElementById("stylePanel");
  var styleList = document.getElementById("styleList");
  var styleNote = document.getElementById("styleNote");
  var studyPanel = document.getElementById("studyPanel");
  var studyList = document.getElementById("studyList");
  var studyNote = document.getElementById("studyNote");
  var memPanel = document.getElementById("memPanel");
  var memList = document.getElementById("memList");
  var memNote = document.getElementById("memNote");
  var memKey = document.getElementById("memKey");
  var memVal = document.getElementById("memVal");
  var memPhrase = null;

  function askPhrase(what) {
    if (memPhrase) return Promise.resolve(memPhrase);
    return askText(what || "မှတ်ဉာဏ် ပြောင်းရန် သော့စကား ရိုက်ပါ", "", { secret: true })
      .then(function (v) {
        if (v) memPhrase = v;
        return memPhrase;
      });
  }

  /**
   * THE BRAIN PANEL.
   *
   * Reads /api/brain first, because it works on every deployment: a Durable Object
   * needs no setup step, while D1 has to be created by hand and on this deployment
   * has not been. Only if the brain binding is absent does it fall back to the D1
   * facts route.
   *
   * The panel also shows the COUNTERS and the ACTIVE LESSONS, because "it learns"
   * is a claim the owner should be able to audit. A lesson shown here is a sentence
   * the Worker chose from a fixed list after counting outcomes -- the panel says so
   * rather than implying the model taught itself.
   */
  function loadFacts() {
    var t = token();
    if (!t) return;
    var phrase = memPhrase;
    var headers = { authorization: "Bearer " + t };
    if (phrase) headers["x-jervis-owner-phrase"] = phrase;

    fetch("/api/brain", { headers: headers })
      .then(function (r) { return r.json(); })
      .then(function (b) {
        memList.textContent = "";
        if (b && b.scope === "disabled") return loadFactsFromD1();

        if (!b || b.facts_locked) {
          memNote.textContent =
            "မှတ်ဉာဏ် ကို သော့စကား မပေးရင် မဖတ်နိုင်ပါ။ (စစ်ချက်/သင်ခန်းစာများကို ပြထားသည်)";
        } else if (!b.facts || !b.facts.length) {
          memNote.textContent = "ဘာမှ မမှတ်ထားသေးပါ။ အောက်မှာ ထည့်ပါ — D1 မလိုပါ။";
        } else {
          memNote.textContent = b.facts.length + " ခု မှတ်ထားသည် · ဦးနှောက် အမြဲ အလုပ်လုပ်နေသည်";
          b.facts.forEach(function (f) {
            var row = document.createElement("div");
            row.className = "fact";
            var k = document.createElement("b");
            k.textContent = f.key;
            var v = document.createElement("span");
            // textContent, never innerHTML: a stored fact is text the owner typed.
            v.textContent = f.value;
            var del = document.createElement("button");
            del.textContent = "×";
            del.title = "ဖျက်မည်";
            del.addEventListener("click", function () { forgetBrainFact(f.key); });
            row.appendChild(k);
            row.appendChild(v);
            row.appendChild(del);
            memList.appendChild(row);
          });
        }

        // Counters and lessons: the audit view of "it is improving".
        var boxes = document.getElementById("brainStats");
        boxes.textContent = "";
        if (b && b.counters) {
          var line = document.createElement("div");
          line.className = "hint";
          line.textContent =
            "စကားပြောချက် " + b.counters.turns + " ခု · ပြင်ဆင်ချက် " + b.counters.corrections + " ခု";
          boxes.appendChild(line);
        }
        if (b && b.lessons && b.lessons.length) {
          var lessons = document.createElement("div");
          lessons.className = "hint";
          lessons.textContent =
            "သင်ယူထားသည် " + b.lessons.length + " ချက် (စက်က ရေတွက်ပြီး ရွေးထားသည်၊ model မရေးပါ): " +
            b.lessons.join(", ");
          boxes.appendChild(lessons);
        }
        loadReminders();
      })
      .catch(function () { memNote.textContent = "ဖတ်၍ မရပါ။"; });
  }

  /** Only reached when the brain binding is absent on the deployment. */
  function loadFactsFromD1() {
    var t = token();
    if (!t) return;
    fetch("/api/facts", { headers: { authorization: "Bearer " + t } })
      .then(function (r) { return r.json(); })
      .then(function (b) {
        memList.textContent = "";
        if (!b.database || !b.database.configured) {
          memNote.textContent =
            "ဦးနှောက် binding မရှိသေးပါ။ deploy အသစ်တစ်ခု လိုအပ်သည် (BRAIN + migration v2)။";
          return;
        }
        var facts = b.facts || [];
        memNote.textContent = facts.length ? facts.length + " ခု မှတ်ထားသည်" : "ဘာမှ မမှတ်ထားသေးပါ။";
        facts.forEach(function (f) {
          var row = document.createElement("div");
          row.className = "fact";
          var k = document.createElement("b");
          k.textContent = f.key;
          var v = document.createElement("span");
          v.textContent = f.value;
          row.appendChild(k);
          row.appendChild(v);
          memList.appendChild(row);
        });
        loadReminders();
      })
      .catch(function () { memNote.textContent = "ဖတ်၍ မရပါ။"; });
  }

  function forgetBrainFact(key) {
    var t = token();
    if (!t) return;
    askPhrase().then(function (p) {
      if (!p) return;
      fetch("/api/brain", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + t,
          "x-jervis-owner-phrase": p
        },
        body: JSON.stringify({ key: key })
      })
        .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
        .then(function (o) {
          if (o.s !== 200) { memPhrase = null; memNote.textContent = "သော့စကား မမှန်ပါ။"; return; }
          loadFacts();
        })
        .catch(function () { memNote.textContent = "ဖျက်၍ မရပါ။"; });
    });
  }

  /* Reminders — shown with the facts because they are the same kind of thing:
   * personal, phrase-protected writes the owner must be able to see and delete.
   * Delivery happens once on a chat turn; this is the full list, due or not. */
  function loadReminders() {
    var t = token();
    if (!t) return;
    fetch("/api/reminders", { headers: { authorization: "Bearer " + t } })
      .then(function (r) { return r.json(); })
      .then(function (b) {
        var list = (b && b.reminders) || [];
        if (!list.length) return;
        var head = document.createElement("div");
        head.className = "hint";
        head.textContent = "သတိပေးချက် " + list.length + " ခု (ရလာရင် စကားပြောရာတွင် တစ်ခါ ပြပါမည်)";
        memList.appendChild(head);
        list.forEach(function (rm) {
          var row = document.createElement("div");
          row.className = "fact";
          var k = document.createElement("b");
          k.textContent = String(rm.due_at || "").slice(0, 10);
          var v = document.createElement("span");
          v.textContent = rm.note;
          var del = document.createElement("button");
          del.textContent = "×";
          del.title = "ဖျက်မည်";
          del.addEventListener("click", function () { forgetReminder(rm.id); });
          row.appendChild(k);
          row.appendChild(v);
          row.appendChild(del);
          memList.appendChild(row);
        });
      })
      .catch(function () { /* reminders are optional; the panel still works */ });
  }

  function forgetReminder(id) {
    var t = token();
    if (!t) return;
    askPhrase().then(function (p) {
      if (!p) return;
      fetch("/api/reminders?id=" + encodeURIComponent(id), {
        method: "DELETE",
        headers: { authorization: "Bearer " + t, "x-jervis-owner-phrase": p }
      })
        .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
        .then(function (o) {
          if (o.s === 200) {
            note("ဖျက်ပြီးပါပြီ။");
            loadFacts();
          } else if (o.s === 401) note("သော့စကား မမှန်ပါ။");
          else note("ဖျက်၍ မရပါ။");
        })
        .catch(function () { note("ဆက်သွယ်၍ မရပါ။"); });
    });
  }

  function forgetFact(key) {
    var t = token();
    if (!t) return;
    askPhrase().then(function (p) {
      if (!p) return;
      fetch("/api/facts", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + t,
          "x-jervis-owner-phrase": p
        },
        body: JSON.stringify({ key: key })
      })
        .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
        .then(function (o) {
          if (o.s !== 200) {
            memPhrase = null;
            memNote.textContent = o.s === 401 ? "သော့စကား မမှန်ပါ။" : "ဖျက်၍ မရပါ။";
            return;
          }
          loadFacts();
        })
        .catch(function () { memNote.textContent = "ဖျက်၍ မရပါ။"; });
    });
  }

  /* ------------------------------ builder (code) ---------------------------
   * The code JERVIS writes by itself: built, checked and stored as versions.
   *
   * Every artifact row shows the real stored code with two one-tap actions --
   * Copy and Download -- plus Improve (writes version N+1, keeps the old one)
   * and Delete. Nothing here RUNS the code and nothing pretends to: the panel
   * says "စစ်ပြီး" only because the Worker's mechanical checks passed.
   */
  var builderPanel = document.getElementById("builderPanel");
  var buildList = document.getElementById("buildList");
  var buildNote = document.getElementById("buildNote");
  var buildPrompt = document.getElementById("buildPrompt");
  var buildLang = document.getElementById("buildLang");
  var buildPresets = document.getElementById("buildPresets");

  /** Preset chips — rendered from the server's frozen list, one tap fills the prompt. */
  function renderPresets(presets) {
    buildPresets.textContent = "";
    (presets || []).forEach(function (p) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "ghost";
      chip.textContent = p.label;
      chip.addEventListener("click", function () {
        buildPrompt.value = p.prompt;
        if (p.language) buildLang.value = p.language;
        for (var i = 0; i < buildPresets.children.length; i += 1) {
          buildPresets.children[i].classList.remove("on");
        }
        chip.classList.add("on");
        buildNote.textContent = "preset ရွေးပြီး — ပြင်ချင်ရင် စာကြည့်ပြီး ရေးခိုင်းပါ။";
      });
      buildPresets.appendChild(chip);
    });
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { buildNote.textContent = "ကူးပြီးပါပြီ — နေရာမှာ ထည့်လို့ ရပါပြီ။"; },
        function () { buildNote.textContent = "ကူး၍ မရပါ — စာသားကို ကိုင်ပြီး Select All နှိပ် ကူးပါ။"; }
      );
      return;
    }
    buildNote.textContent = "ကူး၍ မရပါ — စာသားကို ကိုင်ပြီး Select All နှိပ် ကူးပါ။";
  }

  function downloadArtifact(a) {
    try {
      var blob = new Blob([a.code || ""], { type: "text/plain;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = (a.path || "jervis-code").split("/").pop();
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      buildNote.textContent = "ဒေါင်းပါမည် · " + link.download;
    } catch (e) {
      buildNote.textContent = "ဒေါင်း၍ မရပါ — Copy ကို သုံးပါ။";
    }
  }

  function builderWrite(path, body, done) {
    var t = token();
    if (!t) return;
    askPhrase("ကုဒ် တည်ဆောက်ရန် သော့စကား ရိုက်ပါ").then(function (p) {
      if (!p) return;
      buildNote.textContent = "လုပ်ဆောင်နေသည်… (စက္ကန့်အနည်းငယ် ကြာနိုင်သည်)";
      fetch(path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + t,
          "x-jervis-owner-phrase": p
        },
        body: JSON.stringify(body)
      })
        .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
        .then(function (o) {
          if (o.s !== 200) {
            memPhrase = null;
            buildNote.textContent = (o.b && (o.b.error || o.b.message)) || "မလုပ်နိုင်သေးပါ။";
            return;
          }
          buildNote.textContent = (o.b && o.b.status) || "ပြီးပါပြီ။";
          if (done) done(o.b);
          loadBuilder();
        })
        .catch(function () { buildNote.textContent = "ဆက်သွယ်၍ မရပါ။"; });
    });
  }

  function loadBuilder() {
    var t = token();
    if (!t) return;
    fetch("/api/builder", { headers: { authorization: "Bearer " + t } })
      .then(function (r) { return r.json(); })
      .then(function (b) {
        buildList.textContent = "";
        renderPresets(b.presets);
        if (!b.database || !b.database.configured) {
          buildNote.textContent = "memory (D1) မချိတ်ရသေး၍ ကုဒ် မသိမ်းနိုင်သေးပါ။";
          return;
        }
        var items = b.artifacts || [];
        buildNote.textContent = items.length
          ? items.length + " ခု ရှိသည် · အသစ်ဆုံး အပေါ်တွင် · မျိုးဆက်အလိုက် သိမ်းထားသည်"
          : "ကုဒ် မရှိသေးပါ — အောက်တွင် ရေးခိုင်းနိုင်သည်၊ သို့မဟုတ် ညတိုင်း ကိုယ့်ဘာသာ ရေးပါမည်။";
        items.forEach(function (a) {
          var row = document.createElement("div");
          row.className = "fact";
          var head = document.createElement("b");
          head.textContent = a.path + " v" + a.version;
          var meta = document.createElement("small");
          var checks = a.checks || {};
          meta.textContent = (a.language || "") + " · " + (a.created_at || "").slice(0, 10) +
            " · စစ်ဆေးမှု: " + (checks.syntax_probe === "pass" ? "syntax အောင်" :
              checks.syntax_probe === "skipped" ? "syntax မစစ်နိုင် (interpreter မရှိ)" : "အထွေထွေ စစ်ဆေးမှုဖြင့်သာ") +
            (a.replaces ? " · အဟောင်းတစ်ခုကို ပြင်ထားသည်" : "");
          row.appendChild(head);
          row.appendChild(meta);

          var box = document.createElement("div");
          box.className = "codebox";
          var pre = document.createElement("pre");
          pre.textContent = a.code || "";
          box.appendChild(pre);
          var acts = document.createElement("div");
          acts.className = "row";
          var copy = document.createElement("button");
          copy.className = "ghost";
          copy.textContent = "ကူးမည်";
          copy.addEventListener("click", function () { copyText(a.code || ""); });
          var dl = document.createElement("button");
          dl.className = "ghost";
          dl.textContent = "ဒေါင်းမည်";
          dl.addEventListener("click", function () { downloadArtifact(a); });
          var imp = document.createElement("button");
          imp.className = "ghost";
          imp.textContent = "ပြင်စေမည်";
          imp.addEventListener("click", function () {
            builderWrite("/api/builder/improve", { id: a.id });
          });
          var del = document.createElement("button");
          del.className = "ghost";
          del.textContent = "ဖျက်မည်";
          del.addEventListener("click", function () {
            askConfirm(a.path + " v" + a.version + " ကို ဖျက်မှာ သေချာလား?").then(function (yes) {
              if (!yes) return;
              // DELETE needs its own call shape; do it directly.
              var t2 = token();
              if (!t2) return;
              askPhrase("ကုဒ် ဖျက်ရန် သော့စကား ရိုက်ပါ").then(function (p2) {
                if (!p2) return;
                fetch("/api/builder", {
                  method: "DELETE",
                  headers: {
                    "content-type": "application/json",
                    authorization: "Bearer " + t2,
                    "x-jervis-owner-phrase": p2
                  },
                  body: JSON.stringify({ id: a.id })
                })
                  .then(function (r) { return r.json().then(function (bb) { return { s: r.status, b: bb }; }); })
                  .then(function (o) {
                    if (o.s !== 200) { memPhrase = null; buildNote.textContent = "ဖျက်၍ မရပါ။"; return; }
                    loadBuilder();
                  })
                  .catch(function () { buildNote.textContent = "ဖျက်၍ မရပါ။"; });
              });
            });
          });
          acts.appendChild(copy);
          acts.appendChild(dl);
          acts.appendChild(imp);
          acts.appendChild(del);
          box.appendChild(acts);
          row.appendChild(box);
          buildList.appendChild(row);
        });
      })
      .catch(function () { buildNote.textContent = "ဖတ်၍ မရပါ။"; });
  }

  var aiKeyNoticed = false;

  function checkHealth() {
    fetch("/api/health", { headers: { accept: "application/json" } })
      .then(function (r) { return r.json(); })
      .then(function (h) {
        var a = h.auth || {};
        var env = h.environment || "?";
        // Which build is live, said on the page itself. Two URLs serving
        // different code caused a day of confusion; this number ends it.
        buildHash = (h.build && h.build.ui_hash) ? String(h.build.ui_hash).slice(0, 7) : "?";
        var foot = document.getElementById("buildFoot");
        if (foot) foot.textContent = "build " + buildHash;
        renderSieve();
        // Whether an unlock is even possible is a deployment fact, so it comes
        // from health rather than from guessing in the page.
        unlockAvailable = Boolean(h.owner && h.owner.state === "available");
        setLockUI(unlockedName ? "unlocked" : "locked");
        if (a.state === "enforced") {
          setChip(env + " · လုံခြုံပြီး", "on");
        } else if (a.state === "disabled") {
          setChip(env + " · token မရှိ", "err");
          setupEl.hidden = false;
        } else if (a.state === "open") {
          setChip(env + " · ဖွင့်ထား", "off");
        } else {
          setChip(env, "");
        }
        var p = (h.capabilities && h.capabilities.ai_primary) || {};
        var f = (h.capabilities && h.capabilities.ai_fallback) || {};
        // The keyless provider (Workers AI) answers without any API key. If it is
        // bound, JERVIS works -- so it must not be reported as needing a key.
        // This is the case for an owner who could not obtain a Gemini key at all.
        var k = (h.capabilities && h.capabilities.ai_keyless) || {};
        if (k.configured) {
          setChip(env + " · အသင့် (" + (k.provider || "keyless") + ")", "on");
          return;
        }
        if (!p.configured && !f.configured) {
          // NOT a token problem, so do not open the token box -- the owner would
          // type a token that is already set and still be stuck. This one can
          // only be fixed in Cloudflare, so say so once and leave the composer
          // alone.
          setChip(env + " · AI key မရှိ", "err");
          if (!aiKeyNoticed) {
            aiKeyNoticed = true;
            note("AI key မထည့်ရသေးပါ။ Cloudflare → Settings → Variables and Secrets " +
                 "တွင် GEMINI_API_KEY ထည့်ပါ။");
          }
        }
      })
      .catch(function () { setChip("ဆက်သွယ်၍ မရပါ", "err"); });
  }

  // Minimal SSE frame parser for the relay format used by /api/chat.
  // Same ceiling as the Worker's own reader (src/ai/http.js). The browser has
  // more memory than an isolate, but a tab that swallows an unbounded string
  // still hangs, and the owner's phone is the weakest device in the chain.
  var MAX_FRAME_CHARS = 1024 * 1024;

  function parseFrames(buffer, onFrame) {
    var idx = buffer.indexOf("\\n\\n");
    while (idx !== -1) {
      var raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      var event = "message";
      var data = "";
      raw.split("\\n").forEach(function (line) {
        if (line.indexOf("event:") === 0) event = line.slice(6).trim();
        else if (line.indexOf("data:") === 0) data += line.slice(5).trim();
      });
      if (data) {
        var parsed = null;
        try { parsed = JSON.parse(data); } catch (e) { parsed = null; }
        if (parsed) onFrame(event, parsed);
      }
      idx = buffer.indexOf("\\n\\n");
    }
    return buffer;
  }

  function send() {
    if (busy) {
      // Never silent. A dead-looking composer once hid a stuck request and the
      // owner could not tell "ignored" from "broken". The stream watchdog below
      // bounds how long this state can last.
      note("ဖြေဆဲ ဖြစ်နေသည် — ခဏစောင့်ပြီး ထပ်ပို့ပါ။");
      return;
    }
    var text = input.value.trim();
    if (!text && !pendingImage) return;

    var t = token();
    if (!t) {
      setupEl.hidden = false;
      // A persistent note, not a toast: the owner once reported the site "never
      // asks for the key" while a transient hint was all it showed. The request
      // for the token must outlive the visit that happened to trigger it.
      failNote("API token မရှိပါ — အောက်က Bearer token ကွက်ထဲ ထည့်ပြီး သိမ်းမည် နှိပ်ပါ");
      if (setupEl.scrollIntoView) setupEl.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    // Say it once, before the answer arrives, so a repaired token is never
    // mistaken for the one that was actually typed.
    if (tokenWasRepaired) {
      tokenWasRepaired = false;
      note("token ထဲက မမှန်တဲ့ စာလုံးတွေကို ဖျက်ပြီးပါပြီ။ (မြန်မာစာ/space ပါနေခဲ့သည်)");
    }

    // Agent mode: text-only turns go to the bounded tool loop instead of the
    // plain chat relay. An image still takes the normal path (vision).
    if (agentMode && !pendingImage) {
      sendAgent(text, t);
      return;
    }

    busy = true;
    gen += 1;
    var myGen = gen;
    sendBtn.disabled = true;
    sendBtn.hidden = true;
    stopBtn.hidden = false;
    input.value = "";
    input.style.height = "auto";
    hideStarters();

    var shot = pendingImage;
    var userEl = bubble(text, "user", true);
    if (shot) {
      // Shown from the local data URL only; nothing is fetched from a remote host.
      var thumb = document.createElement("img");
      thumb.className = "photo";
      thumb.alt = "attached image";
      thumb.src = shot;
      userEl.appendChild(thumb);
    }

    // The contract accepts a string or a part array. Images go to Gemini, and
    // the router now refuses to send them to a text-only provider.
    var userContent = shot
      ? [{ type: "text", text: text || "ဒီပုံကို ရှင်းပြပါ" },
         { type: "image", mimeType: "image/jpeg", data: shot.split(",")[1] }]
      : text;

    history.push({ role: "user", content: userContent });
    clearImage();
    saveHistory();

    var replyEl = bubble("", "bot", true);
    replyEl.classList.add("typing");
    var replyText = "";
    var metaEl = null;
    activeReply = {
      gen: myGen,
      el: replyEl,
      length: function () { return replyText.length; }
    };
    scrollDown();

    // Never let the body exceed what the Worker accepts. Only the turn just
    // added is protected: keeping the previous turn's photo too is precisely
    // what pushed the body over the limit.
    pruneHistory(1);

    inflight = new AbortController();

    /* STREAM WATCHDOG — accepted finding: a stalled stream (VPN, mobile
       handoff) settled neither read() nor fetch, so the chain hung forever,
       the composer stayed disabled, and every later message vanished silently.
       Ninety seconds without a byte = the connection is gone: fail loudly with
       a retry instead of waiting forever. The race rejects into the normal
       error path, which restores the composer and keeps partial answers. */
    var watchdogArm = function () {};
    var watchdogFail = new Promise(function (_, reject) {
      var timer = null;
      watchdogArm = function () {
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () {
          reject(new Error("ကွန်ရက် ပြတ်နေသည် — ၉၀ စက္ကန့် အဖြေ မလာပါ"));
          if (inflight) { try { inflight.abort(); } catch (e) { /* already settled */ } }
        }, 90000);
      };
      watchdogArm();
    });

    fetch("/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + t
      },
      body: JSON.stringify({ messages: history.slice(-12) }),
      // Aborting this closes the connection, which the Worker observes as a
      // disconnect and uses to abort the provider request. Stopping therefore
      // stops the spend, not just the display.
      signal: inflight.signal
    })
      .then(function (res) {
        if (myGen !== gen) throw new Error("answered");
        if (res.status === 401 || res.status === 503) {
          return res.json().then(function (b) {
            replyEl.remove();
            if (res.status === 401) {
              note("token မမှန်ပါ (401)။ အပေါ်တွင် ပြန်ထည့်ပါ။");
              setupEl.hidden = false;
              failNote("token မမှန်ပါ (401) — အောက်က Bearer token ကွက်ထဲ ပြန်ထည့်ပါ", null);
              if (setupEl.scrollIntoView) setupEl.scrollIntoView({ behavior: "smooth", block: "center" });
            } else {
              note("AI ပိတ်ထားသည် (503 · " + (b.code || "?") + ")\\n" +
                   "JERVIS_API_TOKEN နှင့် provider key ကို Cloudflare တွင် ထည့်ပါ။");
              setupEl.hidden = false;
              failNote("AI ပိတ်ထားသည် (503) — Cloudflare ထဲ secret/provider key စစ်ပါ", text);
            }
            scrollDown();
            throw new Error("answered");
          });
        }
        if (res.status === 429 || res.status === 413) {
          // Both are the owner's own limits, not a fault. Say which, and what to
          // do, otherwise the chip just shows a number the owner cannot act on.
          return res.json().then(function (b) {
            replyEl.remove();
            if (res.status === 429) {
              var wait = (b && b.details && b.details.retry_after) || 60;
              note("မြန်လွန်းသည် (429) · " + wait + " စက္ကန့် စောင့်ပြီး ပြန်စမ်းပါ။");
              failNote("မြန်လွန်းသည် (429) — " + wait + " စက္ကန့်စောင့်ပြီး ထပ်စမ်းပါ", text);
            } else {
              note("ပို့လိုက်သည့် အရာ ကြီးလွန်းသည် (413) · စကားဝိုင်း ရှည်လွန်းသည် · page ကို refresh လုပ်ပြီး အသစ် ပြန်စပါ။");
              failNote("အရာ ကြီးလွန်းသည် (413) — page ကို refresh ပြီး အသစ် ပြန်စပါ", null);
            }
            scrollDown();
            throw new Error("answered");
          });
        }
        if (!res.ok || !res.body) {
          throw new Error("HTTP " + res.status);
        }

        var reader = res.body.getReader();
        var decoder = new TextDecoder();
        var buffer = "";

        function pump() {
          return reader.read().then(function (r) {
            if (r.done) return;
            buffer += decoder.decode(r.value, { stream: true });
            watchdogArm();
            if (buffer.length > MAX_FRAME_CHARS) {
              // Give up rather than grow without limit; the caller's catch shows
              // the owner a message instead of freezing the tab.
              throw new Error("server sent an oversized frame");
            }
            buffer = parseFrames(buffer, function (event, data) {
              if (myGen !== gen) return;
              if (event === "delta") {
                replyText += data.text || "";
                replyEl.classList.remove("typing");
                renderRich(replyEl, replyText);
                followScroll();
              } else if (event === "search") {
                // Telling the owner whether the answer was grounded in a live
                // search is not decoration: a confidently worded answer from
                // training data and one from a page fetched a second ago look
                // identical on screen, and they are not the same thing.
                // Which layer answered matters: a quoted encyclopaedia entry, a
                // live search and a page the owner named are three different
                // levels of confidence, and they look identical on screen.
                if (data.used) {
                  if (data.source === "research") {
                    meta("သုတေသန · ရင်းမြစ် " + data.results + " ခု" +
                         (data.failed && data.failed.length ? " · " + data.failed.join("/") + " မရ" : ""));
                  } else if (data.source === "encyclopaedia") {
                    meta("မှ ကိုးကား · " + (data.title || "encyclopaedia"));
                  } else if (data.source === "page") {
                    meta("စာမျက်နှာ ဖတ်ပြီး · " + data.url);
                  } else {
                    meta("ရှာဖွေမှု · ရလဒ် " + data.results + " ခု");
                  }
                } else if (data.reason && data.reason !== "no_results") {
                  meta("ရှာဖွေမှု မရပါ · " + data.reason);
                }
              } else if (event === "unlock") {
                // The Worker accepted the phrase, not the model. Showing it
                // from here means the indicator can never disagree with what
                // the server actually did.
                unlockedName = data.owner || unlockedName;
                setLockUI("unlocked");
              } else if (event === "verify") {
                // What could not be checked, said next to the answer rather than
                // as a banner: an honesty note styled as an error gets dismissed
                // by reflex.
                var problems = (data.issues || []).map(function (i) { return i.detail; });
                if (problems.length) meta("စစ်ဆေးချက် · " + problems.join(" · "));
              } else if (event === "meta") {
                metaEl = meta("via " + data.provider + (data.failover ? " (failover)" : ""));
              } else if (event === "error") {
                // A mid-stream failure arrives AFTER text has already been shown.
                // Deleting the bubble (the old behaviour) threw that text away and
                // left the owner with a bare error and no way to get the rest.
                // Keep what arrived, mark it, and say the one useful thing they can
                // do: ask again.
                if (replyText) {
                  meta("ရပ်သွားသည် · " + (data.code || "?"));
                  note("အဖြေ အလယ်တွင် ရပ်သွားသည် · " + (data.message || data.code || "") +
                       " · ထပ်မေးပါ။");
                  attachRetry(replyEl, text);
                } else {
                  replyEl.remove();
                  failNote("အမှား · " + (data.code || "?") + " · " + (data.message || ""), text);
                }
                followScroll();
              }
            });
            return pump();
          });
        }
        return Promise.race([pump(), watchdogFail]);
      })
      .then(function () {
        if (replyText) {
          history.push({ role: "assistant", content: replyText });
          saveHistory();
          // Only on a complete answer: a truncated reply is not something to
          // rate, and offering the buttons on one invites the owner to "correct"
          // a fault that was really a dropped connection.
          attachFeedback(replyEl);
          stampTime(replyEl);
          speak(replyText);
        } else if (replyEl.isConnected) {
          // A 200 with zero tokens used to delete the bubble silently: the owner
          // saw their question and nothing else, with no way to act on it.
          replyEl.remove();
          failNote("အဖြေ မရပါ — ဆာဗာက ဗလာ ပြန်ပါသည်။ ထပ်စမ်းကြည့်ပါ", text);
        }
        followScroll();
      })
      .catch(function (err) {
        if (err && err.message === "answered") return;
        var stopped = err && (err.name === "AbortError" || (inflight && inflight.signal.aborted));
        if (stopped) {
          // Keep whatever arrived: a half answer is often still useful.
          if (replyEl.isConnected && !replyText) replyEl.remove();
          else if (replyText) meta("ရပ်လိုက်သည် · " + replyText.length + " စာလုံး");
          scrollDown();
          return;
        }
        // A TypeError from fetch here is almost always a header the browser
        // refused, not a network fault. That distinction is invisible in the
        // browser's own message, so it is named here instead.
        var msg = err && err.message ? err.message : "unknown";
        if (err && err.name === "TypeError") {
          note("token ထဲမှာ HTTP header မပို့နိုင်တဲ့ စာလုံး ပါနေတယ်။ " +
               "token ကို ဖျက်ပြီး အင်္ဂလိပ် စာလုံး/ဂဏန်း သက်သက် ပြန်ထည့်ပါ။");
          setupEl.hidden = false;
          if (replyEl.isConnected && !replyText) replyEl.remove();
          failNote("ဆက်သွယ်မှု မအောင်မြင်ပါ — token ကို စစ်ပါ", null);
        } else if (replyEl.isConnected && replyText) {
          // Keep the partial answer, mark it, and offer the retry in place.
          meta("ရပ်သွားသည် · " + msg);
          attachRetry(replyEl, text);
        } else {
          if (replyEl.isConnected) replyEl.remove();
          failNote("ဆက်သွယ်မှု မအောင်မြင်ပါ · " + msg, text);
        }
        scrollDown();
      })
      .then(function () {
        // A stopped request already restored the composer and bumped the
        // generation; re-running this would fight with the next request.
        if (myGen !== gen) return;
        busy = false;
        inflight = null;
        activeReply = null;
        stopBtn.hidden = true;
        sendBtn.hidden = false;
        sendBtn.disabled = false;
      });
  }

  /* ------------------------------ images ------------------------------ */
  // One image at a time, downscaled on the device before upload. Sending a raw
  // 4 MB camera photo would blow past the Worker's 750 kB body limit; a phone
  // photo re-encoded to ~1280px stays well inside it and still reads fine.
  var pendingImage = null;
  var fileEl = document.getElementById("file");
  var attachBtn = document.getElementById("attach");
  var previewEl = document.getElementById("preview");
  var previewImg = document.getElementById("previewImg");

  var MAX_EDGE = 1280;
  // The Worker rejects bodies over 750,000 bytes. A data URL of N chars carries
  // roughly N chars of base64, which is what actually goes over the wire, so the
  // budget must leave room for the JSON wrapper and the text. 600 kB of data URL
  // lands comfortably under it; anything larger would 413 on the server.
  var MAX_BYTES = 600 * 1024;

  function clearImage() {
    pendingImage = null;
    previewEl.hidden = true;
    previewImg.removeAttribute("src");
    attachBtn.classList.remove("on");
    fileEl.value = "";
  }

  function downscale(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        var scale = Math.min(1, MAX_EDGE / Math.max(w, h));
        var cw = Math.max(1, Math.round(w * scale));
        var ch = Math.max(1, Math.round(h * scale));
        var canvas = document.createElement("canvas");
        canvas.width = cw; canvas.height = ch;
        canvas.getContext("2d").drawImage(img, 0, 0, cw, ch);
        URL.revokeObjectURL(url);

        // Step quality down until the payload fits.
        var q = 0.85;
        var out = canvas.toDataURL("image/jpeg", q);
        while (out.length > MAX_BYTES && q > 0.35) {
          q -= 0.15;
          out = canvas.toDataURL("image/jpeg", q);
        }
        if (out.length > MAX_BYTES) {
          var half = document.createElement("canvas");
          half.width = Math.max(1, cw >> 1);
          half.height = Math.max(1, ch >> 1);
          half.getContext("2d").drawImage(canvas, 0, 0, half.width, half.height);
          out = half.toDataURL("image/jpeg", 0.6);
        }
        resolve(out);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("image decode failed")); };
      img.src = url;
    });
  }

  attachBtn.addEventListener("click", function () { fileEl.click(); });

  fileEl.addEventListener("change", function () {
    var f = fileEl.files && fileEl.files[0];
    if (!f) return;
    downscale(f)
      .then(function (dataUrl) {
        pendingImage = dataUrl;
        previewImg.src = dataUrl;
        previewEl.hidden = false;
        attachBtn.classList.add("on");
        scrollDown();
      })
      .catch(function () { note("ပုံ ဖတ်၍ မရပါ။ အခြားပုံ စမ်းပါ။"); });
  });

  document.getElementById("removeImg").addEventListener("click", clearImage);

  sendBtn.addEventListener("click", send);

  stopBtn.addEventListener("click", function () {
    // Restore the composer NOW rather than waiting for the network layer to
    // notice. If the reader never settles (a stalled connection, a proxy that
    // swallows the FIN), waiting would leave the send button disabled forever
    // and the page would look frozen -- which is exactly how this was found.
    gen += 1;
    busy = false;
    stopBtn.hidden = true;
    sendBtn.hidden = false;
    sendBtn.disabled = false;

    if (activeReply) {
      var kept = activeReply.length();
      if (kept > 0) meta("ရပ်လိုက်သည် · " + kept + " စာလုံး");
      else if (activeReply.el.isConnected) activeReply.el.remove();
      activeReply = null;
    }

    // Aborting closes the connection, which the Worker treats as a disconnect
    // and uses to abort the provider request: stopping stops the spend.
    if (inflight) {
      try { inflight.abort(); } catch (e) { /* already settled */ }
      inflight = null;
    }
    scrollDown();
  });

  input.addEventListener("keydown", function (e) {
    // isComposing / keyCode 229: an IME Enter confirms a segment, it must not
    // send the draft (Burmese keyboards on Android).
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      send();
    }
  });

  input.addEventListener("input", function () {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 140) + "px";
  });

  // Kept out of the click handler so the handler stays short enough to read in
  // one screen -- and so AUTH-2's 400-character check on that handler keeps
  // covering the two lines that actually matter.
  function explainNotAToken() {
    setupEl.hidden = false;
    resultNote(false, "❌ ရိုက်ထားတာ token မဟုတ်ပါ။ အင်္ဂလိပ် စာလုံး/ဂဏန်း ပါတဲ့ တန်ဖိုး ထည့်ပါ။");
  }

  document.getElementById("save").addEventListener("click", function () {
    var v = tokenEl.value.trim();
    if (!v) return;
    // setToken returns the sanitized value; empty means it was never a token.
    if (!setToken(v)) return explainNotAToken();
    tokenEl.value = "";
    setupEl.hidden = true;
    resultNote(true, "✅ token သိမ်းပြီးပါပြီ — စကား ပို့နိုင်ပါပြီ။");
    checkHealth();
  });

  document.getElementById("forget").addEventListener("click", function () {
    setToken("");
    resultNote(false, "token ဖျက်ပြီးပါပြီ။ ပြန်ထည့်ချင်ရင် အထက်က ကွက်ထဲ ထည့်ပါ။");
    setupEl.hidden = false;
  });

  lockEl.addEventListener("click", function () {
    if (unlockedName) { note("ပိုင်ရှင် ဖွင့်ထားပြီးပါပြီ။"); return; }
    unlockPanel.hidden = !unlockPanel.hidden;
    if (!unlockPanel.hidden) phraseEl.focus();
  });

  function doUnlock() {
    var v = phraseEl.value;
    if (!v) return;
    // The panel stays open until the verdict is known — the owner asked to SEE
    // right-vs-wrong, and a panel that closed before the answer arrived is how
    // that verdict used to vanish.
    unlockWith(v);
  }

  document.getElementById("checkBtn").addEventListener("click", function () {
    checkPanel.hidden = !checkPanel.hidden;
    if (!checkPanel.hidden) runCheck(false);
  });
  document.getElementById("checkRun").addEventListener("click", function () { runCheck(false); });
  document.getElementById("checkFix").addEventListener("click", function () { runCheck(true); });
  document.getElementById("checkClose").addEventListener("click", function () {
    checkPanel.hidden = true;
  });
  document.getElementById("sieveClear").addEventListener("click", function () {
    sieveLog = [];
    renderSieve();
  });
  renderSieve();

  document.getElementById("styleBtn").addEventListener("click", function () {
    stylePanel.hidden = !stylePanel.hidden;
    if (!stylePanel.hidden) loadStyle();
  });
  document.getElementById("styleReload").addEventListener("click", loadStyle);
  document.getElementById("styleClose").addEventListener("click", function () {
    stylePanel.hidden = true;
  });

  document.getElementById("studyBtn").addEventListener("click", function () {
    studyPanel.hidden = !studyPanel.hidden;
    if (!studyPanel.hidden) loadStudy();
  });
  document.getElementById("studyClose").addEventListener("click", function () {
    studyPanel.hidden = true;
  });
  document.getElementById("studyReload").addEventListener("click", loadStudy);

  document.getElementById("memBtn").addEventListener("click", function () {
    memPanel.hidden = !memPanel.hidden;
    if (!memPanel.hidden) loadFacts();
  });
  document.getElementById("buildBtn").addEventListener("click", function () {
    builderPanel.hidden = !builderPanel.hidden;
    if (!builderPanel.hidden) loadBuilder();
  });
  document.getElementById("showBtn").addEventListener("click", function () {
    window.location.href = "/showroom";
  });
  document.getElementById("exportBtn").addEventListener("click", exportChat);
  document.getElementById("agentBtn").addEventListener("click", function () {
    agentMode = !agentMode;
    agentBtn.classList.toggle("on", agentMode);
    input.placeholder = agentMode
      ? "Agent မုဒ် — အလုပ်လုပ်ခိုင်းပါ… (ရှာ/မှတ်/ကုဒ်)"
      : "မေးခွန်း ရေးပါ…";
    var agentMsg = agentMode
      ? "Agent မုဒ် ဖွင့်ပြီ — JERVIS က အလုပ်လုပ်ပြီးမှ ဖြေပါမည်၊ အဆင့်တိုင်း ပြပါမည်။"
      : "Agent မုဒ် ပိတ်ပြီ — ပုံမှန် စကားပြောပါ။";
    note(agentMsg);
  });
  document.getElementById("buildReload").addEventListener("click", loadBuilder);
  document.getElementById("buildClose").addEventListener("click", function () {
    builderPanel.hidden = true;
  });
  document.getElementById("buildGo").addEventListener("click", function () {
    var promptText = buildPrompt.value.trim();
    if (!promptText) {
      buildNote.textContent = "ဘာကုဒ် ရေးချင်လဲ အရင် ရေးပါ။";
      return;
    }
    builderWrite("/api/builder", { prompt: promptText, language: buildLang.value }, function () {
      buildPrompt.value = "";
    });
  });
  document.getElementById("memClose").addEventListener("click", function () {
    memPanel.hidden = true;
    memPhrase = null;
  });
  document.getElementById("memAdd").addEventListener("click", function () {
    var t = token();
    var k = memKey.value.trim();
    var v = memVal.value.trim();
    if (!t || !k || !v) return;
    askPhrase().then(function (p) {
      if (!p) return;
      fetch("/api/brain", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + t,
          "x-jervis-owner-phrase": p
        },
        body: JSON.stringify({ key: k, value: v })
      })
        .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
        .then(function (o) {
          if (o.s !== 200) {
            memPhrase = null;
            memNote.textContent = o.s === 401 ? "သော့စကား မမှန်ပါ။" : ((o.b && o.b.error) || "သိမ်း၍ မရပါ။");
            return;
          }
          memKey.value = "";
          memVal.value = "";
          loadFacts();
        })
        .catch(function () { memNote.textContent = "သိမ်း၍ မရပါ။"; });
    });
  });

  document.getElementById("memAll").addEventListener("click", function () {
    askConfirm("မှတ်ထားတာ အားလုံး ဖျက်မှာ သေချာလား?").then(function (yes) {
      if (!yes) return;
      var t = token();
      if (!t) return;
      askPhrase().then(function (p) {
        if (!p) return;
        fetch("/api/brain", {
          method: "DELETE",
          headers: {
            "content-type": "application/json",
            authorization: "Bearer " + t,
            "x-jervis-owner-phrase": p
          },
          // all:true is explicit, never a side effect of a missing key.
          body: JSON.stringify({ all: true })
        })
          .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
          .then(function (o) {
            if (o.s !== 200) { memPhrase = null; memNote.textContent = "သော့စကား မမှန်ပါ။"; return; }
            loadFacts();
          })
          .catch(function () { memNote.textContent = "ဖျက်၍ မရပါ။"; });
      });
    });
  });

  document.getElementById("unlockGo").addEventListener("click", doUnlock);
  document.getElementById("unlockCancel").addEventListener("click", function () {
    phraseEl.value = "";
    unlockPanel.hidden = true;
  });
  phraseEl.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); doUnlock(); }
  });

  if (!token()) setupEl.hidden = false;
  loadHistory();

  /**
   * "Does it actually work?" in one tap.
   *
   * /api/health can only report whether a key is PRESENT. A key that was pasted
   * with a trailing space, or revoked an hour ago, looks perfectly healthy there
   * and fails on the first real question -- which is the worst possible moment
   * to find out. This calls the one endpoint that makes a real generation call
   * and translates the result into a sentence the owner can act on.
   */
  document.getElementById("selftest").addEventListener("click", function () {
    var t = token();
    if (!t) {
      setupEl.hidden = false;
      note("token မရှိပါ။ အပေါ်တွင် ထည့်ပါ။");
      return;
    }
    var box = failNote("AI စမ်းသပ်နေသည်…");
    fetch("/api/ai/selftest", { headers: { authorization: "Bearer " + t } })
      .then(function (r) { return r.json().then(function (b) { return { status: r.status, b: b }; }); })
      .then(function (x) {
        var b = x.b || {};
        if (b.verdict === "working") {
          var a = (b.attempts || [])[0] || {};
          setChip("AI အလုပ်လုပ်သည်", "on");
          box.textContent = "✅ AI အလုပ်လုပ်သည် · " + (a.provider || "?") + " · " +
            (a.latency_ms || "?") + " ms";
          return;
        }
        if (b.verdict === "no_provider_configured") {
          setChip("AI key မရှိ", "err");
          box.textContent = "❌ AI key မထည့်ရသေးပါ။ Cloudflare → Settings → Variables and Secrets " +
            "တွင် GEMINI_API_KEY ထည့်ပါ။";
          return;
        }
        var first = (b.attempts || [])[0] || {};
        setChip("AI မအလုပ်လုပ်", "err");
        box.textContent = "❌ AI မအလုပ်လုပ်ပါ · " + (first.code || b.verdict || "?") +
          ". key မှန်/မမှန် Cloudflare တွင် ပြန်စစ်ပါ။";
      })
      .catch(function () {
        box.textContent = "❌ စစ်ဆေး၍ မရပါ · အင်တာနက် ပြန်စမ်းပါ။";
      });
  });

  document.getElementById("newchat").addEventListener("click", function () {
    if (busy) {
      note("ဖြေဆဲ ဖြစ်နေသည် — ခဏစောင့်ပါ။");
      return;
    }
    clearHistory();
    note("စကားဝိုင်း အသစ် စပြီ။");
  });

  // First run without a token: the request for it must find the owner, not the
  // other way around. Opens the panel and leaves a permanent note, because the
  // old behavior (a six-second hint) is exactly why the owner could not find
  // where to put the key.
  if (!token()) {
    setupEl.hidden = false;
    failNote("API token မထည့်ရသေးပါ — အောက်က Bearer token ကွက်ထဲ ထည့်ပြီး သိမ်းမည် နှိပ်ပါ");
    if (setupEl.scrollIntoView) setupEl.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  checkHealth();
})();
</script>
</body>
</html>`;
}
