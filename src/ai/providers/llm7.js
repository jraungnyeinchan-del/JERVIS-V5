import { AiError, AiErrorCode } from "../errors.js";
import { requestJson, readSseJson } from "../http.js";
import { toOpenAIMessages } from "../contract.js";

/**
 * LLM7.io adapter — the zero-signup provider.
 *
 * WHY THIS EXISTS
 * Every other provider in this chain asks the owner for something first:
 * Gemini wants an account that cannot be created in some countries, Groq wants
 * a signup, Workers AI wants the Cloudflare account to have the AI product
 * enabled. LLM7.io is an OpenAI-compatible gateway that answers ANONYMOUSLY:
 * no account, no key, no card, no phone. A request with a placeholder bearer
 * comes back with a real answer.
 *
 * That makes it the one provider a person can verify from a phone in under a
 * minute, and the only one that can answer when Workers AI is unavailable for
 * account reasons the owner cannot fix.
 *
 * WHY IT IS OPT-IN AND NOT DEFAULT
 * It is an independent aggregator: no SLA, no uptime promise, and its model
 * roster changes. Sending someone's conversation to a free third-party gateway
 * by default is a privacy decision the owner should make, not one this code
 * should make for them. So it is only added to the chain when
 * `LLM7_ENABLED=true` is set. The value of the default is that nothing silently
 * leaves the Cloudflare account.
 *
 * NO VISION, DECLARED HONESTLY
 * The anonymous routes are text models. `vision: false` is what makes the
 * router refuse an image rather than send base64 at a text endpoint that would
 * 400, or drop the image and answer from the caption. Same rule as every other
 * text provider here.
 *
 * AUTH SHAPE
 * The gateway wants an Authorization header but does not require a real token
 * on the anonymous tier. A literal placeholder is sent rather than an empty
 * string, because an empty bearer is rejected by some OpenAI-compatible
 * proxies. An optional `LLM7_API_TOKEN` (free, email only) raises the rate
 * limit; when present it is used and registered as a secret to redact.
 */

export const LLM7_DEFAULT_MODEL = "gpt-oss:20b";
export const LLM7_DEFAULT_ENDPOINT = "https://api.llm7.io/v1";

/** Sent when no token is configured. Not a credential; never redacted. */
export const LLM7_ANONYMOUS_TOKEN = "anonymous";

export function buildLlm7Body(request) {
  // Reuse the Groq body shape: both are OpenAI-compatible, so a second body
  // builder would be a second place to get `max_tokens` wrong.
  const messages = toOpenAIMessages(request.messages, request.system);
  const body = {
    model: request.model,
    messages,
    temperature: request.temperature,
    max_tokens: request.maxTokens,
    stream: request.stream === true,
  };
  if (request.topP !== undefined) body.top_p = request.topP;
  return body;
}

export function createLlm7Provider(options = {}) {
  const {
    apiToken,
    enabled = false,
    model = LLM7_DEFAULT_MODEL,
    endpoint = LLM7_DEFAULT_ENDPOINT,
    timeoutMs = 30_000,
    retries = 1,
    fetchImpl,
    sleep,
    now,
  } = options;

  const capabilities = {
    provider: "llm7",
    model,
    generate: true,
    stream: true,
    // Text-only free routes. See file header — this flag protects images from
    // being answered from their caption.
    vision: false,
    classify: true,
    summarize: true,
  };

  /**
   * Configured means "the owner turned it on". A missing token is NOT
   * disqualifying — that is the anon tier — so `configured` cannot be derived
   * from the token the way it is for Gemini and Groq. Deriving it from the
   * endpoint instead would report `true` even when the feature is off, and the
   * router would route to a provider the owner never enabled.
   */
  const isConfigured = enabled === true;

  function headers() {
    return {
      "content-type": "application/json",
      authorization: `Bearer ${apiToken || LLM7_ANONYMOUS_TOKEN}`,
    };
  }

  function assertConfigured() {
    if (!isConfigured) {
      throw new AiError(
        AiErrorCode.NOT_CONFIGURED,
        "LLM7 is not enabled (set LLM7_ENABLED=true to opt in)",
        { provider: "llm7", model }
      );
    }
  }

  async function generate(request, ctx = {}) {
    assertConfigured();

    const { data, durationMs, attempts } = await requestJson(`${endpoint}/chat/completions`, {
      method: "POST",
      headers: headers(),
      body: buildLlm7Body({ ...request, model }),
      timeoutMs,
      retries,
      provider: "llm7",
      model,
      secrets: apiToken ? [apiToken] : [],
      fetchImpl,
      sleep,
      now,
      signal: ctx.signal,
    });

    const choice = data?.choices?.[0];
    const text = typeof choice?.message?.content === "string" ? choice.message.content : "";
    const usage = data?.usage || {};

    if (!text) {
      throw new AiError(AiErrorCode.EMPTY_RESPONSE, "LLM7 returned an empty response", {
        provider: "llm7",
        model,
      });
    }

    return {
      text,
      provider: "llm7",
      model,
      finishReason: choice?.finish_reason,
      usage: {
        inputTokens: usage.prompt_tokens ?? null,
        outputTokens: usage.completion_tokens ?? null,
        totalTokens: usage.total_tokens ?? null,
      },
      latencyMs: durationMs,
      attempts,
    };
  }

  async function* stream(request, ctx = {}) {
    assertConfigured();

    const doFetch = fetchImpl || globalThis.fetch;
    const controller = new AbortController();
    // A streamed answer can legitimately run longer than a single JSON call,
    // so the floor is higher here — same reasoning as the Groq adapter.
    const timer = setTimeout(() => controller.abort(), Math.max(timeoutMs, 60_000));
    const onExternalAbort = () => controller.abort();
    ctx.signal?.addEventListener?.("abort", onExternalAbort);

    try {
      const response = await doFetch(`${endpoint}/chat/completions`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(buildLlm7Body({ ...request, model, stream: true })),
        signal: controller.signal,
      });

      if (!response.ok) {
        // Drain the body so the connection can be reused, and so the message
        // does not leak a token in a log.
        await response.text().catch(() => "");
        throw new AiError(
          response.status === 429 ? AiErrorCode.RATE_LIMITED : AiErrorCode.UPSTREAM,
          `LLM7 stream rejected the request (${response.status})`,
          { provider: "llm7", model, upstreamStatus: response.status }
        );
      }

      for await (const event of readSseJson(response, {
        provider: "llm7",
        model,
        signal: controller.signal,
      })) {
        const delta = event?.choices?.[0]?.delta?.content;
        if (delta) yield { delta, provider: "llm7", model };
      }
    } catch (error) {
      if (error instanceof AiError) throw error;
      const aborted = controller.signal.aborted && !ctx.signal?.aborted;
      throw new AiError(
        aborted ? AiErrorCode.TIMEOUT : AiErrorCode.NETWORK,
        aborted ? "LLM7 stream timed out" : "LLM7 stream failed",
        { provider: "llm7", model, cause: error }
      );
    } finally {
      clearTimeout(timer);
      ctx.signal?.removeEventListener?.("abort", onExternalAbort);
    }
  }

  async function vision() {
    throw new AiError(AiErrorCode.UNSUPPORTED, "LLM7 does not support image input", {
      provider: "llm7",
      model,
    });
  }

  async function classify(request, ctx = {}) {
    // Classification must not vary run to run, so a caller asking to classify
    // without stating a temperature gets 0.
    return generate(
      {
        ...request,
        temperature: request.explicit?.temperature ? request.temperature : 0,
        maxTokens: request.explicit?.maxTokens ? Math.min(request.maxTokens, 1024) : 1024,
      },
      ctx
    );
  }

  async function summarize(request, ctx = {}) {
    return generate(request, ctx);
  }

  return {
    name: "llm7",
    model,
    capabilities,
    get configured() {
      return isConfigured;
    },
    generate,
    stream,
    vision,
    classify,
    summarize,
  };
}
