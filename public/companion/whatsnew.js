/**
 * WHAT'S NEW — the owner's own changelog, in the companion itself.
 *
 * Updates used to land silently: the site changed, and the only evidence was
 * a feature the owner had to stumble on. This module is the list he reads
 * instead — one entry per shipped change, newest first, written for him in
 * plain Burmese at merge time (a commit message speaks to developers; this
 * speaks to the person who asked for the change). His coding sessions add an
 * entry in the same PR that ships the feature, so the list never lags.
 *
 * Seen state lives on this device (localStorage, ids only): an entry the
 * owner has opened the settings with is no longer "new", and the settings
 * button stops advertising it. Pure and storage-agnostic, like settings.js,
 * so the tests run it in Node with a fake storage object.
 */

export const WHATS_NEW_KEY = "companion-whatsnew-seen";

export const WHATS_NEW = [
  {
    id: "root-page-deleted",
    date: "2026-12-27",
    title: "JERVIS စာမျက်နှာ ဖျက်ပြီးပြီ — အဖော်ပဲ home screen",
    lines: [
      "အရင်က root မှာ ဖွင့်တဲ့ JERVIS စာမျက်နှာကို လုံးဝ ဖျက်လိုက်ပြီ — ဖွင့်ရင် အဖော်ကိုပဲ တန်းရောက်မယ်။",
      "ဖုန်း home screen မှာရှိတဲ့ အဖော် app ကိုတော့ မူလအတိုင်း ထားပေးထားတယ်၊ ဘာမှ မပြောင်းဘူး။",
    ],
  },
  {
    id: "clean-chat-page",
    date: "2026-12-27",
    title: "JERVIS စာမျက်နှာအသစ် — Chat ရှင်းရှင်းသန့်သန့်",
    lines: [
      "စာမျက်နှာအဟောင်း (ခလုတ်တွေ အများကြီးနဲ့) ကို ဖျက်ပြီး Chat ပဲ ပါတဲ့ စာမျက်နှာအသစ်နဲ့ အစားထိုးပြီးပြီ။",
      "အဖော်နဲ့ ဓာတ်ခွဲခန်းကတော့ အရင်အတိုင်းပဲ — စာမျက်နှာအသစ်ရဲ့ အပေါ်မှာ “အဖော်” နဲ့ “ဓာတ်ခွဲခန်း” လင့်ခ်တွေ ရှိတယ်။",
    ],
  },
  {
    id: "pages-connected",
    date: "2026-12-27",
    title: "စာမျက်နှာတွေ ချိတ်ဆက်ပြီးပြီ — တံခါးခလုတ်တွေနဲ့ တန်းသွား",
    lines: [
      "အဖော်ရဲ့ အပေါ်မှာ ဓာတ်ခွဲခန်း၊ Backup၊ စစ်ဆေးရန်နဲ့ JERVIS စာမျက်နှာ ခလုတ်တွေ ပေါ်လာပြီ — settings ဖွင့်စရာ မလိုတော့ဘူး။",
      "ဓာတ်ခွဲခန်းကလည်း “အဖော်ဆီ ပြန်သွားမယ်” ခလုတ်နဲ့ ပြန်လာလို့ရပြီ။",
    ],
  },
  {
    id: "secret-key-burmese",
    date: "2026-12-27",
    title: "Secret key ကို မြန်မာစာလုံးနဲ့ ရိုက်လို့ရပြီ",
    lines: [
      "Backup ရဲ့ Secret key နေရာမှာ မြန်မာ keyboard နဲ့ ရိုက်လို့ရပြီ — အစက်လေးတွေနဲ့ ဖုံးထားပြီး “ပြပါ” ကို နှိပ်ရင် မြင်ရတယ်။",
      "အဖော် app ကိုဖွင့်တိုင်း အသစ်ဆုံးပဲ ရတော့မယ် — update ရောက်ရင် cache ရှင်းစရာ မလိုတော့ဘူး။",
    ],
  },
  {
    id: "whatsnew-here",
    date: "2026-12-27",
    title: "အသစ်ထည့်ထားတာတွေ ဒီနေရာမှာ ကြည့်လို့ရပြီ",
    lines: [
      "Update အသစ် ရောက်လာတိုင်း ပြင်ဆင်ရန် ခလုတ်မှာ “အသစ်” လို့ ပြမယ်။",
      "ဒီ section ကိုဖွင့်ကြည့်ရင် မှတ်သွားပြီ၊ နောက်တစ်ခေါက် အသစ်မပြတော့ဘူး။",
    ],
  },
  {
    id: "backup-secret-key",
    date: "2026-12-26",
    title: "Backup & Secret key — မင်းရဲ့ JERVIS ကို ကိုယ်တိုင် သိမ်းမယ်",
    lines: [
      "ဓာတ်ခွဲခန်းထဲမှာ Backup ယူတဲ့အခါ မင်းသတ်မှတ်တဲ့ Secret key နဲ့ အားလုံးကို သော့ခတ်သိမ်းနိုင်ပြီ။",
      "ဒီ settings ရဲ့ “လုံခြုံမှုနဲ့ ဒေတာ” အောက်မှာ လင့်ခ် ရှိတယ်။",
      "နောက် ဘယ် Chrome ကမဆို key ရိုက်လိုက်တာနဲ့ အကုန် ပြန်ရမယ်။ Key က server ကို မရောက်ဘူး — ဒီဖုန်းထဲမှာပဲ သော့ဖွင့်တယ်။",
    ],
  },
  {
    id: "learning-pools",
    date: "2026-12-26",
    title: "လေ့လာမှု timetable အသစ် — free pool ကုန်တဲ့ထိ",
    lines: [
      "နာရီတိုင်း သင်ယူတယ်၊ free pool ကုန်သွားရင် နားတယ်၊ pool reset ကျမှ ပြန်စတယ်။",
    ],
  },
  {
    id: "project-builder",
    date: "2026-12-25",
    title: "Project builder — “AI brain ဆောက်မယ်” လို့ ပြောကြည့်",
    lines: [
      "အလုပ်ကြီးတစ်ခု ခိုင်းရင် အစီအစဉ်၊ မေးခွန်း၊ milestone တွေ ချပေးတယ်။",
      "Milestone တစ်ခုချင်း မင်းခွင့်ပြုမှ နောက်အဆင့် တက်တယ်၊ ပြီးရင် VS Code ဖွင့်ဖို့ handoff pack ထုတ်ပေးတယ်။",
    ],
  },
];

/** Entries the owner has not seen yet (no stored seen list = everything is new). */
export function unseenWhatsNew(seenIds) {
  const seen = new Set(Array.isArray(seenIds) ? seenIds : []);
  return WHATS_NEW.filter((entry) => !seen.has(entry.id));
}

/** The seen ids from a storage object; anything damaged reads as "not seen yet". */
export function readSeenWhatsNew(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(WHATS_NEW_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Marks every current entry seen. Returns the ids written. Never throws. */
export function markWhatsNewSeen(storage) {
  const ids = WHATS_NEW.map((entry) => entry.id);
  try {
    storage?.setItem(WHATS_NEW_KEY, JSON.stringify(ids));
  } catch { /* private mode: the badge simply comes back next time */ }
  return ids;
}
