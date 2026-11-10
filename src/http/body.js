import { AiError, AiErrorCode } from "../ai/errors.js";

/**
 * Request body reading and size limiting.
 *
 * Rejects oversized bodies BEFORE parsing. Reading an unbounded body into a
 * Worker is the cheapest way to exhaust the isolate's memory, so the limit is
 * enforced in two places: the declared content-length and the actual bytes.
 */

export const DEFAULT_MAX_BODY_BYTES = 1_000_000; // 1 MB

export async function readJsonBody(request, options = {}) {
  const { maxBytes = DEFAULT_MAX_BODY_BYTES } = options;

  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new AiError(
      AiErrorCode.BAD_REQUEST,
      `Request body too large (max ${maxBytes} bytes)`,
      { httpStatus: 413 }
    );
  }

  if (!request.body) {
    throw new AiError(AiErrorCode.BAD_REQUEST, "Request body is required");
  }

  const text = await request.text();
  if (text.length > maxBytes) {
    throw new AiError(
      AiErrorCode.BAD_REQUEST,
      `Request body too large (max ${maxBytes} bytes)`,
      { httpStatus: 413 }
    );
  }
  if (text.trim().length === 0) {
    throw new AiError(AiErrorCode.BAD_REQUEST, "Request body is empty");
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AiError(AiErrorCode.BAD_REQUEST, "Request body must be valid JSON");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new AiError(AiErrorCode.BAD_REQUEST, "Request body must be a JSON object");
  }
  return parsed;
}
