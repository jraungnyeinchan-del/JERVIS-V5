import { createRouter } from "./http/router.js";
import { fail } from "./http/response.js";
import { getConfig, getCapabilities } from "./config/app.js";
import { rootHandler, healthHandler } from "./routes/system.js";
import {
  generateHandler,
  streamHandler,
  visionHandler,
  classifyHandler,
  summarizeHandler,
  providersHandler,
  usageHandler,
} from "./routes/ai.js";

/**
 * JERVIS V5 — Worker entry point.
 *
 * Architecture note: this file only wires things together.
 * Logic lives in src/routes/* and shared concerns in src/http/*, src/config/*.
 */

/**
 * NOTE: Cloudflare Workers freeze `Date.now()` during module evaluation, so the
 * timer must be started lazily inside the first request, not at module scope.
 */
let startedAt = null;

function buildRouter() {
  const router = createRouter();

  router.get("/", rootHandler);
  router.get("/api/health", healthHandler);

  // Stage 6 — AI provider integration layer
  router.post("/api/ai/generate", generateHandler);
  router.post("/api/ai/stream", streamHandler);
  router.post("/api/ai/vision", visionHandler);
  router.post("/api/ai/classify", classifyHandler);
  router.post("/api/ai/summarize", summarizeHandler);
  router.get("/api/ai/providers", providersHandler);
  router.get("/api/ai/usage", usageHandler);

  return router;
}

export default {
  /**
   * @param {Request} request
   * @param {object} env
   * @param {object} ctx
   * @param {object} [testOptions] Dependency-injection seam (fetch/sleep/now/logger).
   *   The Cloudflare runtime calls fetch with three arguments, so this is
   *   `undefined` in production and cannot be supplied by a remote client.
   *   It exists so the test suite can exercise real routing without the network.
   */
  async fetch(request, env, ctx, testOptions = {}) {
    const router = buildRouter();
    const config = getConfig(env);

    if (startedAt === null) startedAt = Date.now();

    try {
      return await router.handle(request, {
        env,
        ctx,
        config,
        capabilities: getCapabilities(env),
        routes: router.list(),
        startedAt,
        options: testOptions || {},
      });
    } catch (error) {
      // Never leak internals (stack traces, env, tokens) to the client.
      console.error("[jervis] unhandled error:", error?.message);
      return fail("Internal server error", {
        status: 500,
        code: "internal_error",
      });
    }
  },
};
