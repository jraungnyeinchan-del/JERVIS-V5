import { ok, fail } from "../http/response.js";
import { readJsonBody } from "../http/body.js";
import { requireAuth } from "../http/auth.js";
import { phraseMatches } from "../config/owner.js";
import { createAi } from "../ai/index.js";
import { ensureBuilderSchema, listArtifacts, getArtifact, saveArtifact, deleteArtifact } from "../storage/artifacts.js";
import {
  runInteractiveBuild,
  generateArtifact,
  IMPROVE_RULES,
  BUILDER_PRESETS,
  builderStatusLine,
} from "../tools/builder.js";

/**
 * THE BUILDER, AS ENDPOINTS.
 *
 *   GET    /api/builder           the code library (versions, checks, status)
 *   POST   /api/builder           build code from the owner's own words
 *   POST   /api/builder/improve   improve one stored version into the next
 *   DELETE /api/builder           forget one version, one path, or everything
 *
 * WHY WRITES NEED THE PASSPHRASE AND READS DO NOT
 * Exactly the reasoning of facts.js and style.js: the token is cached in the
 * page, so whoever holds the phone can already read. Writing persists — and
 * while built code is never replayed into the prompt (deliberate fence), a
 * write that costs model calls and fills the owner's library must be the
 * owner's decision, made by the owner's phrase.
 *
 * WHAT THIS ROUTE NEVER DOES
 * It never runs the code. Artifacts are stored, shown, copied and downloaded.
 * There is no execute button and there will not be one: generated code that a
 * server runs on request is remote code execution with extra steps.
 */

const MAX_BODY_BYTES = 8_000;

async function db(env) {
  if (!env.DB) return null;
  await ensureBuilderSchema(env.DB);
  return env.DB;
}

function phraseOk(request, env) {
  return phraseMatches(request.headers.get("x-jervis-owner-phrase") || "", env);
}

export async function getBuilderHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  const database = await db(env);
  if (!database) {
    return ok({
      artifacts: [],
      database: { configured: false },
      note: "Memory is not configured — code cannot be stored on this deployment.",
    });
  }

  const artifacts = await listArtifacts(database, { limit: 20 });
  return ok({
    artifacts: artifacts.map((a) => ({
      id: a.id,
      path: a.path,
      language: a.language,
      version: a.version,
      replaces: a.replaces,
      checks: safeParse(a.checks),
      created_at: a.created_at,
      code: a.code,
    })),
    presets: BUILDER_PRESETS,
    database: { configured: true },
    note: "Code is stored as versions: improving writes version N+1 and never overwrites.",
  });
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

export async function postBuilderHandler(request, ctx = {}) {
  const { env = {}, options = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required to build code.", {
      status: 401,
      code: "unlock_failed",
    });
  }
  const database = await db(env);
  if (!database) {
    return fail("Memory is not configured on this deployment.", {
      status: 503,
      code: "memory_not_configured",
    });
  }

  let body;
  try {
    body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  } catch {
    return fail("Invalid request", { status: 400, code: "bad_request" });
  }

  const prompt = String(body?.prompt || "").trim();
  const language = String(body?.language || "python").toLowerCase();
  if (prompt.length < 4) {
    return fail("Describe the code you want built.", { status: 400, code: "bad_request" });
  }
  if (!["python", "javascript", "json"].includes(language)) {
    return fail("Supported languages: python, javascript, json.", { status: 400, code: "bad_request" });
  }

  const run = await runInteractiveBuild({ db: database, env, options, prompt, language });
  if (!run.saved) {
    return fail(builderStatusLine(run), {
      status: 502,
      code: run.failed[0] || "build_failed",
      problems: run.problems || [],
    });
  }
  return ok({
    saved: true,
    status: builderStatusLine(run),
    artifact: run.artifact,
    path: run.path,
    language: run.language,
    provider: run.provider,
  });
}

/**
 * Improve ONE stored version by id.
 *
 * The improve pass in the nightly loop always takes the newest artifact; this
 * endpoint improves a chosen one, because the owner looking at a list knows
 * which file they want better — and the improvement lands as the next version
 * of that file with `replaces` set, so the copy they are reading stays.
 */
export async function improveBuilderHandler(request, ctx = {}) {
  const { env = {}, options = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required to improve code.", {
      status: 401,
      code: "unlock_failed",
    });
  }
  const database = await db(env);
  if (!database) {
    return fail("Memory is not configured on this deployment.", {
      status: 503,
      code: "memory_not_configured",
    });
  }

  let body;
  try {
    body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  } catch {
    return fail("Invalid request", { status: 400, code: "bad_request" });
  }

  const rawId = body?.id;
  const id =
    (typeof rawId === "number" && Number.isInteger(rawId)) ||
    (typeof rawId === "string" && /^\d+$/.test(rawId))
      ? Number(rawId)
      : NaN;
  const source = Number.isFinite(id) ? await getArtifact(database, { id }) : null;
  if (!source) {
    return fail("No such code version.", { status: 404, code: "not_found" });
  }

  const run = await improveVersion(database, { env, options, source });
  if (!run.saved) {
    return fail(builderStatusLine(run), {
      status: 502,
      code: run.failed[0] || "improve_failed",
      problems: run.problems || [],
    });
  }
  return ok({
    saved: true,
    status: builderStatusLine(run),
    artifact: run.artifact,
    path: run.path,
    language: run.language,
    provider: run.provider,
    replaces: source.id,
  });
}

/** Improve a specific version — used by the route and nothing else. */
async function improveVersion(database, { env, options, source }) {
  const out = {
    kind: "improve",
    task: `improve ${source.path} v${source.version}`,
    language: source.language,
    path: source.path,
    provider: "",
    asked: 0,
    saved: 0,
    failed: [],
    artifact: null,
    from: { id: source.id, version: source.version },
  };

  let router = null;
  try {
    router = createAi(env, options).router;
  } catch {
    router = null;
  }

  const generated = await generateArtifact({
    ai: router,
    rules: IMPROVE_RULES,
    body: `CURRENT CODE (${source.language}, ${source.path} v${source.version}):\n${source.code}`,
    language: source.language,
    path: source.path,
    task: out.task,
  });
  out.asked = generated.asked;
  out.provider = generated.provider;
  if (!generated.ok) {
    out.failed.push(...generated.failed);
    if (!generated.failed.length) out.failed.push("invalid_code");
    out.problems = generated.problems;
    return out;
  }

  const saved = await saveArtifact(database, {
    path: source.path,
    language: source.language,
    task: out.task,
    code: generated.code,
    checks: JSON.stringify(generated.checks),
    replaces: source.id,
  });
  if (saved.saved) {
    out.saved = 1;
    out.artifact = { id: saved.id, version: saved.version };
  } else {
    out.failed.push("write_failed");
  }
  return out;
}

export async function deleteBuilderHandler(request, ctx = {}) {
  const { env = {} } = ctx;
  const unauthorized = requireAuth(request, env);
  if (unauthorized) return unauthorized;

  if (!phraseOk(request, env)) {
    return fail("The owner passphrase is required to delete code.", {
      status: 401,
      code: "unlock_failed",
    });
  }
  const database = await db(env);
  if (!database) {
    return fail("Memory is not configured on this deployment.", {
      status: 503,
      code: "memory_not_configured",
    });
  }

  let body;
  try {
    body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  } catch {
    return fail("Invalid request", { status: 400, code: "bad_request" });
  }

  // Deletion is explicit: an id, a path, or { all: true }. A missing key never
  // means "everything" — the same rule the brain's reset uses. This guard is
  // load-bearing: deleteArtifact({}) with no id and no path clears the table,
  // so a request that names neither must stop here instead of reaching it.
  if (body?.all === true) {
    const cleared = await deleteArtifact(database, {});
    return ok({ removed: cleared });
  }
  // Strict: only a real integer id counts. `Number(true)` is 1 and `Number("")`
  // is 0 — coercing arbitrary JSON into an id would delete the wrong version.
  const rawId = body?.id;
  const id =
    (typeof rawId === "number" && Number.isInteger(rawId)) ||
    (typeof rawId === "string" && /^\d+$/.test(rawId))
      ? Number(rawId)
      : null;
  const path = body?.path ? String(body.path) : null;
  if (id == null && !path) {
    return fail("Name what to delete: id, path, or all.", { status: 400, code: "bad_request" });
  }
  const removed = await deleteArtifact(database, { id: id ?? undefined, path: path ?? undefined });
  if (!removed) {
    return fail("Nothing matched.", { status: 404, code: "not_found" });
  }
  return ok({ removed });
}
