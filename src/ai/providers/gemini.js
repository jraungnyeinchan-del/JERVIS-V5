import { AiError, AiErrorCode } from "../errors.js";
import { requestJson, readSseJson } from "../http.js";
import { hasImages, resolveThinkingLevel, getSupportedThinkingLevels } from "../contract.js";

/**
 * Google Gemini adapter (primary provider).
 *
 * Wire format: POST /v1beta/models/{model}:generateContent
 *              POST /v1beta/models/{model}:streamGenerateContent?alt=sse
 *
 * The API key travels in the `x-goog-api-key` header, NOT in the query string.
 * This matters: query strings end up in access logs, traces and error messages,
 * whereas headers do not. It is the cheapest meaningful secret-hygiene win.
 */

export const GEMINI_DEFAULT_MODEL = "gemini-3.8-flash";
export const GEMINI_DEFAULT_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta";

/**
 * Maps our normalized messages onto Gemini's `contents`.
 * Gemini uses role "model" for assistant turns and has no separate system role —
 * system instructions go in `systemInstruction`.
 */
export function toGeminiContents(messages) {
  return messages.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts:
      typeof message.content === "string"
        ? [{ text: message.content }]
        : message.content.map((part) =>
            part.type === "image"
              ? { inlineData: { mimeType: part.mimeType, data: part.data } }
              : { text: part.text }
          ),
  }));
}

/** Merges consecutive same-role turns, which Gemini requires. */
export function coalesceTurns(contents) {
  const out = [];
  for (const content of contents) {
    const last = out[out.length - 1];
    if (last && last.role === content.role) {
      last.parts = last.parts.concat(content.parts);
    } else {
      out.push({ role: content.role, parts: [...content.parts] });
    }
  }
  return out;
}

export function buildGeminiBody(request, model = GEMINI_DEFAULT_MODEL) {
  const body = {
    contents: coalesceTurns(toGeminiContents(request.messages)),
    generationConfig: {
      temperature: request.temperature,
      maxOutputTokens: request.maxTokens,
    },
  };
  if (request.topP !== undefined) body.generationConfig.topP = request.topP;
  if (request.json) body.generationConfig.responseMimeType = "application/json";
  if (request.system) body.systemInstruction = { parts: [{ text: request.system }] };

  /**
   * Gemini 3.x Flash are thinking models with thinking ON by default. We pin an
   * explicit level for cost/latency predictability, because thinking tokens are
   * billed out of maxOutputTokens.
   *
   * The level is resolved against the CONFIGURED MODEL, not sent blindly:
   * gemini-3.8-flash supports only low/medium/high and returns an error for
   * `minimal`. For a model whose supported levels are unknown we omit the field
   * entirely and let the API default apply — guessing there would risk a 400 on
   * every request.
   *
   * includeThoughts stays false: raw chain-of-thought is never requested.
   */
  const thinking = resolveThinkingLevel(request.thinkingLevel || "low", model);
  if (thinking.level) {
    body.generationConfig.thinkingConfig = {
      thinkingLevel: thinking.level.toUpperCase(),
      includeThoughts: false,
    };
  }
  return body;
}

/**
 * Extracts text, finish reason and usage from a Gemini candidate.
 * Returns empty text (not an error) when the model was blocked — the caller
 * decides, because a block during `classify` is recoverable but a block during
 * a user-facing answer is not the same thing.
 */
export function parseGeminiResponse(data) {
  const candidate = data?.candidates?.[0];
  const parts = candidate?.content?.parts || [];

  /**
   * A part marked `thought: true` is the model's raw reasoning, NOT the answer.
   *
   * These must be filtered out. Thinking models (all gemini-3.x Flash) can
   * return thought text in the same `parts` array as the answer, so naive
   * concatenation leaks internal reasoning into the user-facing reply — and,
   * when the budget runs out mid-thought, produces a reply that is nothing but
   * reasoning. Losing a thought part is harmless; leaking one is not.
   */
  const answerParts = parts.filter((part) => part && part.thought !== true);
  const thoughtParts = parts.filter((part) => part && part.thought === true);

  const text = answerParts
    .filter((part) => typeof part.text === "string")
    .map((part) => part.text)
    .join("");

  const thoughtText = thoughtParts
    .filter((part) => typeof part.text === "string")
    .map((part) => part.text)
    .join("");

  const blockedReason =
    data?.promptFeedback?.blockReason || candidate?.blockReason || undefined;
  const finishReason = candidate?.finishReason;

  const usage = data?.usageMetadata || {};
  return {
    text,
    thoughtText,
    finishReason: finishReason || (blockedReason ? "BLOCKED" : undefined),
    blockedReason,
    usage: {
      inputTokens: usage.promptTokenCount ?? null,
      // Thinking tokens are billed as output. Reporting only
      // candidatesTokenCount understates the real cost of a thinking model.
      outputTokens:
        (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) || null,
      candidateTokens: usage.candidatesTokenCount ?? null,
      thoughtTokens: usage.thoughtsTokenCount ?? null,
      totalTokens: usage.totalTokenCount ?? null,
    },
  };
}

export function createGeminiProvider(options = {}) {
  const {
    apiKey,
    model = GEMINI_DEFAULT_MODEL,
    endpoint = GEMINI_DEFAULT_ENDPOINT,
    timeoutMs = 30_000,
    retries = 1,
    fetchImpl,
    sleep,
    now,
  } = options;

  const capabilities = {
    provider: "gemini",
    model,
    generate: true,
    stream: true,
    vision: true,
    classify: true,
    summarize: true,
    // Exposed so /api/ai/providers tells the truth about what this model accepts.
    thinking_levels: getSupportedThinkingLevels(model),
  };

  function url(action, extra = "") {
    return `${endpoint}/models/${encodeURIComponent(model)}:${action}${extra}`;
  }

  function headers() {
    return {
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
    };
  }

  function assertConfigured() {
    if (!apiKey) {
      throw new AiError(AiErrorCode.NOT_CONFIGURED, "Gemini is not configured (missing API key)", {
        provider: "gemini",
        model,
      });
    }
  }

  async function generate(request, ctx = {}) {
    assertConfigured();

    const { data, durationMs, attempts } = await requestJson(url("generateContent"), {
      method: "POST",
      headers: headers(),
      body: buildGeminiBody(request, model),
      timeoutMs,
      retries,
      provider: "gemini",
      model,
      secrets: [apiKey],
      fetchImpl,
      sleep,
      now,
      signal: ctx.signal,
    });

    const parsed = parseGeminiResponse(data);

    if (!parsed.text) {
      if (parsed.blockedReason) {
        throw new AiError(
          AiErrorCode.BLOCKED,
          `Gemini declined the request (${parsed.blockedReason})`,
          { provider: "gemini", model }
        );
      }

      /**
       * MAX_TOKENS with nothing but thought output means the reasoning budget
       * consumed the whole allowance before the answer started. This is a
       * distinct, actionable failure — reporting it as "empty response" sends
       * the user looking for a bug that is actually a budget setting.
       */
      if (parsed.finishReason === "MAX_TOKENS") {
        throw new AiError(
          AiErrorCode.TRUNCATED,
          `Gemini ran out of output budget before answering (${parsed.usage.thoughtTokens ?? 0} thinking tokens used). Raise maxTokens or lower thinkingLevel.`,
          { provider: "gemini", model, httpStatus: 502 }
        );
      }

      throw new AiError(AiErrorCode.EMPTY_RESPONSE, "Gemini returned an empty response", {
        provider: "gemini",
        model,
      });
    }

    return {
      text: parsed.text,
      provider: "gemini",
      model,
      finishReason: parsed.finishReason,
      // Answer truncated by the budget but still non-empty; surfaced so callers
      // can warn instead of silently shipping half an answer.
      truncated: parsed.finishReason === "MAX_TOKENS",
      usage: parsed.usage,
      latencyMs: durationMs,
      attempts,
    };
  }

  async function* stream(request, ctx = {}) {
    assertConfigured();

    const doFetch = fetchImpl || globalThis.fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(timeoutMs, 60_000));
    const onExternalAbort = () => controller.abort();
    ctx.signal?.addEventListener?.("abort", onExternalAbort);

    try {
      const response = await doFetch(url("streamGenerateContent", "?alt=sse"), {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(buildGeminiBody(request, model)),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new AiError(
          response.status === 429 ? AiErrorCode.RATE_LIMITED : AiErrorCode.UPSTREAM,
          `Gemini stream rejected the request (${response.status})`,
          { provider: "gemini", model, upstreamStatus: response.status }
        );
      }

      for await (const event of readSseJson(response, {
        provider: "gemini",
        model,
        signal: controller.signal,
      })) {
        const parsed = parseGeminiResponse(event);
        if (parsed.text) {
          yield {
            delta: parsed.text,
            provider: "gemini",
            model,
            usage: parsed.usage,
          };
        }
      }
    } catch (error) {
      if (error instanceof AiError) throw error;
      const aborted = controller.signal.aborted && !ctx.signal?.aborted;
      throw new AiError(
        aborted ? AiErrorCode.TIMEOUT : AiErrorCode.NETWORK,
        aborted ? "Gemini stream timed out" : "Gemini stream failed",
        { provider: "gemini", model, cause: error }
      );
    } finally {
      clearTimeout(timer);
      ctx.signal?.removeEventListener?.("abort", onExternalAbort);
    }
  }

  async function vision(request, ctx = {}) {
    if (!hasImages(request.messages)) {
      throw new AiError(
        AiErrorCode.BAD_REQUEST,
        "vision requires at least one image part",
        { provider: "gemini", model }
      );
    }
    // Multimodal input uses the exact same endpoint; only the parts differ.
    return generate(request, ctx);
  }

  async function classify(request, ctx = {}) {
    return generate(
      {
        ...request,
        json: true,
        // Deterministic by default: classification should not vary run to run.
        temperature: request.explicit?.temperature ? request.temperature : 0,
        // 1024, not 256: thinking tokens come out of this same budget, and a
        // 256-token cap on a thinking model yields an empty classification.
        maxTokens: request.explicit?.maxTokens ? Math.min(request.maxTokens, 1024) : 1024,
        // Cheapest supported level. NOTE: do NOT hardcode "minimal" here —
        // gemini-3.8-flash rejects it with an error. Resolution in
        // buildGeminiBody() downgrades it per model, so "low" is the safe ask.
        thinkingLevel: "low",
      },
      ctx
    );
  }

  async function summarize(request, ctx = {}) {
    return generate(
      {
        ...request,
        system:
          request.system ||
          "Summarize the user's content faithfully. Preserve key facts, names, numbers and decisions. Do not invent details.",
        temperature: request.explicit?.temperature ? request.temperature : 0.2,
      },
      ctx
    );
  }

  async function health(ctx = {}) {
    if (!apiKey) {
      return { provider: "gemini", ok: false, reason: "not_configured" };
    }
    const startedAt = Date.now();
    try {
      await requestJson(`${endpoint}/models?pageSize=1`, {
        method: "GET",
        headers: headers(),
        timeoutMs: Math.min(timeoutMs, 5_000),
        retries: 0,
        provider: "gemini",
        model,
        secrets: [apiKey],
        fetchImpl,
        sleep,
        now,
        signal: ctx.signal,
      });
      return { provider: "gemini", ok: true, latencyMs: Date.now() - startedAt };
    } catch (error) {
      return {
        provider: "gemini",
        ok: false,
        latencyMs: Date.now() - startedAt,
        reason: error?.code || "unknown",
      };
    }
  }

  return {
    name: "gemini",
    model,
    capabilities,
    configured: Boolean(apiKey),
    generate,
    stream,
    vision,
    classify,
    summarize,
    health,
  };
}
