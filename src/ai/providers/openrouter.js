/**
 * OPENROUTER adapter — the free pool's second home.
 *
 * OpenRouter is an OpenAI-compatible gateway. Its `:free` model variants cost
 * nothing and need no card to sign up for; the free daily request cap is 50
 * (1000 once the account has bought credits at any point — a one-time
 * threshold, not a subscription). The default model below is the free variant
 * of the very Gemma 4 26B JERVIS already uses on Workers AI, so the free pool
 * answers in the same voice and quality — only the billing account differs.
 * Verified 2026-12-25: google/gemma-4-26b-a4b-it:free exists, is free, and its
 * uptime was 99.7% over the previous three days. Free rosters change without
 * notice, so the model is an env setting (OPENROUTER_MODEL), never a promise.
 *
 * The request/response shaping is Groq's, reused: both speak the same
 * OpenAI-compatible chat shape, and a second copy of that shaping is a second
 * place to get `max_tokens` wrong. One difference is kept here: free Gemma
 * variants may think by default and spend the token budget on reasoning,
 * returning empty content (the same trap as Workers AI, measured there), so
 * when the caller did not ask for thinking, reasoning effort is set to none.
 */

import { AiError, AiErrorCode } from "../errors.js";
import { requestJson, readSseJson } from "../http.js";
import { buildGroqBody, parseGroqResponse } from "./groq.js";

export const OPENROUTER_DEFAULT_MODEL = "google/gemma-4-26b-a4b-it:free";
export const OPENROUTER_DEFAULT_ENDPOINT = "https://openrouter.ai/api/v1";

export function buildOpenRouterBody(request) {
  const body = buildGroqBody(request);
  if (request.thinking !== true) body.reasoning = { effort: "none" };
  return body;
}

export function createOpenRouterProvider(options = {}) {
  const {
    apiKey,
    model = OPENROUTER_DEFAULT_MODEL,
    endpoint = OPENROUTER_DEFAULT_ENDPOINT,
    timeoutMs = 30_000,
    retries = 1,
    fetchImpl,
    sleep,
    now,
  } = options;

  const capabilities = {
    provider: "openrouter",
    model,
    generate: true,
    stream: true,
    // The free variants are text routes here; a model that could see images is
    // not promised one, and the router must never send base64 into a 400.
    vision: false,
    classify: true,
    summarize: true,
  };

  function headers() {
    return {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
      // OpenRouter asks callers to identify themselves; the title is public
      // information about this project, never a credential.
      "x-title": "JERVIS-V5",
    };
  }

  function assertConfigured() {
    if (!apiKey) {
      throw new AiError(AiErrorCode.NOT_CONFIGURED, "OpenRouter is not configured (missing API key)", {
        provider: "openrouter",
        model,
      });
    }
  }

  async function generate(request, ctx = {}) {
    assertConfigured();
    const { data, durationMs, attempts } = await requestJson(`${endpoint}/chat/completions`, {
      method: "POST",
      headers: headers(),
      body: buildOpenRouterBody({ ...request, model }),
      timeoutMs,
      retries,
      provider: "openrouter",
      model,
      secrets: [apiKey],
      fetchImpl,
      sleep,
      now,
      signal: ctx.signal,
    });
    const parsed = parseGroqResponse(data);
    if (!parsed.text) {
      throw new AiError(AiErrorCode.EMPTY_RESPONSE, "OpenRouter returned an empty response", {
        provider: "openrouter",
        model,
      });
    }
    return {
      text: parsed.text,
      reasoning: parsed.reasoning,
      provider: "openrouter",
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
        body: JSON.stringify(buildOpenRouterBody({ ...request, model, stream: true })),
        signal: controller.signal,
      });
      if (!response.ok) {
        await response.text().catch(() => "");
        throw new AiError(
          response.status === 429 ? AiErrorCode.RATE_LIMITED : AiErrorCode.UPSTREAM,
          `OpenRouter stream rejected the request (${response.status})`,
          { provider: "openrouter", model, upstreamStatus: response.status }
        );
      }
      for await (const event of readSseJson(response, {
        provider: "openrouter",
        model,
        signal: controller.signal,
      })) {
        const delta = event?.choices?.[0]?.delta?.content;
        if (delta) yield { delta, provider: "openrouter", model };
      }
    } catch (error) {
      if (error instanceof AiError) throw error;
      const aborted = controller.signal.aborted && !ctx.signal?.aborted;
      throw new AiError(
        aborted ? AiErrorCode.TIMEOUT : AiErrorCode.NETWORK,
        aborted ? "OpenRouter stream timed out" : "OpenRouter stream failed",
        { provider: "openrouter", model, cause: error }
      );
    } finally {
      clearTimeout(timer);
      ctx.signal?.removeEventListener?.("abort", onExternalAbort);
    }
  }

  async function vision() {
    throw new AiError(AiErrorCode.UNSUPPORTED, "OpenRouter free route does not take image input here", {
      provider: "openrouter",
      model,
    });
  }

  async function classify(request, ctx = {}) {
    return generate(
      {
        ...request,
        json: true,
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
    if (!apiKey) return { provider: "openrouter", ok: false, reason: "not_configured" };
    const startedAt = Date.now();
    try {
      await requestJson(`${endpoint}/models`, {
        method: "GET",
        headers: headers(),
        timeoutMs: Math.min(timeoutMs, 5_000),
        retries: 0,
        provider: "openrouter",
        model,
        secrets: [apiKey],
        fetchImpl,
        sleep,
        now,
        signal: ctx.signal,
      });
      return { provider: "openrouter", ok: true, latencyMs: Date.now() - startedAt };
    } catch (error) {
      return {
        provider: "openrouter",
        ok: false,
        latencyMs: Date.now() - startedAt,
        reason: error?.code || "unknown",
      };
    }
  }

  return {
    name: "openrouter",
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
