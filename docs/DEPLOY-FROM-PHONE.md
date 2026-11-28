# 🚀 မနက်ဖန် မနက် — JERVIS အလုပ်လုပ်နေစေရန် (၅ မိနစ်)

> 🏁 **ဒီမှာ စပါ:** `docs/START-HERE.md` — Termux မလိုတဲ့ အတိုဆုံးလမ်း။
> ထို doc ကို အရင် ဖတ်ပါ။ ဤ doc က Termux လမ်း အသေးစိတ် ဖြစ်သည်။

> **Gemini key မရဘူးလား?** **ကောင်းပါပြီ — key မလိုပါ။**
> JERVIS တွင် **Cloudflare Workers AI** ပါဝင်သည်။ ၎င်းသည် သင့် Cloudflare အကောင့်ထဲမှာတင်
> အလုပ်လုပ်သည် — **key မလို၊ region မေးခွန်း မရှိ၊ အခမဲ့**။
> အောက်က **လမ်းကြောင်း A** ကို လိုက်ပါ။

ဤစာမျက်နှာက **အပေါ်ဆုံးမှ စဖတ်ပါ**။ အောက်က အပိုင်းများက အသေးစိတ် ရှင်းလင်းချက် ဖြစ်သည်။

---

## လမ်းကြောင်း A — key မပါဘဲ (Gemini မရလျှင် ဤဟာ)

| # | လုပ်ရမည် | အချိန် |
|---|---|---|
| 1 | ကိုယ်ပိုင် token ၁ ခု ဖန်တီး (uuidgenerator.net) | ၁ မိနစ် |
| 2 | Cloudflare API token + Account ID ယူ | ၂ မိနစ် |
| 3 | GitHub secret **၃ ခု** ထည့် | ၂ မိနစ် |
| 4 | Actions → Run workflow | ၁ မိနစ် |

**Secret ၃ ခုသာ:** `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `JERVIS_API_TOKEN`

> **AI key မလိုပါ။** Workers AI က binding ဖြင့် အလုပ်လုပ်သည် — secret မဟုတ်ပါ။
> `wrangler.jsonc` ထဲတွင် ကျွန်ုပ် ထည့်ပြီးသား ဖြစ်သည်။ သင် ဘာမှ ထပ်လုပ်ရန် မလိုပါ။

| အရာ | လမ်းကြောင်း A | လမ်းကြောင်း B |
|---|---|---|
| အဖြေ ရ | ✅ | ✅ |
| မြန်မာလို ဖြေ | ✅ (Llama 3.3) | ✅ (Gemini) |
| ပုံပို့ | ❌ | ✅ |
| ကန့်သတ် | တစ်ရက် neuron ၁၀,၀၀၀ (~အဖြေ ၈၀) | Gemini free tier |
| ကုန်ကျ | $0 | $0 |
| လိုအပ် | Cloudflare အကောင့်သာ | + Gemini key |

---

## လမ်းကြောင်း B — Gemini key ရလျှင် (ပိုကောင်းသည်၊ ပုံပို့ရသည်)

| # | လုပ်ရမည် | အချိန် |
|---|---|---|
| 1 | Gemini key + Groq key ယူ | ၃ မိနစ် |
| 2 | ကိုယ်ပိုင် token ဖန်တီး | ၁ မိနစ် |
| 3 | GitHub တွင် secret **၅ ခု** ထည့် | ၄ မိနစ် |
| 4 | Actions → Run workflow | ၂ မိနစ် |

> **ချက်ချင်း မလုပ်နိုင်လျှင်:** လမ်းကြောင်း A ဖြင့် ယခု deploy လုပ်ပါ၊ နောက်မှ
> `GEMINI_API_KEY` secret ကို ထည့်ပြီး ပြန် run လုပ်ပါ။ ကုဒ် ပြင်ရန် မလိုပါ။
> နောက်တစ်ကြိမ် deploy လုပ်လျှင် Gemini ကို အလိုအလျောက် ဦးစားပေးသုံးမည်။

---

> 🔑 **Secret ၃ ခု ယူနည်း (ဖုန်းမှာ တစ်ချက်ချင်း)** → `docs/SECRETS-3-STEPS.md`
>
> 💰 **အခမဲ့ ရနိုင်တာ အားလုံး** ကို `docs/FREE-RESOURCES.md` တွင် ကြည့်ပါ။
> ရွေးချယ်ပြီး ထည့်ထားတာ၊ မထည့်ထားတာ နှင့် ဘာကြောင့်လဲ အားလုံး ရှိသည်။

## ⚠️ အရေးကြီးဆုံး — မလုပ်ရသောအရာ
- key များကို **ဤ chat ထဲ မပို့ပါနှင့်**
- Cloudflare dashboard ၏ **Git integration နှင့် GitHub Actions နှစ်ခုစလုံး မဖွင့်ပါနှင့်** (deploy တိုက်မိမည်)
- Production ကို မစမ်းမီ staging တွင် စစ်ဆေးစာရင်း အားလုံး အောင်ပါစေ

---

# ဖုန်းကနေ JERVIS ကို Deploy လုပ်နည်း
### Deploy JERVIS from your phone — the whole thing, step by step


ဒီလမ်းညွှန်က သင့် Android ဖုန်းတစ်လုံးတည်းနှင့် **၁၅ မိနစ်အတွင်း** JERVIS ကို အသုံးပြုနိုင်အောင် လုပ်ပေးမည်။ ကွန်ပျူတာ မလိုပါ။ Terminal မလိုပါ။

> **လိုအပ်သည့်အရာများ:** Cloudflare အကောင့် (အခမဲ့) · Google AI Studio အကောင့် (အခမဲ့) · Groq အကောင့် (အခမဲ့) · ဖုန်း browser

---

## 🔑 အဆင့် ၁ — API Key ၂ ခု ယူပါ (၅ မိနစ်)

### ၁.၁ Gemini key (အဓိက)

1. ဖုန်း browser တွင် **aistudio.google.com** ဖွင့်ပါ
2. Google အကောင့်ဖြင့် ဝင်ပါ
3. ဘယ်ဘက်အပေါ်ထောင့် (☰) → **Get API key** (သို့) **API keys**
4. **Create API key** နှိပ်ပါ → project ရွေးပါ (မရှိလျှင် အသစ်ဖန်တီးပါ)
5. key ကို **မိတ္တူကူးပါ** (`AIza…` ဖြင့် စမည်)

⚠️ key ကို ဤ chat ထဲ မပို့ပါနှင့်။ သင့်ဖုန်း notes ထဲတွင်သာ ထားပါ။

### ၁.၂ Groq key (အရန် — Gemini ပျက်လျှင် အလုပ်လုပ်မည်)

1. **console.groq.com** ဖွင့်ပါ
2. Sign up / Log in
3. ဘယ်ဘက် menu → **API Keys** → **Create API Key**
4. key ကို မိတ္တူကူးပါ (`gsk_…` ဖြင့် စမည်)

### ၁.၃ သင့်ကိုယ်ပိုင် token တစ်ခု ဖန်တီးပါ

ဤအရာက သင့် JERVIS ကို အခြားသူများ မသုံးနိုင်အောင် ကာကွယ်မည်။

1. **uuidgenerator.net/version4** ဖွင့်ပါ
2. **Copy** နှိပ်ပါ → ထပ်မံ refresh လုပ်ပြီး နောက်တစ်ခု ကူးပါ
3. နှစ်ခုကို `-` ဖြင့် ဆက်ပါ။ ဥပမာ:
   ```
   a1b2c3d4-e5f6-7890-abcd-ef1234567890-x9y8z7w6-v5u4-3210-tsrq-ponmlkjihgfed
   ```
   (ယခု သင့်မှာ စာလုံး ၇၃ ခုခန့် ရှိပြီ)
4. ဤတန်ဖိုးကို **notes ထဲ သိမ်းပါ** — Cloudflare မှ ပြန်ဖတ်၍ မရပါ။

---

## ☁️ အဆင့် ၂ — Cloudflare တွင် Worker တည်ဆောက်ပါ (၅ မိနစ်)

### ၂.၁ အကောင့်ဖွင့်

**dash.cloudflare.com** → Sign up (အခမဲ့၊ ကတ် မလိုပါ)

### ၂.၂ GitHub ကို ချိတ်ဆက်

1. ဘယ်ဘက် menu → **Workers & Pages**
2. **Create** → **Workers** tab → **Import a repository**
3. **Connect GitHub** → authorize လုပ်ပါ
4. Repository စာရင်းတွင် **`JERVIS-V5`** ကို ရွေးပါ → **Begin setup**

### ၂.၃ ⚠️ အရေးကြီးဆုံး စာမျက်နှာ

ဤနေရာတွင် မှားလျှင် **production** ကို ထိမည်။ သေချာဖြည့်ပါ:

| အကွက် | ထည့်ရမည့်တန်ဖိုး |
|---|---|
| **Project name** | `jervis-v5-staging` |
| **Branch** | `arena/16acde89-jervis-v5` |
| **Build command** | *(ဗလာထားပါ — ဘာမှ မရေးပါ)* |
| **Deploy command** | `npx wrangler deploy --env staging` |

**`--env staging` မပါလျှင် production ကို ထိမည်။** ဤစာသားကို အတိအကျ ကူးထည့်ပါ။

**Save and Deploy** နှိပ်ပါ။ ၁-၂ မိနစ် စောင့်ပါ။

> ⚠️ **မှတ်ချက်:** ဤနည်းလမ်းက staging Worker ကို **သီးခြား project** အဖြစ် ဖန်တီးသည်။ ၎င်းသည် `wrangler.jsonc` ထဲက `env.staging` နှင့် တွဲဖက် အလုပ်လုပ်သည် (Worker အမည် တူညီသောကြောင့်)။ နှစ်ခုစလုံး မလုပ်ပါနှင့် — ဤတစ်ခုတည်းက လုံလောက်သည်။

---

## 🔐 အဆင့် ၃ — Secret ၃ ခု ထည့်ပါ (၃ မိနစ်)

Deploy ပြီးလျှင် Worker ကို ဖွင့်ပါ:

**Workers & Pages** → **`jervis-v5-staging`** → **Settings** → **Variables and Secrets**

Secret တစ်ခုချင်းစီအတွက် **+ Add** နှိပ်ပါ:

| # | Type | Name | Value | လိုအပ်? |
|---|---|---|---|---|
| 1 | **Secret** | `JERVIS_API_TOKEN` | မလိုတော့ပါ (no-secrets policy) | ရွေးချယ်စရာ |
| 2 | **Secret** | `GEMINI_API_KEY` | အဆင့် ၁.၁ key | ရလျှင် ထည့်ပါ |
| 3 | **Secret** | `GROQ_API_KEY` | အဆင့် ၁.၂ key | ရလျှင် ထည့်ပါ |

> **လျှို့ဝှက်ချက် မလိုတော့ပါ** (2026-11-28 ပိုင်ရှင် ဆုံးဖြတ်ချက်) — token မထည့်လည်း
> အလုပ်လုပ်ပါသည်။ Provider key များ မထည့်လျှင်လည်း
> Workers AI (keyless provider) က ဖြေပေးမည်။

⚠️ **Type ကို "Secret" ဟု ရွေးရမည်** — "Text" မဟုတ်ပါ။ Text ဖြစ်လျှင် dashboard တွင် ဖတ်နိုင်မည်။

တစ်ခုချင်းစီ ထည့်ပြီးတိုင်း **Save and deploy** နှိပ်ပါ။

### ၃.၁ စစ်ဆေးပါ

ဖုန်း browser တွင် ဖွင့်ပါ:
```
https://jervis-v5-staging.<သင့်-subdomain>.workers.dev/api/health
```
( `<သင့်-subdomain>` ကို Cloudflare က ပြသပေးမည် — ဥပမာ `jervis-v5-staging.abc123.workers.dev` )

**ဤအရာတွေ ရှိရမည်** (ကွက်လွတ်များကို လျစ်လျူရှုပါ):

```json
{
  "status": "healthy",
  "environment": "staging",
  "auth": { "state": "enforced", "fail_closed": true },
  "capabilities": {
    "ai_primary":  { "model": "gemini-3.8-flash",        "configured": true },
    "ai_fallback": { "model": "llama-3.3-70b-versatile", "configured": true }
  }
}
```

> ၎င်း JSON ကို `wrangler.jsonc` ထဲက တန်ဖိုးများမှ အလိုအလျောက် ထုတ်ပေးသည်။ သင် ဘာမှ ရိုက်ထည့်ရန် မလိုပါ။
> ဤစာမျက်နှာကို ကျွန်ုပ်တို့ **test ဖြင့် ချည်နှောင်ထားသည်** (`GUIDE-1`၊ `GUIDE-2`) — code ပြောင်းလျှင် test ကျမည်။

| ရလဒ် | အဓိပ္ပာယ် |
|---|---|
| `"environment": "staging"` | ✅ မှန်သော Worker (မဟုတ်လျှင် အောက်တွင် ကြည့်ပါ) |
| `"state": "open"` | ✅ လျှို့ဝှက်ချက် မလို — အားလုံး ဖွင့်ထား (no-secrets) |
| `"state": "enforced"` | ရှေးဟောင်း token mode (မလိုတော့) |
| `"configured": true` | ✅ key ရပြီ |
| `"configured": false` | ❌ key မထည့်ရသေး |
| `"environment": "production"` | 🔴 **မှားသော Worker** — ရပ်ပါ |

---

## 💬 အဆင့် ၄ — သုံးပါ (၂ မိနစ်)

Worker လိပ်စာကို ဖွင့်ပါ (အဆုံးတွင် `/` သာ):
```
https://jervis-v5-staging.<subdomain>.workers.dev/
```

1. Chat screen ပေါ်လာမည်
2. ညာဘက်အပေါ်ထောင့် chip တွင် **`staging · ဖွင့်ထား`** ပြရမည်
3. ဘာ token မှ ထည့်စရာ မလိုပါ — လျှို့ဝှက်ချက် ဖျောက်ပြီးပါပြီ
4. **မြန်မာလို စာရေးပြီး ပို့ကြည့်ပါ** — ဥပမာ: `မင်္ဂလာပါ၊ မင်းက ဘယ်သူလဲ`
5. အဖြေက စာလုံးတစ်လုံးချင်း ပေါ်လာမည်
6. အဖြေအောက်တွင် `via gemini` ပြမည်

### ပုံပို့နည်း
1. **＋** (ဘယ်ဘက်) နှိပ်ပါ
2. **Camera** (ဓာတ်ပုံရိုက်) သို့ **Files** (ဓာတ်ပုံရွေး) ကို ရွေးပါ
3. ပုံပေါ်လာလျှင် မေးခွန်း ရေးပါ (သို့) ဗလာထားပါ
4. **ပို့** နှိပ်ပါ

---

## ✅ အဆင့် ၅ — အမှန်တကယ် အလုပ်လုပ်ကြောင်း စစ်ပါ

ဤစာရင်းကို ဖုန်းတွင် တစ်ခုချင်း စစ်ပါ။ **အကုန်အောင်**မှသာ "အလုပ်လုပ်တယ်" ဟု ပြောနိုင်မည်။

| # | စမ်းသပ်မှု | မျှော်လင့်ရလဒ် | ရပြီ? |
|---|---|---|---|
| 1 | `/api/health` ဖွင့် | `environment: staging` | ☐ |
| 2 | chip အရောင် | အစိမ်း `လုံခြုံပြီး` | ☐ |
| 3 | မြန်မာလို မေး | မြန်မာလို ဖြေ | ☐ |
| 4 | `via gemini` ပြ | ပြသည် | ☐ |
| 5 | English မေး | English ဖြေ | ☐ |
| 6 | ပုံပို့ (`＋`) | ပုံကို ရှင်းပြ | ☐ |
| 7 | token ဖျက်ပြီး ပို့ | `401` / အနီစာ | ☐ |

**မအောင်လျှင်:**

| လက္ခဏာ | ဖြေရှင်းနည်း |
|---|---|
| `ai_all_providers_failed` | key မှား သို့မဟုတ် မထည့်ရသေး → Settings တွင် စစ်ပါ |
| `503 auth_not_configured` | `JERVIS_API_TOKEN` မရှိ → ထည့်ပါ |
| `429` | မိနစ်စည်းကမ်း ကျော် (staging = 10/မိနစ်) → ၁ မိနစ် စောင့်ပါ |
| Chip အနီ `AI key မရှိ` | provider key မထည့်ရသေး |
| Page ဗလာ / ခလုတ် မလုပ် | hard refresh လုပ်ပါ (browser menu → Reload) |
| `environment: production` | 🔴 မှား သော Worker — သင့် staging URL ကို ပြန်စစ်ပါ |

---

## 🛑 အမြန်ဆုံး ရပ်နည်း (ငွေ မကုန်စေရန်)

Cloudflare → `jervis-v5-staging` → Settings → Variables and Secrets → **`JERVIS_API_TOKEN` ကို ဖျက်ပါ**

→ AI route အားလုံး ချက်ချင်း `503` ဖြစ်သွားမည်။ Page က အလုပ်လုပ်နေမည်။

### နောက်တစ်ဆင့် (အရေးကြီး)
Provider key ကို **provider တွင်** revoke လုပ်ပါ:
- AI Studio → API keys → ဖျက်ပါ
- console.groq.com → API Keys → ဖျက်ပါ

Cloudflare secret ဖျက်ရုံဖြင့် key သည် provider တွင် အလုပ်လုပ်နေဆဲ ဖြစ်သည်။

---

## ↩️ ပြဿနာဖြစ်လျှင် ပြန်လှည့်နည်း (Rollback)

**အလွယ်ဆုံး (ဖုန်း):**
Cloudflare → `jervis-v5-staging` → **Deployments** → ယခင်ဗားရှင်း → **⋯** → **Rollback**

**Source မပြင်ရပါ။** Cloudflare တွင် သိမ်းထားသော ဗားရှင်းကို ပြန်သုံးခြင်းဖြစ်သည်။

---

## 🔄 နောက်ပိုင်း Update လုပ်နည်း

Cloudflare တွင် Git ချိတ်ထားပြီးဖြစ်သောကြောင့် — **branch တွင် commit တင်လိုက်ရုံ** အလိုအလျောက် deploy ဖြစ်မည်။

- ကျွန်ုပ်က ဤ chat တွင် ကုဒ်ပြင်ပေးလျှင် → သင့် GitHub branch တွင် commit ဖြစ်မည် → Cloudflare က အလိုအလျောက် deploy မည်
- သင် ကိုယ်တိုင် ပြင်လိုလျှင် → `docs/USING-AND-UPDATING-JERVIS.md` ကို ဖတ်ပါ

---

## ❓ မေးလေ့ရှိသောမေးခွန်းများ

**Q: ဘယ်လောက် ကုန်ကျမည်လဲ?**
Cloudflare Workers အခမဲ့အစီအစဉ်တွင် တစ်ရက် request ၁၀၀,၀၀၀ အထိ အခမဲ့။ Gemini Flash တွင် အခမဲ့ tier ရှိသည်။ ပုံမှန် သုံးလျှင် **$0** ဖြစ်နိုင်သည်။

**Q: Production ကို ဘယ်တော့ deploy လုပ်မလဲ?**
Staging တွင် အဆင့် ၅ စာရင်း အားလုံး အောင်ပြီးမှ။ Deploy command: `npx wrangler deploy --env=""` (⚠️ `--env` မပါလျှင်လည်း production ဖြစ်သည်၊ သို့သော် တိတိကျကျ ရေးပါ)

**Q: ကျွန်ုပ် key ကို ဘယ်သူ မြင်နိုင်လဲ?**
Cloudflare တွင် secret များကို encrypt လုပ်ထားပြီး dashboard မှ ပြန်ဖတ်၍ မရပါ။ ကျွန်ုပ် (AI) မမြင်ပါ — ဤ chat ထဲ မပို့ပါနှင့်။

**Q: ဖုန်း ပျောက်သွားလျှင်?**
Browser ထဲက token ပျက်သွားမည်။ Cloudflare တွင် token အသစ် ထည့်ပြီး အဟောင်း ဖျက်လိုက်ရုံ။

---

*နောက်ဆုံး update: commit `6423a16` — chat UI + ပုံပို့နိုင်စွမ်း။*

---

# ⚡ အမြန်ဆုံးနည်း — တစ်ချက်နှိပ် Deploy (GitHub Actions)

အထက်က နည်းလမ်းက Cloudflare dashboard ကို ဖုန်းဖြင့် နှိပ်ရသည်။ ဤနည်းက **ပိုလွယ်သည်** — key များကို GitHub တွင် တစ်ခါထည့်ပြီး၊ နောက်ပိုင်း **တစ်ချက်နှိပ်ရုံ** deploy ဖြစ်မည်။

## ဘာကြောင့် ဤနည်းက ပိုကောင်းသလဲ
| | Cloudflare dashboard | GitHub Actions |
|---|---|---|
| Key ထည့်ရန် | Cloudflare form တွင် | GitHub secrets တွင် (တစ်ခါတည်း) |
| Deploy လုပ်ရန် | Settings ထဲ ပြန်ဝင်ရ | **Run workflow** တစ်ချက် |
| မှားလျှင် | တိတ်တဆိတ် ပျက်မည် | Log တွင် အနီရောင် ပြမည် |
| Test မရှိဘဲ deploy | ဖြစ်နိုင် | **မဖြစ်နိုင်** (test ကျလျှင် ရပ်) |

## အဆင့် ၁ — GitHub အကောင့်တွင် Secret ထည့်ပါ

**github.com/jraungnyeinchan-del/JERVIS-V5** → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**

| အမည် | လိုအပ်? | တန်ဖိုး | ဘယ်မှာရမလဲ |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | **မဖြစ်မနေ** | Cloudflare API token | အောက်တွင် ကြည့် |
| `CLOUDFLARE_ACCOUNT_ID` | **မဖြစ်မနေ** | သင့် account ID | အောက်တွင် ကြည့် |
| `JERVIS_API_TOKEN` | **မဖြစ်မနေ** | သင် ဖန်တီးထားသော token | အဆင့် ၁.၃ |
| `GEMINI_API_KEY` | ရလျှင် (ပုံပို့ရန်) | Gemini key | အဆင့် ၁.၁ |
| `GROQ_API_KEY` | ရလျှင် (အရန်) | Groq key | အဆင့် ၁.၂ |

> **Gemini key မရလျှင် လုံးဝ ပြဿနာ မရှိပါ။** ပထမ ၃ ခုသာ ထည့်ပါ။
> Workers AI က key မပါဘဲ ဖြေပေးမည် (တစ်ရက် neuron ၁၀,၀၀၀၊ ပုံပို့ မရပါ)။

### `CLOUDFLARE_API_TOKEN` ရယူနည်း
1. **dash.cloudflare.com** → ညာဘက်အပေါ် profile → **My Profile**
2. ဘယ်ဘက် → **API Tokens** → **Create Token**
3. **Edit Cloudflare Workers** template ကို ရွေးပါ → **Use template**
4. အောက်သို့ဆင်း → **Continue to summary** → **Create Token**
5. token ကို copy (တစ်ခါသာ ပြမည်)

### `CLOUDFLARE_ACCOUNT_ID` ရယူနည်း
**dash.cloudflare.com** → **Workers & Pages** → ညာဘက်တွင် **Account ID** ကို မြင်ရမည် (စာလုံး ၃၂ ခု)။

> ⚠️ ဤ token သည် သင့် Cloudflare အကောင့်ကို ပြင်နိုင်သည်။ **ဤ chat ထဲ မပို့ပါနှင့်။** GitHub secret ထဲ တိုက်ရိုက် ထည့်ပါ။

## အဆင့် ၂ — Deploy လုပ်ပါ

1. **github.com/jraungnyeinchan-del/JERVIS-V5** ဖွင့်ပါ
2. အပေါ် tab များထဲမှ **Actions**
3. ဘယ်ဘက် → **Deploy**
4. ညာဘက် → **Run workflow** → branch ကို `arena/16acde89-jervis-v5` ရွေးပါ
5. **environment** → `staging` ရွေးပါ
6. **Run workflow** နှိပ်ပါ

၁-၂ မိနစ် စောင့်ပါ။ အစိမ်း ✅ ပေါ်လျှင် အောင်ပြီ။

### မည်သည့်နေရာတွင် ရှိမည်နည်း
**dash.cloudflare.com** → **Workers & Pages** → **`jervis-v5-staging`** → URL ကို ကူးပါ။

## အဆင့် ၃ — ဤ ၅ ချက်ကို စစ်ပါ (အကုန်အောင်မှ ဆက်ပါ)

| # | လုပ်ရမည် | မျှော်လင့်ရလဒ် | ရပြီ? |
|---|---|---|---|
| 1 | Worker URL ဖွင့် | Chat page ပေါ်လာသည် | ☐ |
| 2 | Chip အရောင် | အစိမ်း `staging · လုံခြုံပြီး` | ☐ |
| 3 | **AI စမ်းသပ်စစ်ဆေး** နှိပ် | `AI အလုပ်လုပ်သည် · gemini · ... ms` | ☐ |
| 4 | မြန်မာလို မေး | မြန်မာလို ဖြေ၊ `via gemini` | ☐ |
| 5 | ပုံပို့ (`＋`) | ပုံကို ရှင်းပြ | ☐ |

> **၃ မအောင်လျှင် ဘယ်တော့မှ မဆက်ပါ။** အကြောင်းရင်းကို ထို button က မြန်မာလို ပြမည်။
> အဖြစ်အများဆုံး: key ထည့်ရာတွင် **အဆုံးမှာ space ပါသွားခြင်း**။ secret ကို ပြန်ဖျက်ပြီး ပြန်ထည့်ပါ။

## Production သို့ သွားရန်
အဆင့် ၂ တွင် **environment** ကို `staging` အစား `production` ရွေးပါ။
**Push တင်ရုံဖြင့် production မရောက်ပါ** — တမင် ရွေးမှသာ ရောက်မည်။

## ဘာတွေ ဖြစ်နိုင်သလဲ (သိထားပါ)
| ပြဿနာ | အဓိပ္ပာယ် | ဖြေရှင်းနည်း |
|---|---|---|
| `Missing repository secret(s)` | secret မထည့်ရသေး | အဆင့် ၁ ပြန်လုပ်ပါ |
| `Authentication error` | API token မှား/သက်တမ်းကုန် | token အသစ် ဖန်တီးပါ |
| Test ကျ (အနီ) | ကုဒ်တွင် ပြဿနာ | **deploy မဖြစ်ပါ** — ကျွန်ုပ်ကို ပြောပါ |
| `workers.dev` မဖွင့် | subdomain မရသေး | Cloudflare → Workers & Pages → Change subdomain |

## ⚠️ အရေးကြီး — နှစ်ခုစလုံး မလုပ်ပါနှင့်
Cloudflare dashboard ၏ **Git integration** နှင့် ဤ **GitHub Actions** နှစ်ခုစလုံး တစ်ပြိုင်နက် ဖွင့်ထားလျှင် deploy နှစ်ခု တိုက်မိနိုင်သည်။
**တစ်ခုကိုသာ** ရွေးပါ — ကျွန်ုပ်အကြံပြုသည်မှာ **GitHub Actions** (test ပါဝင်သောကြောင့်)။

---

# 📱 Home Screen တွင် ထည့်နည်း (၃၀ စက္ကန့်)

Deploy အောင်ပြီးလျှင် —

1. Chrome တွင် Worker URL ဖွင့်ပါ
2. ညာဘက်အပေါ် **⋮** (menu)
3. **Add to Home screen** (သို့) **Install app**
4. အမည် **JERVIS** ဟု ပေါ်မည် → **Add**

ထို့နောက် home screen တွင် **JERVIS** icon ကို နှိပ်ရုံ — browser bar မပါဘဲ app ကဲ့သို့ ပွင့်မည်။

> Token သည် ဖုန်း browser တွင် သိမ်းထားသည်။ **တစ်ခါသာ ထည့်ရမည်။**
> Page ကို ပြန် refresh လုပ်လျှင်လည်း စကားဝိုင်း မပျောက်ပါ (သိမ်းထားသည်)။
