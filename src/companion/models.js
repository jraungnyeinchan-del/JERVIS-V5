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
