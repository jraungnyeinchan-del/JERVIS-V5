# 🔙 ပျက်သွားရင် ပြန်လုပ်နည်း — ၃ နည်း (လွယ်ရာမှ ခက်ရာ)

> ဤစာမျက်နှာက **သင့်ကို ကာကွယ်ရန်** ရေးထားသည်။
> ကျွန်ုပ်တို့ `main` ကို ပြောင်းလိုက်ပြီ။ တစ်ခုခု မှားသွားလျှင် ဒီမှာ ပြန်ပါ။

---

## 🟢 နည်း ၁ — Cloudflare Rollback (၁၀ စက္ကန့်၊ အကောင်းဆုံး)

**ဒါက အလွယ်ဆုံး။** Git မလို၊ ဖုန်း browser ပဲ လိုသည်။

1. **Workers & Pages** → **`jervis-v5`**
2. **Deployments** tab
3. ပြန်လိုချင်တဲ့ **version အဟောင်း** ကို ရွေး
4. **Rollback** (သို့ **Deploy version**) နှိပ်

**၁၀ စက္ကန့်အတွင်း ပြန်ရောက်မည်။** Build ပြန်လုပ်စရာ မလိုပါ။

> Cloudflare က version တိုင်းကို သိမ်းထားသည်။ ဖျက်လို့ မရပါ။
> **ဒါကြောင့် ဘယ်တော့မှ "ပြင်လို့ မရ" ဆိုတာ မဖြစ်နိုင်ပါ။**

---

## 🟡 နည်း ၂ — Build ကို ရပ် (site ကို ချက်ချင်း ရပ်)

Site က လုံးဝ မအလုပ်လုပ်စေချင်လျှင်:

1. **Settings** → အောက်ဆုံးသို့ ဆွဲ → **Delete** (သို့ **Disable**)
2. သို့မဟုတ် **Workers & Pages** → `jervis-v5` → **⋯** → **Pause** / **Delete**

> ⚠️ Delete က **ပြန်မရ**။ Rollback သုံးပါ။

---

## 🔴 နည်း ၃ — Git မှ ပြန် (အခြေခံအဆင့်)

`main` ပေါ်က code ကို ပြန်ဖျက်လိုလျှင်:

```bash
git checkout main
git revert -m 1 <merge-commit-sha>
git push origin main
```

> **ဘယ်တော့မှ `git reset --hard` + force push မလုပ်ပါနှင့်။**
> သမိုင်း ပျက်သွားလျှင် ပြန်လို့ မရပါ။ `revert` က ဘာမှ မဖျက်ပါ —
> ပြောင်းလဲမှုကို ဖျက်တဲ့ commit အသစ် ထပ်ထည့်တာပါ။

---

## ⏪ ကျွန်ုပ်တို့ လုပ်ခဲ့တာ (မှတ်တမ်း)

| အချိန် | လုပ်ချက် |
|---|---|
| ယခု | `main` ထဲ code အားလုံး ပေါင်းထည့်ပြီ (file ၅၉၊ +15,750 လိုင်း) |
| ယခင်က | `main` မှာ file ၁၃ ခုသာ — chat/AI/UI မရှိ |

**ပြန်လိုချင်လျှင်:** `main` ရဲ့ merge commit ကို revert လုပ်ပါ၊
သို့မဟုတ် Cloudflare မှာ version အဟောင်း ရွေးပါ။

---

## 📋 "ဘာမှ မရတော့ဘူး" ဆိုလျှင် စစ်ရန်

| လက္ခဏာ | အကြောင်းရင်း | ဖြေရှင်းချက် |
|---|---|---|
| Site က `503` | `JERVIS_API_TOKEN` မရှိ | Settings → Variables and Secrets → Add → **Secret** |
| Site က `401` | သော့ မှား | သော့ ဖျက်ပြီး အသစ် ထည့် |
| Site က `500` | code အမှား | နည်း ၁ (Rollback) |
| Build ကျ | code အမှား | Build log ဖတ် → ကျွန်ုပ်ကို ပို့ |
| ဘာမှ မပြ | build မဖြစ်ရသေး | Deployments tab → Retry build |
| Page ဖြူနေ | UI အမှား | `/api/health` ကို စမ်း — ဒါက ရလျှင် backend ရ |

---

## 🧪 ပြီးရင် စမ်းရန်

```
https://<သင့်-url>/api/health
```

**မှန်တဲ့ ရလဒ်:**
```json
{
  "environment": "production",
  "ai_keyless": { "configured": true },
  ...
}
```

| Field | မှန်? |
|---|---|
| `ai_keyless.configured` | **true** = Workers AI ရ (key မလို) |
| `environment` | `production` (Cloudflare default deploy) |
| `ai_primary.configured` | `false` = Gemini မရှိ (ပုံမှန်၊ မလိုအပ်) |

---

## 💡 အကြံပြုချက်

ပြင်ဆင်တိုင်း **မဖျက်မီ** version တစ်ခု ကျန်ခဲ့သည်။
ဒါကြောင့် **အမြဲ စမ်းပါ၊ မကြောက်ပါနှင့်** —
Cloudflare က version အဟောင်း အားလုံး သိမ်းထားသည်။
