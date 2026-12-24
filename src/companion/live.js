/**
 * WHAT IS HAPPENING NOW — weather, exchange rates and headlines from open sources without
 * keys, and links that open another app with one tap.
 *
 * The answer is a line of facts for the model to speak from. A plain question is recognised
 * before the model is asked (`foresee`), so it is answered in one go instead of two.
 */
import { readOpen } from "../lab/open.js";

const digits = (text) => String(text).replace(/[၀-၉]/g, (c) => String(c.charCodeAt(0) - 0x1040));
const line = (value, max) => String(value || "").replace(/\s+/g, " ").trim().slice(0, max);

/** The open geocoder does not read Burmese. Longer names first: မော်လမြိုင် is not မြိုင်. */
const TOWNS = [
  [/ရန်ကုန်|yangon|rangoon/i, "Yangon", 16.81, 96.16], [/မန္တလေး|mandalay/i, "Mandalay", 21.97, 96.08],
  [/နေပြည်တော်|nay ?pyi ?taw/i, "Naypyidaw", 19.75, 96.1], [/မော်လမြိုင်|mawlamyine/i, "Mawlamyine", 16.49, 97.63],
  [/တောင်ကြီး|taunggyi/i, "Taunggyi", 20.78, 97.04], [/ပဲခူး|\bbago\b/i, "Bago", 17.34, 96.48],
  [/ပုသိမ်|pathein/i, "Pathein", 16.78, 94.73], [/စစ်တွေ|sittwe/i, "Sittwe", 20.15, 92.9],
  [/မုံရွာ|monywa/i, "Monywa", 22.11, 95.14], [/မြစ်ကြီးနား|myitkyina/i, "Myitkyina", 25.38, 97.4],
  [/လားရှိုး|lashio/i, "Lashio", 22.94, 97.75], [/မကွေး|magway/i, "Magway", 20.15, 94.93],
  [/ပြည်မြို့|\bpyay\b/i, "Pyay", 18.82, 95.22], [/ထားဝယ်|dawei/i, "Dawei", 14.08, 98.2],
  [/မြိတ်|myeik/i, "Myeik", 12.44, 98.6], [/ဘားအံ|hpa-?an/i, "Hpa-An", 16.89, 97.63],
  [/လွိုင်ကော်|loikaw/i, "Loikaw", 19.67, 97.21], [/ဟားခါး|hakha/i, "Hakha", 22.64, 93.61],
  [/ပုဂံ|\bbagan\b/i, "Bagan", 21.17, 94.86], [/ပြင်ဦးလွင်|pyin ?oo ?lwin/i, "Pyin Oo Lwin", 22.03, 96.46],
  [/မိတ္ထီလာ|meiktila/i, "Meiktila", 20.88, 95.86], [/ကလောမြို့|ကလောမှာ|\bkalaw\b/i, "Kalaw", 20.63, 96.56],
  [/ဘန်ကောက်|bangkok/i, "Bangkok", 13.75, 100.5], [/ချင်းမိုင်|chiang ?mai/i, "Chiang Mai", 18.79, 98.98],
  [/စင်ကာပူ|စင်္ကာပူ|singapore/i, "Singapore", 1.35, 103.82], [/ကွာလာလမ်ပူ|kuala lumpur/i, "Kuala Lumpur", 3.14, 101.69],
  [/တိုကျို|tokyo/i, "Tokyo", 35.68, 139.69], [/ဆိုးလ်|\bseoul\b/i, "Seoul", 37.57, 126.98],
];

const SKY = (code) =>
  code === 0 ? "clear sky" : code <= 2 ? "partly cloudy" : code === 3 ? "overcast" : code <= 48 ? "fog" : code <= 57 ? "drizzle"
    : code <= 63 ? "rain" : code <= 67 ? "heavy or freezing rain" : code <= 77 ? "snow" : code <= 81 ? "rain showers" : code === 82 ? "violent rain showers"
      : code <= 86 ? "snow showers" : "thunderstorm";

async function readJson(url, options) {
  const { ok, text } = await readOpen(url, options);
  try { return ok ? JSON.parse(text) : null; } catch { return null; }
}

/** `place` is what they said or an English name; "" is Yangon. */
export async function weather(place, options = {}) {
  let town = TOWNS.find(([name]) => name.test(place));
  let assumed = "";
  if (!town && /[a-z]{3}/i.test(place)) {
    const found = (await readJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place.replace(/[^\w\s-]/g, " ").trim())}&count=1`, options))?.results?.[0];
    if (!found) return `not_found: no town called ${line(place, 60)}`;
    town = [null, `${found.name}, ${found.country}`, found.latitude, found.longitude];
  } else if (!town) {
    town = TOWNS[0];
    assumed = " (they named no town you know, so this is Yangon: say so)";
  }
  const [, name, lat, lon] = town;
  const w = await readJson(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=4&timezone=auto`,
    options
  );
  if (!w?.current || !w.daily?.time) return "weather_unavailable";
  const { current: c, daily: d } = w;
  const days = d.time.map((day, i) =>
    `${["today", "tomorrow", "the day after tomorrow"][i] || day}: ${SKY(d.weather_code[i])}, ${Math.round(d.temperature_2m_min[i])} to ${Math.round(d.temperature_2m_max[i])}°C, chance of rain ${d.precipitation_probability_max[i]}%`);
  return `Open-Meteo forecast for ${name}${assumed}. Now: ${SKY(c.weather_code)}, ${Math.round(c.temperature_2m)}°C, feels like ${Math.round(c.apparent_temperature)}°C, humidity ${c.relative_humidity_2m}%. ${days.join(". ")}.`;
}

const MONEY = [
  [/ဒေါ်လာ|dollar|\busd\b|\$/i, "USD"], [/ယူရို|euro|\beur\b/i, "EUR"], [/ဘတ်|baht|\bthb\b/i, "THB"], [/ယွမ်|yuan|\bcny\b/i, "CNY"],
  [/ပေါင်(?!မုန့်)|\bgbp\b/i, "GBP"], [/ယန်း|\byen\b|\bjpy\b/i, "JPY"], [/ရူပီး|rupee|\binr\b/i, "INR"], [/ရင်းဂစ်|ringgit|\bmyr\b/i, "MYR"],
  [/ဝမ်(?!း)|\bkrw\b/i, "KRW"], [/စင်(?:္)?ကာပူဒေါ်လာ|\bsgd\b/i, "SGD"],
];

export async function rates(said, options = {}) {
  const text = digits(said).replace(/(\d),(?=\d{3})/g, "$1");
  const named = [...new Set([...(text.toUpperCase().match(/\b[A-Z]{3}\b/g) || []), ...(/စင်(?:္)?ကာပူဒေါ်လာ/.test(text) ? ["SGD"] : []), ...MONEY.filter(([w]) => w.test(text)).map(([, code]) => code)])];
  const { rates: table, time_last_update_utc: when } = (await readJson("https://open.er-api.com/v6/latest/USD", options)) || {};
  if (!table) return "rates_unavailable";
  const known = named.filter((code) => table[code]);
  const from = known.find((code) => code !== "MMK") || "USD";
  const to = known.find((code) => code !== from) || "MMK";
  const one = table[to] / table[from];
  const neat = (n) => (n >= 100 ? Math.round(n) : Number(n.toPrecision(4))).toLocaleString("en-US");
  const amount = Number(/\d+(?:\.\d+)?/.exec(text)?.[0]);
  return [
    `Exchange rate, updated ${line(when, 16)}: 1 ${from} = ${neat(one)} ${to}.`,
    amount && amount !== 1 ? `${neat(amount)} ${from} = ${neat(amount * one)} ${to}. ${neat(amount)} ${to} = ${neat(amount / one)} ${from}.` : "",
    [from, to].includes("MMK") ? "This is a published reference rate. The rate money changers in Myanmar really give is usually different and often higher: say that in one short sentence." : "",
  ].filter(Boolean).join(" ");
}

const unxml = (text) =>
  line(String(text || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]*>/g, "").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"), 240);

export async function news(topic, options = {}) {
  const world = /world|international|english|နိုင်ငံတကာ|ကမ္ဘာ့/i.test(topic);
  const { ok, text } = await readOpen(world ? "https://feeds.bbci.co.uk/news/world/rss.xml" : "https://feeds.bbci.co.uk/burmese/rss.xml", options);
  const items = [...text.matchAll(/<item>([^]*?)<\/item>/g)].slice(0, 6).map(([, item]) => {
    const of = (tag) => unxml(new RegExp(`<${tag}>([^]*?)</${tag}>`).exec(item)?.[1]);
    return `${of("title")} (${of("pubDate").slice(5, 16)}): ${of("description")}`;
  });
  if (!ok || !items.length) return "news_unavailable";
  return `Latest headlines from BBC ${world ? "World" : "Burmese"}. Tell two or three in your own spoken words, name the BBC, and add nothing that is not here:\n${items.map((i, n) => `${n + 1}. ${i}`).join("\n")}`;
}

export const LIVE = { weather, rates, news };

const ABOUT = /အကြောင်း|သုတေသန|ဆိုတာ|လေ့လာ|ဘာကြောင့်|ဘာလို့|app|ဂိမ်း|စွမ်းရည်|\bskill\b/iu;
/** A plain question about now, read without the model. @returns {{tool: string, input: string} | null} */
export function foresee(said) {
  const text = String(said || "");
  if (text.length > 160 || ABOUT.test(text)) return null;
  if (/ရာသီဥတု|မိုးလေဝသ|မိုး\s*ရွာ(?:မလား|နိုင်|မှာ|မယ်)|\bweather\b|will it rain/iu.test(text)) return { tool: "weather", input: /[\u1000-\u109f]/.test(text) || TOWNS.some(([n]) => n.test(text)) ? text : (/\bin ([a-z][a-z\s-]{2,40})/i.exec(text)?.[1] || "").replace(/\b(?:today|tomorrow|now)\b/gi, "").trim() };
  if (/ငွေလဲနှုန်း|exchange rate/iu.test(text) || (MONEY.some(([w]) => w.test(text)) && /ဈေး|စျေး|နှုန်း|ဘယ်လောက်|ပေါက်|how much|\brate\b/iu.test(text))) return { tool: "rates", input: text };
  if (/(?:ဒီနေ့|ဒီမနက်|နောက်ဆုံး(?:ရ)?|ကမ္ဘာ့|နိုင်ငံတကာ|မြန်မာ့?)\s*သတင်း|သတင်း\s*(?:တွေ|လေး)?\s*(?:ဘာ|ပြော|ဖတ်|ရှိ|ထူး)|\b(?:today'?s|latest|world) news\b/iu.test(text)) return { tool: "news", input: text };
  return null;
}

const enc = encodeURIComponent;
const phone = (text) => digits(text).replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "").slice(0, 16);
const LINKS = {
  youtube: (t) => ["YouTube မှာ ဖွင့်မယ်", `https://www.youtube.com/results?search_query=${enc(t)}`],
  map: (t) => ["မြေပုံမှာ ကြည့်မယ်", `https://www.google.com/maps/search/?api=1&query=${enc(t)}`],
  web: (t) => ["Google မှာ ရှာမယ်", `https://www.google.com/search?q=${enc(t)}`],
  call: (t) => phone(t).length > 2 && [`${phone(t)} ကို ခေါ်မယ်`, `tel:${phone(t)}`],
  sms: (t, more) => phone(t).length > 2 && [`${phone(t)} ကို စာပို့မယ်`, `sms:${phone(t)}?body=${enc(more)}`],
  mail: (t, more) => /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(t) && [`${t} ကို mail ပို့မယ်`, `mailto:${t}?body=${enc(more)}`],
};

/** "youtube | မာမာအေး သီချင်း" -> a button for the page. Only these kinds of address can be made. */
export function makeLink(input) {
  const [kind = "", what = "", ...more] = String(input).split("|").map((p) => p.trim());
  const make = Object.hasOwn(LINKS, kind.toLowerCase()) && what && LINKS[kind.toLowerCase()](what.slice(0, 200), more.join(" ").slice(0, 500));
  return make ? { label: make[0], url: make[1] } : null;
}
