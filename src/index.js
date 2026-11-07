import { createRouter } from "./http/router.js";
import { fail } from "./http/response.js";
import { getConfig, getCapabilities } from "./config/app.js";
import { rootHandler, healthHandler } from "./routes/system.js";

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

  return router;
}

export default {
  async fetch(request, env, ctx) {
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
