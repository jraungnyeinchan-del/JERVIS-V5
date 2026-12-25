import { splitLanguages } from "./speech-text.js";
import { VOICE_PROFILES, athenaRate, normalizeVoiceProfile, pickVoice } from "./voice-profile.js";
import { normalizeRate } from "./settings.js";

/**
 * The voice. Two sources of Burmese, best first:
 *   1. a Burmese voice the browser already has (Microsoft Edge ships ones);
 *   2. the on-device model in tts-worker.js, downloaded once, with permission.
 * English runs always use the device's own English voice.
 */

const synth = window.speechSynthesis || null;
const CACHE = "companion-voice-1";
const MODEL_URL = "/api/companion/voice-model";

function deviceVoice(lang, profileName = "balanced") {
  // Athena: a feminine, natural device voice first (Nilar on Edge, Ava/Jenny in English).
  return pickVoice(synth ? synth.getVoices() : [], lang, profileName);
}

/** Chrome fills the voice list late, so the first question waits for it. */
const voicesReady = new Promise((resolve) => {
  if (!synth || synth.getVoices().length) return resolve();
  synth.addEventListener("voiceschanged", () => resolve(), { once: true });
  setTimeout(resolve, 1_500);
});

export function createMouth({ onLevel = () => {}, onProgress = () => {} } = {}) {
  let worker = null;
  let loading = null;
  let loaded = false;
  let audio = null;
  let analyser = null;
  let run = 0; // bumping this silences everything already queued
  let chain = Promise.resolve();
  let stopCurrent = () => {};
  let nextId = 1;
  let rate = 1;
  let profile = "balanced";
  const mood = () => VOICE_PROFILES[profile];
  const waiting = new Map();

  /** Browsers only allow sound after a tap; call this from the tap. */
  function wake() {
    if (!audio) {
      audio = new AudioContext();
      analyser = audio.createAnalyser();
      analyser.fftSize = 512;
      analyser.connect(audio.destination);
    }
    return audio.resume();
  }

  function startWorker() {
    worker = new Worker(new URL("./tts-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      if (data.type === "progress") onProgress(data.percent);
      else if (data.type === "audio") settle(data.id, data);
      else if (data.type === "failed" && data.id) settle(data.id, null);
    };
    worker.onerror = () => {
      for (const id of [...waiting.keys()]) settle(id, null);
    };
  }
  function settle(id, value) {
    waiting.get(id)?.(value);
    waiting.delete(id);
  }

  /** Downloads (or opens) the Burmese model. Resolves false if it cannot. */
  function loadBurmese() {
    if (loaded) return Promise.resolve(true);
    if (loading) return loading;
    loading = new Promise((resolve) => {
      if (!worker) startWorker();
      const done = (good) => {
        worker.removeEventListener("message", listen);
        worker.removeEventListener("error", broke);
        loaded = good;
        loading = null;
        if (!good) {
          worker.terminate();
          worker = null;
        }
        resolve(good);
      };
      const listen = ({ data }) => {
        if (data.type === "loaded") done(true);
        else if (data.type === "failed" && !data.id) done(false);
      };
      const broke = () => done(false);
      worker.addEventListener("message", listen);
      worker.addEventListener("error", broke);
      worker.postMessage({ type: "load" });
    });
    return loading;
  }

  /** "device" | "ready" | "cached" | "missing" */
  async function burmeseStatus() {
    await voicesReady;
    if (deviceVoice("my", profile)) return "device";
    if (loaded) return "ready";
    try {
      return (await (await caches.open(CACHE)).match(MODEL_URL)) ? "cached" : "missing";
    } catch {
      return "missing";
    }
  }

  function synthesize(text) {
    if (!loaded || !worker) return Promise.resolve(null);
    const id = nextId++;
    return new Promise((resolve) => {
      waiting.set(id, resolve);
      worker.postMessage({ type: "speak", id, text });
    });
  }

  function playPcm({ pcm, sampleRate }) {
    if (!pcm.length || !audio) return Promise.resolve();
    return new Promise((resolve) => {
      const buffer = audio.createBuffer(1, pcm.length, sampleRate);
      buffer.copyToChannel(pcm, 0);
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = athenaRate(rate, profile);
      source.connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      let frame = 0;
      const watch = () => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const s of samples) sum += ((s - 128) / 128) ** 2;
        onLevel(Math.min(1, Math.sqrt(sum / samples.length) * 5));
        frame = requestAnimationFrame(watch);
      };
      const finish = () => {
        cancelAnimationFrame(frame);
        onLevel(0);
        resolve();
      };
      source.onended = finish;
      stopCurrent = () => {
        try { source.stop(); } catch { /* already over */ }
      };
      source.start();
      watch();
    });
  }

  function playDevice(text, voice, lang) {
    if (!synth) return Promise.resolve();
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      if (voice) u.voice = voice;
      u.lang = voice ? voice.lang : lang;
      u.rate = athenaRate(rate, profile);
      u.pitch = mood().pitch;
      // No access to this audio, so the mouth follows a plain rhythm instead.
      let t = 0;
      const move = setInterval(() => onLevel(0.25 + 0.45 * Math.abs(Math.sin((t += 0.9)))), 90);
      let over = false;
      const finish = () => {
        if (over) return;
        over = true;
        clearInterval(move);
        clearTimeout(guard);
        onLevel(0);
        resolve();
      };
      // Chrome sometimes never reports the end; do not wait forever for it.
      const guard = setTimeout(finish, 4_000 + (text.length * 180) / rate);
      u.onend = finish;
      u.onerror = finish;
      stopCurrent = () => {
        synth.cancel();
        finish();
      };
      synth.speak(u);
    });
  }

  function readingPause(text) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 600 + text.length * 55);
      stopCurrent = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  /** Queues one sentence. The promise resolves when it has been spoken. */
  function say(sentence) {
    const mine = run;
    for (const { lang, text } of splitLanguages(sentence)) {
      const voice = deviceVoice(lang, profile);
      // Synthesis starts now, playback waits its turn: that is what hides the gaps.
      const clip = lang === "my" && !voice ? synthesize(text) : null;
      chain = chain.then(async () => {
        if (mine !== run) return;
        if (!clip) return playDevice(text, voice, lang === "en" ? "en-US" : "my-MM");
        const sound = await clip;
        if (mine !== run) return;
        if (sound) await playPcm(sound);
        else await readingPause(text); // no Burmese voice here: leave time to read it
      });
    }
    return chain;
  }

  function stop() {
    run += 1;
    stopCurrent();
    if (synth) synth.cancel();
    onLevel(0);
  }

  return {
    wake,
    synthesize,
    say,
    stop,
    loadBurmese,
    burmeseStatus,
    finished: () => chain,
    setRate: (value) => { rate = normalizeRate(value); },
    setProfile: (value) => { profile = normalizeVoiceProfile(value); },
    voiceProfile: () => profile,
  };
}
