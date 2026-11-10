/**
 * Error taxonomy for the AI provider layer.
 *
 * Every failure crossing the provider boundary becomes an `AiError` with a
 * stable machine-readable `code`. Routes map those codes to HTTP statuses, so
 * error handling is defined in exactly one place instead of being re-guessed
 * per provider.
 *
 * Two independent flags matter:
 *   retryable — worth retrying against the SAME provider (transient).
 *   failover  — worth trying a DIFFERENT provider.
 *
 * They are deliberately separate. A bad API key is not retryable but should
 * absolutely fail over. A safety block is neither: silently re-asking another
 * model to produce blocked content would be a policy bypass, so `failover`
 * stays false for it.
 */

export const AiErrorCode = Object.freeze({
  NOT_CONFIGURED: "ai_not_configured",
  BAD_REQUEST: "ai_bad_request",
  AUTH: "ai_auth_failed",
  RATE_LIMITED: "ai_rate_limited",
  TIMEOUT: "ai_timeout",
  NETWORK: "ai_network_error",
  UPSTREAM: "ai_upstream_error",
  BLOCKED: "ai_blocked",
  EMPTY_RESPONSE: "ai_empty_response",
  TRUNCATED: "ai_truncated",
  UNSUPPORTED: "ai_unsupported",
  INVALID_OUTPUT: "ai_invalid_output",
  ALL_FAILED: "ai_all_providers_failed",
  ABORTED: "ai_aborted",
});

/** Default behaviour per code. Callers may override via AiError options. */
const DEFAULTS = {
  [AiErrorCode.NOT_CONFIGURED]: { httpStatus: 503, retryable: false, failover: true },
  [AiErrorCode.BAD_REQUEST]: { httpStatus: 400, retryable: false, failover: false },
  [AiErrorCode.AUTH]: { httpStatus: 502, retryable: false, failover: true },
  [AiErrorCode.RATE_LIMITED]: { httpStatus: 429, retryable: true, failover: true },
  [AiErrorCode.TIMEOUT]: { httpStatus: 504, retryable: true, failover: true },
  [AiErrorCode.NETWORK]: { httpStatus: 502, retryable: true, failover: true },
  [AiErrorCode.UPSTREAM]: { httpStatus: 502, retryable: true, failover: true },
  [AiErrorCode.BLOCKED]: { httpStatus: 422, retryable: false, failover: false },
  [AiErrorCode.EMPTY_RESPONSE]: { httpStatus: 502, retryable: true, failover: true },
  // Output was cut off before any answer was produced — usually thinking
  // tokens consuming the whole maxOutputTokens budget. Retrying the same
  // provider unchanged would repeat it, but another provider may well succeed.
  [AiErrorCode.TRUNCATED]: { httpStatus: 502, retryable: false, failover: true },
  // 501, not 400: the request is well-formed, the deployment just lacks the
  // capability (e.g. image input while only a text-only provider is configured).
  [AiErrorCode.UNSUPPORTED]: { httpStatus: 501, retryable: false, failover: true },
  [AiErrorCode.INVALID_OUTPUT]: { httpStatus: 502, retryable: false, failover: true },
  [AiErrorCode.ALL_FAILED]: { httpStatus: 503, retryable: false, failover: false },
  [AiErrorCode.ABORTED]: { httpStatus: 499, retryable: false, failover: false },
};

export class AiError extends Error {
  /**
   * @param {string} code one of AiErrorCode
   * @param {string} message client-safe message (no secrets, no stack traces)
   * @param {object} [options]
   */
  constructor(code, message, options = {}) {
    super(message);
    this.name = "AiError";
    this.code = code;
    const defaults = DEFAULTS[code] || DEFAULTS[AiErrorCode.UPSTREAM];
    this.httpStatus = options.httpStatus ?? defaults.httpStatus;
    this.retryable = options.retryable ?? defaults.retryable;
    this.failover = options.failover ?? defaults.failover;
    this.provider = options.provider;
    this.model = options.model;
    this.upstreamStatus = options.upstreamStatus;
    this.retryAfterMs = options.retryAfterMs;
    this.attempts = options.attempts;
    if (options.cause) this.cause = options.cause;
  }

  /** Serializable, secret-free projection for API responses and logs. */
  toJSON() {
    const out = {
      code: this.code,
      message: this.message,
      retryable: Boolean(this.retryable),
    };
    if (this.provider) out.provider = this.provider;
    if (this.model) out.model = this.model;
    if (this.upstreamStatus) out.upstream_status = this.upstreamStatus;
    if (this.retryAfterMs) out.retry_after_ms = this.retryAfterMs;
    if (Array.isArray(this.attempts)) out.attempts = this.attempts;
    return out;
  }
}

export function isAiError(value) {
  return value instanceof AiError;
}

/** Wraps anything thrown into an AiError so callers have one shape to handle. */
export function toAiError(error, fallbackMessage = "AI provider request failed") {
  if (isAiError(error)) return error;
  const aborted = error?.name === "AbortError";
  return new AiError(
    aborted ? AiErrorCode.ABORTED : AiErrorCode.UPSTREAM,
    aborted ? "Request was aborted" : fallbackMessage,
    { cause: error }
  );
}

/**
 * Removes secret material from text before it can reach a log line or a
 * response body. Upstream providers sometimes echo the offending key back in
 * an error message, so this runs on every upstream error string.
 */
export function redactSecrets(text, secrets = []) {
  if (typeof text !== "string") return text;
  let out = text;
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= 8) {
      out = out.split(secret).join("[redacted]");
    }
  }
  // Catch-all for key-shaped tokens that were not explicitly registered.
  out = out.replace(/\b(AIza|gsk_|sk-)[A-Za-z0-9_\-]{8,}/g, "[redacted]");
  return out;
}
