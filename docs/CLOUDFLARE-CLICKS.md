# 🖱️ Cloudflare — ဖုန်းမှာ နှိပ်ရမည့်အစီအစဉ် တိတိကျကျ

> **ဟုတ်ကဲ့ — "Create application" ကို ပြောတာပါ။**
> ဤစာမျက်နှာက စာမျက်နှာ တစ်ခုချင်း၊ နှိပ်ရမည့်ခလုတ် တစ်ခုချင်း ရေးထားသည်။
> ကျွန်ုပ် ခန့်မှန်း မရေးပါ — Cloudflare တရားဝင် doc နှင့် ကျွန်ုပ်တို့ရဲ့ `wrangler.jsonc` ကို စစ်ပြီးမှ ရေးသည်။

---

## ⚠️ အရင်ဆုံး သိထားရမည် — အမည် ကိုက်ရမည်

Cloudflare က **`wrangler.jsonc` ထဲက အမည်** နှင့် **dashboard ထဲက Project name** ကို
ကိုက်ရမည်။ မကိုက်လျှင် deploy ကျမည်။

ကျွန်ုပ်တို့ repo ထဲက အမည် (စစ်ပြီး):

| Environment | အမည် |
|---|---|
| Staging | **`jervis-v5-staging`** |
| Production | **`jervis-v5`** |

👉 ဤစာမျက်နှာတွင် **`jervis-v5-staging`** ကိုသာ သုံးပါ။ Production ကို နောက်မှ။

---

## 🚫 အရေးကြီး — `Pages` tab ကို မရွေးပါနှင့်

"Create application" နှိပ်လျှင် tab **၂ ခု** ပေါ်မည်: **Workers** နှင့် **Pages**။

| Tab | ရွေးရမလား |
|---|---|
| **Workers** | ✅ **ဒါကို ရွေးပါ** |
| Pages | ❌ မရွေးပါနှင့် — JERVIS က Worker ဖြစ်သည် |

> Pages ကို ရွေးမိလျှင် `_worker.js` လိုအပ်မည်၊ JERVIS က မဟုတ်ပါ။ ပြန်စရမည်။

---

# 📱 စာမျက်နှာ ၁ → ၇ အစီအစဉ်

## စာမျက်နှာ ၁ — စတင်

**`dash.cloudflare.com`** → login

**မြင်ရမည်:** ဘယ်ဘက် menu တွင် **Workers & Pages**

**နှိပ်ရမည်:** ဘယ်ဘက် menu → **Workers & Pages**

---

## စာမျက်နှာ ၂ — Create

**မြင်ရမည်:** အပေါ်ညာ **Create application** (အပြာရောင် button)

**နှိပ်ရမည်:** **Create application**

> ⚠️ မတွေ့လျှင် — **Create** ဟု အတိုချုံးထားနိုင်သည်။ အပေါ်ညာ အပြာရောင်
> button တစ်ခုတည်း ရှိသည်၊ ဒါပဲ။

---

## စာမျက်နှာ ၃ — Workers tab

**မြင်ရမည်:** tab ၂ ခု → **Workers** | **Pages**

**နှိပ်ရမည်:** **Workers** tab

---

## စာမျက်နှာ ၄ — Import a repository

**မြင်ရမည်:** ရွေးချယ်စရာ ၃ ခု
- Get started with a template
- **Import a repository**
- …

**နှိပ်ရမည်:** **Import a repository** အောက်က **Get started**

> 📌 တရားဝင် doc တွင် "Import an existing Git repository" ဟု ရေးထားသည်။
> Dashboard တွင် အတိုချုံး **"Import a repository"** ဖြစ်နိုင်သည်။ နှစ်ခုလုံး တူသည်။

---

## စာမျက်နှာ ၅ — GitHub ချိတ်ဆက်

**မြင်ရမည်:** Git provider စာရင်း → **GitHub**

**နှိပ်ရမည်:** **GitHub** → **Connect GitHub**

ထို့နောက် GitHub က authorization screen ပြမည်:
- **Only select repositories** ကို ရွေးပါ
- စာရင်းမှ **`JERVIS-V5`** ကို ရွေးပါ
- **Install & Authorize** (သို့) **Approve**

> ⚠️ **Repo က private ဖြစ်သည်။** ထို့ကြောင့် ဤအဆင့်ကို မလုပ်လျှင်
> နောက်စာမျက်နှာတွင် `JERVIS-V5` ကို မတွေ့ပါ။

---

## စာမျက်နှာ ၆ — ⚠️ အကွက် ၅ ခု (အရေးကြီးဆုံး)

**မြင်ရမည်:** Repository | Branch | Build command | Deploy command | Project name

| အကွက် | ထည့်ရမည့်တန်ဖိုး | မှားလျှင် |
|---|---|---|
| **Repository** | `JERVIS-V5` ရွေး | — |
| **Project name** | `jervis-v5-staging` | `wrangler.jsonc` နှင့် မကိုက် → ကျ |
| **Branch** | `arena/16acde89-jervis-v5` | code အဟောင်း deploy ဖြစ် |
| **Build command** | *(ဗလာထား — ဘာမှ မရေးပါ)* | ပိုလျှင် build error |
| **Deploy command** | `npx wrangler deploy --env staging` | **prod** ထိ |

### 🔴 Deploy command အကြောင်း

Default က **`npx wrangler deploy`** ဖြစ်သည်။ **ဒါက မှားသည်။**
`--env` မပါလျှင် **production** (`jervis-v5`) ကို ထိမည်။

**ထည့်ရမည်:**
```
npx wrangler deploy --env staging
```

> ⚠️ ဤစာကြောင်း တစ်လုံးမှ မှားလျှင် **live site** ကို ထိမည်။
> Copy/paste လုပ်ပါ၊ ကိုယ်တိုင် ရိုက်မပါနှင့်။

**ပြီးလျှင်:** **Save and Deploy** (သို့) **Deploy** ကို နှိပ်

---

## စာမျက်နှာ ၇ — Build ပြီးသည်အထိ စောင့်

**မြင်ရမည်:** Build log — `npm install` → `wrangler deploy`

**အချိန်:** ၁–၃ မိနစ်

**အောင်လျှင် မြင်ရမည်:**
```
✅ Deployment complete
   https://jervis-v5-staging.<သင့်အမည်>.workers.dev
```

> **ထို URL ကို မှတ်ထားပါ။** ဒါက သင့် JERVIS ။

---

# 🔑 စာမျက်နှာ ၈ — သော့ ထည့် (မလုပ်ရင် 503)

Deploy အောင်သွားလျှင်လည်း **site က 503 ပြမည်**။ အကြောင်းရင်း:
`JERVIS_API_TOKEN` မရှိသေးလို့ (security အရ fail-closed ဖြစ်သည်)။

**လမ်း:**
1. **Workers & Pages** → **`jervis-v5-staging`** ကို နှိပ်
2. **Settings** tab
3. **Variables and Secrets** (သို့) **Variables**
4. **Add** နှိပ်
5. ဖြည့်ပါ:

| အကွက် | တန်ဖိုး |
|---|---|
| **Type** | **Secret** ⚠️ (`Text` မဟုတ်) |
| **Variable name** | `JERVIS_API_TOKEN` |
| **Value** | သင့် ၄၃ လုံး သော့ |

6. **Save** → **Deploy** (သို့) **Save and Deploy**

> 🔒 Secret ကို encrypt လုပ်သည်။ ပြန်ဖတ်၍ မရပါ။ ဤ chat ထဲ မပို့ပါနှင့်။

---

# ✅ စာမျက်နှာ ၉ — စမ်းသပ်

Browser တွင် URL ဖွင့်ပါ →
သော့ ရိုက်ထည့်ပါ →
**"မင်္ဂလာပါ"** ဟု မေးကြည့်ပါ

**မြန်မာလို ဖြေလျှင် ✅ ပြီးပါပြီ။**

---

# 🔴 "Build အောင်ပေမယ့် JERVIS မဟုတ်ဘူး" — ဒါက အဖြစ်များဆုံး အမှား

Build က အစိမ်း ✅ ဖြစ်ပေမယ့် site က JERVIS **မဟုတ်ပါ**။ ဘာကြောင့်လဲ:

## အမှား ၁ — `main` branch ကို သုံးနေတာ 🔴 အကြီးဆုံး

screenshot တွင် **`main`** ဟု ပြထားသည်။

**`main` branch က code အဟောင်း ဖြစ်သည်:**
- File **၁၃** ခုသာ (ကျွန်ုပ်တို့ branch တွင် **၆၁** ခု)
- `/api/chat` **မရှိ** → chat လုပ်လို့ မရ
- Workers AI **မရှိ** → AI မရှိ
- Page UI **မရှိ**

ထို့ကြောင့် **Build အောင်တာ မှန်တယ်** — ဒါပေမယ့် **မှားတဲ့ code** ကို deploy ဖြစ်နေတယ်။

**ပြင်ရမည်:**
1. `jervis-v5` → **Settings** → **Builds** (သို့ **Build configuration**)
2. **Branch** ကို ပြောင်းပါ:

```
arena/16acde89-jervis-v5
```

3. **Deploy command** ကိုလည်း ပြောင်းပါ:

```
npx wrangler deploy --env staging
```

4. **Save** → **Retry build**

> ⚠️ Branch ကို `main` ထားရင် ဘယ်တော့မှ JERVIS မရပါ။

---

## အမှား ၂ — Project name က `jervis-v5` (production)

Screenshot တွင် ဘယ်ဘက် က **`jervis-v5`** ဖြစ်သည်။ ဒါက **production** Worker။
ဒါပေမယ့် Deploy command က `npx wrangler deploy` (env မပါ) — ဒါက `wrangler.jsonc`
ထဲက `name` = `jervis-v5` ကို deploy လုပ်မည်။ **ကိုက်နေတယ်။**

**Staging လိုလျှင်** project အသစ် လုပ်ပါ (Project name: `jervis-v5-staging`)။
**Production ကို ရှေ့ဆက် သုံးလိုလျှင်** — ဒါလည်း ရသည်၊ ဒါပေမယ့်
`ENVIRONMENT` ကို `staging` ပြောင်းထားပါ (အောက်တွင် ကြည့်)။

---

## အမှား ၃ — `ENVIRONMENT` variable မရှိ

`wrangler.jsonc` ထဲက `vars` ကို Cloudflare dashboard က **မဖတ်ပါ** —
`wrangler deploy` ကသာ ဖတ်သည်။ ဒါပေမယ့် ဤအခြေအနေတွင် `wrangler deploy` က
`wrangler.jsonc` ကို သုံးလို့ **vars ကို ရမည်**။ ✅ ဒါက ပြဿနာ မဟုတ်ပါ။

> ဒါပေမယ့် စစ်ရန်: Settings → Variables and Secrets တွင်
> `ENVIRONMENT` = `production` ရှိမရှိ ကြည့်ပါ။

---

# ✅ အတိုဆုံး ပြင်နည်း (၃ ခလုတ်)

```
1. Settings → Builds → Branch  : arena/16acde89-jervis-v5
2. Deploy command             : npx wrangler deploy --env staging
3. Save  →  Retry build
```

ပြီးလျှင် **Variables and Secrets** → Add → **Secret** → `JERVIS_API_TOKEN`

---

# 🆘 ကျရှုံးလျှင် — error ကို ဤသို့ ဖတ်ပါ

| Build log တွင် မြင်ရမည် | အဓိပ္ပာယ် | ဖြေရှင်းချက် |
|---|---|---|
| `Repository not found` | GitHub access မရ | စာမျက်နှာ ၅ ပြန်လုပ် |
| `No such Worker` / name mismatch | Project name မှား | `jervis-v5-staging` ဖြစ်ရမည် |
| `wrangler: command not found` | Deploy command မှား | `npx wrangler deploy --env staging` |
| `Missing entry-point` | Build command ထည့်မိ | Build command **ဗလာ** ပြန် |
| Site ဖွင့်တဲ့အခါ `503` | သော့ မထည့်ရသေး | စာမျက်နှာ ၈ |
| Site ဖွင့်တဲ့အခါ `401` | သော့ မှား | စာမျက်နှာ ၈ ပြန်လုပ် |

**Error စာသားကို ကျွန်ုပ်ကို ပို့ပါ** (သော့ မပါဘဲ)။ ကျွန်ုပ် ရှာပေးမည်။

---

# 📋 အကျဉ်းချုပ် (မှတ်ထားရန်)

```
1. Workers & Pages
2. Create application
3. Workers tab        ← Pages မဟုတ်
4. Import a repository
5. Connect GitHub → JERVIS-V5
6. Project name  : jervis-v5-staging
   Branch        : arena/16acde89-jervis-v5
   Build command : (ဗလာ)
   Deploy command: npx wrangler deploy --env staging
7. Save and Deploy → ၁-၃ မိနစ်
8. Settings → Variables and Secrets → Add
   Type: Secret | Name: JERVIS_API_TOKEN | Value: သင့်သော့
9. URL ဖွင့် → သော့ ရိုက် → မေး
```
