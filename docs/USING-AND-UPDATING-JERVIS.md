# JERVIS V5 ကို သုံးနည်းနှင့် ကိုယ်တိုင် ပြင်နည်း
### Using and updating JERVIS yourself — no computer, no terminal

ဒီစာရွက်စာတမ်းက သင့်ဖုန်းကနေ JERVIS ကို **အသုံးချနည်း** နဲ့ **ကိုယ်တိုင် ပြင်ဆင်နည်း** ကို အဆင့်ဆင့် ရှင်းပြထားပါတယ်။

---

## ၁။ ဘာတွေ ရပြီးပြီလဲ

| အရာ | အခြေအနေ |
|---|---|
| Chat UI (ဖုန်းအတွက်) | ✅ တည်ဆောက်ပြီး — `/` တွင် ဖွင့်နိုင်သည် |
| Streaming အဖြေ (စာလုံးတစ်လုံးချင်း ပေါ်လာသည်) | ✅ |
| မြန်မာ + English | ✅ UI က မြန်မာ၊ မေးခွန်းကို ဘာသာမရွေး ရသည် |
| Token ကို ဖုန်းထဲတွင်သာ သိမ်း | ✅ localStorage၊ ဘယ်နေရာမှ မပို့ပါ |
| Live Gemini/Groq ခေါ်ဆိုမှု | ❌ **မစမ်းရသေးပါ** — သင့် key လိုသည် |
| Deploy | ❌ **မလုပ်ရသေးပါ** — သင့်ခွင့်ပြုချက်လိုသည် |

> ⚠️ **အရေးကြီး:** ကျွန်ုပ်တို့က live AI ခေါ်ဆိုမှုကို တစ်ခါမျှ မစမ်းနိုင်ပါ။ ဒီပတ်ဝန်းကျင်မှ Cloudflare/Gemini/Groq ဆီ ကွန်ရက် မရောက်ပါ။ အောက်ပါအဆင့်တွေကို သင် လုပ်ပြီးမှသာ "အလုပ်လုပ်တယ်" လို့ ပြောနိုင်ပါမည်။

---

## ၂။ ပထမဆုံး အကြိမ် — Deploy လုပ်နည်း (ဖုန်းကနေ)

> အဆင့်ဆင့် အပြည့်အစုံကို **`docs/DEPLOY-FROM-PHONE.md`** တွင် ဖတ်ပါ။ အောက်ပါအချက်များက အတိုချုပ်သာ ဖြစ်သည်။

### အဆင့် ၁ — Worker ဖန်တီး/ချိတ်ဆက်
Cloudflare Dashboard → **Workers & Pages** → သင့် `jervis-v5-staging` (သို့) `jervis-v5` Worker ကို ရွေးပါ။

သင့်တွင် Git-integrated Worker ရှိပြီးသားဆိုလျှင် — branch `arena/16acde89-jervis-v5` ကို deploy လုပ်ပါ။ မရှိသေးလျှင်:

1. **Create** → **Import a repository** → `JERVIS-V5`
2. Branch: `arena/16acde89-jervis-v5`
3. ⚠️ **Build command:** ဗလာထားပါ
4. ⚠️ **Deploy command:**
   - Staging အတွက် → `npx wrangler deploy --env staging`
   - Production အတွက် → `npx wrangler deploy --env=""`
   
   `--env` မပါလျှင် **production** ကို ထိမည်။ သေချာစစ်ပါ။

### အဆင့် ၂ — Secret ၃ ခု ထည့်
Worker → **Settings** → **Variables and Secrets** → **Add** → Type = **Secret**

| Name | တန်ဖိုး |
|---|---|
| `JERVIS_API_TOKEN` | ရှည်သော ကျပန်းစာလုံး (uuidgenerator.net တွင် ၂ ခုယူပြီး ဆက်ပါ) |
| `GEMINI_API_KEY` | Google AI Studio မှ |
| `GROQ_API_KEY` | console.groq.com မှ |

Secret တစ်ခုကို ထည့်ပြီးတိုင်း **Save and deploy** နှိပ်ပါ။

### အဆင့် ၃ — စစ်ဆေး
ဖုန်း browser တွင် ဖွင့်ပါ:
```
https://<သင့်-worker>.workers.dev/api/health
```
ဤအရာတွေ ရှိရမည်:
- `"environment": "staging"` (သို့) `"production"`
- `"auth": { "state": "enforced", ... }` ← token ရပြီ
- `"capabilities": { "ai_primary": { "configured": true } }` ← key ရပြီ

`state` က `disabled` ဖြစ်နေလျှင် token မထည့်ရသေးပါ။

---

## ၃။ အသုံးချနည်း

1. ဖုန်း browser တွင် worker လိပ်စာကို ဖွင့်ပါ — **JERVIS V5** chat screen ပေါ်လာမည်။
2. ညာဘက်အပေါ်ထောင့် chip တွင် `staging · လုံခြုံပြီး` (အစိမ်း) ပြရမည်။
3. `token မရှိ` (အနီ) ပြလျှင် — အောက်က token box တွင် `JERVIS_API_TOKEN` တန်ဖိုး ထည့်ပြီး **သိမ်းမည်** နှိပ်ပါ။
4. စာရေးပြီး **ပို့** နှိပ်ပါ။ အဖြေက စာလုံးတစ်လုံးချင်း ပေါ်လာမည်။
5. အဖြေအောက်တွင် `via gemini` (သို့) `via groq (failover)` ပြမည် — ဘယ် provider ဖြေသည်ကို သိရသည်။

**Token ဖျက်ရန်:** `ဖျက်မည်` နှိပ်ပါ။ ဖုန်းထဲမှ ပျက်သွားမည်။

> 💡 Token ကို ဖုန်းတစ်လုံးတည်းတွင်သာ သိမ်းသည်။ ဘယ် server ဆီမှ မပို့ပါ။ ဖုန်း ပျောက်သွားလျှင် Cloudflare တွင် token ကို ဖျက်လိုက်ရုံဖြင့် ရပ်တန့်နိုင်သည်။

---

## ၄။ ကိုယ်တိုင် ပြင်နည်း (အဓိကအပိုင်း)

သင့်မှာ ရွေးချယ်စရာ ၃ နည်းရှိသည်။

### နည်း A — ဖုန်းကနေ စာသား ပြင်ခြင်း (အလွယ်ဆုံး)

Cloudflare Dashboard တွင် **Edit code** (သို့) GitHub mobile app တွင် ဖိုင်ကို ဖွင့်ပြီး တိုက်ရိုက် ပြင်နိုင်သည်။

**အသုံးအများဆုံး ပြင်ချက်များ:**

**(က) မော်ဒယ် ပြောင်းရန်** — `wrangler.jsonc`:
```jsonc
"GEMINI_MODEL": "gemini-3.8-flash",     // ← ဒီနေရာတွင် အသစ်ထည့်
"GROQ_MODEL": "llama-3.3-70b-versatile",
```
⚠️ `env.staging` ထဲတွင်လည်း **ပြောင်းရမည်** — variable တွေ ကူးမလာပါ။ `wrangler.jsonc` ထဲတွင် နေရာ ၂ ခု ရှိသည်။

**(ခ) AI အဖြေ ရှည်/တို ပြောင်းရန်** — ဖိုင်တစ်ခုတည်း: `src/ai/contract.js`
```js
const maxTokens = clampInteger(input.maxTokens, 1, 32_768, 4_096);
//                                                    ↑ default ကို ပြောင်း
```

**(ဂ) စကားပြော ပုံစံ ပြောင်းရန်** (JERVIS က မြန်မာလို အမြဲဖြေစေလိုလျှင်) — `src/routes/chat.js` တွင် `normalizeRequest` မတိုင်မီ:
```js
normalized.system = normalized.system ||
  "You are JERVIS. Always reply in Burmese unless asked otherwise.";
```

**(ဃ) Rate limit ပြောင်းရန်** — `wrangler.jsonc` ထဲ `AI_RATE_LIMIT` (နေရာ ၂ ခု)

**UI စာသား ပြောင်းရန်** — `src/ui/page.js`။ မြန်မာစာသားများကို တိုက်ရိုက် ပြင်နိုင်သည်။
⚠️ **သတိ:** `note("...")` အတွင်း `\n` ရေးလျှင် `\\n` (backslash ၂ ခု) ဟု ရေးရမည်။ မဟုတ်လျှင် page သည် ကျိုးသွားမည် (ခလုတ်များ အလုပ်မလုပ်တော့ပါ)။ `npm test` တွင် `PAGE-6` က ဒါကို ဖမ်းပေးမည်။

### နည်း B — GitHub တွင် တိုက်ရိုက် ပြင်ခြင်း (ဖုန်း)

1. GitHub app (သို့) browser → သင့် repo → branch `arena/16acde89-jervis-v5`
2. ဖိုင်ကို ဖွင့် → ✏️ (Edit) → ပြင်ပါ → **Commit changes**
3. Cloudflare က အလိုအလျောက် deploy လုပ်မည် (Git-integrated ဖြစ်လျှင်)

⚠️ **ပြင် ပြီးတိုင်း** အောက်ပါတို့ကို စစ်ပါ။

### နည်း C — ကျွန်ုပ်ကို ပြင်ခိုင်းခြင်း

ဤ chat တွင် ပြင်လိုသည့်အရာကို ပြောပါ။ ကျွန်ုပ်က ကုဒ်ပြင်ပြီး၊ စမ်းသပ်ပြီး၊ commit လုပ်ပေးမည်။ သင်က deploy လုပ်ရုံသာ။

---

## ၅။ ပြင်ပြီးတိုင်း မဖြစ်မနေ စစ်ရမည့်အရာ

သင့်မှာ terminal မရှိလျှင် — **အနည်းဆုံး ဒါတွေ စစ်ပါ:**

1. `https://<worker>/api/health` ဖွင့်ပြီး `200` နှင့် `"status":"healthy"` ရမရ
2. ဖုန်း browser တွင် `/` ဖွင့်ပြီး chat screen ပေါ်မပေါ်
3. စာတစ်ကြောင်း ပို့ကြည့်ပြီး အဖြေ ရမရ
4. Chip အရောင်: 🟢 = ကောင်း · 🟡 = token မလို · 🔴 = token/key မရှိ

**Terminal ရှိလျှင်:**
```bash
npm test && npm run check
```

---

## ၆။ ဘာတွေ မလုပ်ရသေးပါ (သတိထားပါ)

| အရာ | အခြေအနေ |
|---|---|
| Live Gemini အဖြေ | ❌ မစမ်းရသေး — သင့် key နှင့် စမ်းရမည် |
| Live Groq failover | ❌ မစမ်းရသေး |
| Vision (ပုံပို့ခြင်း) | ✅ UI ရှိပြီ (＋ ခလုတ်) — သို့သော် live Gemini ဖြင့် မစမ်းရသေး |
| စကားဝိုင်း မှတ်ဉာဏ် (သိမ်းထားခြင်း) | ❌ မရှိသေး — page ပြန် refresh လုပ်လျှင် ပျက်မည် |
| D1 / KV / R2 | ❌ မရှိသေး |
| Web search (Tavily) | ❌ မရှိသေး |
| Stage 7 | ❌ မစရသေး — သင့်ခွင့်ပြုချက်လိုသည် |

---

## ၇။ ပြဿနာ ဖြစ်လျှင်

| လက္ခဏာ | အကြောင်းရင်း | ဖြေရှင်းနည်း |
|---|---|---|
| Chip အနီ `token မရှိ` | `JERVIS_API_TOKEN` မထည့်ရသေး | Secret ထည့်ပါ |
| Chip အနီ `AI key မရှိ` | provider key မထည့်ရသေး | `GEMINI_API_KEY` ထည့်ပါ |
| `401` | token မှား | token ပြန်ထည့်ပါ |
| `503 auth_not_configured` | staging/production တွင် token မရှိ (မှန်သောအပြုအမူ) | token ထည့်ပါ |
| `503 ai_all_providers_failed` | key မှား သို့မဟုတ် provider မရောက် | key စစ်ပါ |
| `429` | မိနစ်စည်းကမ်း ကျော် (staging = 10) | ၁ မိနစ် စောင့်ပါ |
| Page ဖြူနေသည် / ခလုတ် မလုပ်ပါ | inline JS ကျိုး (နည်း A ၏ သတိကို ဖတ်ပါ) | `npm test` တွင် PAGE-6 စစ်ပါ |
| `via gemini` မပေါ်ပါ | meta frame မရောက် | provider မရောက်ခြင်း ဖြစ်နိုင် |

**အမြန်ဆုံး ရပ်နည်း:** Cloudflare တွင် `JERVIS_API_TOKEN` ဖျက်လိုက်ပါ။ AI route အားလုံး ချက်ချင်း `503` ဖြစ်သွားမည်။

**Rollback:** Dashboard → Workers → `<worker>` → **Deployments** → ယခင်ဗားရှင်း → **⋯** → **Rollback**။ Source မပြင်ရပါ။

---

## ၈။ လုံခြုံရေး — သင်သိထားရမည့်အချက်

- Token ကို **ဖုန်း၏ localStorage** တွင်သာ ထားသည်။ HTML ထဲတွင် မပါပါ။
- Page တွင် **CSP** တင်းကျပ်စွာ သတ်မှတ်ထားသည် — အပြင်က script မခေါ်နိုင်ပါ။
- AI အဖြေကို `textContent` ဖြင့်သာ ရေးသည် — HTML အဖြစ် ဘယ်တော့မှ မဖတ်ပါ။ (script injection ကာကွယ်ချက်)
- Production နှင့် staging သည် token မရှိလျှင် **အမြဲ ပိတ်ထား**သည်။ ဖွင့်လို့ မရပါ။
- Staging အတွက် key ကို **သီးခြား** ဖန်တီးပါ — production key ကို မသုံးပါနှင့်။

---

*နောက်ဆုံး update: commit `abe9f7e` အခြေခံ၊ Stage 6.5 (chat UI) ထည့်ပြီး။*

---

## ၉။ ဓာတ်ပုံ ပို့ခြင်း (Photo attach)

Chat screen ၏ ဘယ်ဘက်အောက်ထောင့်တွင် **＋** ခလုတ် ရှိသည်။

1. **＋** နှိပ်ပါ
2. **Camera** (ဓာတ်ပုံ ယခု ရိုက်) သို့မဟုတ် **Files** (သိမ်းထားသော ပုံ) ရွေးပါ
3. ပုံပေါ်လာလျှင် **Remove** (✕) ဖြင့် ဖျက်နိုင်သည်
4. မေးခွန်း ရေးပါ — မရေးလျှင်လည်း ရသည် (default: "ဒီပုံကို ရှင်းပြပါ")
5. **ပို့** နှိပ်ပါ

### အတွင်းပိုင်း ဘာဖြစ်နေလဲ (သိထားသင့်သည်)

| အချက် | တန်ဖိုး | ဘာကြောင့် |
|---|---|---|
| အများဆုံး အရွယ် | 1280 px (အရှည်ဆုံး ဘက်) | ဖုန်းကင်မရာ ပုံ (3-8 MB) ကို ချုံ့သည် |
| ဖိုင် အများဆုံး | 600 kB | base64 က ~4/3 ကြီးလာသည်၊ Worker က 750 KB အထက်ကို ငြင်းသည် |
| Format | JPEG (quality 0.85 → လျော့) | PNG/WebP ထက် သေးသည်၊ Gemini လက်ခံသည် |
| တစ်ချိန်တည်း | ပုံ ၁ ပုံ | တစ်ပုံစီ ပို့ပါ |
| လက်ခံသော အမျိုးအစား | png, jpeg, webp | gif/heic ကို server က 400 ဖြင့် ငြင်းသည် |

**အရေးကြီး:** ဓာတ်ပုံကို **သင့်ဖုန်းပေါ်တွင်သာ** ချုံ့သည်။ မချုံ့ရသေးသော ပုံသည် server သို့ မရောက်ပါ။ သို့သော် ချုံ့ပြီးသော ပုံသည် Gemini သို့ ရောက်သည် — ထို့ကြောင့် **လျှို့ဝှက် ဓာတ်ပုံ (ID card, ဘဏ်စာအုပ်) မပို့ပါနှင့်**။

### ပုံ မပို့နိုင်လျှင်

| လက္ခဏာ | အကြောင်းရင်း | ဖြေရှင်းနည်း |
|---|---|---|
| "ပုံ ကြီးလွန်းသည်" | ချုံ့ပြီးလျှင်လည်း မဆံ့ | ပိုသေးသော ပုံ ရွေးပါ |
| "ပုံ မဖတ်နိုင်ပါ" | browser က format မပံ့ပိုး | screenshot ပြန်ရိုက်ပြီး ပို့ပါ |
| `ai_unsupported` | image ကို လက်ခံသော provider မရှိ | `GEMINI_API_KEY` ထည့်ပါ (Groq တွင် vision မရှိ) |
| ပုံ ပေါ်လာပြီး မပို့နိုင် | network | ထပ်စမ်းပါ |
