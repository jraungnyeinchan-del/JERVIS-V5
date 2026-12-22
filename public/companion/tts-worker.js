/**
 * The Burmese voice, running on this device.
 *
 * A Web Worker, because one sentence is a second or so of solid arithmetic and
 * the face has to keep moving while it happens. The model is downloaded once,
 * checked against a known SHA-256, and kept in Cache Storage.
 */
import * as ort from "./ort/ort.wasm.min.mjs";
import { toModelIds } from "./speech-text.js";

const MODEL_URL = "/api/companion/voice-model";
const MODEL_SHA256 = "5197d2cda05b03b75d04e90bee8ae4a257dee1a5986e5335e4b8684a69e9acca";
const MODEL_BYTES = 38_478_922;
const CACHE = "companion-voice-1";
const SAMPLE_RATE = 16_000;

ort.env.wasm.wasmPaths = new URL("./ort/", import.meta.url).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

let session = null;

async function digest(buffer) {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function download() {
  const response = await fetch(MODEL_URL);
  if (!response.ok || !response.body) throw new Error("download_failed");
  const chunks = [];
  let got = 0;
  let shown = -1;
  for (const reader = response.body.getReader(); ; ) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    const percent = Math.min(99, Math.floor((got / MODEL_BYTES) * 100));
    if (percent !== shown) postMessage({ type: "progress", percent: (shown = percent) });
  }
  const buffer = await new Blob(chunks).arrayBuffer();
  if ((await digest(buffer)) !== MODEL_SHA256) throw new Error("bad_file");
  return buffer;
}

async function load() {
  if (session) return;
  const cache = await caches.open(CACHE).catch(() => null);
  const kept = cache && (await cache.match(MODEL_URL));
  let buffer = kept && (await kept.arrayBuffer());
  if (!buffer) {
    buffer = await download();
    // A full disk must not cost the voice for this visit.
    if (cache) await cache.put(MODEL_URL, new Response(buffer)).catch(() => {});
  }
  session = await ort.InferenceSession.create(buffer, { executionProviders: ["wasm"] });
}

async function speak(text) {
  const ids = toModelIds(text);
  if (!ids.length) return new Float32Array(0);
  const shape = [1, ids.length];
  const feeds = { input_ids: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), shape) };
  if (session.inputNames.includes("attention_mask")) {
    feeds.attention_mask = new ort.Tensor("int64", new BigInt64Array(ids.length).fill(1n), shape);
  }
  const out = await session.run(feeds);
  const wave = out.waveform || out[session.outputNames[0]];
  return Float32Array.from(wave.data);
}

// One job at a time: a session cannot run twice at once.
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      if (data.type === "load") {
        await load();
        postMessage({ type: "loaded" });
      } else {
        await load();
        const pcm = await speak(data.text);
        postMessage({ type: "audio", id: data.id, pcm, sampleRate: SAMPLE_RATE }, [pcm.buffer]);
      }
    } catch (error) {
      postMessage({ type: "failed", id: data.id, reason: String(error?.message || error) });
    }
  });
};
