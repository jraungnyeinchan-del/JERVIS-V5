# 📱 ဖုန်းမှ တိုက်ရိုက် Deploy — GitHub မလိုပါ

## 🔴 အရင်ဆုံး: ကျွန်ုပ် ဘာလုပ်နိုင်လဲ / မလုပ်နိုင်လဲ

ကျွန်ုပ် **တကယ် စမ်းသပ်ပြီး** ရလဒ်:

| လုပ်ငန်း | ရလဒ် |
|---|---|
| Code ရေးခြင်း၊ test၊ push | ✅ ရသည် |
| GitHub secret ထည့်ခြင်း | ❌ **403** — `Resource not accessible by integration` |
| Workflow Run လုပ်ခြင်း | ❌ **403** — dispatch ခွင့် မရ |
| Cloudflare ချိတ်ဆက်ခြင်း | ❌ **000** — sandbox မှ မရ |

**ထို့ကြောင့် GitHub Actions လမ်းကို ကျွန်ုပ် မလုပ်ပေးနိုင်ပါ။** ဒါက သင့်အမှား မဟုတ်ပါ။

---

## 🔍 တွေ့ရှိချက် ၂ ခု (အရေးကြီး)

### ၁။ `Actions → Run workflow` button ကို သင် ဘယ်တော့မှ မတွေ့နိုင်ပါ

ကျွန်ုပ်တို့ ရဲ့ `ai-smoke.yml` ကို commit လုပ်ထားပေမယ့် GitHub က
**workflow အဖြစ် မှတ်ပုံတင်ထားခြင်း မရှိပါ**။ API က workflow **၁ ခုတည်း**
(Deploy) ကိုသာ ပြနေသည်။

**အကြောင်းရင်း:** GitHub သည် workflow တစ်ခုကို `workflow_dispatch` ဖြင့်
run ခွင့်ပြုရန် ထို file ကို **default branch (`main`) ပေါ်တွင်** ရှိရမည်။
ကျွန်ုပ်တို့ ရဲ့ `main` တွင် `.github/workflows/` **လုံးဝ မရှိပါ** (စစ်ပြီး)။

ထို့ကြောင့် **button ကို ရှာတာ ရပ်ပါ။** မရှိပါ။

### ၂။ Termux မှ တိုက်ရိုက် deploy လုပ်နိုင်သည်

Cloudflare ကို ဖုန်းမှ တိုက်ရိုက် ချိတ်နိုင်သည် — Termux + Node.js ဖြင့်။
GitHub Actions လုံးဝ မလိုပါ။ ဒါက ပိုတိုတောင်းပြီး ပိုယုံကြည်ရသည်။

---

## ✅ လုပ်ရမည့်အရာ — ၄ ခြေလှမ်း

### ခြေလှမ်း ၁ — Node.js ထည့်

Termux ဖွင့်ပြီး:

```bash
pkg install nodejs-lts git
```

> ⏳ ၂–၃ မိနစ် ကြာမည်။ ဒါက **တစ်ခါပဲ**။

### ခြေလှမ်း ၂ — Script ကို ရယူ

```bash
git clone --depth 1 -b arena/16acde89-jervis-v5 \
  https://github.com/jraungnyeinchan-del/JERVIS-V5.git ~/JERVIS-V5
```

ပြီးလျှင် run ရန်:
```bash
bash ~/JERVIS-V5/install/deploy.sh
```

> ဤနည်းက **အကောင်းဆုံး** — script က repo ကို ကိုယ်တိုင် update လုပ်ပေးသည်။
> နောက်တစ်ခါ run လုပ်တိုင်း version အသစ်ဆုံး ရမည်။

### ခြေလှမ်း ၃ — Run လုပ်

```bash
bash ~/JERVIS-V5/install/deploy.sh
```

Script က **၃ ခု မေးမည်** (တစ်ခါပဲ):

| မေးချက် | ဘယ်မှာ ရမလဲ |
|---|---|
| Cloudflare API token | dash.cloudflare.com → My Profile → API Tokens → Create Token → **"Edit Cloudflare Workers"** |
| Account ID (၃၂ လုံး) | `dash.cloudflare.com/`**`ဒီနေရာ`**`/workers-and-pages` |
| JERVIS_API_TOKEN | သင့် ၄၃ လုံး သော့ |

> 🔒 Token ကို ရိုက်တဲ့အခါ **မြင်ရမည် မဟုတ်ပါ** (ပုံမှန်ပါ)။
> သိမ်းသွားမည့်နေရာ: `~/.jervis-cf` (permission 600၊ ဤဖုန်းထဲသာ၊ git ထဲ မပါ)
> နောက်တစ်ခါ run လျှင် **ပြန်မမေးပါ**။

### ခြေလှမ်း ၄ — URL ရမည်

Script က ဤသို့ ပြမည်:
```
===================================================
 JERVIS အသက်ဝင်ပြီ: https://jervis-staging.xxx.workers.dev
===================================================
```

**ထို URL ကို ဖုန်း browser တွင် ဖွင့်ပြီး သော့ ရိုက်ထည့်ပါ။**
ပြီးလျှင် JERVIS ကို စကားပြောနိုင်ပြီ။

---

## 🆘 ကျရှုံးလျှင်

Script က **မအောင်ရင် ရပ်မည်**၊ ဘာမှ မဖျက်ပါ။ Error ကို ကျွန်ုပ်ကို ပို့ပါ:

| Error | အဓိပ္ပာယ် | ဖြေရှင်းချက် |
|---|---|---|
| `Authentication error` | Token မှား/သက်တမ်းကုန် | token အသစ် ယူပြီး `rm ~/.jervis-cf` လုပ်ပြီး ပြန် run |
| `Account ID` error | ၃၂ လုံး မှားနေ | URL မှ ပြန်ကူး |
| `node မရှိပါ` | Node မထည့်ရသေး | `pkg install nodejs-lts` |
| `npm install` ကျ | အင်တာနက် မကောင်း | ပြန် run |

**Token မှားလျှင် ပြန်လုပ်နည်း:**
```bash
rm ~/.jervis-cf && bash ~/JERVIS-V5/install/deploy.sh
```

---

## ❓ မကြာခဏ မေးသော

**GitHub secret ကို မထည့်တော့ဘူးလား?**
မထည့်လည်း ရသည်။ ဤ script က GitHub ကို လုံးဝ မသုံးပါ။
သို့သော် secret ထည့်ထားလျှင် နောက်ပိုင်း push တိုင်း အလိုအလျောက်
deploy ဖြစ်မည်။ နှစ်ခုလုံး ရနိုင်သည်။

**ဤ script က လုံခြုံပါသလား?**
- Token ကို chat ထဲ မပို့ပါ — သင့်ဖုန်းထဲသာ
- `~/.jervis-cf` က permission 600 (သင် တစ်ယောက်သာ ဖတ်နိုင်)
- Repo ထဲ မထည့်ပါ၊ git ထဲ မပါပါ
- Script ကို ဖတ်ကြည့်နိုင်သည် — ရှည်လွန်းတာ မဟုတ်ပါ

**Staging နဲ့ Production ဘာကွာလဲ?**
Script က **staging** ကို deploy လုပ်သည် (စမ်းသပ်ရန် လုံခြုံသည်)။
Production လိုလျှင် script ထဲက နောက်ဆုံးလိုင်း ၂ ခုတွင် `--env staging` ကို
`--env=` ဖြင့် ပြောင်းပါ။
