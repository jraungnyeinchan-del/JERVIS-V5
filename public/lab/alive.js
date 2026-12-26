/**
 * Is it really working by itself? One line of Burmese from the record of its shifts,
 * for the learning room, the companion's settings and the companion's own answers.
 */

/** An hourly clock that has been silent this long has stopped; 02 UTC belongs to another job. */
const SILENT_MS = 190 * 60_000;
const CUT_MS = 16 * 60_000; // a scheduled run may last 15 minutes

const WHY = {
  pools_spent: "အခမဲ့ AI သုံးခွင့် (free pool) ကုန်လို့ နားနေတယ်၊ နေ့သစ် ခွဲတမ်းရမှ ပြန်လုပ်မယ်",
  rest: "ခုနကမှ လေ့လာထားလို့ ခဏ နားနေတယ်",
  want: "မလုပ်နိုင်ခဲ့တာ တစ်ခုကို လုပ်နိုင်အောင် ကြိုးစားထားတယ်",
  nothing: "လေ့လာစရာ ဘာသာရပ် မရှိဘူး",
  daily_budget: "ဒီနေ့အတွက် AI သုံးခွင့် ကုန်လို့ ရပ်ထားတယ်",
  ai_rate_limited: "ဒီနေ့အတွက် AI သုံးခွင့် ကုန်လို့ ရပ်ထားတယ်",
};

function ago(at, now) {
  const minutes = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
  if (minutes < 1) return "ခုလေးတင်";
  if (minutes < 60) return `လွန်ခဲ့တဲ့ ${minutes} မိနစ်က`;
  return minutes < 2_880 ? `လွန်ခဲ့တဲ့ ${Math.round(minutes / 60)} နာရီက` : `လွန်ခဲ့တဲ့ ${Math.round(minutes / 1_440)} ရက်က`;
}

export function workLine(work, now = new Date()) {
  const { last, learned } = work || {};
  if (!last) return "တစ်ခါမှ မလုပ်ရသေးဘူး၊ နာရီတိုင်း တစ်ခါ နိုးပြီး စလုပ်မယ်";
  const silent = now - Date.parse(last.at);
  const before = learned ? `၊ နောက်ဆုံး လေ့လာဖြစ်တာက ${ago(learned.at, now)} သင်ခန်းစာ ${learned.lessons} ခု` : "၊ သင်ခန်းစာတော့ မရသေးဘူး";
  if (silent > SILENT_MS) return `ရပ်နေပုံရတယ်၊ နောက်ဆုံး နိုးတာက ${ago(last.at, now)}${before}`;
  if (!last.ended) return silent > CUT_MS ? `${ago(last.at, now)} စပြီး တစ်ဝက်နဲ့ ပြတ်သွားတယ်${before}` : "အခု လေ့လာနေတယ်";
  if (last.lessons) return `အလုပ်လုပ်နေတယ်၊ ${ago(last.at, now)} သင်ခန်းစာ ${last.lessons} ခု လေ့လာပြီးပြီ`;
  return `အလုပ်လုပ်နေတယ်၊ ${ago(last.at, now)} နိုးတယ်၊ ${WHY[last.note] || (last.note ? `ဒါပေမဲ့ အဆင်မပြေဘူး (${last.note})` : "ဒါပေမဲ့ မှတ်စု မရလိုက်ဘူး")}${before}`;
}
