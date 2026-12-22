import { createVad, toWav } from "./vad.js";

/**
 * Listening, two ways:
 *   "browser"  the browser's own speech recognition (Chrome, Edge, Safari).
 *   "server"   for browsers without one, or without Burmese: record until the
 *              person stops, send that clip to our Worker, get text back.
 *
 * It listens only between start() and stop(). The page stops it while speaking,
 * which is what keeps the companion from answering itself.
 */

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;
const TAG = { my: "my-MM", en: "en-US" };

export const hasBrowserRecognition = Boolean(Recognition);

export function createEars({ onPartial, onText, onLevel, onProblem }) {
  let engine = Recognition ? "browser" : "server";
  let language = "my";
  let active = false;
  let current = null;
  let mic = null;
  let turn = 0;

  // --- browser recognition ----------------------------------------------------
  function listenBrowser() {
    const mine = ++turn;
    const rec = new Recognition();
    current = rec;
    rec.lang = TAG[language];
    rec.interimResults = true;
    rec.continuous = false;
    let heard = "";
    let failed = "";
    rec.onresult = (event) => {
      heard = [...event.results].map((r) => r[0].transcript).join("").trim();
      if (mine === turn && heard) onPartial(heard);
    };
    rec.onerror = (event) => { failed = event.error; };
    rec.onend = () => {
      if (mine !== turn || !active) return;
      if (heard) return onText(heard);
      if (failed === "not-allowed" || failed === "audio-capture") {
        active = false;
        return onProblem("mic");
      }
      // The browser cannot do this language, or its service is unreachable.
      if (failed && failed !== "no-speech" && failed !== "aborted") {
        engine = "server";
        return onProblem("switch");
      }
      setTimeout(() => { if (mine === turn && active) listenBrowser(); }, 250);
    };
    try {
      rec.start();
    } catch {
      setTimeout(() => { if (mine === turn && active) listenBrowser(); }, 600);
    }
  }

  // --- record, then transcribe on our Worker ------------------------------------
  async function openMic() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const context = new AudioContext();
    await context.audioWorklet.addModule(new URL("./mic-worklet.js", import.meta.url));
    const node = new AudioWorkletNode(context, "mic", { numberOfOutputs: 0 });
    context.createMediaStreamSource(stream).connect(node);
    return { stream, context, node, vad: createVad() };
  }

  function closeMic() {
    if (!mic) return;
    mic.node.port.onmessage = null;
    mic.stream.getTracks().forEach((t) => t.stop());
    mic.context.close();
    mic = null;
  }

  async function listenServer() {
    const mine = ++turn;
    if (!mic) {
      let opened;
      try {
        opened = await openMic();
      } catch {
        active = false;
        return onProblem("mic");
      }
      if (mine !== turn || !active) {
        opened.stream.getTracks().forEach((t) => t.stop());
        opened.context.close();
        return;
      }
      mic = opened;
    }
    mic.vad.reset();
    mic.node.port.onmessage = ({ data }) => {
      const heard = mic.vad.push(data);
      onLevel(Math.min(1, heard.level * 9), heard.speaking);
      if (!heard.clip) return;
      mic.node.port.onmessage = null;
      transcribe(heard.clip, mine);
    };
  }

  async function transcribe(clip, mine) {
    onPartial("…");
    let text = "";
    let good = false;
    try {
      const res = await fetch(`/api/companion/listen?lang=${language}`, {
        method: "POST",
        headers: { "content-type": "audio/wav" },
        body: toWav(clip),
      });
      good = res.ok;
      if (good) text = (await res.json()).text || "";
    } catch { /* reported below */ }
    if (mine !== turn || !active) return;
    if (text) return onText(text);
    onProblem(good ? "unclear" : "listen");
    if (active && mine === turn) listenServer();
  }

  return {
    engine: () => engine,
    setLanguage(value) { language = value === "en" ? "en" : "my"; },
    start() {
      active = true;
      if (engine === "browser") listenBrowser();
      else listenServer();
    },
    /** Stops hearing. `release` also turns the microphone light off. */
    stop({ release = false } = {}) {
      active = false;
      turn += 1;
      if (current) {
        try { current.abort(); } catch { /* not running */ }
        current = null;
      }
      if (mic) mic.node.port.onmessage = null;
      if (release) closeMic();
      onLevel(0, false);
    },
  };
}
