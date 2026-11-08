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
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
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
@keyframes pop{from{opacity:0; transform:translateY(4px)}to{opacity:1;transform:none}}
.msg.user{align-self:flex-end; background:var(--user); border:1px solid #27384f; border-bottom-right-radius:6px}
.msg.bot{align-self:flex-start; background:var(--panel); border:1px solid var(--line); border-bottom-left-radius:6px}
.msg.note{
  align-self:center; background:#201318; border:1px solid #4d1f24;
  color:#ffc2c6; font-size:13.5px; max-width:100%;
}
.msg.note code{color:#fff; background:#00000055; padding:1px 5px; border-radius:5px}
.meta{
  align-self:flex-start; font-size:11px; color:var(--dim);
  margin:-6px 0 0 6px; letter-spacing:.2px;
}
.composer{
  display:flex; gap:8px; padding:10px 12px 14px;
  border-top:1px solid var(--line); background:var(--panel);
}
textarea{
  flex:1; resize:none; min-height:46px; max-height:140px;
  background:var(--panel-2); color:var(--fg);
  border:1px solid var(--line); border-radius:13px;
  padding:12px 13px; font:inherit; outline:none;
}
textarea:focus{border-color:var(--accent)}
button{
  font:inherit; font-weight:600; border:0; border-radius:13px;
  padding:0 18px; background:var(--accent); color:#04121f;
  min-width:76px; cursor:pointer;
}
button:disabled{opacity:.45; cursor:default}
button.ghost{background:transparent; color:var(--dim); border:1px solid var(--line); min-width:0; padding:0 12px; font-size:13px}
.setup{
  padding:12px 14px; border-top:1px solid var(--line); background:#12181f;
  font-size:13.5px; color:var(--dim);
}
.setup input{
  width:100%; margin:8px 0; background:var(--panel-2); color:var(--fg);
  border:1px solid var(--line); border-radius:11px; padding:11px 12px; font:inherit;
}
.setup .row{display:flex; gap:8px; align-items:center}
.hint{font-size:12px; color:var(--dim); line-height:1.5}
`;

/**
 * The page. Kept as a function so the caller controls status codes and headers,
 * and so the token can never be interpolated into the document.
 */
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
<style>${STYLES}</style>
</head>
<body>
<header>
  <h1>JERVIS <b>V5</b></h1>
  <div class="chip" id="status">စစ်ဆေးနေသည်…</div>
</header>

<main id="log">
  <div class="msg bot">မင်္ဂလာပါ။ ကျွန်ုပ်က JERVIS V5 ဖြစ်ပါသည်။<br>မြန်မာ သို့မဟုတ် English ဖြင့် မေးနိုင်ပါသည်။</div>
</main>

<section class="setup" id="setup" hidden>
  <div><b>API token လိုအပ်ပါသည်</b></div>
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

<div class="composer">
  <textarea id="input" rows="1" placeholder="မေးခွန်း ရေးပါ…"></textarea>
  <button id="send">ပို့</button>
</div>

<script>
(function () {
  "use strict";

  var TOKEN_KEY = "jervis.token";
  var log = document.getElementById("log");
  var input = document.getElementById("input");
  var sendBtn = document.getElementById("send");
  var statusEl = document.getElementById("status");
  var setupEl = document.getElementById("setup");
  var tokenEl = document.getElementById("token");

  var history = [];
  var busy = false;

  function token() {
    try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
  }
  function setToken(v) {
    try {
      if (v) localStorage.setItem(TOKEN_KEY, v);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* private mode: session only */ }
  }

  // Untrusted text goes in as a text node, never as HTML.
  function bubble(text, kind) {
    var el = document.createElement("div");
    el.className = "msg " + (kind || "bot");
    el.textContent = text;
    log.appendChild(el);
    return el;
  }

  function meta(text) {
    var el = document.createElement("div");
    el.className = "meta";
    el.textContent = text;
    log.appendChild(el);
    return el;
  }

  function note(text) {
    var el = document.createElement("div");
    el.className = "msg note";
    el.textContent = text;
    log.appendChild(el);
    return el;
  }

  function scrollDown() {
    log.scrollTop = log.scrollHeight;
  }

  function setChip(text, cls) {
    statusEl.textContent = text;
    statusEl.className = "chip" + (cls ? " " + cls : "");
  }

  function checkHealth() {
    fetch("/api/health", { headers: { accept: "application/json" } })
      .then(function (r) { return r.json(); })
      .then(function (h) {
        var a = h.auth || {};
        var env = h.environment || "?";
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
        if (!p.configured && !f.configured) {
          setChip(env + " · AI key မရှိ", "err");
          setupEl.hidden = false;
        }
      })
      .catch(function () { setChip("ဆက်သွယ်၍ မရပါ", "err"); });
  }

  // Minimal SSE frame parser for the relay format used by /api/chat.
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
    if (busy) return;
    var text = input.value.trim();
    if (!text) return;

    var t = token();
    if (!t) {
      setupEl.hidden = false;
      note("API token မရှိပါ။ အောက်တွင် ထည့်ပါ။");
      return;
    }

    busy = true;
    sendBtn.disabled = true;
    input.value = "";
    input.style.height = "auto";

    bubble(text, "user");
    history.push({ role: "user", content: text });

    var replyEl = bubble("", "bot");
    var replyText = "";
    var metaEl = null;
    scrollDown();

    fetch("/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + t
      },
      body: JSON.stringify({ messages: history.slice(-12) })
    })
      .then(function (res) {
        if (res.status === 401 || res.status === 503) {
          return res.json().then(function (b) {
            replyEl.remove();
            if (res.status === 401) {
              note("token မမှန်ပါ (401)။ အောက်တွင် ပြန်ထည့်ပါ။");
              setupEl.hidden = false;
            } else {
              note("AI ပိတ်ထားသည် (503 · " + (b.code || "?") + ")\\n" +
                   "JERVIS_API_TOKEN နှင့် provider key ကို Cloudflare တွင် ထည့်ပါ။");
              setupEl.hidden = false;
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
            buffer = parseFrames(buffer, function (event, data) {
              if (event === "delta") {
                replyText += data.text || "";
                replyEl.textContent = replyText;
                scrollDown();
              } else if (event === "meta") {
                metaEl = meta("via " + data.provider + (data.failover ? " (failover)" : ""));
              } else if (event === "error") {
                replyEl.remove();
                note("အမှား · " + (data.code || "?") + "\\n" + (data.message || ""));
                scrollDown();
              }
            });
            return pump();
          });
        }
        return pump();
      })
      .then(function () {
        if (replyText) history.push({ role: "assistant", content: replyText });
        else if (replyEl.isConnected) replyEl.remove();
        scrollDown();
      })
      .catch(function (err) {
        if (err && err.message === "answered") return;
        if (replyEl.isConnected && !replyText) replyEl.remove();
        note("ဆက်သွယ်မှု မအောင်မြင်ပါ · " + (err && err.message ? err.message : "unknown"));
        scrollDown();
      })
      .then(function () {
        busy = false;
        sendBtn.disabled = false;
      });
  }

  sendBtn.addEventListener("click", send);

  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });

  input.addEventListener("input", function () {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 140) + "px";
  });

  document.getElementById("save").addEventListener("click", function () {
    var v = tokenEl.value.trim();
    if (!v) return;
    setToken(v);
    tokenEl.value = "";
    setupEl.hidden = true;
    note("token သိမ်းပြီးပါပြီ။");
    checkHealth();
  });

  document.getElementById("forget").addEventListener("click", function () {
    setToken("");
    note("token ဖျက်ပြီးပါပြီ။");
    setupEl.hidden = false;
  });

  if (!token()) setupEl.hidden = false;
  checkHealth();
})();
</script>
</body>
</html>`;
}
