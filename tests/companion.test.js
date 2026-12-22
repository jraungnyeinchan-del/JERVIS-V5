import test from "node:test";
import { readFile } from "node:fs/promises";
import { callWorker, fakeFetch, assert } from "./helpers.js";
import { createActionFilter } from "../src/companion/actions.js";
import { alternateTurns } from "../src/companion/prompt.js";
import { cleanTranscript } from "../src/companion/listen.js";
import { parseSpokenReminder, spokenNumber } from "../src/companion/spoken-reminder.js";
import { COMPANION_DEFAULT_MODEL, resetCompanionRateLimits } from "../src/routes/companion.js";
import { burmeseNumber, splitLanguages, takeSentences, toModelIds, toModelText } from "../public/companion/speech-text.js";
import { nextCheckin, readEvents, wantsRest } from "../public/companion/talk.js";
import { similarity } from "../public/companion/mirror-score.js";
import { createVad, toWav, FRAME } from "../public/companion/vad.js";
import { PERSONA } from "../public/companion/persona.js";

const NOW = new Date("2026-12-22T05:00:00Z"); // 11:30 in Yangon

/** An AI binding that streams OpenAI-shaped chunks, one scripted reply per call. */
function fakeAi(replies, { failModel } = {}) {
  const calls = [];
  return {
    calls,
    async run(model, input) {
      calls.push({ model, input });
      if (model === failModel) throw new Error("3040: capacity");
      const text = replies[Math.min(calls.filter((c) => c.model !== failModel).length, replies.length) - 1];
      const frames = text.match(/.{1,5}/gsu).map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`);
      return new Response(frames.join("") + "data: [DONE]\n\n").body;
    },
  };
}

function fakeDb() {
  const writes = [];
  const statement = (sql, args = []) => ({
    bind: (...next) => statement(sql, next),
    run: async () => {
      if (/^\s*(INSERT|UPDATE)/i.test(sql)) writes.push({ sql, args });
      return { meta: { changes: 1, last_row_id: 7 } };
    },
    all: async () => ({ results: [] }),
    first: async () => null,
  });
  return { writes, prepare: (sql) => statement(sql) };
}

async function talk(content, { env = {}, body = {}, options = {} } = {}) {
  resetCompanionRateLimits();
  const { res, text } = await callWorker("/api/companion", {
    method: "POST",
    body: { messages: content ? [{ role: "user", content }] : [], tzOffset: 390, ...body },
    env,
    options: { companionNow: NOW, ...options },
  });
  const events = [];
  if (res.status === 200) for await (const e of readEvents(new Response(text).body)) events.push(e);
  return { res, events, spoken: events.filter(([e]) => e === "delta").map(([, d]) => d.text).join("") };
}

test("companion: a spoken turn uses the Burmese model and streams its OpenAI-shaped output", async () => {
  const AI = fakeAi(["အေး၊ ကြားတယ်။"]);
  const { events, spoken } = await talk("နေကောင်းလား", { env: { AI } });
  assert.equal(spoken, "အေး၊ ကြားတယ်။");
  assert.equal(AI.calls[0].model, COMPANION_DEFAULT_MODEL);
  assert.equal(events.at(-1)[0], "done");
});

test("companion: if the Burmese model fails before speaking, the normal chain answers", async () => {
  const AI = fakeAi(["ဟုတ်ကဲ့။"], { failModel: COMPANION_DEFAULT_MODEL });
  const { spoken } = await talk("ဟေး", { env: { AI, WORKERS_AI_MODEL: "@cf/meta/fallback" } });
  assert.equal(spoken, "ဟုတ်ကဲ့။");
  assert.equal(AI.calls.at(-1).model, "@cf/meta/fallback");
});

test("companion: a clear reminder is saved by arithmetic, not by the model", async () => {
  const DB = fakeDb();
  const { events } = await talk("နောက် မိနစ် ၃၀ နေရင် ရေသောက်ဖို့ သတိပေးပါ", { env: { AI: fakeAi(["မှတ်ပြီ။"]), DB } });
  const saved = events.find(([e]) => e === "reminder")[1];
  assert.equal(saved.due_at, "2026-12-22T05:30:00.000Z");
  assert.equal(DB.writes.filter((w) => /INSERT INTO reminders/.test(w.sql)).length, 1);
});

test("companion: a promise to remind with nothing saved is corrected out loud", async () => {
  const { spoken } = await talk("ရေသောက်ဖို့ သတိပေးပါ", { env: { AI: fakeAi(["အေး၊ သတိပေးမယ်နော်။"]), DB: fakeDb() } });
  assert.match(spoken, /မသိမ်းရသေးဘူး/);
});

test("companion: tool markers never reach the voice, and the result is spoken", async () => {
  const AI = fakeAi(['ခဏလေး။[[ACTION]]{"tool":"remember","input":"food=မုန့်ဟင်းခါး"}[[/ACTION]]']);
  const { spoken, events } = await talk("ငါ မုန့်ဟင်းခါး ကြိုက်တယ်", { env: { AI, DB: fakeDb() } });
  assert.equal(spoken, "ခဏလေး။");
  assert.equal(events.find(([e]) => e === "action")[1].tool, "remember");
});

test("companion: a check-in works with no user turn, and an empty chat is refused", async () => {
  const AI = fakeAi(["ထမင်းစားပြီးပြီလား။"]);
  const { spoken } = await talk("", { env: { AI }, body: { mode: "checkin" }, options: { random: () => 0 } });
  assert.equal(spoken, "ထမင်းစားပြီးပြီလား။");
  assert.match(AI.calls[0].input.messages[0].content, /THEY HAVE BEEN QUIET/);
  assert.equal((await talk("", { env: { AI } })).res.status, 400);
});

test("companion: listening returns text, and refuses what is not a short recording", async () => {
  const { handleRequest } = await import("../src/index.js");
  const send = (body, type = "audio/wav", AI = { run: async () => ({ text: "မင်္ဂလာပါ" }) }) => {
    resetCompanionRateLimits();
    return handleRequest(
      new Request("https://jervis.example/api/companion/listen?lang=my", { method: "POST", headers: { "content-type": type }, body }),
      { AI }, {}, {}
    );
  };
  assert.equal((await (await send(new Uint8Array(4_000))).json()).text, "မင်္ဂလာပါ");
  assert.equal((await send(new Uint8Array(1_000_001))).status, 413);
  assert.equal((await send(new Uint8Array(4_000), "text/plain")).status, 415);
  assert.equal((await send(new Uint8Array(4_000), "audio/wav", null)).status, 503);
});

test("companion: the voice proxy fetches only its one pinned file", async () => {
  const fetchImpl = fakeFetch([new Response("model")]);
  const { res } = await callWorker("/api/companion/voice-model?url=https://evil.example", { options: { fetchImpl } });
  assert.equal(res.status, 200);
  assert.match(fetchImpl.calls[0].url, /^https:\/\/huggingface\.co\/bernettorlando\/mms-tts-mya-ONNX-q8\/resolve\/[0-9a-f]{40}\//);
});

test("reminders: spoken Burmese times", () => {
  const due = (text) => parseSpokenReminder(text, { now: NOW, offsetMinutes: 390 })?.dueAt ?? null;
  assert.equal(due("မနက်ဖြန် မနက် ၈ နာရီ ဆေးသောက်ဖို့ သတိပေးပါ"), "2026-12-23T01:30:00.000Z");
  assert.equal(due("ည ၈ နာရီခွဲမှာ အမေ့ကို ဖုန်းဆက်ဖို့ သတိပေး"), "2026-12-22T14:00:00.000Z");
  assert.equal(due("ဆယ့်ငါး မိနစ် ကြာရင် သတိပေးပါ"), "2026-12-22T05:15:00.000Z");
  assert.equal(due("နာရီဝက်နေရင် သတိပေးပါ"), "2026-12-22T05:30:00.000Z");
  assert.equal(due("remind me in 2 hours to call mum"), "2026-12-22T07:00:00.000Z");
  // ၈ နာရီ alone is both "8 o'clock" and "8 hours": it must ask.
  assert.equal(due("၈ နာရီ သတိပေးပါ"), null);
  // Both typing orders of ့ and ်.
  assert.equal(spokenNumber("ဆယ့်ငါး"), 15);
  assert.equal(spokenNumber("ဆယ\u103a\u1037ငါး"), 15);
  assert.equal(spokenNumber("နှစ်ဆယ်"), 20);
});

test("voice text: numbers and unknown letters become things the model can say", () => {
  assert.equal(burmeseNumber(15), "ဆယ့်ငါး");
  assert.equal(burmeseNumber(1990), "တစ်ထောင့်ကိုးရာ့ကိုးဆယ်");
  assert.equal(toModelText("၈ နာရီ။"), "ရှစ် နာရီ");
  assert.equal(toModelText("3:30"), "သုံးနာရီခွဲ");
  assert.deepEqual(toModelIds("က"), [0, 7, 0]);
  assert.deepEqual(toModelIds("။"), []);
});

test("voice text: sentences come out as they finish, languages apart", () => {
  assert.deepEqual(takeSentences("ဟုတ်တယ်။ ဒါ v1.2 ပါ"), { ready: ["ဟုတ်တယ်။"], rest: " ဒါ v1.2 ပါ" });
  assert.deepEqual(splitLanguages("မင်း Python သင်မလား။").map((r) => r.lang), ["my", "en", "my"]);
  assert.deepEqual(splitLanguages("😀"), []);
});

test("talk: rests only when told to rest", () => {
  for (const yes of ["နားမယ်", "ငါ နားတော့မယ်", "ရပ်တော့", "အိပ်တော့မယ်", "good night"]) assert.ok(wantsRest(yes), yes);
  for (const no of ["နားမလည်ဘူး", "နားထောင်မယ်", "မနားသေးဘူး", "ဘယ်တော့ နားမယ်", "နားမယ့်နေ့ကို သတိပေး", ""]) assert.ok(!wantsRest(no), no);
});

test("talk: by default it never gives up, only waits longer", () => {
  const waits = [0, 1, 2, 3, 4, 50].map((n) => nextCheckin(PERSONA.checkin.often, n));
  assert.deepEqual(waits, [25, 50, 100, 200, 300, 300]);
  assert.equal(nextCheckin(PERSONA.checkin.sometimes, 3), null);
  assert.equal(nextCheckin(PERSONA.checkin.never, 0), null);
});

test("history: always alternates and starts with the user", () => {
  const turns = alternateTurns([{ role: "assistant", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }]);
  assert.deepEqual(turns.map((t) => t.role), ["user", "assistant", "user"]);
});

test("filter: a marker split across tokens is held; a lone bracket is not lost", () => {
  const f = createActionFilter();
  let out = "";
  for (const c of 'ab[[ACTION]]{"tool":"note","input":"x"}[[/ACTION]]c [') out += f.push(c);
  assert.equal(out + f.end(), "abc [");
  assert.equal(f.actions.length, 1);
});

test("ears: looped or empty transcripts are dropped", () => {
  assert.equal(cleanTranscript("ဟုတ်ကဲ့ ".repeat(8)), "");
  assert.equal(cleanTranscript(" ... "), "");
  assert.equal(cleanTranscript("ဒီနေ့ ပူတယ်။"), "ဒီနေ့ ပူတယ်။");
});

test("vad: a sentence makes one clip; a click and steady noise make none", () => {
  const tone = (amp) => Float32Array.from({ length: FRAME }, (_, i) => amp * Math.sin(i / 3));
  const run = (plan) => {
    const vad = createVad();
    const clips = [];
    for (const [amp, frames] of plan) for (let i = 0; i < frames; i += 1) { const r = vad.push(tone(amp)); if (r.clip) clips.push(r.clip); }
    return clips;
  };
  const [clip, ...more] = run([[0.002, 50], [0.2, 60], [0.002, 20], [0.2, 40], [0.002, 60]]);
  assert.equal(more.length, 0); // the 400 ms pause did not cut it in two
  assert.equal(toWav(clip).length, 44 + clip.length * FRAME * 2);
  assert.equal(run([[0.002, 50], [0.3, 5], [0.002, 80]]).length, 0);
  assert.equal(run([[0.008, 500]]).length, 0);
});

test("mirror: scores what came back, whatever the spacing or digits", () => {
  assert.equal(similarity("မနက် ၈ နာရီ။", "မနက်ရှစ်နာရီ"), 100);
  assert.equal(similarity("မင်္ဂလာပါ", ""), 0);
  assert.ok(similarity("ဒီနေ့ မိုးရွာတယ်", "ဒီနေ့ မိုးရွာမယ်") > 80);
});

test("page: every id the scripts use exists, and nothing loads from another site", async () => {
  const read = (p) => readFile(new URL(`../public/${p}`, import.meta.url), "utf8");
  for (const [html, js] of [["companion.html", "companion/app.js"], ["companion/check.html", "companion/check.js"]]) {
    const page = await read(html);
    for (const [, id] of (await read(js)).matchAll(/\$\("(\w+)"\)/g)) assert.ok(page.includes(`id="${id}"`), `${html} #${id}`);
    assert.doesNotMatch(page, /(?:src|href)="(?:https?:)?\/\//);
  }
});
