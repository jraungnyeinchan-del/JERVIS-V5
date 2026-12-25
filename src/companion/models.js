/**
 * WHICH AI THE COMPANION AND THE LAB USE.
 *
 * Gemma 4 26B (2026-12): the larger model of the same family scores 68.9 for Burmese on
 * SEA-HELM (leaderboard.sea-lion.ai/detailed/MY, read 2026-12-22), near the top; this size is
 * not in the published table. It costs 9,091 neurons per million tokens in and 27,273
 * out, against 31,876 and 50,488 for SEA-LION v4, so the free day is several times longer.
 *
 * Looked at and not used: gpt-oss-120b (45.8 for Burmese), and DeepSeek V4.1 Flash, whose
 * earlier build others report being refused on a free account.
 *
 * SEA-LION v4 stays as the second choice: it is known to answer on this account.
 */
export const COMPANION_DEFAULT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
export const COMPANION_BACKUP_MODEL = "@cf/aisingapore/gemma-sea-lion-v4-27b-it";

/** Environments to try in order; the last is the deployment's normal chain. */
export function talkChain(env) {
  const first = env.COMPANION_MODEL || COMPANION_DEFAULT_MODEL;
  return [...new Set([first, COMPANION_BACKUP_MODEL])].map((model) => ({ ...env, WORKERS_AI_MODEL: model })).concat(env);
}
export const codeChain = (env) => [talkChain(env)[0], env];

/**
 * Learning spends free pools first, Workers AI neurons only as the fallback.
 *
 * The first env drops the AI binding, so the Workers AI provider reports
 * itself unconfigured and the router answers from the keyed free pools
 * (OpenRouter, Groq — see src/ai/pool.js). Only KEYED pools count here: the
 * anonymous LLM7 tier stays a last resort in the normal chain. Its model is
 * weak in Burmese, and a lesson that came back in poor Burmese would not be a
 * failure the chain can see — it would just be a worse lesson. With no key
 * configured this is exactly codeChain, so nothing changes until the owner
 * adds a free key in the dashboard.
 */
export function learnChain(env) {
  if (!env.OPENROUTER_API_KEY && !env.GROQ_API_KEY) return codeChain(env);
  return [{ ...env, AI: undefined }, ...codeChain(env)];
}

/**
 * The on-device Burmese voice file (Meta MMS-TTS, facebook/mms-tts-mya, q8 ONNX,
 * CC BY-NC 4.0 — personal use, not commercial). One pinned revision; the page
 * verifies its SHA-256 before using it. Served same-origin by /api/companion/voice-model.
 */
export const VOICE_MODEL_URL =
  "https://huggingface.co/bernettorlando/mms-tts-mya-ONNX-q8/resolve/faf695e785b9604c265b1ff8f594f27412ac142e/onnx/model_quantized.onnx";
