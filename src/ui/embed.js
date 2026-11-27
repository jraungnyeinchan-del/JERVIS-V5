/**
 * THE EMBED PAGE — "JERVIS ကို နေရာတိုင်းမှာ chat လို့ ရအောင်".
 *
 * WHAT THIS IS
 * A minimal chat surface designed to be IFRAMED on any page the owner controls:
 * their blog, their class notes, a shared doc. Same Worker, same /api/chat,
 * same memory — just a small window with a greeting, a log and a composer.
 *
 * HOW THE TOKEN TRAVELS (and why this is safe-ish, honestly)
 *   - The token arrives in the URL FRAGMENT: /embed#t=YOUR_TOKEN. Browsers
 *     never send fragments to servers, so it is not in any log.
 *   - The page copies it into this origin's localStorage ONCE and then strips
 *     it from the address bar (history.replaceState), so it cannot leak via a
 *     screenshot of the URL bar or a copied link.
 *   - Cross-origin parent pages cannot read the iframe's location or storage.
 *     The owner still decides where they paste the URL — the fragment is in
 *     THEIR page source, so it is exposed to that page by definition. That is
 *     the trade of "chat anywhere", stated rather than hidden.
 *
 * WHAT IS DELIBERATELY NOT HERE
 * No owner-unlock button (the phrase can be typed as a message, like in chat),
 * no panels, no settings. The workspace stays on /; this is the window.
 */

import { RICH_TOKENIZER_SRC } from "./rich.js";

const EMBED_CSS = `
:root{
  --bg:#0b0f14; --panel:#131a23; --line:#243040; --fg:#e6edf6; --dim:#8b9bb0;
  --accent:#4da3ff; --user:#1d2b3d;
}
*{box-sizing:border-box}
html,body{margin:0; height:100%}
body{
  background:var(--bg); color:var(--fg); display:flex; flex-direction:column;
  font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans Myanmar",sans-serif;
}
#log{flex:1; overflow-y:auto; padding:12px; display:flex; flex-direction:column; gap:8px}
/* Burmese typography parity with the main page (Design Arena round
   da-2026-11-27-002). line-break:normal keeps Myanmar syllables whole and the
   taller line-height leaves room for stacked consonants and tone marks; the old
   the old strict break mode + 1.55 here reintroduced the clipping the main page fixed.
   Narrow frames also get more bubble width. */
.msg{
  max-width:88%; padding:9px 12px; border-radius:12px; white-space:pre-wrap;
  overflow-wrap:break-word; line-break:normal; word-break:normal; line-height:1.95;
}
@media (max-width:420px){.msg{max-width:96%}}
.msg.bot{align-self:flex-start; background:var(--panel); border:1px solid var(--line)}
.msg.user{align-self:flex-end; background:var(--user); border:1px solid #27384f}
.msg.note{align-self:center; color:var(--dim); font-size:11.5px; text-align:center}
.composer{display:flex; flex-wrap:wrap; gap:8px; padding:10px; border-top:1px solid var(--line)}
textarea{
  flex:1; min-width:0; resize:none; min-height:42px; max-height:120px;
  background:var(--panel); color:var(--fg); border:1px solid var(--line);
  border-radius:12px; padding:10px 12px; font:inherit; outline:none;
}
textarea:focus{border-color:var(--accent)}
button{
  font:inherit; font-weight:600; border:0; border-radius:12px; padding:0 16px;
  min-height:42px; min-width:64px;
  background:var(--accent); color:#04121f; cursor:pointer;
}
button:disabled{opacity:.45}
button:focus-visible{outline:2px solid var(--accent); outline-offset:2px}
.meta{align-self:flex-start; font-size:11px; color:var(--dim); margin:-4px 0 0 6px}
.retry{background:none; border:1px solid var(--accent); color:var(--accent);
  border-radius:999px; padding:8px 14px; font-size:12.5px;
  align-self:flex-start; min-height:0; min-width:0}
.jump{position:fixed; left:50%; transform:translateX(-50%);
  bottom:calc(58px + env(safe-area-inset-bottom)); z-index:10;
  background:var(--panel); color:var(--accent); border:1px solid var(--accent);
  border-radius:999px; padding:6px 12px; font-size:12px;
  min-height:0; min-width:0}
.rich{display:flex; flex-direction:column; gap:5px}
.rich p{margin:0; white-space:pre-wrap}
.rich h3,.rich h4,.rich h5{margin:3px 0 0; font-size:14.5px; line-height:1.6; font-weight:650}
.rich h5{font-size:13.5px; color:var(--dim)}
.rich strong{color:#fff}
.rich code{font-family:ui-monospace,Menlo,Consolas,monospace; font-size:12.5px;
  background:rgba(77,163,255,.12); border:1px solid rgba(77,163,255,.25);
  border-radius:5px; padding:1px 4px}
.rich pre{margin:2px 0; padding:8px 10px; background:#0a1119; border:1px solid var(--line);
  border-radius:9px; overflow-x:auto}
.rich pre code{background:none; border:0; padding:0; color:#bfe3ff}
.rich .uli,.rich .oli{display:flex; gap:7px; align-items:baseline}
.rich .uli .mark,.rich .oli .mark{color:var(--accent); flex:0 0 auto}
.rich blockquote{margin:2px 0; padding:2px 0 2px 10px; border-left:3px solid var(--accent); color:var(--dim)}
.rich hr{border:0; border-top:1px solid var(--line); margin:5px 0; width:100%}
.msg.typing::after{content:"…"; color:var(--dim); animation:blink 1.1s infinite}
@keyframes blink{0%,100%{opacity:.25}50%{opacity:1}}
`;

export function htmlEmbed() {
  // No backticks inside the script (outer template literal), no innerHTML.
  //
  // HOST INTEGRATION (round da-2026-11-27-002): the host page chooses the
  // iframe's size and should give the frame a meaningful title, e.g.
  //   <iframe src="/embed#t=..." title="JERVIS chat" width="380" height="560">
  // Recommended minimum 320x420. Tab moves into and out of the frame like any
  // element; the widget never steals focus or scroll from the host page.
  return `<!doctype html>
<html lang="my">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta name="referrer" content="no-referrer">
<title>JERVIS — chat</title>
<meta name="theme-color" content="#0b0f14">
<style>${EMBED_CSS}</style>
</head>
<body>
<div id="log">
  <div class="msg bot">မင်္ဂလာပါ။ ကျွန်ုပ်က JERVIS ဖြစ်ပါသည်။ မြန်မာ သို့မဟုတ် English ဖြင့် မေးနိုင်ပါသည်။</div>
</div>
<div class="composer">
  <textarea id="input" rows="1" placeholder="မေးခွန်း ရေးပါ…" aria-label="မေးခွန်း ရေးပါ"></textarea>
  <button id="send">ပို့</button>
</div>
<script>
(function () {
  "use strict";
  var TOKEN_KEY = "jervis.token";
  var log = document.getElementById("log");
  var input = document.getElementById("input");
  var sendBtn = document.getElementById("send");
  var historyMsgs = [];
  var busy = false;

  /** The fragment is copied to localStorage ONCE, then erased from the URL. */
  (function takeToken() {
    try {
      var hash = window.location.hash || "";
      var m = hash.match(/[#&]t=([^&]+)/);
      if (m && m[1]) {
        window.localStorage.setItem(TOKEN_KEY, decodeURIComponent(m[1]));
      }
      if (hash.indexOf("t=") !== -1) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }
    } catch (e) { /* storage blocked: the send path will say so */ }
  })();

  function token() {
    try { return window.localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
  }

  // Rich text from plain-string tokens — built as DOM, never innerHTML.
  var richToTokens = ${RICH_TOKENIZER_SRC};

  function partNodes(parts) {
    var nodes = [];
    (parts || []).forEach(function (p) {
      if (p.k === "b") { var s = document.createElement("strong"); s.textContent = p.v; nodes.push(s); }
      else if (p.k === "i") { var s2 = document.createElement("em"); s2.textContent = p.v; nodes.push(s2); }
      else if (p.k === "c") { var s3 = document.createElement("code"); s3.textContent = p.v; nodes.push(s3); }
      else nodes.push(document.createTextNode(p.v));
    });
    return nodes;
  }

  function renderRich(container, text) {
    container.textContent = "";
    var rich = document.createElement("div");
    rich.className = "rich";
    richToTokens(text).forEach(function (tk) {
      if (tk.t === "code") {
        var pre = document.createElement("pre");
        var code = document.createElement("code");
        code.textContent = tk.text;
        pre.appendChild(code);
        rich.appendChild(pre);
        return;
      }
      if (tk.t === "hr") {
        rich.appendChild(document.createElement("hr"));
        return;
      }
      var el;
      if (tk.t === "h") el = document.createElement("h" + Math.min(tk.level + 2, 5));
      else if (tk.t === "quote") el = document.createElement("blockquote");
      else if (tk.t === "li") {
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
      } else el = document.createElement("p");
      partNodes(tk.parts).forEach(function (n) { el.appendChild(n); });
      rich.appendChild(el);
    });
    container.appendChild(rich);
  }

  function bubble(text, kind, rich) {
    var d = document.createElement("div");
    d.className = "msg " + kind;
    if (rich) renderRich(d, text);
    else d.textContent = text;
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
    return d;
  }

  function plain(content) {
    if (typeof content === "string") return content;
    return (content || [])
      .filter(function (p) { return p && p.type === "text"; })
      .map(function (p) { return p.text; })
      .join(" ");
  }

  /* Failure recovery and follow-scroll (accepted findings, Design Arena round
     da-2026-11-27-002): a broken stream used to be replaced wholesale by
     "cannot connect", throwing away whatever had arrived. Now the partial reply
     is kept and marked incomplete, with a persistent manual retry. /api/chat is
     a stateless completion relay (no tools, no stored side effects), so retry
     cannot repeat an action - only spend tokens again, which is the owner's
     call. Follow new content only while the reader is near the bottom. */
  var jumpEl = null;
  function nearBottom() {
    return log.scrollHeight - log.scrollTop - log.clientHeight < 72;
  }
  function showJump() {
    if (!jumpEl) {
      jumpEl = document.createElement("button");
      jumpEl.className = "jump";
      jumpEl.setAttribute("aria-label", "အောက်ဆုံးသို့ သွားမည်");
      jumpEl.textContent = "⬇အောက်ဆုံး";
      jumpEl.addEventListener("click", function () {
        log.scrollTop = log.scrollHeight;
        hideJump();
      });
      document.body.appendChild(jumpEl);
    }
    jumpEl.hidden = false;
  }
  function hideJump() { if (jumpEl) jumpEl.hidden = true; }
  function followScroll() {
    if (nearBottom()) { log.scrollTop = log.scrollHeight; hideJump(); }
    else { showJump(); }
  }
  log.addEventListener("scroll", function () { if (nearBottom()) hideJump(); });

  function markIncomplete(reply, acc, text, statusText) {
    reply.classList.remove("typing");
    if (acc) {
      renderRich(reply, acc);
      var tag = document.createElement("div");
      tag.className = "meta";
      tag.textContent = "မပြီး — အဖြေ ပြတ်သွားသည်";
      reply.appendChild(tag);
    } else {
      reply.textContent = statusText || "ဆက်သွယ်၍ မရပါ။";
    }
    var retry = document.createElement("button");
    retry.className = "retry";
    retry.setAttribute("aria-label", "ထပ်စမ်းမည်");
    retry.textContent = "↻ ထပ်စမ်း";
    retry.addEventListener("click", function () {
      retry.remove();
      attempt(text);
    });
    log.appendChild(retry);
    followScroll();
  }

  function send() {
    if (busy) return;
    var t = token();
    if (!t) {
      bubble("token မရှိပါ — /embed#t=YOUR_TOKEN ပုံစံဖြင့် link ပြန်ဖွင့်ပါ။", "note");
      return;
    }
    var text = input.value.trim();
    if (!text) return;
    input.value = "";
    bubble(text, "user", true);
    historyMsgs.push({ role: "user", content: text });
    attempt(text);
  }

  function attempt(text) {
    busy = true;
    sendBtn.disabled = true;
    var t = token();

    var reply = bubble("", "bot", true);
    reply.classList.add("typing");
    var acc = "";
    var started = false;

    fetch("/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + t
      },
      body: JSON.stringify({ messages: historyMsgs.slice(-12) })
    }).then(function (res) {
      if (!res.ok || !res.body) {
        markIncomplete(reply, acc, text, "ဆက်သွယ်၍ မရပါ (HTTP " + res.status + ")။");
        finish(false);
        return;
      }
      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      var buf = "";
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) {
            if (!started && !acc) { reply.classList.remove("typing"); reply.textContent = "အဖြေ မရပါ။"; }
            finish(true);
            return;
          }
          buf += decoder.decode(r.value, { stream: true });
          var frames = buf.split("\\n\\n");
          buf = frames.pop();
          frames.forEach(function (frame) {
            var dataLine = frame.split("\\n").filter(function (l) {
              return l.indexOf("data: ") === 0;
            })[0];
            if (!dataLine) return;
            var payload;
            try { payload = JSON.parse(dataLine.slice(6)); } catch (e) { return; }
            if (payload && typeof payload.text === "string" && frame.indexOf("event: delta") !== -1) {
              acc += payload.text;
              if (!started) { started = true; reply.classList.remove("typing"); }
              renderRich(reply, acc);
              followScroll();
            }
          });
          return pump();
        });
      }
      return pump();
    }).catch(function () {
      markIncomplete(reply, acc, text);
      finish(false);
    });

    function finish(ok) {
      // Only a completed reply joins history: a partial answer is not an
      // assistant turn, and a retry must re-ask from the original question.
      if (ok && acc) historyMsgs.push({ role: "assistant", content: acc });
      busy = false;
      sendBtn.disabled = false;
    }
  }

  sendBtn.addEventListener("click", send);
  input.addEventListener("keydown", function (e) {
    // Enter sends only outside input-method composition (isComposing / keyCode
    // 229): a Burmese IME Enter confirms a segment, it must not send the draft.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      send();
    }
  });
})();
</script>
</body>
</html>`;
}
