import { dayPart } from "./persona.js";
import { createMouth } from "./mouth.js";
import { createEars, hasBrowserRecognition } from "./ears.js";
import { describeReply, similarity } from "./mirror-score.js";
import { readEvents } from "./talk.js";
import { toWav } from "./vad.js";

/**
 * THE MIRROR. Whoever builds this cannot hear it: the talking model, Whisper and the
 * Burmese voice only exist on the deployed site and on the owner's phone. So the
 * phone tests all three against each other and writes a report to paste back.
 *
 * The score needs both the voice AND the ears to work, so a high one proves both
 * and a low one says "one of these two", not which.
 */

const LINES = [
  "မင်္ဂလာပါ။ ဒီနေ့ ဘယ်လိုနေလဲ။",
  "မနက်ဖြန် မနက် ၈ နာရီမှာ ဈေးသွားမယ်။",
  "မိုးရွာနေလို့ ထီးယူသွားဖို့ မမေ့နဲ့နော်။",
];
const READ_ALOUD = "ဒီနေ့ ရာသီဥတု သာယာတယ်။";
const QUESTIONS = [
  ["မြန်မာ", "အလုပ်က ပင်ပန်းလာတယ်။ ညစာ ဘာစားရင် ကောင်းမလဲ။"],
  ["English", "I had a long day. Can you say something to cheer me up?"],
];

const $ = (id) => document.getElementById(id);
const report = [];
const seconds = (ms) => `${(ms / 1_000).toFixed(1)} စက္ကန့်`;

function add(list, title, detail) {
  const item = document.createElement("li");
  const head = document.createElement("b");
  head.textContent = title;
  item.append(head, detail);
  $(list).append(item);
  report.push(`${title}: ${detail}`);
  $("report").value = report.join("\n");
}

let progress = null;
const mouth = createMouth({ onProgress: (percent) => progress?.(percent) });

async function askBrain(label, content) {
  const began = performance.now();
  let first = 0;
  let text = "";
  let model = "မသိ";
  let trouble = "";
  try {
    const res = await fetch("/api/companion", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content }], profile: {}, tzOffset: -new Date().getTimezoneOffset() }),
    });
    if (!res.ok) trouble = (await res.json().catch(() => ({}))).code || String(res.status);
    else {
      for await (const [event, data] of readEvents(res.body)) {
        if (event === "meta") model = data.model;
        if (event === "error") trouble = data.code;
        if (event === "delta") {
          first ||= performance.now() - began;
          text += data.text;
        }
      }
    }
  } catch (error) {
    trouble = error.message;
  }
  if (!text) return add("results", `ဦးနှောက် (${label}) မရဘူး`, trouble || "စာ မပြန်လာဘူး");
  const d = describeReply(text);
  add(
    "results",
    `ဦးနှောက် (${label}) ရတယ်`,
    `${text} [${model}၊ ပထမစာလုံး ${seconds(first)}၊ မြန်မာစာ ${d.burmesePercent}%၊ ဝါကျ ${d.sentences}` +
      `${d.literary ? "၊ စာဆန်တယ်" : ""}${d.markdown ? "၊ markdown ပါတယ်" : ""}]`
  );
}

async function transcribe(frames) {
  const res = await fetch("/api/companion/listen?lang=my", {
    method: "POST",
    headers: { "content-type": "audio/wav" },
    body: toWav(frames),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.code || String(res.status));
  return body.text || "";
}

$("run").onclick = async () => {
  const button = $("run");
  button.disabled = true;
  mouth.wake();
  $("results").replaceChildren();
  report.length = 0;
  add("results", "ဖုန်းနဲ့ browser", navigator.userAgent);
  add("results", "browser ရဲ့ အသံဖမ်းစနစ်", hasBrowserRecognition ? "ရှိတယ်" : "မရှိဘူး၊ Cloudflare ကို သုံးမယ်");
  add("results", "browser ရဲ့ မြန်မာအသံ", (await mouth.burmeseStatus()) === "device" ? "ရှိတယ်" : "မရှိဘူး၊ ဒေါင်းတဲ့အသံ သုံးမယ်");

  button.textContent = "ဦးနှောက် စမ်းနေတယ်";
  for (const [label, content] of QUESTIONS) await askBrain(label, content);

  button.textContent = "အသံ ဖွင့်နေတယ်";
  progress = (percent) => { button.textContent = `အသံ ဒေါင်းနေတယ် ${percent}%`; };
  if (!(await mouth.loadBurmese())) add("results", "မြန်မာအသံ မရဘူး", "ဒေါင်းလို့ ဒါမှမဟုတ် ဖွင့်လို့ မရဘူး");
  else {
    const scores = [];
    for (const [i, line] of LINES.entries()) {
      button.textContent = `မှန်ကြည့်နေတယ် ${i + 1}/${LINES.length}`;
      const began = performance.now();
      const sound = await mouth.synthesize(line);
      const took = performance.now() - began;
      if (!sound?.pcm.length) {
        add("results", "အသံ မထွက်ဘူး", line);
        continue;
      }
      const length = (sound.pcm.length / sound.sampleRate) * 1_000;
      try {
        const heard = await transcribe([sound.pcm]);
        const score = similarity(line, heard);
        scores.push(score);
        add("results", `မှန် ${score}%`, `ပြောတာ “${line}” ကြားတာ “${heard || "ဘာမှ မကြားဘူး"}” [အသံအရှည် ${seconds(length)}၊ လုပ်ချိန် ${seconds(took)}]`);
      } catch (error) {
        add("results", "နား မရဘူး", `${error.message} [အသံကတော့ ထွက်တယ်၊ လုပ်ချိန် ${seconds(took)}]`);
      }
    }
    if (scores.length) add("results", "ပျမ်းမျှ", `${Math.round(scores.reduce((a, b) => a + b) / scores.length)}%`);
  }
  button.textContent = "ထပ်စမ်းမယ်";
  button.disabled = false;
};

const ears = createEars({
  onPartial: () => {},
  onLevel: () => {},
  onText(heard) {
    ears.stop({ release: true });
    endMic(`မင်းအသံ ${similarity(READ_ALOUD, heard)}%`, `ကြားတာ “${heard}” [${ears.engine() === "browser" ? "browser" : "Cloudflare"}]`);
  },
  onProblem(kind) {
    if (kind === "switch") return ears.start();
    ears.stop({ release: true });
    endMic("မင်းအသံ မရဘူး", { mic: "မိုက်ခွင့် မရဘူး", unclear: "သေချာ မကြားဘူး" }[kind] || "စာပြောင်းလို့ မရဘူး");
  },
});
function endMic(title, detail) {
  add("micResults", title, detail);
  $("mic").disabled = false;
  $("mic").textContent = "ထပ်ဖတ်ပြမယ်";
}
$("mic").onclick = () => {
  $("mic").disabled = true;
  $("mic").textContent = "ဖတ်ပြပါ၊ နားထောင်နေတယ်";
  ears.start();
};
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("report").value);
    $("copy").textContent = "ကူးပြီးပြီ";
  } catch {
    $("report").select();
  }
};
$("line").textContent = READ_ALOUD;
document.body.dataset.part = dayPart(new Date().getHours());
