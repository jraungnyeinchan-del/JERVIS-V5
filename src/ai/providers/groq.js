import { AiError, AiErrorCode } from "../errors.js";
import { requestJson, readSseJson } from "../http.js";
import { toOpenAIMessages } from "../contract.js";

/**
 * Groq adapter (fallback provider), speaking the OpenAI-compatible
 * /chat/completions shape.
 *
 * IMPORTANT HONESTY CONSTRAINT
 * Groq's production model list (gpt-oss-120b/20b, qwen3.8-27b preview,
 * llama-3.1-8b-instant) is text-only. There is no vision model in their
 * production tier, so this adapter declares `vision: false`.
 *
 * The router uses that flag to skip Groq for image requests rather than sending
 * base64 image data that Groq would reject — or worse, quietly dropping the
 * image and answering from the caption text alone. A wrong answer is not a
 * fallback.
 */

// llama-3.3-70b-versatile left Groq's free tier on 2026-08-16, so naming it
// would fail every free call. qwen3.8-27b (preview, Dec 2026) is the current
// free chat model with the better Burmese; GROQ_MODEL overrides either way.
export const GROQ_DEFAULT_MODEL = "qwen/qwen3.8-27b";
export const GROQ_DEFAULT_ENDPOINT = "https://api.groq.com/openai/v1";

/**
 * Some Groq-hosted models emit chain-of-thought into a `reasoning` field.
 * We expose it separately instead of concatenating it into `text`, because
 * leaking raw reasoning into a user-facing answer is a common bug.
 */
export function parseGroqResponse(data) {
  const choice = data?.choices?.[0];
  const message = choice?.message || {};
  const usage = data?.usage || {};
  return {
    text: typeof message.content === "string" ? message.content : "",
    reasoning: typeof message.reasoning === "string" ? message.reasoning : undefined,
    finishReason: choice?.finish_reason,
    usage: {
      inputTokens: usage.prompt_tokens ?? null,
      // completion_tokens already includes reasoning tokens on Groq.
      outputTokens: usage.completion_tokens ?? null,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? null,
      totalTokens: usage.total_tokens ?? null,
    },
  };
}

/**
 * OpenAI-compatible `response_format: json_object` is rejected with HTTP 400
 * unless the literal word "json" appears somewhere in the messages. A caller
 * asking for `json: true` often never types the word (the request is
 * "classify this", not "return json"), so the request would fail every time.
 *
 * We append a short instruction to the system message when the word is
 * missing. This is a documented API precondition, not prompt trickery, and it
 * is idempotent — if the caller already mentioned JSON, nothing is added.
 */
export function ensureJsonKeyword(messages) {
  const mentionsJson = messages.some(
    (message) =>
      typeof message.content === "string" && message.content.toLowerCase().includes("json")
  );
  if (mentionsJson) return messages;

  const out = messages.map((message) => ({ ...message }));
  const systemIndex = out.findIndex((message) => message.role === "system");
  const instruction = "Respond with a single valid JSON object and no other text.";

  if (systemIndex >= 0) {
    out[systemIndex].content = `${out[systemIndex].content}\n\n${instruction}`;
  } else {
    out.unshift({ role: "system", content: instruction });
  }
  return out;
}

export function buildGroqBody(request) {
  let messages = toOpenAIMessages(request.messages, request.system);
  if (request.json) messages = ensureJsonKeyword(messages);

  const body = {
    model: request.model,
    messages,
    temperature: request.temperature,
    max_tokens: request.maxTokens,
    stream: request.stream === true,
  };
  if (request.topP !== undefined) {
    body.top_p = request.topP;
  }
  if (request.json) {
    body.response_format = { type: "json_object" };
  }
  return body;
}

export function createGroqProvider(options = {}) {
  const {
    apiKey,
    model = GROQ_DEFAULT_MODEL,
    endpoint = GROQ_DEFAULT_ENDPOINT,
    timeoutMs = 30_000,
    retries = 1,
    fetchImpl,
    sleep,
    now,
  } = options;

  const capabilities = {
    provider: "groq",
    model,
    generate: true,
    stream: true,
    // Documented product limitation, not an oversight. See file header.
    vision: false,
    classify: true,
    summarize: true,
  };

  function headers() {
    return {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    };
  }

  function assertConfigured() {
    if (!apiKey) {
      throw new AiError(AiErrorCode.NOT_CONFIGURED, "Groq is not configured (missing API key)", {
        provider: "groq",
        model,
      });
    }
  }

  async function generate(request, ctx = {}) {
    assertConfigured();

    const { data, durationMs, attempts } = await requestJson(`${endpoint}/chat/completions`, {
      method: "POST",
      headers: headers(),
      body: buildGroqBody({ ...request, model }),
      timeoutMs,
      retries,
      provider: "groq",
      model,
      secrets: [apiKey],
      fetchImpl,
      sleep,
      now,
      signal: ctx.signal,
    });

    const parsed = parseGroqResponse(data);

    if (!parsed.text) {
      throw new AiError(AiErrorCode.EMPTY_RESPONSE, "Groq returned an empty response", {
        provider: "groq",
        model,
      });
    }

    return {
      text: parsed.text,
      reasoning: parsed.reasoning,
      provider: "groq",
      model,
      finishReason: parsed.finishReason,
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
      const response = await doFetch(`${endpoint}/chat/completions`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(buildGroqBody({ ...request, model, stream: true })),
        signal: controller.signal,
      });

      if (!response.ok) {
        await response.text().catch(() => "");
        throw new AiError(
          response.status === 429 ? AiErrorCode.RATE_LIMITED : AiErrorCode.UPSTREAM,
          `Groq stream rejected the request (${response.status})`,
          { provider: "groq", model, upstreamStatus: response.status }
        );
      }

      for await (const event of readSseJson(response, {
        provider: "groq",
        model,
        signal: controller.signal,
      })) {
        const delta = event?.choices?.[0]?.delta?.content;
        if (delta) {
          yield { delta, provider: "groq", model };
        }
      }
    } catch (error) {
      if (error instanceof AiError) throw error;
      const aborted = controller.signal.aborted && !ctx.signal?.aborted;
      throw new AiError(
        aborted ? AiErrorCode.TIMEOUT : AiErrorCode.NETWORK,
        aborted ? "Groq stream timed out" : "Groq stream failed",
        { provider: "groq", model, cause: error }
      );
    } finally {
      clearTimeout(timer);
      ctx.signal?.removeEventListener?.("abort", onExternalAbort);
    }
  }

  async function vision() {
    throw new AiError(AiErrorCode.UNSUPPORTED, "Groq does not support image input", {
      provider: "groq",
      model,
    });
  }

  async function classify(request, ctx = {}) {
    return generate(
      {
        ...request,
        json: true,
        // Deterministic by default: classification should not vary run to run.
        temperature: request.explicit?.temperature ? request.temperature : 0,
        maxTokens: request.explicit?.maxTokens ? Math.min(request.maxTokens, 1024) : 1024,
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
      return { provider: "groq", ok: false, reason: "not_configured" };
    }
    const startedAt = Date.now();
    try {
      await requestJson(`${endpoint}/models`, {
        method: "GET",
        headers: headers(),
        timeoutMs: Math.min(timeoutMs, 5_000),
        retries: 0,
        provider: "groq",
        model,
        secrets: [apiKey],
        fetchImpl,
        sleep,
        now,
        signal: ctx.signal,
      });
      return { provider: "groq", ok: true, latencyMs: Date.now() - startedAt };
    } catch (error) {
      return {
        provider: "groq",
        ok: false,
        latencyMs: Date.now() - startedAt,
        reason: error?.code || "unknown",
      };
    }
  }

  return {
    name: "groq",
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
