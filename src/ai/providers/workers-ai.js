import { AiError, AiErrorCode } from "../errors.js";
import { hasImages, messageToText, toOpenAIMessages } from "../contract.js";

/**
 * Cloudflare Workers AI adapter — the no-key provider.
 *
 * WHY THIS EXISTS
 * Gemini and Groq both require an API key, and Gemini is not available in every
 * country: a key cannot be created from Myanmar, so the primary provider is
 * simply unreachable there. Groq is likewise a separate account with its own
 * signup. That leaves an owner whose Worker deploys fine but answers nothing.
 *
 * Workers AI has no such problem. The model runs inside the same Cloudflare
 * account that already hosts this Worker, reached through a BINDING (`env.AI`),
 * not a key:
 *   - nothing to sign up for beyond the account they already have,
 *   - no secret to paste, store, rotate or leak,
 *   - no per-country availability question,
 *   - free tier of 10,000 neurons/day, roughly 80 medium answers on Llama 3.3.
 *
 * TRANSPORT
 * `env.AI.run()` is an in-account RPC, not HTTP: there is no fetch, no URL, no
 * Authorization header. That is why this adapter does not use requestJson() and
 * does not appear in the SSRF surface at all — there is no URL a caller could
 * influence even in principle.
 *
 * STREAMING SHAPE
 * With `stream: true` the binding returns a ReadableStream of SSE frames shaped
 * `data: {"response":"..."}`. Some models emit a bare JSON object instead of a
 * stream (notably when they ignore `stream`), so both shapes are handled.
 *
 * VISION, DECLARED HONESTLY
 * Gemma 4 reads images; the other text models bound here do not. Declaring
 * `vision: false` for those is what makes the router refuse an image instead of
 * silently dropping it — the exact failure mode guarded in src/ai/router.js.
 */

export const WORKERS_AI_DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const SEES = /\/gemma-4-/;

export function createWorkersAiProvider(options = {}) {
  const {
    binding,
    model = WORKERS_AI_DEFAULT_MODEL,
    timeoutMs = 30_000,
    now = Date.now,
  } = options;

  const capabilities = {
    provider: "workers-ai",
    model,
    generate: true,
    stream: true,
    // See file header: this flag is a safety constraint, not a detail — it is what
    // stops an image being answered from its caption.
    vision: SEES.test(model),
    classify: true,
    summarize: true,
  };

  function assertConfigured() {
    if (!binding || typeof binding.run !== "function") {
      throw new AiError(
        AiErrorCode.NOT_CONFIGURED,
        "Workers AI is not bound (add an `ai` binding named AI)",
        { provider: "workers-ai", model }
      );
    }
  }

  /**
   * Translates a normalized request into env.AI.run() inputs.
   *
   * The contract allows `content` to be a part array; Workers AI text models
   * take plain strings, so parts are flattened. An image part reaching here
   * would be a router bug, and it is rejected loudly rather than dropped —
   * silently answering from the caption is the failure this project must not
   * have.
   */
  function buildInputs(request, { stream = false } = {}) {
    const messages = SEES.test(model) && hasImages(request.messages) ? withImages(request.messages) : toOpenAIMessages(request.messages);
    const flattened = messages.map((message) => {
      if (SEES.test(model) && Array.isArray(message.content)) return message;
      if (typeof message.content !== "string") {
        throw new AiError(
          AiErrorCode.UNSUPPORTED,
          "Workers AI text models do not accept image input",
          { provider: "workers-ai", model }
        );
      }
      return { role: message.role, content: message.content };
    });

    if (request.system) {
      flattened.unshift({ role: "system", content: request.system });
    }

    const inputs = {
      messages: flattened,
      max_tokens: Math.min(request.maxTokens || 1024, request.long ? 12_000 : 4096),
      temperature: request.temperature === undefined ? 0.7 : request.temperature,
    };
    if (request.topP !== undefined) inputs.top_p = request.topP;
    // Gemma 4 thinks by default, and its thinking is paid from max_tokens: a short
    // budget comes back as an EMPTY answer. So it is switched off unless asked for,
    // and given room when it is. `reasoning_effort` does not switch it off.
    if (/\/gemma-4-/.test(model)) {
      inputs.chat_template_kwargs = { enable_thinking: request.thinking === true };
      if (request.thinking) inputs.max_tokens = Math.min(request.maxTokens || 8_000, 12_000);
    }
    if (stream) inputs.stream = true;
    return inputs;
  }

  /**
   * Turns a binding failure into a sentence someone can act on.
   *
   * `wrangler dev --local` reports the AI binding as "not supported": the model
   * only exists on Cloudflare's network. That is a fact about where the code is
   * running, not a fault, and telling the owner "request failed" would send them
   * hunting for a bug that is not there. Measured in local dev: the binding
   * object exists, `run()` rejects within milliseconds.
   */
  function describeError(error) {
    const message = String(error?.message || "");
    // The exact string workerd produces locally: "Binding AI needs to be run
    // remotely". Observed, not guessed.
    if (/needs to be run remotely|not supported|unsupported|not implemented/i.test(message)) {
      return "Workers AI runs only on Cloudflare, not in local dev (wrangler dev)";
    }
    if (/quota|neuron|limit exceeded/i.test(message)) {
      return "Workers AI daily free quota reached (10,000 neurons)";
    }
    if (/no such model|model not found|unknown model/i.test(message)) {
      return "Workers AI does not know this model name";
    }
    if (/socket|TLS|ECONN|ENOTFOUND|network|fetch failed/i.test(message)) {
      // Measured under `wrangler dev` with no outbound TLS: the binding proxy
      // needs a real connection to Cloudflare. Accurate wording matters here,
      // because "request failed" sends the owner looking for a bug in their
      // configuration when the problem is the network path.
      return "Workers AI could not be reached from this environment";
    }
    // Last resort: carry the underlying reason through. There is no key in this
    // provider, so nothing secret can leak, and an opaque "request failed" is
    // the message that costs someone an hour. Truncated because it reaches a
    // phone screen.
    const detail = message.replace(/\s+/g, " ").trim().slice(0, 120);
    return detail ? `Workers AI request failed: ${detail}` : "Workers AI request failed";
  }

  function classifyError(error) {
    const text = String(error?.message || "");
    if (/not supported|unsupported|not implemented/i.test(text)) return AiErrorCode.NOT_CONFIGURED;
    if (/quota|neuron/i.test(text)) return AiErrorCode.RATE_LIMITED;
    const message = String(error?.message || "");
    const status = Number(error?.status || error?.statusCode || 0);
    if (status === 429 || /rate limit|429/i.test(message)) {
      return AiErrorCode.RATE_LIMITED;
    }
    if (/not found|no such model|model/i.test(message) && /invalid|unknown|not/i.test(message)) {
      return AiErrorCode.UPSTREAM;
    }
    if (/timeout|timed out/i.test(message)) return AiErrorCode.TIMEOUT;
    return AiErrorCode.NETWORK;
  }

  async function generate(request, ctx = {}) {
    assertConfigured();
    const startedAt = now();
    try {
      const result = await withTimeout(binding.run(model, buildInputs(request)), timeoutMs, ctx);
      const text = extractText(result);
      if (!text) {
        throw new AiError(AiErrorCode.EMPTY_RESPONSE, "Workers AI returned an empty response", {
          provider: "workers-ai",
          model,
        });
      }
      return {
        text,
        provider: "workers-ai",
        model,
        finishReason: result?.finish_reason,
        usage: {
          inputTokens: result?.usage?.prompt_tokens ?? null,
          outputTokens: result?.usage?.completion_tokens ?? null,
          totalTokens: result?.usage?.total_tokens ?? null,
        },
        latencyMs: now() - startedAt,
        attempts: 1,
      };
    } catch (error) {
      if (error instanceof AiError) throw error;
      throw new AiError(classifyError(error), describeError(error), {
        provider: "workers-ai",
        model,
        cause: error,
      });
    }
  }

  async function* stream(request, ctx = {}) {
    assertConfigured();

    let result;
    try {
      result = await withTimeout(
        binding.run(model, buildInputs(request, { stream: true })),
        Math.max(timeoutMs, 60_000),
        ctx
      );
    } catch (error) {
      if (error instanceof AiError) throw error;
      throw new AiError(classifyError(error), describeError(error), {
        provider: "workers-ai",
        model,
        cause: error,
      });
    }

    // SHAPE NORMALIZATION. The binding usually returns a ReadableStream of SSE
    // frames; some runtimes wrap that stream in a Response, and some hand back
    // an async iterable of chunks. All three carry the same text, so all three
    // are accepted instead of silently answering with nothing.
    let reader = null;
    if (result && typeof result.getReader === "function") {
      reader = result.getReader();
    } else if (result && result.body && typeof result.body.getReader === "function") {
      reader = result.body.getReader();
    }

    // Same ceiling as the HTTP providers: a stream that never sends a line
    // boundary must not grow a string without limit inside a Worker isolate.
    const MAX_EVENT_BYTES = 1_048_576;
    const decoder = new TextDecoder();
    let buffer = "";
    let emitted = false;

    // Line-based parsing on purpose: "data: {...}" SSE frames and bare NDJSON
    // ({...} lines) both survive it, and a chunk boundary mid-line is absorbed
    // by the buffer instead of losing the frame.
    const drain = (flush) => {
      const out = [];
      for (;;) {
        const nl = buffer.indexOf("\n");
        if (nl === -1) break;
        const delta = parseFrame(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        if (delta) {
          emitted = true;
          out.push(delta);
        }
      }
      if (flush && buffer) {
        const delta = parseFrame(buffer);
        buffer = "";
        if (delta) {
          emitted = true;
          out.push(delta);
        }
      }
      return out;
    };

    const onAbort = () => {
      try {
        if (reader) reader.cancel();
      } catch {
        /* already released */
      }
    };
    ctx.signal?.addEventListener?.("abort", onAbort);

    try {
      const pump = async function* (readChunk) {
        for (;;) {
          const { value, done } = await readChunk();
          if (done) break;
          buffer += typeof value === "string" ? value : decoder.decode(value, { stream: true });
          if (buffer.length > MAX_EVENT_BYTES) {
            throw new AiError(AiErrorCode.UPSTREAM, "Workers AI sent an oversized stream event", {
              provider: "workers-ai",
              model,
            });
          }
          for (const delta of drain(false)) yield { delta, provider: "workers-ai", model };
        }
      };

      if (reader) {
        yield* pump(() => reader.read());
      } else if (result && typeof result[Symbol.asyncIterator] === "function") {
        const iterator = result[Symbol.asyncIterator]();
        yield* pump(() => iterator.next());
      } else {
        // A model that ignored "stream: true" returns a finished object (or a
        // plain string) -- the answer is already whole.
        const text = extractText(result);
        if (text) {
          emitted = true;
          yield { delta: text, provider: "workers-ai", model };
        }
      }
      for (const delta of drain(true)) yield { delta, provider: "workers-ai", model };

      // NEVER SPEECHLESS: a stream that carried no parsable text must not end
      // the turn with an empty answer. One bounded fallback to the non-streaming
      // call answers the turn or fails with a real message -- both outcomes are
      // honest; silence is not. Skipped when the caller aborted: no one listens.
      if (!emitted && !ctx.signal?.aborted) {
        const full = await generate(request, ctx);
        yield { delta: full.text, provider: "workers-ai", model };
      }
    } catch (error) {
      if (error instanceof AiError) throw error;
      throw new AiError(
        ctx.signal?.aborted ? AiErrorCode.ABORTED : AiErrorCode.NETWORK,
        ctx.signal?.aborted ? "Request was aborted" : "Workers AI stream failed",
        { provider: "workers-ai", model, cause: error }
      );
    } finally {
      ctx.signal?.removeEventListener?.("abort", onAbort);
      try {
        if (reader) await reader.cancel();
      } catch {
        /* released */
      }
    }
  }

  async function vision(request, ctx = {}) {
    if (capabilities.vision) return generate(request, ctx);
    throw new AiError(AiErrorCode.UNSUPPORTED, "Workers AI text models do not support image input", {
      provider: "workers-ai",
      model,
    });
  }

  const classify = (request, ctx = {}) =>
    generate(
      {
        ...request,
        temperature: request.explicit?.temperature ? request.temperature : 0,
        maxTokens: request.explicit?.maxTokens ? Math.min(request.maxTokens, 1024) : 1024,
      },
      ctx
    );

  const summarize = (request, ctx = {}) =>
    generate(
      {
        ...request,
        system:
          request.system ||
          "Summarize the user's content faithfully. Preserve key facts, names, numbers and decisions. Do not invent details.",
        temperature: request.explicit?.temperature ? request.temperature : 0.2,
      },
      ctx
    );

  async function health(ctx = {}) {
    if (!binding || typeof binding.run !== "function") {
      return { provider: "workers-ai", ok: false, reason: "not_configured" };
    }
    const startedAt = now();
    try {
      // One tiny real inference: an unbound or unentitled account fails here,
      // which is exactly what this check is for. A model-listing call would
      // prove less.
      await withTimeout(
        binding.run(model, { messages: [{ role: "user", content: "ok" }], max_tokens: 1 }),
        Math.min(timeoutMs, 8_000),
        ctx
      );
      return { provider: "workers-ai", ok: true, latencyMs: now() - startedAt };
    } catch (error) {
      return {
        provider: "workers-ai",
        ok: false,
        latencyMs: now() - startedAt,
        reason: error?.code || classifyError(error),
      };
    }
  }

  return {
    name: "workers-ai",
    model,
    capabilities,
    // "Configured" here means "bound to this Worker", which requires no secret.
    configured: Boolean(binding && typeof binding.run === "function"),
    generate,
    stream,
    vision,
    classify,
    summarize,
    health,
  };
}

/** OpenAI's shape for pictures, which Gemma 4 takes as a data address. */
function withImages(messages) {
  return messages.map((m) => ({
    role: m.role,
    content: typeof m.content === "string" || !hasImages([m]) ? messageToText(m) : m.content.map((p) =>
      p.type === "image" ? { type: "image_url", image_url: { url: `data:${p.mimeType};base64,${p.data}` } } : { type: "text", text: p.text }),
  }));
}

/** Pulls text out of either response shape the binding can produce. */
function extractText(result) {
  if (!result) return "";
  if (typeof result === "string") return result;
  if (typeof result.response === "string") return result.response;
  if (Array.isArray(result.response)) return result.response.join("");
  if (typeof result.text === "string") return result.text;
  // Newer catalogue models (SEA-LION v4 among them) answer in the OpenAI
  // chat.completion shape instead of `{response}`. Without this line, switching
  // to one of them produced an empty answer rather than an error.
  return choiceText(result);
}

/** Text of an OpenAI-shaped choice, streamed (`delta`) or whole (`message`). */
function choiceText(payload) {
  const choice = Array.isArray(payload?.choices) ? payload.choices[0] : null;
  if (!choice) return "";
  const content = choice.delta?.content ?? choice.message?.content ?? choice.text;
  return typeof content === "string" ? content : "";
}

/** Parses one "data: {...}" SSE frame -- or one bare NDJSON line -- from the binding. */
function parseFrame(raw) {
  const line = raw.trim();
  if (!line || line.startsWith(":")) return "";
  const payload = line.startsWith("data:") ? line.slice(5).trim() : line;
  if (!payload || payload === "[DONE]") return "";
  try {
    const parsed = JSON.parse(payload);
    if (typeof parsed?.response === "string") return parsed.response;
    if (typeof parsed?.delta === "string") return parsed.delta;
    if (typeof parsed?.text === "string") return parsed.text;
    return choiceText(parsed);
  } catch {
    return "";
  }
}

/**
 * Applies a deadline to a binding promise.
 *
 * The AbortSignal cannot be threaded into env.AI.run(), so the only way to bound
 * it is to stop waiting. The inference may still finish on Cloudflare's side;
 * the point here is that the request does not hang past the deadline.
 */
function withTimeout(promise, ms, ctx = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(
        new AiError(AiErrorCode.TIMEOUT, `Workers AI timed out after ${ms}ms`, {
          provider: "workers-ai",
        })
      );
    }, ms);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new AiError(AiErrorCode.ABORTED, "Request was aborted", { provider: "workers-ai" }));
    };
    ctx.signal?.addEventListener?.("abort", onAbort);

    Promise.resolve(promise).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ctx.signal?.removeEventListener?.("abort", onAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ctx.signal?.removeEventListener?.("abort", onAbort);
        reject(error);
      }
    );
  });
}
