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
.msg{
  max-width:88%; padding:9px 12px; border-radius:12px; white-space:pre-wrap;
  overflow-wrap:anywhere; line-break:strict;
}
.msg.bot{align-self:flex-start; background:var(--panel); border:1px solid var(--line)}
.msg.user{align-self:flex-end; background:var(--user); border:1px solid #27384f}
.msg.note{align-self:center; color:var(--dim); font-size:11.5px; text-align:center}
.composer{display:flex; gap:8px; padding:10px; border-top:1px solid var(--line)}
textarea{
  flex:1; resize:none; min-height:42px; max-height:120px;
  background:var(--panel); color:var(--fg); border:1px solid var(--line);
  border-radius:12px; padding:10px 12px; font:inherit; outline:none;
}
textarea:focus{border-color:var(--accent)}
button{
  font:inherit; font-weight:600; border:0; border-radius:12px; padding:0 16px;
  background:var(--accent); color:#04121f; cursor:pointer;
}
button:disabled{opacity:.45}
`;

export function htmlEmbed() {
  // No backticks inside the script (outer template literal), no innerHTML.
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

  function bubble(text, kind) {
    var d = document.createElement("div");
    d.className = "msg " + kind;
    d.textContent = text;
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

  function send() {
    if (busy) return;
    var t = token();
    if (!t) {
      bubble("token မရှိပါ — /embed#t=YOUR_TOKEN ပုံစံဖြင့် link ပြန်ဖွင့်ပါ။", "note");
      return;
    }
    var text = input.value.trim();
    if (!text) return;
    busy = true;
    sendBtn.disabled = true;
    input.value = "";
    bubble(text, "user");
    historyMsgs.push({ role: "user", content: text });

    var reply = bubble("…", "bot");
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
        reply.textContent = "ဆက်သွယ်၍ မရပါ (HTTP " + res.status + ")။";
        finish();
        return;
      }
      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      var buf = "";
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) {
            if (!started && !acc) reply.textContent = "အဖြေ မရပါ။";
            finish();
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
              if (!started) { started = true; reply.textContent = ""; }
              reply.textContent = acc;
              log.scrollTop = log.scrollHeight;
            }
          });
          return pump();
        });
      }
      return pump();
    }).catch(function () {
      reply.textContent = "ဆက်သွယ်၍ မရပါ။";
      finish();
    });

    function finish() {
      if (acc) historyMsgs.push({ role: "assistant", content: acc });
      busy = false;
      sendBtn.disabled = false;
    }
  }

  sendBtn.addEventListener("click", send);
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
})();
</script>
</body>
</html>`;
}
