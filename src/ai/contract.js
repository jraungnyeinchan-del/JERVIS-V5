import { AiError, AiErrorCode } from "./errors.js";

/**
 * Provider-independent AI contract.
 *
 * DESIGN NOTES
 *
 * 1. Normalized messages. Callers never see Gemini's `contents/parts` or Groq's
 *    `messages/content`. Both providers are adapted into one shape:
 *
 *      { role: "user" | "assistant", content: string | Part[] }
 *      Part = { type: "text", text } | { type: "image", mimeType, data(base64) }
 *
 * 2. Capabilities are declared, not assumed. Groq's production model list has
 *    no vision model, so Groq declares `vision: false`. The router therefore
 *    does not silently retry a vision request on a provider that cannot honour
 *    it — that would turn a clear error into a misleading one.
 *
 * 3. Every method resolves to a result envelope that includes `provider` and
 *    `model` actually used. When failover happens, the caller can see it. This
 *    is required for honest reporting: "answered by groq after gemini 429" is
 *    observable, not hidden.
 */

export const ROLES = Object.freeze(["user", "assistant"]);

export const CAPABILITY = Object.freeze({
  GENERATE: "generate",
  STREAM: "stream",
  VISION: "vision",
  CLASSIFY: "classify",
  SUMMARIZE: "summarize",
});

/** Limits enforced by the shared input validator. */
export const LIMITS = Object.freeze({
  MAX_MESSAGES: 100,
  MAX_MESSAGE_CHARS: 200_000,
  MAX_TOTAL_CHARS: 400_000,
  MAX_IMAGES: 8,
  MAX_IMAGE_BYTES: 4 * 1024 * 1024,
  MAX_SYSTEM_CHARS: 50_000,
});

const SUPPORTED_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/heic",
  "image/heif",
]);

/**
 * Validates and normalizes a generation request.
 * Throws AiError(BAD_REQUEST) — a caller bug must never reach a paid API.
 */
export function normalizeRequest(input = {}) {
  if (typeof input !== "object" || input === null) {
    throw new AiError(AiErrorCode.BAD_REQUEST, "Request body must be an object");
  }

  const rawMessages = input.messages;
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    throw new AiError(AiErrorCode.BAD_REQUEST, "messages must be a non-empty array");
  }
  if (rawMessages.length > LIMITS.MAX_MESSAGES) {
    throw new AiError(
      AiErrorCode.BAD_REQUEST,
      `Too many messages (max ${LIMITS.MAX_MESSAGES})`
    );
  }

  let totalChars = 0;
  let imageCount = 0;
  const messages = rawMessages.map((message, index) => {
    if (!message || typeof message !== "object") {
      throw new AiError(AiErrorCode.BAD_REQUEST, `messages[${index}] must be an object`);
    }
    if (!ROLES.includes(message.role)) {
      throw new AiError(
        AiErrorCode.BAD_REQUEST,
        `messages[${index}].role must be one of: ${ROLES.join(", ")}`
      );
    }

    if (typeof message.content === "string") {
      if (message.content.length === 0) {
        throw new AiError(AiErrorCode.BAD_REQUEST, `messages[${index}].content is empty`);
      }
      if (message.content.length > LIMITS.MAX_MESSAGE_CHARS) {
        throw new AiError(
          AiErrorCode.BAD_REQUEST,
          `messages[${index}].content exceeds ${LIMITS.MAX_MESSAGE_CHARS} characters`
        );
      }
      totalChars += message.content.length;
      return { role: message.role, content: message.content };
    }

    if (!Array.isArray(message.content) || message.content.length === 0) {
      throw new AiError(
        AiErrorCode.BAD_REQUEST,
        `messages[${index}].content must be a string or a non-empty part array`
      );
    }

    const parts = message.content.map((part, partIndex) => {
      const where = `messages[${index}].content[${partIndex}]`;
      if (!part || typeof part !== "object") {
        throw new AiError(AiErrorCode.BAD_REQUEST, `${where} must be an object`);
      }
      if (part.type === "text") {
        if (typeof part.text !== "string" || part.text.length === 0) {
          throw new AiError(AiErrorCode.BAD_REQUEST, `${where}.text must be a non-empty string`);
        }
        totalChars += part.text.length;
        return { type: "text", text: part.text };
      }
      if (part.type === "image") {
        imageCount += 1;
        if (!SUPPORTED_IMAGE_MIME.has(part.mimeType)) {
          throw new AiError(
            AiErrorCode.BAD_REQUEST,
            `${where}.mimeType must be one of: ${[...SUPPORTED_IMAGE_MIME].join(", ")}`
          );
        }
        if (typeof part.data !== "string" || part.data.length === 0) {
          throw new AiError(AiErrorCode.BAD_REQUEST, `${where}.data must be base64 text`);
        }
        const approxBytes = Math.floor((part.data.length * 3) / 4);
        if (approxBytes > LIMITS.MAX_IMAGE_BYTES) {
          throw new AiError(
            AiErrorCode.BAD_REQUEST,
            `${where} exceeds ${LIMITS.MAX_IMAGE_BYTES} bytes`
          );
        }
        return { type: "image", mimeType: part.mimeType, data: part.data };
      }
      throw new AiError(AiErrorCode.BAD_REQUEST, `${where}.type must be "text" or "image"`);
    });

    return { role: message.role, content: parts };
  });

  if (imageCount > LIMITS.MAX_IMAGES) {
    throw new AiError(AiErrorCode.BAD_REQUEST, `Too many images (max ${LIMITS.MAX_IMAGES})`);
  }
  if (totalChars > LIMITS.MAX_TOTAL_CHARS) {
    throw new AiError(
      AiErrorCode.BAD_REQUEST,
      `Conversation exceeds ${LIMITS.MAX_TOTAL_CHARS} characters`
    );
  }

  let system = input.system;
  if (system !== undefined && system !== null) {
    if (typeof system !== "string") {
      throw new AiError(AiErrorCode.BAD_REQUEST, "system must be a string");
    }
    if (system.length > LIMITS.MAX_SYSTEM_CHARS) {
      throw new AiError(
        AiErrorCode.BAD_REQUEST,
        `system exceeds ${LIMITS.MAX_SYSTEM_CHARS} characters`
      );
    }
  }

  // 4096, not 2048: Gemini 3.x Flash models are THINKING models. Thinking
  // tokens are billed against maxOutputTokens, so a small budget can be eaten
  // entirely by reasoning and return an empty answer. See TRUNCATED handling.
  const tmp = clampNumber(input.temperature, 0, 2, 0.7);
  const maxTokens = clampInteger(input.maxTokens, 1, 32_768, 4_096);
  const topP = clampNumber(input.topP, 0, 1, undefined);

  /**
   * Which knobs were actually chosen by the caller.
   *
   * This matters: operation helpers (classify/summarize) want their own
   * defaults — deterministic temperature for classification, low temperature
   * for summarization. Without this flag they cannot distinguish "caller asked
   * for 0.7" from "nobody asked, so we filled in 0.7", and the operation-
   * specific default would silently never apply.
   */
  const explicit = {
    temperature: input.temperature !== undefined && input.temperature !== null,
    maxTokens: input.maxTokens !== undefined && input.maxTokens !== null,
    topP: input.topP !== undefined && input.topP !== null,
  };

  return {
    messages,
    system: system || undefined,
    temperature: tmp,
    maxTokens,
    topP,
    explicit,
    thinkingLevel: normalizeThinkingLevel(input.thinkingLevel),
    json: input.json === true,
    // Models that can think before answering (Gemma 4) do so only when asked.
    thinking: input.thinking === true,
    // A whole file rather than a reply: lifts the provider's usual cap on output.
    long: input.long === true,
  };
}

function clampNumber(value, min, max, fallback) {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInteger(value, min, max, fallback) {
  const n = clampNumber(value, min, max, fallback);
  return n === undefined ? fallback : Math.round(n);
}

/**
 * Thinking depth for Gemini (`generationConfig.thinkingConfig.thinkingLevel`).
 *
 * WHY A PER-MODEL TABLE IS REQUIRED
 * `minimal` is NOT a universal value. Google's page for gemini-3.8-flash states
 * plainly: "Thinking — Supported. Note: `minimal` is not supported and returns
 * an error." Its supported set is low/medium/high only. Meanwhile
 * gemini-3.6-flash and gemini-3.5-flash-lite do accept `minimal`.
 *
 * So a hardcoded level is a latent 400 waiting for a model change. This table
 * resolves the request against what the configured model actually accepts, and
 * downgrades to the nearest supported level instead of sending a fatal value.
 *
 * `low` is our default because thinking tokens are billed as output and share
 * maxOutputTokens; defaulting to medium/high would silently raise cost and
 * latency on every trivial turn.
 */
const THINKING_LEVELS = Object.freeze(["minimal", "low", "medium", "high"]);

/** Ordered cheapest → most expensive. Used to pick the nearest supported level. */
const LEVEL_ORDER = Object.freeze(["minimal", "low", "medium", "high"]);

/**
 * Supported thinking levels per model family.
 * Verified against each model's page + the Gemini thinking guide (Oct 2026).
 * `null` means: do not send thinkingConfig at all — for models whose support is
 * unknown, omitting the field is safe (model default) whereas guessing is not.
 */
const MODEL_THINKING_LEVELS = Object.freeze({
  "gemini-4-argon": ["low", "medium", "high"],
  "gemini-3.8-flash": ["low", "medium", "high"],
  "gemini-3.6-flash": ["minimal", "low", "medium", "high"],
  "gemini-3.5-flash-lite": ["minimal", "low", "medium", "high"],
  "gemini-3.1-flash-lite": ["minimal", "low", "medium", "high"],
  "gemini-3.1-pro-preview": ["low", "medium", "high"],
  "gemini-3-flash-preview": ["minimal", "low", "medium", "high"],
  "gemini-2.5-pro": ["low", "medium", "high"],
  "gemini-2.5-flash": ["low", "medium", "high"],
});

/**
 * @param {string} model e.g. "gemini-3.8-flash"
 * @returns {string[]|null} supported levels, or null when unknown
 */
export function getSupportedThinkingLevels(model) {
  if (!model || typeof model !== "string") return null;
  const normalised = model.trim().toLowerCase();

  // Longest prefix wins so "gemini-3.5-flash-lite" never matches "gemini-3-flash".
  let best = null;
  for (const key of Object.keys(MODEL_THINKING_LEVELS)) {
    if (normalised === key || normalised.startsWith(`${key}-`)) {
      if (!best || key.length > best.length) best = key;
    }
  }
  return best ? [...MODEL_THINKING_LEVELS[best]] : null;
}

/**
 * Validates a caller-supplied level against the general enum.
 * Model-specific compatibility is handled later by resolveThinkingLevel().
 */
export function normalizeThinkingLevel(value) {
  if (value === undefined || value === null || value === "") return "low";
  const level = String(value).trim().toLowerCase();
  if (!THINKING_LEVELS.includes(level)) {
    throw new AiError(
      AiErrorCode.BAD_REQUEST,
      `thinkingLevel must be one of: ${THINKING_LEVELS.join(", ")}`
    );
  }
  return level;
}

/**
 * Resolves the requested level to something the given model actually accepts.
 *
 * @param {string} requested normalised level
 * @param {string} model
 * @returns {{level: string|null, adjusted: boolean, supported: string[]|null}}
 *   level === null means "omit thinkingConfig entirely".
 */
export function resolveThinkingLevel(requested, model) {
  const supported = getSupportedThinkingLevels(model);

  // Unknown model: sending a field that may not exist would error the request.
  if (!supported) return { level: null, adjusted: false, supported: null };

  if (supported.includes(requested)) {
    return { level: requested, adjusted: false, supported };
  }

  // Pick the closest supported level, preferring cheaper over more expensive so
  // an unsupported request can never silently increase the bill.
  const requestedRank = LEVEL_ORDER.indexOf(requested);
  let chosen = supported[0];
  let bestDistance = Infinity;
  for (const candidate of supported) {
    const distance = Math.abs(LEVEL_ORDER.indexOf(candidate) - requestedRank);
    const cheaperFirst = LEVEL_ORDER.indexOf(candidate) < requestedRank ? 0 : 1;
    if (
      distance < bestDistance ||
      (distance === bestDistance && cheaperFirst === 0)
    ) {
      chosen = candidate;
      bestDistance = distance;
    }
  }

  return { level: chosen, adjusted: true, supported };
}

export function hasImages(messages) {
  return messages.some(
    (m) => Array.isArray(m.content) && m.content.some((p) => p.type === "image")
  );
}

/**
 * Flattens a message to plain text. Used by providers without vision and by
 * the classify/summarize helpers.
 */
export function messageToText(message) {
  if (typeof message.content === "string") return message.content;
  return message.content
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("\n");
}

/** Converts the internal message list to OpenAI/Groq chat format. */
export function toOpenAIMessages(messages, system) {
  const out = [];
  if (system) out.push({ role: "system", content: system });
  for (const message of messages) {
    out.push({
      role: message.role === "assistant" ? "assistant" : "user",
      content: messageToText(message),
    });
  }
  return out;
}

