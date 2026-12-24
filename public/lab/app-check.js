/**
 * Opens an app JERVIS built, out of sight and at the size of a phone, and listens for what
 * goes wrong (src/lab/apps.js puts the listener in). Shared by the lab and the companion.
 */
import { insist } from "./repair.js";

const WAIT_MS = 15_000;

/** @returns {Promise<string[]>} what went wrong; empty when it opened well */
export function tryApp(slug) {
  return new Promise((resolve) => {
    const errors = new Set();
    const frame = document.createElement("iframe");
    // No alert() while it is only being tried.
    frame.setAttribute("sandbox", "allow-scripts allow-forms");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.title = "";
    frame.className = "trying";
    const done = () => {
      clearTimeout(timer);
      removeEventListener("message", hear);
      frame.remove();
      resolve([...errors].slice(0, 6));
    };
    const hear = ({ data, source }) => {
      if (source !== frame.contentWindow || !data?.app) return;
      if (data.error) errors.add(String(data.error).slice(0, 300));
      if (data.loaded) setTimeout(done, 800); // a little longer: errors also come from what runs next
    };
    const timer = setTimeout(() => {
      errors.add("it did not finish loading within 15 seconds");
      done();
    }, WAIT_MS);
    addEventListener("message", hear);
    frame.src = `/app?s=${slug}&t=${Date.now()}`;
    document.body.append(frame);
  });
}

const LAYOUT = /wider than the phone/;

/** Tries an app and has it repaired until it opens cleanly. A layout that stays too wide is accepted and said. */
export async function checkApp({ api, app, signal, onStep = () => {}, tryOnce = tryApp, wait }) {
  for (let round = 1; ; round += 1) {
    onStep(round === 1 ? "ဖွင့်ပြီး စမ်းကြည့်နေတယ်" : `ပြင်ပြီးသားကို ထပ်စမ်းနေတယ် (${round} ခါမြောက်)`);
    const errors = await insist(() => tryOnce(app.slug), { signal, wait });
    const onlyWide = errors.length > 0 && errors.every((e) => LAYOUT.test(e));
    if (!errors.length || (onlyWide && round > 2)) {
      await insist(() => api("/app/tried", { body: { slug: app.slug } }), { signal, wait });
      return { app, wide: onlyWide };
    }
    onStep(`“${errors[0].slice(0, 80)}” ဆိုတာ တွေ့လို့ ကိုယ်တိုင် ပြင်နေတယ် (${round} ခါမြောက်)`);
    ({ app } = await insist(() => api("/app/fix", { body: { id: app.id, errors } }), {
      signal, wait, onWait: (_, seconds) => onStep(`မရသေးလို့ ${seconds < 60 ? `${seconds} စက္ကန့်` : `${Math.round(seconds / 60)} မိနစ်`}နေရင် ထပ်လုပ်မယ်`),
    }));
  }
}
