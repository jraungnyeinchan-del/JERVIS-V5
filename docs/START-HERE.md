# 🏁 ဒီမှာ စပါ — တစ်လမ်းတည်း

> ဤစာမျက်နှာက **အရေးကြီးဆုံး** ဖြစ်သည်။ အခြား doc များကို နောက်မှ ဖတ်ပါ။

---

## 🛑 ရပ်ပါ — အောက်ပါတာတွေ မလုပ်ပါနှင့် (အချိန် ကုန်မည်)

| ❌ မလုပ်ပါနှင့် | ဘာကြောင့်လဲ |
|---|---|
| `git clone` | Repo က **private**။ Password/SSH key လိုမည်။ မလိုအပ်ပါ |
| `pkg install nodejs-lts` | 160 MB၊ ဖုန်းမှာ မလိုအပ်ပါ |
| GitHub Actions → Run workflow | **button မရှိပါ** (main branch တွင် workflow မရှိ) |
| GitHub Settings → Secrets | မလိုတော့ပါ |
| `install/deploy.sh` | ဤလမ်းကို မသုံးပါနှင့် (Termux လိုသည်) |

**အကြောင်းရင်း:** သင့်ဖုန်းမှာ Termux ရှိပေမယ့် `pkg install nodejs-lts` ကို
မပြီးခဲ့ပါ။ GitHub repo က private ဖြစ်လို့ `git clone` က password မေးနေသည်။
**ဤ ၂ ခုစလုံး မလိုအပ်တဲ့ လမ်း တစ်ခု ရှိပါတယ်။**

---

# ✅ လမ်းတစ်ခုတည်း: Cloudflare Dashboard

ဒါက **Termux မလို၊ git မလို၊ GitHub secret မလို**။ ဖုန်း browser တစ်ခုတည်း။
အချိန်: **၁၀ မိနစ်**။

---

## အဆင့် ၁ — Cloudflare အကောင့်

**dash.cloudflare.com** → Sign up (အခမဲ့၊ ကတ် မလိုပါ)

အကောင့် ရှိပြီးသားဖြစ်လျှင် login ဝင်ပါ။

---

## အဆင့် ၂ — GitHub ချိတ်ဆက်

1. ဘယ်ဘက် menu → **Workers & Pages**
2. **Create** → **Workers** tab → **Import a repository**
3. **Connect GitHub** → **Authorize**
4. Repository စာရင်းတွင် **`JERVIS-V5`** ကို ရွေး → **Begin setup**

> ⚠️ Repository စာရင်းတွင် `JERVIS-V5` မတွေ့လျှင် — "Configure GitHub App"
> ကို နှိပ်ပြီး ထို repo ကို access ပေးပါ။ Private repo ဖြစ်လို့ လိုအပ်သည်။

---

## အဆင့် ၃ — ⚠️ အကွက် ၄ ခု မှန်ရမည်

| အကွက် | ထည့်ရမည့်တန်ဖိုး |
|---|---|
| **Project name** | `jervis-v5-staging` |
| **Branch** | `arena/16acde89-jervis-v5` |
| **Build command** | *(ဗလာထားပါ)* |
| **Deploy command** | `npx wrangler deploy --env staging` |

> 🔴 **Deploy command ကို မှန်ရမည်။** `--env staging` မပါလျှင် **production** ကို
> ထိမည်။ ပထမဆုံး အကြိမ်မှာ staging ကို သုံးပါ။

ထို့နောက် **Deploy** ကို နှိပ်။ ၁–၂ မိနစ် စောင့်ပါ။

---

## အဆင့် ၄ — သော့ ထည့် (`JERVIS_API_TOKEN`)

Deploy ပြီးလျှင် **ဒါကို မလုပ်ရင် site က 503 ပြမည်**။

1. Workers & Pages → `jervis-v5-staging` → **Settings**
2. **Variables and Secrets** → **Add**
3. Type: **Secret** (⚠️ Text **မဟုတ်**)
4. Name: `JERVIS_API_TOKEN`
5. Value: သင့် ၄၃ လုံး သော့
6. **Save and Deploy**

> 🔒 Cloudflare တွင် secret ကို encrypt လုပ်ထားသည်။ ပြန်ဖတ်၍ မရပါ။
> ဤ chat ထဲ မပို့ပါနှင့်။

---

## အဆင့် ၅ — စမ်းသပ်

Site URL ကို browser တွင် ဖွင့်ပါ (`https://jervis-v5-staging.xxx.workers.dev`)
→ သော့ ရိုက်ထည့် → မြန်မာလို မေးကြည့်ပါ။

**အဖြေ ရလျှင် ✅ ပြီးပါပြီ။**

---

## 🆘 ကျရှုံးလျှင်

Deploy log ကို ဖတ်ပါ။ Error message ကို ကျွန်ုပ်ကို ပို့ပါ (သော့ မပါဘဲ)။

| Error | အဓိပ္ပာယ် | ဖြေရှင်းချက် |
|---|---|---|
| `Authentication error` | Cloudflare က GitHub ကို မချိတ်ရသေး | အဆင့် ၂ ကို ပြန်လုပ် |
| `Repository not found` | Private repo access မရ | Configure GitHub App → repo access |
| `503` site ဖွင့်တဲ့အခါ | `JERVIS_API_TOKEN` မထည့်ရသေး | အဆင့် ၄ |
| `No such file` / build error | Build command ထည့်မိ | Build command ကို **ဗလာ** ပြန်ထား |
| `wrangler not found` | Deploy command မှား | `npx wrangler deploy --env staging` |

---

## 📌 အရေးကြီးဆုံး ၃ ချက်

1. **Branch:** `arena/16acde89-jervis-v5` (မှားရင် ဘာမှ မရ)
2. **Deploy command:** `npx wrangler deploy --env staging`
3. **သော့:** `JERVIS_API_TOKEN` ကို **Secret** အဖြစ် ထည့်ရမည်

---

## ❓ ဘာကြောင့် Termux မလိုတာလဲ

| လမ်း | လိုအပ် |
|---|---|
| Termux + nodejs | 160 MB download၊ ၃ မိနစ် |
| **Cloudflare Git integration** | **ဘာမှ မလိုပါ** ← ဒါကို သုံးပါ |
| GitHub Actions | Secret ၃ ခု + button (မရှိ) |

Cloudflare က GitHub repo ကို သူ့ဆာဗာပေါ်တွင် build လုပ်ပေးသည်။
သင့်ဖုန်းတွင် ဘာမှ မ run ပါ။ **ဒါက အလွယ်ဆုံး လမ်းဖြစ်သည်။**

---

## 🔙 တစ်ခုခု မှားသွားလျှင်

**Workers & Pages** → `jervis-v5` → **Deployments** → version အဟောင်း → **Rollback**

၁၀ စက္ကန့်အတွင်း ပြန်ရမည်။ အသေးစိတ် → `docs/ROLLBACK.md`

---

## 📚 ကျန် doc များ (ဤလမ်း အောင်မြင်မှ ဖတ်ပါ)

- `docs/FREE-RESOURCES.md` — အခမဲ့ ဝန်ဆောင်မှု အားလုံး
- `docs/SECRETS-3-STEPS.md` — secret ရယူနည်း (Actions သုံးလိုလျှင်)
- `docs/DEPLOY-TERMUX.md` — Termux လမ်း (nodejs ထည့်ပြီးမှ)
