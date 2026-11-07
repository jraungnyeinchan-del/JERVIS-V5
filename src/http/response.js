/**
 * Standard JSON response helpers.
 * Every response in JERVIS V5 goes through here so the API shape is consistent.
 */

const BASE_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

export function json(data, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...BASE_HEADERS, ...headers },
  });
}

export function ok(data = {}, options = {}) {
  return json({ ok: true, ...data }, { status: 200, ...options });
}

export function fail(error, { status = 500, code = "internal_error", details } = {}) {
  const body = { ok: false, error, code };
  if (details !== undefined) body.details = details;
  return json(body, { status });
}

export function notFound(message = "Route not found") {
  return fail(message, { status: 404, code: "not_found" });
}

export function methodNotAllowed(method) {
  return fail(`Method ${method} not allowed`, { status: 405, code: "method_not_allowed" });
}
