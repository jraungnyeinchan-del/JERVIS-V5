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

  /**
   * The methods a path actually answers, for the "Allow" header.
   *
   * Two implicit HTTP rules are applied here:
   *   1. HEAD is GET without a body (RFC 9110 §9.3.2). A route that answers GET
   *      therefore answers HEAD, and "Allow" must say so. Without it, uptime
   *      monitors, link previewers and `curl -I` all see 405 and conclude the
   *      page is gone.
   *   2. OPTIONS is always answered (204 above, or a preflight in index.js).
   *
   * The handler still receives HEAD and builds its normal response; the runtime
   * discards the body for HEAD, so no handler needs to special-case it.
   */
  function allowedFor(entry) {
    const methods = new Set(entry.keys());
    if (methods.has("GET")) methods.add("HEAD");
    methods.add("OPTIONS");
    return [...methods].sort();
  }

  return {
    get: (path, handler) => register(path, "GET", handler),
    post: (path, handler) => register(path, "POST", handler),
    // PATCH (not PUT): partial updates are the norm for memory/agent state, and
    // a partial update that silently wipes unspecified fields is a data-loss bug.
    patch: (path, handler) => register(path, "PATCH", handler),
    // DELETE is not an afterthought here: "forget this" is the one operation a
    // lifelong memory must support, and mapping it onto POST keeps the fact that
    // it is destructive invisible to every client and log.
    delete: (path, handler) => register(path, "DELETE", handler),

    async handle(request, ctx) {
      const url = new URL(request.url);
      const entry = routes.get(url.pathname);

      if (!entry) return notFound(`No route for ${url.pathname}`);

      const method = request.method.toUpperCase();
      const allowed = allowedFor(entry);

      // A same-origin, non-preflight OPTIONS (no Access-Control-Request-Method)
      // never reaches handlePreflight; answer it here so the Allow header we
      // advertise is truthful. No body, no auth, no data.
      if (method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: { allow: allowed.join(", "), "cache-control": "no-store" },
        });
      }

      const handler = method === "HEAD" ? entry.get("GET") ?? entry.get("HEAD") : entry.get(method);
      if (!handler) return methodNotAllowed(request.method, allowed);

      const response = await handler(request, ctx);
      if (method !== "HEAD") return response;

      // Cloudflare's runtime drops the body of a HEAD response, but relying on
      // that makes the behaviour untestable off-platform and silently wrong in
      // any other runtime. Drop it here instead, keeping every header (CSP,
      // content-type) so a HEAD probe reports exactly what a GET would.
      return new Response(null, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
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
