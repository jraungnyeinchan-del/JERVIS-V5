/**
 * "ကော်ဖီအကြောင်း သုတေသနလုပ်ပေး" -> { kind: "research", text: "ကော်ဖီ" }
 *
 * A plain order is read here, by rule, before any AI sees it: it costs nothing, and a
 * small model cannot mistake it for small talk. Anything less plain returns null and
 * goes to the model, which can place the same orders (src/companion/actions.js).
 */

/** What is asked when the order came without its subject. The next thing said is the answer. */
export const ASK = {
  research: "ရတယ်။ ဘာအကြောင်း သုတေသန လုပ်ရမလဲ။",
  learn: "ရတယ်။ ဘယ်ဘာသာရပ်ကို လေ့လာရမလဲ။",
  build: "ရတယ်။ ဘာလုပ်တတ်တဲ့ စွမ်းရည် ဆောက်ရမလဲ။ ဥပမာ တစ်ခုနဲ့ ပြောပေး။",
  store: "ရတယ်။ ဘာကို သိမ်းရမလဲ၊ ပြောပေး။",
  agent: "ရတယ်။ ဘာလုပ်ခိုင်းရမလဲ၊ link ပါရင် link နဲ့ ပြောပေး။",
};

// How a spoken order ends. `PLEASE` needs a word that makes it a request; after a bare verb
// (သုတေသနလုပ်) nothing at all is needed. "ပေးလို့ရမလား" is a polite order, not a question.
const TAIL = "(?:\\s*(?:ပေး|ပါ|လိုက်|ထား|ကြည့်|စမ်း|ဦး|တော့|နော်|ကွာ|လေ|ဗျာ|ခင်ဗျာ|ရှင့်))*";
const PLEASE = `\\s*(?:ကြည့်|ထား|လိုက်)?\\s*(?:ပေး|ပါ|စမ်း|လိုက်)${TAIL}(?:\\s*(?:လို့ရ|နိုင်)?မလား)?`;
const FEW = "(?:\\s*(?:လေး|အသစ်|တစ်ခု|လောက်|ကို))*";
const end = (source) => new RegExp(`(?:${source})\\s*$`, "iu");

const RESEARCH = end(
  `(?:သုတေသန|research)${FEW}\\s*(?:လုပ်|ရှာ|ရေး)(?:${PLEASE}|${TAIL})|(?:စုံစမ်း|လေ့လာ)\\s*ပေး${TAIL}|(?<=အကြောင်း\\s*(?:ကို)?\\s*(?:သေချာ)?\\s*)ရှာ(?:ဖွေ)?${PLEASE}`
);
// A whole subject, kept up day after day. Without "all of it" or "keep it learned" a
// "လေ့လာပေး" is one question, and stays research.
const ALL = "(?:အကုန်(?:လုံး)?|အားလုံး|အစအဆုံး|နေ့တိုင်း|နေ့စဉ်|တစိုက်မတ်မတ်)";
const DO = `(?:${PLEASE}|${TAIL})`;
const ABLE = "(?:သိ|တတ်|နားလည်|ကျွမ်းကျင်)\\s*(?:သွား|လာ)?အောင်";
const SLOWLY = `(?:(?:${ALL}|သေချာ|တဖြည်းဖြည်း)\\s*)*`;
const LEARN = end(
  `${SLOWLY}(?:(?:လေ့လာ|သင်ယူ|သင်)\\s*ထား${TAIL}|သင်ယူ${PLEASE}|(?<=${ALL}\\s*)(?:လေ့လာ|သင်ယူ|သင်)${DO}|${ABLE}\\s*${SLOWLY}(?:(?:လေ့လာ|သင်ယူ|ကြိုးစား)${DO}|လုပ်\\s*ထား${TAIL})|${ALL}\\s*${ABLE}\\s*လုပ်${DO})`
);
const FOR_ME = /(?:^|\s)(?:ငါ(?!\S)|ငါ့ကို|ငါလည်း|ကျွန်တော်|ကျွန်မ|ကျနော်|ကျမ)/u; // they want to be taught: talk about it
const BUILD = end(`(?:စွမ်းရည်|skill|ကိရိယာ)${FEW}\\s*(?:တည်ဆောက်|ဆောက်|ဖန်တီး|လုပ်|ရေး)(?:${PLEASE}|${TAIL})`);
const STORE = end(`(?:သိမ်း|ထည့်|မှတ်)${PLEASE}`);
const ROOM = /(?:ငါ့?\s*)?(?:သိုလှောင်(?:ခန်း|ရုံ)?|storeroom)\s*(?:ထဲ)?\s*(?:မှာ|ကို|ထဲ)?/iu;
const NOTE = /(?:^|\s|လို့\s*)မှတ်စု\s*(?:ထဲ)?\s*(?:မှာ|ကို)?\s*(?=(?:သိမ်း|ထည့်|မှတ်))/u;

const EN = [
  ["agent", /^(?:please\s+)?(?:open|fetch|read)\s+((?:https?:\/\/|(?:[\w-]+\.)+[a-z]{2,})(?:\/\S*)?.*)$/i],
  ["research", /^(?:please\s+)?(?:do\s+(?:some\s+)?)?research\s+(?:on\s+|about\s+|into\s+)?(.+)$/i],
  ["learn", /^(?:please\s+)?(?:(?:learn|study|master)|teach\s+yourself)\s+(?:(?:everything|all|more)\s+)?(?:(?:there\s+is\s+)?(?:to\s+know\s+)?(?:about|on|of)\s+)?(?!(?:hard|well|with|together|from|for|me)\b)(.+)$/i],
  ["build", /^(?:please\s+)?(?:build|make|write)\s+(?:me\s+)?(?:a\s+)?(?:new\s+)?skill\s+(?:that|to|which|for)\s+(.+)$/i],
];

// Said to JERVIS, not part of the subject.
const HELLO = /^(?:(?:ဂျာဗစ်|jervis|jarvis|ဟေ့|ဟေး|ကဲ|အေး|အင်း|ဒါဆို|ဒါနဲ့|ကျေးဇူးပြုပြီး|ငါ့ကို|ငါ့အတွက်|မင်း|please)(?:ရေ)?[\s၊,]+)+/iu;
const LEFT = /(?:\s*(?:အကြောင်း|နဲ့\s*ပတ်သက်(?:ပြီး|လို့)|နဲ့ပတ်သက်တဲ့|ကို|အတွက်|လို့|ဆိုတာ|သေချာ|၊|,|:|-))+\s*$/u;
const THIS = /^(?:ဒါ|ဒါလေး|အဲဒါ|အဲ့ဒါ|ဒီဟာ|အဲဒီ|ဒီအဖြေ|ဒီစာ|အဲဒီစာ|ဒီအကြောင်း|ခုန(?:က)?[^၊။]{0,14}|this|that|it)$/iu;
const ENGLISH_ALL = /^(?:everything|all)$/i;
// A web task said plainly: a page or the web itself, plus a doing verb. The
// whole line is the task text — the agent route decides the steps, so unlike
// the kinds above nothing is cut down to a bare subject here.
const AGENT_WEB = /(?:https?:\/\/\S+|(?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?|\bweb(?:site)?\b|စာမျက်နှာ|အင်တာနက်)/iu;
const AGENT_VERB = /(ဖွင့်|ဖတ်ပေး|ဖတ်ကြည့်|ဖတ်ပါ|open|fetch|read)/iu;
const ANY = /^(?:တစ်ခုခု|ဘာမဆို|ဘာပဲဖြစ်ဖြစ်|something|anything)$/iu;

/**
 * @param {string} said
 * @param {{last?: string}} context `last` is what JERVIS said just before: "ဒါကို သိမ်းပေး" means that.
 * @returns {{kind: "research"|"learn"|"build"|"store"|"agent", text: string} | null} empty text = the subject is missing; ask
 */
export function readOrder(said, { last = "" } = {}) {
  const line = String(said || "").normalize("NFC").replace(/\s+/g, " ").replace(/[\s။.!]+$/u, "").trim().replace(HELLO, "");
  if (!line || line.length > 600) return null;
  for (const [kind, pattern] of EN) {
    const m = pattern.exec(line);
    if (m) return THIS.test(m[1]) ? null : { kind, text: ANY.test(m[1]) || ENGLISH_ALL.test(m[1]) ? "" : m[1].trim() };
  }

  const cut = (pattern) => {
    const m = pattern.exec(line);
    return m && { polite: /မလား$/.test(m[0]), text: (line.slice(0, m.index)).replace(LEFT, "").trim() };
  };
  // "web ဖွင့်ပြီး ဖတ်ပေး", "ဒီစာမျက်နှာ https://… ဖွင့်ဖတ်ပေး": an agent task,
  // whole line and all. A polite "ဖွင့်ပေးနိုင်မလား" is a question, not an order.
  if (AGENT_VERB.test(line) && AGENT_WEB.test(line) && !ROOM.test(line) && !/မလား$/.test(line)) {
    return { kind: "agent", text: line };
  }

  let kind = "build";
  let found = cut(BUILD);
  if (!found && STORE.test(line) && (ROOM.test(line) || NOTE.test(line) || /^(?:ဒါ|အဲဒါ|အဲ့ဒါ|ဒီ|အဲဒီ|ခုန).*သိမ်း/u.test(line))) {
    kind = "store";
    const text = line.replace(STORE, "").replace(ROOM, " ").replace(NOTE, " ").replace(/(?:^|\s)မှတ်စု\s*$/u, "").replace(LEFT, "").trim();
    // Without naming the storeroom only "this" is plain enough; the model reads the rest.
    if (THIS.test(text)) return last ? { kind, text: last } : null;
    if (!ROOM.test(line) && !NOTE.test(line)) return null;
    found = { text };
  }
  if (!found) {
    kind = "research";
    if (ROOM.test(line) || /သိမ်းထား/u.test(line)) return null; // looking in the storeroom, not in the world
    found = cut(LEARN);
    if (found && FOR_ME.test(found.text)) {
      // "ငါ X ကို တတ်ချင်တယ်၊ မင်းလည်း အကုန်သိအောင် လုပ်ထား": the wish is theirs, the order is for JERVIS.
      const both = /^(?:ငါ(?:လည်း)?|ကျွန်တော်|ကျွန်မ|ကျနော်|ကျမ)\s*(.+?)\s*(?:အကြောင်း|ကို)?\s*(?:တတ်|သိ|လေ့လာ|သင်)ချင်\S*[\s၊,။]+(?:မင်း|နင်|ဂျာဗစ်)(?:လည်း|က)?$/u.exec(found.text);
      if (!both) return null;
      found = { text: both[1] };
    }
    if (found) kind = "learn";
    else found = cut(RESEARCH);
  }
  if (!found) return null;
  if (THIS.test(found.text)) return null; // the model knows what was being talked about
  const missing = found.text.length < 2 || ANY.test(found.text);
  if (missing && found.polite) return null; // "သုတေသန လုပ်ပေးနိုင်မလား" asks whether it can
  return { kind, text: missing ? "" : found.text };
}

/** "Never mind", said instead of the subject. */
export const dropsIt = (said) => /^\s*(?:မလုပ်|မလို|မဟုတ်|နေပါစေ|ထားလိုက်|ရပါပြီ|မသိမ်း|မဖွင့်|နောက်မှ|ဟင့်အင်း|no\b|never ?mind|cancel)/iu.test(said);

/** Yes to "ဖွင့်လိုက်ရမလား". */
export const agrees = (said) =>
  /^\s*(?=.)(?:အေး|အင်း|ဟုတ်(?:ကဲ့|ပြီ)?|အိုကေ|ရတယ်|ok(?:ay)?|yes)?[\s၊,]*(?:ဖွင့်(?:\s*(?:ပေး|လိုက်|ပါ|ထား|မယ်|တော့|နော်|ဦး))*)?[\s။.!]*$/iu.test(said) && /\S/.test(said);
