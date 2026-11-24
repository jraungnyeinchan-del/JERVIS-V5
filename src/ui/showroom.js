/**
 * THE BRAIN SHOWROOM — "JERVIS ရဲ့ ဦးနှောက် ဘာတွေ သိလဲ" ပြသရာ ပြခန်း.
 *
 * WHAT THIS PAGE IS
 * A read-only showroom over the memory JERVIS actually has: brain facts and
 * counters, study notes, style rules, and the code it built by itself. Every
 * figure on the page comes from the same authenticated API routes the owner
 * already uses — nothing is computed or embellished here, so the showroom
 * cannot show a claim the storage does not back.
 *
 * WHY IT IS ITS OWN PAGE
 * The chat page is a workspace; this is a display. The owner asked for a
 * "showroom" — a place to look at the brain — and a calm, card-based page that
 * loads straight to the inventory is a different thing from panels that open
 * over a conversation.
 *
 * TOKEN & PHRASE
 * Same origin as the chat page, so the token in localStorage ("jervis.token")
 * is reused — no second login. Brain FACTS are owner-only: the page shows
 * counters and lessons to anyone holding the token, and asks for the owner
 * phrase before showing facts, exactly like the API does. The phrase is held
 * in a variable for one request only.
 */

const SHOWROOM_CSS = `
:root{
  --bg:#0b0f14; --panel:#131a23; --line:#243040; --fg:#e6edf6; --dim:#8b9bb0;
  --accent:#4da3ff; --ok:#3ecf8e; --warn:#ffb020;
}
*{box-sizing:border-box}
html,body{margin:0}
body{
  background:var(--bg); color:var(--fg);
  font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans Myanmar",sans-serif;
  padding:20px 16px 60px;
}
.wrap{max-width:760px; margin:0 auto}
header{margin-bottom:18px}
h1{margin:0 0 4px; font-size:21px; letter-spacing:.4px}
h1 b{color:var(--accent)}
.sub{color:var(--dim); font-size:13px; line-height:1.6}
.row{display:flex; gap:8px; flex-wrap:wrap; margin:12px 0}
button{
  font:inherit; font-weight:600; border:0; border-radius:12px; padding:9px 16px;
  background:var(--accent); color:#04121f; cursor:pointer;
}
button.ghost{background:transparent; color:var(--dim); border:1px solid var(--line)}
a{color:var(--accent)}
.card{
  background:var(--panel); border:1px solid var(--line); border-radius:16px;
  padding:16px; margin:12px 0;
}
.card h2{margin:0 0 4px; font-size:15.5px}
.card .note{color:var(--dim); font-size:12px; line-height:1.6; margin-bottom:8px}
.stats{display:flex; gap:10px; flex-wrap:wrap; margin:8px 0}
.stat{
  background:#0e1520; border:1px solid var(--line); border-radius:12px;
  padding:8px 14px; min-width:86px;
}
.stat b{display:block; font-size:19px; color:var(--accent)}
.stat span{color:var(--dim); font-size:11.5px}
ul{margin:6px 0; padding-left:18px}
li{margin:4px 0; font-size:13.5px; line-height:1.6; overflow-wrap:anywhere}
code{
  background:#0b0f14; border:1px solid var(--line); border-radius:6px;
  padding:1px 6px; font-size:12px; color:#c9e4ff;
}
.empty{color:var(--dim); font-size:13px; font-style:italic}
footer{margin-top:26px; color:var(--dim); font-size:12px; line-height:1.7}
`;

export function htmlShowroom() {
  // NOTE: the inner script must contain no backticks — the page is one big
  // template literal — and no innerHTML: every dynamic value is textContent.
  return `<!doctype html>
<html lang="my">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta name="referrer" content="no-referrer">
<title>JERVIS — ဦးနှောက် ပြခန်း</title>
<meta name="theme-color" content="#0b0f14">
<style>${SHOWROOM_CSS}</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>JERVIS <b>Brain Showroom</b> — ဦးနှောက် ပြခန်း</h1>
    <div class="sub">
      JERVIS ဘာတွေ သိနေလဲ၊ ဘာတွေ လေ့လာပြီးပြီလဲ၊ ဘာတွေ ရေးပြီးပြီလဲ —
      သိမ်းထားတဲ့ အချက်အလက် အမှန်အတိုင်း ပြတာ ဖြစ်ပါသည်။ ဘာမှ မဖန်တီးထားပါ။
    </div>
    <div class="row">
      <button id="reload">ပြန်ဖတ်</button>
      <button class="ghost" id="unlockFacts">သော့စကားဖြင့် မှတ်ထားတာ ပြ</button>
      <button class="ghost" id="toChat">စကားပြောရန်</button>
    </div>
    <div class="sub" id="status">ဖတ်နေသည်…</div>
  </header>

  <div class="card">
    <h2>📊 ဦးနှောက် အလုပ်လုပ်ပုံ — state → context</h2>
    <div class="note">
      ဒီဇယားက ပုံမှန် အခြေအနေပါ — database ကနေ မဖတ်ပါ။
      JERVIS ရဲ့ Brain က ပြည့်စုံတဲ့ အချက်အလက်တွေကို context အဖြစ် ပြောင်းပေးတဲ့ စည်းမျဉ်း ဖြစ်ပါသည်။
    </div>
    <table class="kv">
      <tr><th>state() က</th><th>context() က</th></tr>
      <tr><td>remember() နဲ့ မှတ်ထားတဲ့ facts</td><td>အဖြေတိုင်းမှာ ပါမယ်</td></tr>
      <tr><td>အမှား ပြင်ချက် (corrections)</td><td>စကားပြောဟန် စည်းမျဉ်း အဖြစ်</td></tr>
      <tr><td>lessons + study_notes</td><td>ရွေးပြီး ထည့်ပေးမယ်</td></tr>
      <tr><td>turns/providers counters</td><td>စိစစ်ရာတွင် သုံးသည်</td></tr>
      <tr><td>facts_locked = true</td><td>facts မပါ — သော့ချထားခြင်း</td></tr>
    </table>
  </div>

  <div class="card">
    <h2>❤️ ကျန်းမာရေး နှင့် စွမ်းရည်</h2>
    <div class="note">deploy ဖြစ်နေ/မဖြစ်၊ ဘယ် provider တွေ အလုပ်လုပ်နေလဲ။</div>
    <div class="stats" id="healthStats"></div>
  </div>

  <div class="card">
    <h2>🧠 ဦးနှောက် — မှတ်ဉာဏ် နှင့် သင်ခန်းစာ</h2>
    <div class="note">Brain (Durable Object) — database မလိုဘဲ အလုပ်လုပ်သော မှတ်ဉာဏ်။ counters နှင့် lessons ကို မည်သူမဆို ပြသပြီး၊ facts များကို သော့စကား ပါမှ ပြပါသည် (ပိုင်ရှင် အချက်အလက် ကာကွယ်ရေး)။</div>
    <div class="stats" id="brainStats"></div>
    <div id="brainLessons"></div>
    <div id="brainFacts"></div>
  </div>

  <div class="card">
    <h2>📚 လေ့လာထားသော အကြောင်းအရာများ</h2>
    <div class="note">နေ့စဉ် study/teach loop က စုဆောင်းထားသော မှတ်စုများ — data သက်သက်၊ ညွှန်ကြားချက် မဟုတ်ပါ။</div>
    <div class="stats" id="studyStats"></div>
    <ul id="studyList"></ul>
  </div>

  <div class="card">
    <h2>🗣 စကားပြောဟန် — ပြင်ဆင်ချက် နှင့် နှစ်သက်ချက်</h2>
    <div class="note">ပိုင်ရှင် သင်ပေးထားသော စာရေးဟန် စည်းမျဉ်းများ။ model ကိုယ်တိုင် မပြောင်းပါ။</div>
    <div class="stats" id="styleStats"></div>
    <ul id="styleList"></ul>
  </div>

  <div class="card">
    <h2>🧱 ကိုယ်တိုင် ရေးပြီးသော ကုဒ်များ</h2>
    <div class="note">Code Room က တဆင့် JERVIS ကိုယ်တိုင် ရေးပြီး စစ်ဆေး သိမ်းထားသော code — version အလိုက် ပြန်ယူလို့ ရပါသည်။</div>
    <div class="stats" id="buildStats"></div>
    <ul id="buildList"></ul>
  </div>

  <div class="card">
    <h2>💬 နေရာတိုင်းမှာ Chat — embed link</h2>
    <div class="note">
      JERVIS ကို ကိုယ့် ဘလော့/စာမျက်နှာ ထဲ ထည့်ချင်ရင် — link အသစ် ပုံစံက
      <code>/embed#t=YOUR_TOKEN</code> ဖြစ်ပါသည်။ YOUR_TOKEN နေရာတွင် မိမိ API token
      ထည့်ပြီး မည်သည့် စာမျက်နှာ ထဲမဆို iframe ဖြင့် ထည့်နိုင်ပါသည်။ token ကို
      browser က server သို့ မပို့ပါ (URL fragment) — သို့သော် ထည့်လိုက်သော စာမျက်နှာ
      ပိုင်ရှင် လက်ထဲတွင် token ရှိသွားမည် ဖြစ်၍ ကိုယ်ပိုင် စာမျက်နှာများတွင်သာ သုံးပါ။
      ဖုန်း/တက်ဘလက်/ကွန်ပျူတာ မှန်သမျှတွင်လည်း ဒီ page ကို ဖွင့်၍ တိုက်ရိုက် ပြောနိုင်ပါသည်။
    </div>
    <div class="row">
      <button class="ghost" id="openEmbed">embed စာမျက်နှာ ဖွင့်ကြည့်</button>
    </div>
  </div>

  <footer>
    ဒီပြခန်းက သိမ်းထားတဲ့ အချက်အလက်တွေ အမှန်အတိုင်း ပြတာ ဖြစ်ပါသည် — ဖျက်ချင်ရင်
    ပင်မစာမျက်နှာ (🧠 🧱 panels) ကနေ တစ်ခုချင်း ဖျက်နိုင်ပါသည်။
    JERVIS က ကိုယ့်ကိုယ်ကို ပြင်တာ မဟုတ်ပါ — ဤအချက်များ အားလုံး ပိုင်ရှင် ထိန်းချုပ်ပါသည်။
  </footer>
</div>
<script>
(function () {
  "use strict";
  var TOKEN_KEY = "jervis.token";
  var statusEl = document.getElementById("status");
  var phrase = null;

  function token() {
    try { return window.localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
  }

  function el(id) { return document.getElementById(id); }

  function stat(box, value, label) {
    var s = document.createElement("div");
    s.className = "stat";
    var b = document.createElement("b");
    b.textContent = String(value);
    var l = document.createElement("span");
    l.textContent = label;
    s.appendChild(b);
    s.appendChild(l);
    box.appendChild(s);
  }

  function li(list, text) {
    var item = document.createElement("li");
    item.textContent = text;
    list.appendChild(item);
  }

  function get(path, extraHeaders, done) {
    var headers = { authorization: "Bearer " + token() };
    if (extraHeaders) {
      for (var k in extraHeaders) headers[k] = extraHeaders[k];
    }
    return fetch(path, { headers: headers })
      .then(function (r) { return r.json().then(function (b) { return { s: r.status, b: b }; }); })
      .then(function (o) { done(o); })
      .catch(function () { done({ s: 0, b: null }); });
  }

  function renderHealth() {
    get("/api/health", null, function (o) {
      var box = el("healthStats");
      box.textContent = "";
      var b = o.b || {};
      stat(box, b.status === "healthy" ? "OK" : "?", "status");
      stat(box, b.version || "?", "version");
      stat(box, b.environment || "?", "environment");
      stat(box, b.uptime_ms != null ? Math.round(b.uptime_ms / 60000) + "m" : "?", "uptime");
    });
  }

  function renderBrain() {
    var headers = phrase ? { "x-jervis-owner-phrase": phrase } : null;
    get("/api/brain", headers, function (o) {
      var b = o.b || {};
      var box = el("brainStats");
      box.textContent = "";
      var c = b.counters || {};
      stat(box, (b.facts || []).length, "facts");
      stat(box, c.turns != null ? c.turns : "?", "turns");
      stat(box, c.provider_turns != null ? c.provider_turns : "?", "keyed turns");
      stat(box, b.scope || "?", "scope");

      var lessons = el("brainLessons");
      lessons.textContent = "";
      var act = b.lessons || [];
      if (act.length) {
        var head = document.createElement("div");
        head.className = "note";
        head.textContent = "active lessons (Worker က ရွေးထားသော သင်ခန်းစာများ):";
        lessons.appendChild(head);
        var ulL = document.createElement("ul");
        act.forEach(function (l) {
          li(ulL, typeof l === "string" ? l : (l.text || JSON.stringify(l)));
        });
        lessons.appendChild(ulL);
      }

      var factsBox = el("brainFacts");
      factsBox.textContent = "";
      var facts = b.facts || [];
      if (b.facts_locked) {
        var locked = document.createElement("div");
        locked.className = "note";
        locked.textContent = "🔒 facts များ ပိတ်ထားသည် — အပေါ်က ခလုတ်နှိပ်ပြီး သော့စကား ထည့်မှ ပေါ်ပါမည်။";
        factsBox.appendChild(locked);
      } else if (facts.length) {
        var ulF = document.createElement("ul");
        facts.forEach(function (f) {
          li(ulF, (f.key || "") + " = " + (f.value || ""));
        });
        factsBox.appendChild(ulF);
      } else {
        var none = document.createElement("div");
        none.className = "empty";
        none.textContent = "facts မရှိသေးပါ။";
        factsBox.appendChild(none);
      }
    });
  }

  function renderStudy() {
    get("/api/study", null, function (o) {
      var notes = (o.b && o.b.notes) || [];
      var box = el("studyStats");
      box.textContent = "";
      stat(box, notes.length, "notes");
      var list = el("studyList");
      list.textContent = "";
      if (!notes.length) {
        li(list, "မှတ်စု မရှိသေးပါ — ညတိုင်း ၈:၃၀ (မြန်မာစံ) တွင် စုပေးပါမည်။");
        return;
      }
      notes.slice(0, 12).forEach(function (n) {
        li(list, "[" + (n.topic || "") + "] " + (n.title || ""));
      });
    });
  }

  function renderStyle() {
    get("/api/style", null, function (o) {
      var b = o.b || {};
      var box = el("styleStats");
      box.textContent = "";
      stat(box, ((b.corrections || [])).length, "corrections");
      stat(box, ((b.preferences || [])).length, "preferences");
      var list = el("styleList");
      list.textContent = "";
      (b.corrections || []).concat(b.preferences || []).slice(0, 10).forEach(function (r) {
        li(list, r);
      });
      if (!(b.corrections || []).length && !(b.preferences || []).length) {
        li(list, "စည်းမျဉ်း မရှိသေးပါ။");
      }
    });
  }

  function renderBuild() {
    get("/api/builder", null, function (o) {
      var items = (o.b && o.b.artifacts) || [];
      var box = el("buildStats");
      box.textContent = "";
      stat(box, items.length, "versions");
      var paths = {};
      items.forEach(function (a) { paths[a.path] = true; });
      stat(box, Object.keys(paths).length, "files");
      var list = el("buildList");
      list.textContent = "";
      if (!items.length) {
        li(list, "ကုဒ် မရှိသေးပါ — Code Room ကနေ ရေးခိုင်းနိုင်ပါသည်။");
        return;
      }
      items.forEach(function (a) {
        li(list, a.path + " v" + a.version + " · " + (a.language || "") + " · " +
          String(a.code || "").split("\\n").length + " ကြောင်း · " + (a.created_at || "").slice(0, 10));
      });
    });
  }

  function renderAll() {
    statusEl.textContent = "ဖတ်နေသည်…";
    renderHealth();
    renderBrain();
    renderStudy();
    renderStyle();
    renderBuild();
    statusEl.textContent = "ပြီးပါပြီ — အပေါ်က ပြန်ဖတ် နှိပ်ပြီး refresh လုပ်နိုင်ပါသည်။";
  }

  document.getElementById("reload").addEventListener("click", renderAll);
  document.getElementById("unlockFacts").addEventListener("click", function () {
    var v = window.prompt("ပိုင်ရှင် သော့စကား ရိုက်ပါ");
    if (!v) return;
    phrase = v;
    renderBrain();
  });
  document.getElementById("toChat").addEventListener("click", function () {
    window.location.href = "/";
  });
  document.getElementById("openEmbed").addEventListener("click", function () {
    // Without a token fragment the embed page still opens and says exactly what
    // to paste — honest about the mechanism instead of a dead window.
    window.location.href = "/embed";
  });

  if (!token()) {
    statusEl.textContent = "token မရှိသေးပါ — ပင်မစာမျက်နှာ (/) မှာ token ထည့်ပြီးမှ ပြန်လာပါ။";
    return;
  }
  renderAll();
})();
</script>
</body>
</html>`;
}
