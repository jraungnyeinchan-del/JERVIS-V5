import { AiError, AiErrorCode, isAiError } from "./errors.js";
import { hasImages } from "./contract.js";
import { recordSieveEvent } from "../observability/sieve.js";

/**
 * Capability-aware failover router.
 *
 * RESPONSIBILITY
 * Given a request, decide which providers are even eligible, try them in
 * priority order, and report exactly what happened.
 *
 * NON-GOALS
 * The router does not know how to talk to any provider. It only calls methods
 * the provider advertised in `capabilities`.
 *
 * FAILOVER POLICY
 * A failure only moves to the next provider when the error says `failover:
 * true`. That flag is set in errors.js with intent:
 *   - 429 / timeout / network / upstream 5xx  → try the fallback
 *   - auth failure or "not configured"        → try the fallback
 *   - bad request (caller bug)                → do NOT retry anywhere
 *   - content blocked by a safety filter      → do NOT retry anywhere
 *
 * That last rule matters. Re-sending a blocked prompt to a second model to get
 * a different verdict is a policy bypass dressed up as resilience.
 */

/**
 * Provider must expose the capability, be configured, and not throw internally.
 *
 * IMAGES ARE A HARD ELIGIBILITY CONSTRAINT FOR EVERY CAPABILITY, NOT JUST vision.
 *
 * A text-only provider builds its request with `messageToText()`, which keeps
 * only `type === "text"` parts and DROPS images. So if a request containing an
 * image were routed to such a provider for `generate`/`classify`/`summarize` or
 * `stream`, the image would be silently discarded and the model would answer
 * from the caption text alone — confidently, and wrongly.
 *
 * That is exactly the failure the Groq adapter header warns about ("a wrong
 * answer is not a fallback"). Guarding only the `vision` capability left the
 * same hole open on the streaming failover path, where an image sent to
 * /api/chat could fall through to Groq and lose the picture without any error.
 *
 * Result: a request with images is only ever served by a provider that declares
 * `vision: true`; otherwise the caller gets a clear UNSUPPORTED error instead of
 * a plausible-looking wrong answer.
 */
function isEligible(provider, capability, request) {
  if (!provider || provider.configured === false) return false;
  const caps = provider.capabilities || {};
  const requestHasImages = hasImages(request.messages);

  if (requestHasImages && !caps.vision) return false;

  if (capability === "vision") {
    if (!caps.vision) return false;
    if (!requestHasImages) return false;
    return true;
  }
  return caps[capability] !== false;
}

function providerList(provider) {
  return { name: provider?.name || "unknown", model: provider?.model };
}

export function createAiRouter(options = {}) {
  const {
    primary,
    fallback,
    providers,
    usage,
    logger = console,
    now = Date.now,
  } = options;

  /**
   * `providers` takes priority over the legacy primary/fallback pair so the
   * chain length can grow (Gemini + Workers AI + Groq) without this module
   * learning about any particular provider. Primary/fallback is kept because the
   * existing tests construct two-provider routers directly, and that shape is
   * still exactly right for them.
   */
  const chain = (Array.isArray(providers) && providers.length ? providers : [primary, fallback])
    .filter(Boolean)
    .filter((provider, index, all) => all.indexOf(provider) === index);

  function describe() {
    return chain.map((provider) => ({
      name: provider.name,
      model: provider.model,
      configured: provider.configured !== false,
      capabilities: provider.capabilities,
    }));
  }

  function record(event) {
    try {
      usage?.record?.(event);
    } catch {
      /* usage accounting must never break a request */
    }
  }

  /**
   * Attempt-based execution shared by generate/vision/classify/summarize.
   * Each provider gets exactly one logical attempt; internal HTTP retries are
   * the provider's own business (see providers/*.js -> retries).
   */
  async function run(capability, operation, request, ctx = {}) {
    const attempts = [];
    const eligible = chain.filter((provider) => isEligible(provider, capability, request));

    if (eligible.length === 0) {
      const anyConfigured = chain.some((provider) => provider.configured !== false);
      throw new AiError(
        !anyConfigured ? AiErrorCode.NOT_CONFIGURED : AiErrorCode.UNSUPPORTED,
        !anyConfigured
          ? "No AI provider is configured. Set GEMINI_API_KEY and/or GROQ_API_KEY."
          : `No configured provider supports ${capability} for this request`
      );
    }

    for (let index = 0; index < eligible.length; index += 1) {
      const provider = eligible[index];
      const startedAt = now();

      try {
        const result = await provider[operation](request, ctx);
        if (index > 0) {
          logger?.warn?.(
            `[jervis][ai] served by fallback provider "${provider.name}" after ${index} failure(s)`
          );
        }
        record({
          operation: capability,
          provider: provider.name,
          fallbackCount: index,
          usage: result?.usage,
          latencyMs: result?.latencyMs ?? now() - startedAt,
        });
        return {
          ...result,
          // Surfaced so the API response can state which provider answered.
          failover: index > 0,
          attempts: attempts.concat({ provider: provider.name, ok: true }),
        };
      } catch (error) {
        const aiError = isAiError(error)
          ? error
          : new AiError(AiErrorCode.UPSTREAM, "AI provider failed", { cause: error });
        recordSieveEvent("ai", provider.name + " · " + aiError.code);

        attempts.push({
          provider: provider.name,
          ok: false,
          code: aiError.code,
          status: aiError.upstreamStatus,
          message: aiError.message,
        });

        const isLast = index === eligible.length - 1;
        if (isLast || aiError.failover === false) {
          record({
            operation: capability,
            provider: provider.name,
            fallbackCount: index,
            failed: true,
            latencyMs: now() - startedAt,
          });

          if (isLast && index > 0) {
            throw new AiError(
              AiErrorCode.ALL_FAILED,
              "All configured AI providers failed for this request",
              { attempts: attempts.map(stripMessage), httpStatus: 503 }
            );
          }
          throw aiError;
        }

        logger?.warn?.(
          `[jervis][ai] provider "${provider.name}" failed (${aiError.code}); trying next`
        );
      }
    }

    // Unreachable, but keeps the return contract explicit.
    throw new AiError(AiErrorCode.ALL_FAILED, "All configured AI providers failed");
  }

  /**
   * Streaming failover happens only BEFORE the first token. Once bytes have
   * reached the client, switching providers would splice two different answers
   * together, so the stream is allowed to fail instead.
   */
  async function* stream(request, ctx = {}) {
    const eligible = chain.filter((provider) => isEligible(provider, "stream", request));
    if (eligible.length === 0) {
      throw new AiError(AiErrorCode.NOT_CONFIGURED, "No AI provider supports streaming");
    }

    const attempts = [];
    for (let index = 0; index < eligible.length; index += 1) {
      const provider = eligible[index];
      const startedAt = now();
      const iterator = provider.stream(request, ctx);
      let emitted = false;

      try {
        for await (const chunk of iterator) {
          if (!emitted) {
            emitted = true;
            yield {
              type: "meta",
              provider: provider.name,
              model: provider.model,
              failover: index > 0,
              attempts: attempts.concat({ provider: provider.name, ok: true }),
            };
          }
          yield { type: "delta", delta: chunk.delta };
          if (chunk.usage) yield { type: "usage", usage: chunk.usage };
        }

        record({
          operation: "stream",
          provider: provider.name,
          fallbackCount: index,
          latencyMs: now() - startedAt,
        });
        yield { type: "done", provider: provider.name, model: provider.model };
        return;
      } catch (error) {
        const aiError = isAiError(error)
          ? error
          : new AiError(AiErrorCode.UPSTREAM, "AI provider stream failed", { cause: error });

        if (emitted) {
          // Mid-stream failure: report it, do not splice in another provider.
          record({
            operation: "stream",
            provider: provider.name,
            failed: true,
            latencyMs: now() - startedAt,
          });
          yield { type: "error", code: aiError.code, message: aiError.message };
          return;
        }

        attempts.push({ provider: provider.name, ok: false, code: aiError.code });
        const isLast = index === eligible.length - 1;
        if (isLast || aiError.failover === false) {
          record({
            operation: "stream",
            provider: provider.name,
            failed: true,
            fallbackCount: index,
            latencyMs: now() - startedAt,
          });
          if (isLast && index > 0) {
            throw new AiError(
              AiErrorCode.ALL_FAILED,
              "All configured AI providers failed for this request",
              { attempts: attempts.map(stripMessage), httpStatus: 503 }
            );
          }
          throw aiError;
        }

        logger?.warn?.(
          `[jervis][ai] stream provider "${provider.name}" failed (${aiError.code}); trying next`
        );
      }
    }
  }

  return {
    describe,
    generate: (request, ctx) => run("generate", "generate", request, ctx),
    vision: (request, ctx) => run("vision", "vision", request, ctx),
    classify: (request, ctx) => run("classify", "classify", request, ctx),
    summarize: (request, ctx) => run("summarize", "summarize", request, ctx),
    stream,

    /** Health of every provider, checked in parallel. */
    async health(ctx = {}) {
      const results = await Promise.all(
        chain.map((provider) =>
          (provider.health ? provider.health(ctx) : Promise.resolve({ provider: provider.name, ok: false, reason: "no_health_check" }))
        )
      );
      return {
        providers: results,
        any_ok: results.some((r) => r.ok),
      };
    },
  };
}

function stripMessage(attempt) {
  const { message, ...rest } = attempt;
  return rest;
}
