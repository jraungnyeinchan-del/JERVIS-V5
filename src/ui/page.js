/**
 * JERVIS V5 — the chat page at `/`, served as one self-contained HTML document.
 *
 * REPLACED 2026-12-27 (owner): the old page had grown a header of icon buttons,
 * panels (memory, builder, study, style, self-check), a status chip, starter
 * chips and a cluttered composer. The owner asked for that page — that one
 * page only — to be deleted and rebuilt as a clean chat page. The companion
 * (`/companion`) and the lab (`/lab`) are untouched, and the backend is
 * unchanged: this page still streams through POST /api/chat on the same
 * origin. What went away is everything that was not chatting.
 *
 * What the clean page keeps, because each was a measured phone failure:
 *   - the 90-second stream watchdog (a stalled stream must fail loudly with a
 *     retry, never freeze the composer),
 *   - persistent failure notes with a manual retry (no silent vanishings),
 *   - conditional auto-follow while streaming, with a jump-to-latest control,
 *   - IME-safe Enter (Burmese keyboards must not send mid-composition),
 *   - transcript persistence in localStorage, pruned under the body limit,
 *   - a bounded stream-frame buffer.
 *
 * SECURITY NOTES (load-bearing, not decoration)
 *  1. No secrets policy: nothing is stored, no credential is sent. The server
 *     accepts anonymous requests, so the page asks for nothing on first run.
 *  2. All model output is built as DOM from plain-string tokens, never
 *     assigned as HTML. Model output is untrusted text.
 *  3. No dynamic code execution, no external script or style. The response
 *     CSP (src/routes/system.js) locks everything to this origin anyway.
 */
import { RICH_TOKENIZER_SRC } from "./rich.js";

/** Escapes text for safe inclusion in HTML text nodes. */
export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const STYLES = `
:root{
  --bg:#0a0a0a; --panel:#151515; --panel-2:#212121; --line:#343434;
  --fg:#f2f2f2; --dim:#9c9c9c; --accent:#ffffff; --ok:#d4d4d4;
  --warn:#a2a2a2; --err:#ffffff; --user:#242424;
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
[hidden]{display:none !important}
html,body{margin:0;height:100%}
body{
  background:var(--bg); color:var(--fg);
  font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans Myanmar",sans-serif;
  display:flex; flex-direction:column;
  padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
}
header{
  display:flex; align-items:center; justify-content:space-between; gap:10px;
  padding:12px 14px; border-bottom:1px solid var(--line);
  background:rgba(10,10,10,.95);
}
h1{margin:0; font-size:17px; letter-spacing:.5px; font-weight:750}
header nav{display:flex; align-items:center; gap:8px}
header nav a{
  color:var(--fg); text-decoration:none; font-size:13px; font-weight:700;
  border:1px solid var(--line); border-radius:999px; padding:8px 13px; min-height:40px;
  display:inline-flex; align-items:center;
}
header nav a:active{background:var(--panel-2)}
main{
  flex:1; overflow-y:auto; padding:14px;
  display:flex; flex-direction:column; gap:12px;
  -webkit-overflow-scrolling:touch;
}
main{ padding-inline:max(14px, calc((100% - 920px) / 2)); }
.msg{line-height:1.95; line-break:normal; word-break:normal; max-width:92%; padding:11px 14px; border-radius:16px; white-space:pre-wrap; overflow-wrap:break-word; animation:pop .16s ease-out}
@keyframes pop{from{opacity:0; transform:translateY(4px)}to{opacity:1;transform:none}}
.msg.user{align-self:flex-end; background:var(--user); border:1px solid #3d3d3d; border-bottom-right-radius:6px}
.msg.bot{align-self:flex-start; background:var(--panel); border:1px solid var(--line); border-bottom-left-radius:6px}
.msg.note{
  align-self:center; background:var(--panel-2); border:1px solid var(--dim);
  color:var(--fg); font-size:13.5px; max-width:100%;
}
.meta{align-self:flex-start; font-size:11px; color:var(--dim); margin:-6px 0 0 6px; letter-spacing:.2px}
.rich{display:flex; flex-direction:column; gap:7px}
.rich p{margin:0; white-space:pre-wrap}
.rich h3,.rich h4,.rich h5{margin:4px 0 0; line-height:1.6; font-weight:650}
.rich h3{font-size:16px}
.rich h4{font-size:15px}
.rich h5{font-size:14px; color:var(--dim)}
.rich strong{color:var(--fg); font-weight:750}
.rich em{font-style:italic; color:#cfcfcf}
.rich code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:13px; background:rgba(128,128,128,.16); border:1px solid rgba(128,128,128,.35); border-radius:6px; padding:1px 5px}
.rich pre{margin:2px 0; padding:10px 12px; background:#101010; border:1px solid var(--line); border-radius:10px; overflow-x:auto}
.rich pre code{background:none; border:0; padding:0; font-size:12.5px; line-height:1.7; color:#d0d0d0}
.rich .uli,.rich .oli{display:flex; gap:8px; align-items:baseline}
.rich .uli .mark,.rich .oli .mark{color:var(--accent); flex:0 0 auto; font-weight:600}
.rich blockquote{margin:2px 0; padding:2px 0 2px 12px; border-left:3px solid var(--accent); color:var(--dim)}
.rich hr{border:0; border-top:1px solid var(--line); margin:6px 0; width:100%}
.msg.typing::after{content:"…"; color:var(--dim); animation:blink 1.1s infinite}
@keyframes blink{0%,100%{opacity:.25}50%{opacity:1}}
.composer{
  display:flex; flex-wrap:wrap; gap:8px; padding:10px 12px 14px; align-items:flex-end;
  border-top:1px solid var(--line); background:var(--panel);
}
textarea{
  flex:1; min-width:0; resize:none; min-height:46px; max-height:140px;
  background:var(--panel-2); color:var(--fg);
  border:1px solid var(--line); border-radius:13px;
  padding:12px 13px; font:inherit; outline:none;
}
textarea:focus{border-color:var(--accent)}
button{
  font:inherit; font-weight:800; border:0; border-radius:13px;
  padding:0 18px; background:var(--accent); color:var(--bg);
  min-width:76px; min-height:46px; cursor:pointer;
}
button:active{transform:translateY(1px)}
button:disabled{opacity:.45; cursor:default}
button.ghost{background:transparent; color:var(--fg); border:1px solid var(--line); min-width:0; padding:0 13px; font-size:13px; font-weight:700; border-radius:999px}
button:focus-visible{outline:2px solid var(--accent); outline-offset:2px}
::selection{background:var(--accent); color:var(--bg)}
.toast{position:fixed; left:50%; bottom:calc(82px + env(safe-area-inset-bottom));
  transform:translateX(-50%) translateY(10px); opacity:0;
  background:var(--fg); color:var(--bg); border:1px solid var(--fg);
  padding:10px 16px; border-radius:12px; font-size:13.5px; z-index:60;
  max-width:86vw; text-align:center; transition:opacity .22s, transform .22s;
  box-shadow:0 6px 24px rgba(0,0,0,.35)}
.toast.show{opacity:1; transform:translateX(-50%) translateY(0)}
.jump{position:fixed; left:50%; transform:translateX(-50%);
  bottom:calc(84px + env(safe-area-inset-bottom)); z-index:40;
  background:var(--panel-2); color:var(--fg); border:1px solid var(--accent);
  border-radius:999px; padding:8px 14px; font-size:12.5px; font-weight:600;
  cursor:pointer; min-width:0; box-shadow:0 6px 20px rgba(0,0,0,.4)}
`;

/** Home-screen install manifest. The owner adds this page to his home screen;
 *  without it the icon is a generic globe and the status bar is white. */
export function webManifest() {
  return {
    name: "JERVIS V5",
    short_name: "JERVIS",
    description: "JERVIS V5 — ကိုယ်ပိုင် AI",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0a0a0a",
    theme_color: "#0a0a0a",
    lang: "my",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}

/** App icon, inline as SVG — 300 bytes of editable text instead of a binary
 *  blob nobody can re-cut, crisp at every density. */
export function appIcon() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192">
<rect width="192" height="192" rx="40" fill="#0a0a0a"/>
<rect x="24" y="24" width="144" height="144" rx="28" fill="#151515" stroke="#343434" stroke-width="2"/>
<text x="96" y="132" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="96" font-weight="700" fill="#ffffff" text-anchor="middle">J</text>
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
<title>JERVIS</title>
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#0a0a0a">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon.svg">
<style>${STYLES}</style>
</head>
<body>
<header>
  <h1>JERVIS</h1>
  <nav>
    <a href="/companion">အဖော်</a>
    <a href="/lab">ဓာတ်ခွဲခန်း</a>
    <button class="ghost" id="newchat">အသစ်</button>
  </nav>
</header>

<main id="log">
  <div class="msg bot">မင်္ဂလာပါ။ JERVIS ဖြစ်ပါသည်။<br>မြန်မာ သို့မဟုတ် English ဖြင့် မေးနိုင်ပါသည်။</div>
</main>

<div class="composer">
  <textarea id="input" rows="1" placeholder="မေးခွန်း ရေးပါ…" aria-label="မေးခွန်း ရေးပါ"></textarea>
  <button id="send">ပို့</button>
  <button id="stop" hidden>ရပ်</button>
</div>

<script>
(function () {
  "use strict";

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
  var history = [];
  var busy = false;

  // NO SECRETS (owner directive): nothing is stored, no key is sent. The
  // server accepts anonymous requests.
  function token() { return ""; }

  /* ------------------------- conversation persistence -------------------------
     On a phone the tab is killed constantly -- switching apps is enough -- and
     a reload used to erase the whole conversation with no warning. The history
     is kept in localStorage so reopening the page restores it. Stored under
     the same-origin localStorage, so nothing new leaves the device. A corrupt
     or oversized entry is discarded rather than crashing the page. */
  var HISTORY_KEY = "jervis.history";
  var HISTORY_KEEP = 40;
  var HISTORY_STORE_MAX = 900 * 1024;

  function saveHistory() {
    try {
      var trimmed = history.slice(-HISTORY_KEEP);
      var plain = trimmed.map(function (m) {
        return { role: m.role, content: String(m.content || "") };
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
        // Rebuild the transcript as real DOM from tokens. Never as markup.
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

  /* Untrusted text goes in as a text node, never as HTML. Rich formatting
     (bold, lists, code blocks) is built as real DOM from plain-string tokens --
     see src/ui/rich.js for why the tokenizer never produces markup. */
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

  /* HH:MM under a finished message. Bot replies are stamped when the stream
     ends, because the streaming path rewrites the bubble on every delta and
     would wipe any child added earlier. */
  function clock() {
    try { return new Date().toTimeString().slice(0, 5); } catch (e) { return ""; }
  }
  function stampTime(el) {
    var t = document.createElement("div");
    t.className = "meta";
    t.textContent = clock();
    el.appendChild(t);
  }

  function meta(text) {
    var el = document.createElement("div");
    el.className = "meta";
    el.textContent = text;
    log.appendChild(el);
    return el;
  }

  /* Transient toast for small notices. Anything that needs action goes
     through failNote instead, which stays in the log until it is answered. */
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

  /* Persistent failure record + manual retry: a transient toast must never be
     the only trace of a failed turn, and a silently vanished bubble is worse
     than an error. /api/chat is a stateless completion relay, so a retry
     cannot repeat an action -- it only spends tokens again, which is the
     owner's call. The unanswered user turn is popped so the retry is one
     clean turn in the history. */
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
    if (retryText) attachRetry(el, retryText);
    scrollDown();
    return el;
  }

  /* Keeps the conversation inside the Worker's body limit. The send itself
     only ever carries the last 12 turns, but a long history on disk must also
     stay bounded, so the oldest turns go first and the newest are protected. */
  var HISTORY_BUDGET = 640 * 1024;

  function historySize() {
    return JSON.stringify(history).length;
  }

  function pruneHistory(keepFrom) {
    var changed = false;
    while (historySize() > HISTORY_BUDGET && history.length > keepFrom) {
      history.splice(0, 1);
      changed = true;
    }
    return changed;
  }

  function scrollDown() {
    log.scrollTop = log.scrollHeight;
  }

  /* Conditional auto-follow: the stream must not yank the view to the bottom
     on every token, which throws away the place of anyone reading an earlier
     message. Follow only while the reader is already near the bottom;
     otherwise hold their place and offer a jump control. */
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

  /* Minimal SSE frame parser for the relay format used by /api/chat.
     Same ceiling as the Worker's own reader. The browser has more memory than
     an isolate, but a tab that swallows an unbounded string still hangs, and
     the owner's phone is the weakest device in the chain. */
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
      // owner could not tell "ignored" from "broken".
      note("ဖြေဆဲ ဖြစ်နေသည် — ခဏစောင့်ပြီး ထပ်ပို့ပါ။");
      return;
    }
    var text = input.value.trim();
    if (!text) return;

    var t = token();

    busy = true;
    gen += 1;
    var myGen = gen;
    sendBtn.disabled = true;
    sendBtn.hidden = true;
    stopBtn.hidden = false;
    input.value = "";
    input.style.height = "auto";

    bubble(text, "user", true);
    history.push({ role: "user", content: text });
    saveHistory();

    var replyEl = bubble("", "bot", true);
    replyEl.classList.add("typing");
    var replyText = "";
    activeReply = {
      gen: myGen,
      el: replyEl,
      length: function () { return replyText.length; }
    };
    scrollDown();

    pruneHistory(1);

    inflight = new AbortController();

    /* STREAM WATCHDOG -- a stalled stream (VPN, mobile handoff) settles
       neither read() nor fetch, so the chain would hang forever, the composer
       would stay disabled, and every later message would vanish silently.
       Ninety seconds without a byte means the connection is gone: fail loudly
       with a retry instead of waiting forever. The race rejects into the
       normal error path, which restores the composer and keeps partial
       answers. */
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
              failNote("စာပို့ခွင့် မရပါ (401) — ခဏနေပြီး ထပ်စမ်းပါ", null);
            } else {
              failNote("AI မရသေးပါ (503) — provider key ကို Cloudflare ထဲ စစ်ပါ", text);
            }
            scrollDown();
            throw new Error("answered");
          });
        }
        if (res.status === 429 || res.status === 413) {
          // Both are the owner's own limits, not a fault. Say which, and what
          // to do, otherwise the page just shows a number nobody can act on.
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
                // Whether the answer was grounded in a live search is not
                // decoration: a confidently worded answer from training data
                // and one from a page fetched a second ago look identical on
                // screen, and they are not the same thing.
                if (data.used) {
                  if (data.source === "research") {
                    meta("သုတေသန · ရင်းမြစ် " + data.results + " ခု");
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
              } else if (event === "verify") {
                // What could not be checked, said next to the answer rather
                // than as a banner.
                var problems = (data.issues || []).map(function (i) { return i.detail; });
                if (problems.length) meta("စစ်ဆေးချက် · " + problems.join(" · "));
              } else if (event === "error") {
                // A mid-stream failure arrives AFTER text has already been
                // shown. Deleting the bubble would throw that text away and
                // leave the owner with a bare error and no way to get the
                // rest. Keep what arrived, mark it, offer the retry.
                if (replyText) {
                  meta("ရပ်သွားသည် · " + (data.code || "?"));
                  note("အဖြေ အလယ်တွင် ရပ်သွားသည် · " + (data.message || data.code || "") + " · ထပ်မေးပါ။");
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
          stampTime(replyEl);
        } else if (replyEl.isConnected) {
          // A 200 with zero tokens used to delete the bubble silently: the
          // owner saw their question and nothing else, with no way to act.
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
        var msg = err && err.message ? err.message : "unknown";
        if (err && err.name === "TypeError") {
          failNote("ဆက်သွယ်မှု မအောင်မြင်ပါ — ကွန်ရက်/provider စစ်ပါ", null);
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

  sendBtn.addEventListener("click", send);

  stopBtn.addEventListener("click", function () {
    // Restore the composer NOW rather than waiting for the network layer to
    // notice. If the reader never settles (a stalled connection, a proxy that
    // swallows the FIN), waiting would leave the send button disabled forever
    // and the page would look frozen.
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

  var enterGuard = false;
  input.addEventListener("keydown", function (e) {
    if (e.key !== "Enter") {
      enterGuard = false;
      return;
    }
    // isComposing / keyCode 229: an IME Enter confirms a segment, it must not
    // send the draft (Burmese keyboards on Android).
    if (e.isComposing || e.keyCode === 229) return;
    enterGuard = true;
    if (!e.shiftKey) {
      e.preventDefault();
      send();
      setTimeout(function () { enterGuard = false; }, 0);
    }
  });
  // Soft keyboards can commit a newline without firing keydown at all
  // (insertLineBreak through the IME action key). Enter must still send from
  // the owner's phone. Shift+Enter on a hardware keyboard keeps its newline:
  // keydown set the guard, so this handler stands down.
  input.addEventListener("beforeinput", function (e) {
    if (e.inputType === "insertLineBreak" && !e.isComposing && !enterGuard) {
      e.preventDefault();
      send();
    }
    enterGuard = false;
  });

  input.addEventListener("input", function () {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 140) + "px";
  });

  document.getElementById("newchat").addEventListener("click", function () {
    if (busy) {
      note("ဖြေဆဲ ဖြစ်နေသည် — ခဏစောင့်ပါ။");
      return;
    }
    clearHistory();
    note("စကားဝိုင်း အသစ် စပြီ။");
  });

  loadHistory();
})();
</script>
</body>
</html>`;
}
