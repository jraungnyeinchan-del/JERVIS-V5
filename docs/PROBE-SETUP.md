# 👁 Probe — သင့်ဖုန်းမပါပဲ ကျွန်ုပ် ကြည့်နိုင်အောင်

ဤစာမျက်နှာက **တစ်ကြိမ်တည်း** လုပ်ရမည့် အလုပ် ၃ ဆင့် ဖြစ်သည်။ ပြီးသွားလျှင်
ကျွန်ုပ်သည် production ကို **ကိုယ်တိုင် ကြည့်နိုင်မည်** — သင့်ကို screenshot
တောင်းစရာ မလိုတော့ပါ။

**အဘယ်ကြောင့် လိုအပ်သနည်း:** ကျွန်ုပ်၏ sandbox မှ Cloudflare ကို မချိတ်နိုင်ပါ။
စမ်းပြီးသား: `workers.dev` → `000`, `api.cloudflare.com` → `000`,
`gh secret set` → `403`, `gh workflow run` → `403`။
ဒါကြောင့် ကျွန်ုပ် **push လုပ်နိုင်သည်**၊ **repo ဖတ်နိုင်သည်** — ဒီ ၂ ခုကိုပဲ
အသုံးချပြီး မျက်စိ တပ်ထားသည်။

---

## ① Secret ၂ ခု ထည့်ပါ (၅ မိနစ်)

GitHub → သင့် repo → **Settings** → ဘယ်ဘက် **Secrets and variables** →
**Actions** → **New repository secret**

### Secret ၁: `CLOUDFLARE_ACCOUNT_ID`

1. Cloudflare Dashboard ဖွင့်ပါ
2. **Workers & Pages** ကို နှိပ်ပါ
3. ညာဘက် sidebar အောက်ဆုံး (သို့) URL ထဲမှာ **၃၂ လုံး** စာလုံး ရှိသည်:
   `dash.cloudflare.com/`**`<ဒီနေရာ>`**`/workers-and-pages`
4. Copy → GitHub မှာ secret အဖြစ် ထည့်ပါ

> ဒါက လျှို့ဝှက်ချက် မဟုတ်ပါ၊ ဒါပေမယ့် secret အဖြစ်ပဲ ထည့်ပါ။

### Secret ၂: `CLOUDFLARE_API_TOKEN`

1. Cloudflare → ညာဘ်အပေါ်ထောင့် profile → **My Profile** → **API Tokens**
2. **Create Token**
3. **"Edit Cloudflare Workers"** template ကို ရွေးပါ
4. **Continue → Create Token**
5. **ချက်ချင်း copy** — နောက်တစ်ခါ ပြ pow မရပါ
6. GitHub မှာ secret အဖြစ် ထည့်ပါ

> ✅ လိုအပ်သော permission: `Workers Scripts:Edit` + `Workers AI:Read`
> ❌ Global API Key ကို **မသုံးပါနှင့်**

**⚠️ ဤ token ၂ ခုကို chat ထဲ မပို့ပါနှင့်။** ကျွန်ုပ် တောင်းမည် မဟုတ်ပါ။
GitHub secret ထဲ ထည့်လိုက်ရင် workflow က တိုက်ရိုက် သုံးမည် — ကျွန်ုပ် မြင်စရာ
မလိုပါ။

---

## ② (ရွေးချယ်မှု) URL ကို တိတိကျကျ ပေးပါ

သင့် Worker ရဲ့ URL ကို သင်သိပြီးသားဆိုရင် — ဒါကို ထည့်လိုက်ရင် ပိုမြန်မည်:

**Settings → Secrets and variables → Actions → Variables tab → New variable**

| အမည် | တန်ဖိုး |
|---|---|
| `PROBE_URL` | `https://jervis-v5new.<သင့်subdomain>.workers.dev` |

မထည့်လည်း ရပါသည် — probe က `jervis-v5new` နှင့် `jervis-v5` နှစ်ခုလုံးကို
အလိုလို စမ်းမည်။

> **အဘယ်ကြောင့် ဤအချက် ပေါ်လာသနည်း:** `wrangler.jsonc` ထဲမှာ `"jervis-v5"`
> လို့ ရေးထားသည်၊ ဒါပေမယ့် တကယ် deploy ဖြစ်နေတာက `jervis-v5new`။
> ပထမ probe က ဒါကို မသိလို့ "URL မတွေ့ဘူး" လို့ ပြောခဲ့သည် —
> **မမြင်ရတဲ့ ရလဒ်က အနီရောင် ရလဒ်ထက် ပိုဆိုးသည်။**

---

## ③ စမ်းပါ

**နည်း ၁ — ကျွန်ုပ်ကို ပြောပါ**

"secret ထည့်ပြီးပြီ" လို့ ပြောပါ။ ကျွန်ုပ် ချက်ချင်း push လုပ်ပြီး probe ကို
run စေမည်၊ ပြီးရင် ရလဒ်ကို ဖတ်ပြမည်။

**နည်း ၂ — ကိုယ်တိုင်**

GitHub → **Actions** tab → ဘယ်ဘက် **"Probe production"** →
**Run workflow** → **Run workflow**

၁ မိနစ်ခန့် စောင့်ပါ။ ပြီးရင် `probe-report` branch ထဲက `probe/latest.md` ကို
ဖွင့်ကြည့်ပါ။

---

## ရလဒ် ဖတ်နည်း

`probe/latest.md` ထဲမှာ ဒါတွေ ပါမည်:

| မြင်ရမည့်အရာ | အဓိပ္ပာယ် |
|---|---|
| `200, healthy` | ✅ Worker အလုပ်လုပ်နေသည် |
| `memory.brain \| durable` | ✅ **ဦးနှောက် အလုပ်လုပ်နေသည်** (D1 မလိုဘဲ) |
| `memory.database \| absent` | ⚠️ D1 မရှိသေး — ဒါက ပုံမှန်၊ brain က အလုပ်လုပ်နေဆဲ |
| `memory.brain \| disabled` | ❌ Durable Object binding မရဘူး — migration မကျ |
| `Answered. ... Burmese` | ✅ Workers AI က မြန်မာလို ဖြေတယ် |
| `The answer was not in Burmese` | ❌ ဖြေတယ်၊ ဒါပေမယ့် ဘာသာမှားတယ် |
| `Skipped` | ⚠️ Secret မရှိလို့ မစမ်းခဲ့ဘူး — ဒါက "မောင်းမကောင်း" လို့ မဆိုလိုဘူး |
| `No candidate URL answered` | ⚠️ နာမည် မကိုက်ဘူး — စမ်းခဲ့တဲ့ စာရင်း ပါမည် |

**အရေးကြီးဆုံး:** probe က အလုပ်မလုပ်ရင် **အလုပ်မလုပ်ဘူးလို့ ပြောမည်**။
မစမ်းခဲ့ဘဲ "အားလုံး ကောင်းတယ်" လို့ ဘယ်တော့မှ မပြောပါ။

---

## ဒါက ဘာကို မစမ်းနိုင်ဘူး (ရိုးသားစွာ)

- ❌ **`/api/chat`** — ဒါက သင့် `JERVIS_API_TOKEN` လိုသည်။ Token ကို public
  workflow log ထဲ ထည့်တာက မစမ်းတာထက် ပိုဆိုးသည်။ ဒါကြောင့် **မ**စမ်းပါ။
- ❌ **အဖြေ ကောင်း/မကောင်း** — ဖြေခဲ့တယ်၊ မြန်မာလိုပဲ ဆိုတာကို စမ်းတယ်။
  အဖြေ **မှန်/မမှန်** ကို မစမ်းနိုင်ပါ။
- ❌ **Brain ထဲမှာ ဘာရှိလဲ** — `/api/brain` ကလည်း token လိုသည်။

ဒါတွေအတွက် **screenshot** ပဲ အကောင်းဆုံး ဖြစ်နေဆဲပါ။

---

## ပြီးရင် ကျွန်ုပ် ဘာလုပ်မလဲ

Probe အလုပ်လုပ်လာတာနဲ့ ကျွန်ုပ် ဒါတွေကို **သင့်ဖုန်း မပါပဲ** လုပ်နိုင်မည်:

1. Code fence bug ပြင်ပြီး → deploy ဖြစ်တာ စစ်
2. "မမှတ်ထားဘဲ မှတ်ထားတယ်လို့ ပြောတာ" ပြင်ပြီး → စစ်
3. ကျွန်ုပ် ပြင်တိုင်း အမှား ရှိ/မရှိ **အလိုလို** သိ
4. သင် screenshot ပို့စရာ လျော့လာမည် (လုံးဝ မလိုတော့ဘူးလို့ မဆိုနိုင်ပါ —
   UI bug တွေက မျက်စိနဲ့ပဲ မြင်ရသည်)
