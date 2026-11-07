import { notFound, methodNotAllowed } from "../http/response.js";

/**
 * Minimal explicit router.
 * No magic: routes are registered with an exact path and a set of methods.
 * This keeps the surface area auditable, which matters for a security-sensitive
 * agent backend.
 */
export function createRouter() {
  /** @type {Map<string, Map<string, Function>>} */
  const routes = new Map();

  function register(path, method, handler) {
    if (!routes.has(path)) routes.set(path, new Map());
    routes.get(path).set(method.toUpperCase(), handler);
  }

  return {
    get: (path, handler) => register(path, "GET", handler),
    post: (path, handler) => register(path, "POST", handler),
    // PATCH (not PUT): partial updates are the norm for memory/agent state, and
    // a partial update that silently wipes unspecified fields is a data-loss bug.
    patch: (path, handler) => register(path, "PATCH", handler),

    async handle(request, ctx) {
      const url = new URL(request.url);
      const entry = routes.get(url.pathname);

      if (!entry) return notFound(`No route for ${url.pathname}`);

      const handler = entry.get(request.method.toUpperCase());
      if (!handler) {
        return methodNotAllowed(request.method);
      }

      return handler(request, ctx);
    },

    /** Exposed for /api/health and tests. Never exposes handler code. */
    list() {
      const out = [];
      for (const [path, methods] of routes) {
        for (const method of methods.keys()) out.push(`${method} ${path}`);
      }
      return out.sort();
    },
  };
}
