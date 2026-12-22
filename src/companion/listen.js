/**
 * EARS, SERVER SIDE — speech to text through the same `AI` binding the brain uses.
 *
 * Only used when the browser has no speech recognition of its own (Firefox) or
 * refuses Burmese. The audio goes to the owner's own Cloudflare account, is
 * transcribed, and is not stored anywhere.
 */

export const LISTEN_MODEL = "@cf/openai/whisper-large-v3-turbo";
export const MAX_AUDIO_BYTES = 1_000_000; // ~30 s of 16 kHz mono WAV
const LANGUAGES = new Set(["my", "en"]);

function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/**
 * Whisper invents text for noise, and on Burmese it likes to loop. A looped or
 * letterless transcript is thrown away: answering words nobody said is worse
 * than asking again.
 */
export function cleanTranscript(raw) {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!/[\p{L}]{2,}/u.test(text)) return "";
  if (/(.{2,40}?)\1{4,}/u.test(text.replace(/\s/g, ""))) return "";
  return text.slice(0, 1_000);
}

/** @returns {Promise<string>} "" when nothing intelligible was said */
export async function transcribe(binding, bytes, { language = "my", timeoutMs = 20_000 } = {}) {
  const input = {
    audio: toBase64(bytes),
    task: "transcribe",
    vad_filter: true,
    condition_on_previous_text: false,
  };
  // "auto" sends no language and lets the model decide.
  if (LANGUAGES.has(language)) input.language = language;

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("listen timeout")), timeoutMs);
  });
  try {
    const result = await Promise.race([binding.run(LISTEN_MODEL, input), timeout]);
    return cleanTranscript(result?.text);
  } finally {
    clearTimeout(timer);
  }
}
