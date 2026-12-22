/**
 * Decides when someone has started and finished talking, from loudness alone.
 *
 * The room's own noise is measured continuously, so a fan or street traffic
 * raises the bar instead of counting as speech. Pure and clocked by samples, so
 * the tests can feed it a recording.
 */
export const RATE = 16_000;
export const FRAME = 320; // 20 ms

const START_FRAMES = 4; // 80 ms above the bar
const END_FRAMES = 45; // 900 ms below it: Burmese speakers pause mid-sentence
const MIN_VOICED = 12; // 240 ms, shorter is a cough or a cup
const PRE_ROLL = 15; // 300 ms kept from before the start
const MAX_FRAMES = 1_250; // 25 s

export function createVad() {
  let noise = 0.006;
  let before = [];
  let clip = null;
  let loud = 0;
  let quiet = 0;
  let voiced = 0;

  /** @returns {{level: number, speaking: boolean, clip?: Float32Array[]}} */
  function push(frame) {
    let sum = 0;
    for (const s of frame) sum += s * s;
    const level = Math.sqrt(sum / frame.length);
    const above = level > Math.max(0.012, noise * 3);

    if (!clip) {
      noise = Math.min(0.05, above ? noise * 1.002 : noise * 0.95 + level * 0.05);
      before.push(frame);
      if (before.length > PRE_ROLL + START_FRAMES) before.shift();
      loud = above ? loud + 1 : 0;
      if (loud >= START_FRAMES) {
        clip = before;
        before = [];
        voiced = loud;
        quiet = 0;
      }
      return { level, speaking: Boolean(clip) };
    }

    clip.push(frame);
    if (above) {
      voiced += 1;
      quiet = 0;
    } else quiet += 1;
    if (quiet < END_FRAMES && clip.length < MAX_FRAMES) return { level, speaking: true };

    const done = voiced >= MIN_VOICED ? clip : null;
    clip = null;
    loud = 0;
    return done ? { level, speaking: false, clip: done } : { level, speaking: false };
  }

  function reset() {
    before = [];
    clip = null;
    loud = 0;
  }

  return { push, reset };
}

/** 16-bit mono WAV. */
export function toWav(frames) {
  const length = frames.reduce((n, f) => n + f.length, 0);
  const view = new DataView(new ArrayBuffer(44 + length * 2));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, length * 2, true);
  let at = 44;
  for (const frame of frames) {
    for (const s of frame) {
      view.setInt16(at, Math.max(-1, Math.min(1, s)) * 0x7fff, true);
      at += 2;
    }
  }
  return new Uint8Array(view.buffer);
}
