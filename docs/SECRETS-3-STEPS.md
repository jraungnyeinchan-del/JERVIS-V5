# 🔑 Secrets ၃ ခု ယူနည်း — ဖုန်းမှ တစ်ချက်ချင်း

ဤစာမျက်နှာက **တစ်ကြိမ်တည်း** လုပ်ရမည့် အလုပ်ဖြစ်သည်။ ပြီးသွားလျှင် JERVIS အလုပ်လုပ်မည်။

**ကျွန်ုပ် မလုပ်နိုင်တာ:** ဤ secret ၃ ခုကို သင့် Cloudflare account မှ ဆွဲထုတ်ခြင်း။
Cloudflare ကို sandbox မှ မချိတ်နိုင်ပါ (`000`)။ ဒါကြောင့် သင့်လက်ထဲက တစ်ချက်တည်း လိုအပ်သည်။
**သင့် token ကို chat ထဲ မပို့ပါနှင့်။** ကျွန်ုပ် တောင်းမည် မဟုတ်ပါ။

---

## ① `CLOUDFLARE_API_TOKEN`

Cloudflare Dashboard ဖွင့်ပါ → ညာဘက် အပေါ်ထောင့် profile → **My Profile** → **API Tokens** → **Create Token**

**"Edit Cloudflare Workers"** template ကို ရွေးပါ (အလွယ်ဆုံး)။
ထို့နောက် **Continue → Create Token**။

တစ်ချက်သာ ရပြီး ပြ pow မရပါ။ **ချက်ချင်း copy** လုပ်ပါ။

> ✅ လိုအပ်သော permission: `Workers Scripts:Edit` + `Workers AI:Read`
> ❌ Account အားလုံးကို ပေးသော Global API Key ကို မသုံးပါနှင့်။

---

## ② `CLOUDFLARE_ACCOUNT_ID`

Dashboard ရဲ့ **Workers & Pages** ကို ဖွင့်ပါ။ ညာဘက် sidebar (သို့) URL ထဲတွင် ရှိသည်:

```
dash.cloudflare.com/<ဒီနေရာက ၃၂ လုံး စာလုံး>/workers-and-pages
```

ဒါမှမဟုတ်: Dashboard → **Workers & Pages** → အောက်ဆုံးသို့ ဆွဲ → **Account ID** → copy

> ဒါက လျှို့ဝှက်ချက် မဟုတ်ပါ၊ ဒါပေမယ့် secret အဖြစ်ပဲ ထည့်ပါ။

---

## ③ `JERVIS_API_TOKEN`

ဒါက **သင် ကိုယ်တိုင် ဖန်တီးရမည်**။ ကျွန်ုပ် မဖန်တီးပေးနိုင်ပါ — ကျွန်ုပ် ဖန်တီးလိုက်ရင် သင့် app ရဲ့ သော့ကို ကျွန်ုပ် သိသွားမည်။

### နည်း ၁ (အကောင်းဆုံး) — Termux တွင် Node မလိုပဲ

**`pkg install` တစ်ခုမှ မလိုပါ။** Termux တွင် ဒါကို ကူးထည့်ပါ:

```bash
t=$(tr -dc 'A-Za-z0-9' </dev/urandom | head -c 43); echo "START:$t:END"; echo "LENGTH:${#t}"
```

ရလာမည့် ပုံစံ:
```
START:VEuOBHVOgg3C4hfGoR2btyYFLJy3uDPlVzECEJo3tHd:END
LENGTH:43
```

**ကူးယူရမည့်အရာ:** `START:` နှင့် `:END` ကြားက စာလုံး **သာ**။
`START:` / `:END` ကို မကူးပါနှင့် — ဒါတွေက အစ/အဆုံး မှတ်ရန် ထည့်ထားတာပါ။

**အဘယ်ကြောင့် ဤပုံစံ:** ဖုန်းမှာ စာလုံး ရေတွက်ရ ခက်သည်၊ ပြီးတော့ copy လုပ်ရာမှာ
space သို့ အခြား စာလုံး ပါလာတတ်သည်။ `LENGTH:43` က သင့်ကို မရေတွက်ဘဲ
အတည်ပြုခွင့် ပေးသည်။ `START:`/`:END` က ဘယ်နေရာမှ စ၊ ဘယ်နေရာတွင် ဆုံးသည်ကို
မျက်စိနှင့် မြင်စေသည်။

**`LENGTH:` က ၄၃ မဟုတ်ရင်** — command ကို ပြန် run ပါ။ ရှားသည်၊ ဒါပေမယ့်
ရှိလျှင် ပြန်လုပ်တာ လွယ်သည်။ **၄၃ ထက် ပိုရှည်တာ တွေ့ရင်** — ကူးယူရာမှာ
ပိုပါလာတာ ဖြစ်သည်၊ သော့ မှားတာ မဟုတ်ပါ။ `START:`/`:END` ကြားကို ပြန်ကူးပါ။

ဥပမာ ရလာမည့်ပုံစံ (ဒါကို **မသုံးပါနှင့်**၊ သင့်ဟာ ကိုယ်တိုင် run ပါ):
```
qcs4IiQlCIB19hLy3aOR2BsfA9cBwAbSTkGyEMzhA5a
```

အက္ခရာ ၄၃ လုံး။ ဤနည်းကို ဤ repo တွင် စမ်းသပ်ပြီး: အရှည် ၄၃၊
အက္ခရာများ `A-Z a-z 0-9` သာ — combination ~2²⁵⁶။

> `pkg install nodejs` လုပ်စရာ **မလိုပါ**။ ဒါက စက္ကန့် ၁ အတွင်း ပြီးသည်။

### နည်း ၂ — Termux မရှိလျှင် (browser တစ်ခုတည်း)

ဖုန်း browser တွင် ဖွင့်ပါ: **`https://it-tools.tech/token-generator`**

- Length → **43**
- Alphabet → **Alphanumeric (A-Z, a-z, 0-9)**
- Generate နှိပ် → copy

> Browser ရဲ့ dev console ကို မသုံးပါနှင့် — ဖုန်းမှာ ခက်၏။

---

ရလာတဲ့ စာလုံးရှည်ရှည်ကို **မှတ်ထားပါ** (Notes app ထဲ ထည့်ထားပါ)။
ဒါက သင့် JERVIS ရဲ့ သော့။ JERVIS ဖွင့်တဲ့အခါ ဒါကို ရိုက်ထည့်ရမည်။

> ⚠️ ဒါကို ဘယ်သူ့ကိုမှ မပို့ပါနှင့်။ ကျွန်ုပ်ကိုလည်း မပို့ပါနှင့်။
> ဆုံးရှုံးသွားလျှင် အသစ် ပြန်လုပ်နိုင်သည် — ဒါပေမယ့် JERVIS ကို ပြန်ထည့်ရမည်။

---

## 📥 ၃ ခုကို GitHub ထဲ ထည့်ခြင်း

**လမ်း (တိုက်ရိုက်):** ဖုန်း browser တွင် ဒီ URL ကို ရိုက်ထည့်ပါ —

```
github.com/jraungnyeinchan-del/JERVIS-V5/settings/secrets/actions
```

ထို့နောက် ညာဘက် အပေါ်ထောင့် **New repository secret** (အစိမ်းရောင် button)။

### 🔍 "Secret ဆိုတာ ရှာမတွေ့ဘူး" ဆိုလျှင်

**အကြောင်းရင်း #1 — GitHub app (ဖုန်း app) ကို သုံးနေတာ**
ဖုန်း GitHub app တွင် **Settings လုံးဝ မရှိပါ**။ Secrets ကို app မှာ ဘယ်တော့မှ
မတွေ့နိုင်ပါ။ **Chrome / Firefox / Safari** ဖြင့် ဖွင့်ရမည်။

**အကြောင်းရင်း #2 — Mobile layout က Settings tab ကို ဖျောက်ထားတာ**
Browser တွင် repo ဖွင့်ပြီး အပေါ်က tab တန်း (Code · Issues · Pull requests · Actions · …)
ကို ဘေးသို့ ဆွဲပါ။ **Settings** က အနောက်ဆုံးတွင် ရှိသည်။
မတွေ့လျှင် Chrome menu (⋮) → **Desktop site** ကို အမှန်ခြစ်ပါ။

**အကြောင်းရင်း #3 — Account မှားနေတာ**
ညာဘက် အပေါ်ထောင့် profile ကို နှိပ်ပြီး **`jraungnyeinchan-del`** ဖြစ်မဖြစ် စစ်ပါ။
အခြား account ဖြစ်နေလျှင် Settings ကို မြင်ရမည် မဟုတ်ပါ။

**အကြောင်းရင်း #4 — Settings ထဲ ရောက်ပြီး ဘေးဘက်စာရင်း မတွေ့တာ**
Mobile မှာ ဘေးဘက်စာရင်းက စာမျက်နှာ အပေါ်ပိုင်းတွင် ရှိသည်။
**Secrets and variables** → နှိပ် → **Actions** ကို ရွေး။

> ⚠️ **Settings ကို လုံးဝ မမြင်ရလျှင်** — ထို repo ရဲ့ admin မဟုတ်လို့ ဖြစ်နိုင်သည်။
> ထိုအခါ Actions → Deploy → Run လုပ်ပြီး ရလာသော error ကို ပို့ပါ။

| Name (အတိအကျ ရိုက်ပါ) | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | ① မှ ရလာတာ |
| `CLOUDFLARE_ACCOUNT_ID` | ② မှ ရလာတာ |
| `JERVIS_API_TOKEN` | ③ မှ ရလာတာ |

**Name ကို စာလုံးအကြီးအသေး တိတိကျကျ** ရိုက်ရမည်။ တစ်လုံး မှားလျှင် deploy က မတွေ့ပါ။

### ထည့်လိုလျှင် ထည့် (မထည့်လည်း ရသည်)

| Name | ဘာအတွက် | မထည့်လျှင် |
|---|---|---|
| `GEMINI_API_KEY` | အကောင်းဆုံး model၊ ပုံ ဖတ်နိုင်သည် | Workers AI က ဖြေမည် |
| `GROQ_API_KEY` | မြန်သော အရန် | Workers AI → LLM7 က ဖြေမည် |

> ဤ ၂ ခုကို မထည့်လည်း **JERVIS အလုပ်လုပ်မည်**။ Workers AI က key မလိုပါ။
> Gemini က မြန်မာမှာ မရနိုင်လို့ သင့်အတွက် မလိုအပ်ပါ။
> **ပုံပို့ချင်မှသာ** Gemini လိုအပ်မည် — Workers AI တွင် vision မရှိပါ။

---

## 🚀 ပြီးလျှင် deploy လုပ်ခြင်း

**Actions** tab → **Deploy** → **Run workflow** → branch `arena/16acde89-jervis-v5` ရွေး → environment **staging** → **Run**

၃–၅ မိနစ် စောင့်ပါ။ အောင်လျှင် အစိမ်း ✅ ဖြစ်မည်။

**ပြီးလျှင်:** Actions → **AI smoke test** → **Run workflow**
ဒါက **တကယ့် Workers AI ကို မေးမည်** — သင့် account အလုပ်လုပ်၊ မ ကို ပြမည်။
အဖြေ မြန်မာလို ပြန်လျှင် ✅ **AI အလုပ်လုပ်သည်။**

---

## ⚠️ တစ်ခု သတိထားပါ

**Actions → Deploy** မှာ **production** ကို ရွေးလျှင် **တကယ့် live site** ဆီ deploy လုပ်မည်။
ပထမဆုံး အကြိမ်မှာ **staging** ကို ရွေးပါ။ စမ်းပြီး ကောင်းမှ production သုံးပါ။

---

## 🆘 တစ်ခုခု မအောင်လျှင်

Error message ကို ကျွန်ုပ်ကို ပို့ပါ (secret မပါဘဲ)။ ကျွန်ုပ် ရှာပေးမည်။

| Error | အဓိပ္ပာယ် |
|---|---|
| `Missing repository secret` | ③ ခုထဲက တစ်ခု မထည့်ရသေး (သို့) နာမည် မှား |
| `Authentication error` / `403` | `CLOUDFLARE_API_TOKEN` သက်တမ်းကုန် (သို့) permission မလုံလောက် |
| `Authentication failed` Worker ထဲ | `JERVIS_API_TOKEN` ကို Worker ဆီ မပို့ရသေး — workflow က ပို့ပေးမည်၊ re-run လုပ်ပါ |
