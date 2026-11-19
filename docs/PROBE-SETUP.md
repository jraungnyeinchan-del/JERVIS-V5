# 👁 Probe — သင့်ဖုန်းမပါပဲ ကျွန်ုပ် ကြည့်နိုင်အောင်

လိုတာ **တစ်ခုတည်း** — သင့် Worker ရဲ့ URL။ Secret မလိုပါ။

---

## နည်း ၁ (အလွယ်ဆုံး · secret မလို · ၁ မိနစ်) ✅

**GitHub app ထဲကနေ ဖိုင်တစ်ခု တည်းဖြတ်ရုံပါ။**

1. GitHub app (သို့) browser → သင့် repo → **`.github`** folder
2. **`probe-target.txt`** ကို နှိပ်
3. ခဲတံ (✏️) ကို နှိပ်
4. အောက်ဆုံး လိုင်းကို ဒီလို ပြောင်းပါ —
   အစမှာ `#` ကို ဖျက်ပြီး သင့် URL ထည့်ပါ:

```
https://jervis-v5new.<သင့်subdomain>.workers.dev
```

5. အောက်ကို ဆွဲ → **Commit changes**

ပြီးပါပြီ။ ကျွန်ုပ် နောက် push လုပ်တာနဲ့ probe က အလိုလို run ပြီး ရလဒ် ဖတ်ပြမည်။

### သင့် URL ကို ဘယ်လိုရှာမလဲ

**Cloudflare app** (သို့) `dash.cloudflare.com` → **Workers & Pages** →
run နေတဲ့ service နာမည် → URL ကို ထိပ်မှာ မြင်ရမည်။

> ⚠️ **ဂရုတစိုက်:** တကယ် run နေတဲ့ နာမည်က **`jervis-v5new`** ဖြစ်သည်။
> `wrangler.jsonc` ထဲမှာ ရေးထားတာက `jervis-v5` — **မတူပါ**။
> ဒါကြောင့် မှန်းဆပြီး မရေးပါနှင့်၊ dashboard မှာ မြင်တာကို ရေးပါ။

### URL က secret မဟုတ်ဘူးလား?

မဟုတ်ပါ။ `/api/health` ကို ဘယ်သူမဆို ခေါ်နိုင်တယ် — ပြန်ရတာက `200` ပဲ။
ဘာမှ လုပ်နိုင်တဲ့ route တိုင်း **bearer token** လိုတယ်၊ အဲဒါ URL ထဲ မပါဘူး။
ပြီးတော့ workers.dev hostname တိုင်း certificate transparency log မှာ
အများသိ ဖြစ်နေပြီးသားပါ။

---

## နည်း ၂ (ပိုပြည့်စုံ · secret လိုတယ်)

Secret ထည့်နိုင်ရင် probe က URL ကို ကိုယ်တိုင် ရှာနိုင်တယ်၊
ပြီးတော့ Workers AI ကို မြန်မာလို တကယ် မေးနိုင်တယ်။

**⚠️ ဒါက browser ပဲ ရတယ် — GitHub phone app မှာ Secrets ဆိုတာ မရှိဘူး။**

Link: **https://github.com/jraungnyeinchan-del/JERVIS-V5/settings/secrets/actions**

(သို့) ကိုယ်တိုင်သွားရင်: repo → **Settings** → ဘယ်ဘက် **Secrets and variables** → **Actions**

### Secret ၁: `CLOUDFLARE_ACCOUNT_ID`

Cloudflare → **Workers & Pages** → ညာဘက် sidebar အောက်ဆုံး → **Account ID** → copy

### Secret ၂: `CLOUDFLARE_API_TOKEN`

Cloudflare → profile → **My Profile** → **API Tokens** → **Create Token** →
**"Edit Cloudflare Workers"** → **Continue → Create Token** → **ချက်ချင်း copy**

**🚫 ဒီ token တွေကို chat ထဲ မပို့ပါနှင့်။** ကျွန်ုပ် မလိုပါ။

---

## ရလဒ် ဘယ်မှာ ဖတ်မလဲ

`probe-report` branch → `probe/latest.md`

(သို့) **Actions** tab → **Probe production** → run တစ်ခု → **Summary**

| မြင်ရမည့်အရာ | အဓိပ္ပာယ် |
|---|---|
| `200, healthy` | ✅ Worker အလုပ်လုပ်နေသည် |
| `memory.brain \| durable` | ✅ **ဦးနှောက် အလုပ်လုပ်နေသည်** (D1 မလိုဘဲ) |
| `memory.database \| absent` | ⚠️ D1 မရှိသေး — ပုံမှန်၊ brain က အလုပ်လုပ်နေဆဲ |
| `memory.brain \| disabled` | ❌ Durable Object binding မရ — migration မကျ |
| `Answered. ... Burmese` | ✅ Workers AI မြန်မာလို ဖြေတယ် |
| `The answer was not in Burmese` | ❌ ဖြေတယ်၊ ဒါပေမယ့် ဘာသာမှားတယ် |
| `Skipped` | ⚠️ Secret မရှိလို့ မစမ်းခဲ့ဘူး |
| `No candidate URL answered` | ⚠️ URL မကိုက်ဘူး — စမ်းခဲ့တဲ့ စာရင်း ပါမည် |

**အရေးကြီးဆုံး:** မစမ်းခဲ့ရင် probe က **"မစမ်းခဲ့ဘူး"** လို့ ပြောမည်။
"အားလုံး ကောင်းတယ်" လို့ ဘယ်တော့မှ မပြောပါ။

---

## ဘာကို မစမ်းနိုင်ဘူး (ရိုးသားစွာ)

| မစမ်းနိုင်တာ | အဘယ်ကြောင့် |
|---|---|
| `/api/chat` | သင့် `JERVIS_API_TOKEN` လိုတယ်။ Workflow log ထဲ ထည့်တာက မစမ်းတာထက် ပိုဆိုးတယ် |
| `/api/brain` | ဒါလည်း token လိုတယ် |
| အဖြေ **မှန်/မမှန်** | ဖြေတယ် + မြန်မာလိုပဲ ဆိုတာပဲ စမ်းနိုင်တယ် |
| **UI bug** (ဒီနေ့ တွေ့ခဲ့တာတွေ) | မျက်စိနဲ့ပဲ မြင်ရတယ် |

**Screenshot ပဲ အကောင်းဆုံး ဖြစ်နေဆဲပါ** — ဒီနေ့ သင့်ပုံ ၂ ပုံက
ကျွန်တော့် အမှား ၃ ခုကို ပြခဲ့တယ်၊ ဘယ် test ကမှ မဖမ်းမိဘူး။
