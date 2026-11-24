/**
 * BUILDER — JERVIS writes code, verifies it mechanically, and improves its own
 * work on a schedule. The honest version of "let it build by itself".
 *
 * WHAT THIS IS
 * A pipeline with four fixed stages:
 *
 *   1. TASK   — from a frozen list, rotated by date. The model chooses nothing.
 *   2. CODE   — the model writes code into a prompt whose rules demand code only.
 *   3. CHECK  — every artifact passes MECHANICAL checks before it is stored
 *               (balanced delimiters outside strings, no secrets, size limits,
 *               a real syntax probe where the runtime allows one). A failed
 *               check means the artifact is NOT stored — "ပြီးပြီ" is only ever
 *               said about code that passed.
 *   4. STORE  — as a new version of a path. Improvement writes version N+1 and
 *               records which version it improved; nothing is overwritten, so
 *               every change is undoable.
 *
 * WHAT THIS IS NOT (said plainly, because the owner asked for the real thing)
 *   - It does not change JERVIS's own source code. self-repair.js explains why
 *     a system that rewrites its own instructions at runtime is unauditable;
 *     nothing here contradicts that.
 *   - It does not deploy. Publishing to the internet needs an owner-held
 *     deployment key, and no part of this project will ever ask for one in chat.
 *   - It does not "get smarter". The weights never change. What improves is the
 *     code library it produces — real, inspectable, versioned code.
 *
 * THE FENCE IS THE TEACH FENCE
 * Scheduled builds use the no-signup teacher chain (Workers AI, opt-in LLM7)
 * and only frozen task strings — owner text never reaches a teacher. Generated
 * code is DATA: it is stored and shown, never parsed for instructions, never
 * injected into the system prompt.
 */

import { normalizeRequest } from "../ai/contract.js";
import { isAiError, AiErrorCode } from "../ai/errors.js";
import { findSecret } from "../self-check.js";
import { createTeacherRouter } from "./teach.js";
import { createAi } from "../ai/index.js";
import { saveArtifact, listArtifacts, getArtifact, deleteArtifact } from "../storage/artifacts.js";

/**
 * The rules every code-generation call is wrapped in. Frozen.
 * The model is told exactly one output contract: COMPLETE code, nothing else.
 *
 * "COMPLETE" IS A CHECKLIST, NOT AN ADJECTIVE (the owner's 2026-11-25 request:
 * "function စုံစုံ — with everything needed"). Each line below is something the
 * mechanical checks or the owner can look at and say yes/no to.
 */
export const CODEGEN_RULES = [
  "You are writing a code artifact that will be stored and shown to its owner.",
  "Output contract (strict):",
  "- Return ONLY the code. No markdown fences, no prose before or after, no explanations.",
  "- Every function must be COMPLETE, with everything it needs to be used today:",
  "  * a one-line docstring saying what it does, its parameters, and what it returns;",
  "  * input validation at the top (type/empty checks with a clear error message);",
  "  * explicit handling of the edge cases: empty input, zero/None/NaN where they can occur;",
  "  * no placeholders, no '...', no TODO — if a helper is needed, write it in the same file.",
  "- End with a usage example block: 3-5 real calls with real values and expected results as comments.",
  "- Keep it small: under 100 lines. Prefer the boring, dependency-free solution.",
  "- Name the failure mode each guard protects against in a short comment.",
  "- Never invent credentials, URLs or tokens. Constants are placeholders at most.",
].join("\n");

/**
 * The Code Room presets — one tap in the panel fills the prompt with a known,
 * well-specified task. Frozen for the same reason as the task ring: a preset is
 * a promise about what will be built, not a suggestion the model may rewrite.
 */
export const BUILDER_PRESETS = Object.freeze([
  {
    id: "calc",
    label: "calculator",
    language: "python",
    prompt:
      "A calculator helper module: safe_eval (digits and + - * / only), percent, " +
      "round_money, and a format_thousands function. Complete functions with " +
      "validation and usage examples.",
  },
  {
    id: "text",
    label: "text tool",
    language: "python",
    prompt:
      "A text utility module: slugify, word_count, truncate_on_word, and " +
      "highlight_diff between two short strings. Complete functions with " +
      "validation and usage examples.",
  },
  {
    id: "data",
    label: "data helper",
    language: "python",
    prompt:
      "A small data helper module: parse_csv_row (quoted commas safe), to_csv_row, " +
      "filter_rows by predicate, and a column_sum with zero-division handling. " +
      "Complete functions with validation and usage examples.",
  },
  {
    id: "game",
    label: "game logic",
    language: "javascript",
    prompt:
      "A tiny game logic module (ES module, no dependencies): a Score class with " +
      "add/reset/highScore, and pure functions for a dice roll, a chance check, and " +
      "a level threshold. Complete functions with validation and usage examples.",
  },
  {
    id: "web",
    label: "web widget",
    language: "javascript",
    prompt:
      "A tiny UI helper module (ES module, no dependencies): el() to build an " +
      "element safely with textContent only, on() for events with cleanup, and " +
      "debounce(). Complete functions with validation and usage examples.",
  },
  {
    id: "api",
    label: "API client",
    language: "javascript",
    prompt:
      "A tiny fetch wrapper module (ES module): requestJson with timeout and retry " +
      "(max 2), typed errors, and a query-string builder. Complete functions with " +
      "validation and usage examples. Never invent API keys or live URLs.",
  },
]);

/**
 * The nightly task list. Frozen: nothing at runtime may add, edit or reorder it.
 * Each task names a concrete deliverable so a run can be judged mechanically.
 */
export const BUILDER_TASKS = Object.freeze([
  {
    id: "text-util",
    language: "python",
    path: "built/text-util.py",
    task:
      "Write one small Python module: a text utility with three pure functions " +
      "(slugify, word_count, truncate_on_word) and a doctest-style example block.",
  },
  {
    id: "calc-helpers",
    language: "python",
    path: "built/calc-helpers.py",
    task:
      "Write one small Python module: calculator helper functions (safe_eval for " +
      "digits and + - * / only, percent, round_money) with example asserts.",
  },
  {
    id: "js-format",
    language: "javascript",
    path: "built/js-format.js",
    task:
      "Write one small JavaScript module (ES modules, no dependencies): formatting " +
      "helpers formatNumber, formatDateISO, clamp with a guard against NaN.",
  },
  {
    id: "js-store",
    language: "javascript",
    path: "built/js-store.js",
    task:
      "Write one small JavaScript module: a tiny key-value store class over a Map " +
      "with set/get/delete/size and a cap that evicts the oldest entry.",
  },
  {
    id: "py-data",
    language: "python",
    path: "built/py-data.py",
    task:
      "Write one small Python module: CSV row helpers (parse_row, to_row, " +
      "filter_rows) that handle quoted commas and never crash on a short row.",
  },
  {
    id: "js-check",
    language: "javascript",
    path: "built/js-check.js",
    task:
      "Write one small JavaScript module: validation helpers isEmail, isUrl, " +
      "isIsoDate with explicit failure reasons, no regular expression longer than 40 chars.",
  },
]);

/** The self-improvement prompt. Frozen, like the build tasks. */
export const IMPROVE_RULES = [
  "You are improving an existing code artifact that already passed mechanical checks.",
  "Output contract (strict):",
  "- Return ONLY the full improved code. No markdown fences, no prose.",
  "- Keep every existing public function name and behaviour.",
  "- Improve: clearer names, tighter edge-case guards, one better comment each.",
  "- Do not grow it by more than 20 lines. Do not add dependencies.",
].join("\n");

/** Two model calls per nightly run: one build, one improvement. Small on purpose. */
export const MAX_BUILDER_CALLS_PER_RUN = 2;

const EXT = { python: ".py", javascript: ".js", json: ".json" };

function isTruthy(value) {
  return value === true || value === "true" || value === "1" || value === 1;
}

/** The task of the day. Deterministic: same date, same task. */
export function resolveBuildTask({ now = new Date() } = {}) {
  const day = Math.floor(now.getTime() / 86_400_000);
  const index = ((day % BUILDER_TASKS.length) + BUILDER_TASKS.length) % BUILDER_TASKS.length;
  return BUILDER_TASKS[index];
}

/**
 * Extracts code from a model answer.
 *
 * Models love markdown fences even when told not to, so a fenced block is taken
 * as the code and the fence removed. Unfenced text is taken whole — the checks
 * downstream, not a guess here, decide whether it is really code.
 */
export function extractCode(text) {
  const source = String(text == null ? "" : text).trim();
  const fence = source.match(/```[a-zA-Z0-9+#-]*\s*\n([\s\S]*?)```/);
  if (fence) return fence[1].trim();
  // A single unterminated fence: take everything after the opener, never the
  // raw marker on screen.
  const open = source.indexOf("```");
  if (open !== -1) {
    const after = source.slice(open + 3).replace(/^[a-zA-Z0-9+#-]*\s*\n/, "");
    return after.trim();
  }
  return source;
}

/**
 * The delimiter balance scanner — LANGUAGE-AWARE.
 *
 * Counts () [] {} outside strings and comments. A model that truncates mid-file
 * almost always leaves one open — the cheapest honest truncation detector there
 * is. It reports "unbalanced" rather than pretending to be a parser.
 *
 * WHY COMMENT RULES DEPEND ON THE LANGUAGE (a bug found by audit, 2026-11-25)
 * The first version treated "#" and "//" as comment starters in EVERY language.
 * That falsely rejected real code twice over:
 *   - Python floor division: `a = (b // c) + d` — the "//" swallowed the rest
 *     of the line, the "(" looked unclosed, and valid code failed the check.
 *   - JS private fields: `class A { #n = 0; }` — the "#" swallowed the "}", and
 *     valid modern JavaScript failed the same way.
 * So: "#" opens a comment in Python only; "//" and slash-star in JavaScript
 * only; JSON has no comments at all. Triple-quoted strings are Python-only (in
 * JS, '' is a complete empty string, not the start of a triple), and backtick
 * template strings are JS-only (Python 3 has no backtick strings).
 */
export function checkBalanced(code, { language = "python" } = {}) {
  const src = String(code || "");
  const lang = String(language || "python").toLowerCase();
  const mode = lang === "javascript" || lang === "js" ? "js" : lang === "json" ? "json" : "python";
  const stack = [];
  const pairs = { ")": "(", "]": "[", "}": "{" };
  let state = "code";
  let line = 1;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === "\n") line += 1;

    if (state === "line") {
      if (ch === "\n") state = "code";
      continue;
    }
    if (state === "block") {
      if (ch === "*" && next === "/") {
        state = "code";
        i += 1;
      }
      continue;
    }
    if (state === "squote" || state === "dquote" || state === "backtick") {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      const closer = state === "squote" ? "'" : state === "dquote" ? '"' : "`";
      if (ch === closer) state = "code";
      continue;
    }
    if (state === "tquote") {
      if (ch === "'" && src[i + 1] === "'" && src[i + 2] === "'") {
        state = "code";
        i += 2;
      }
      continue;
    }
    if (state === "tdquote") {
      if (ch === '"' && src[i + 1] === '"' && src[i + 2] === '"') {
        state = "code";
        i += 2;
      }
      continue;
    }

    // code state — comments first, per language
    if (mode === "python" && ch === "#") {
      state = "line";
      continue;
    }
    if (mode === "js" && ch === "/" && next === "/") {
      state = "line";
      i += 1;
      continue;
    }
    if (mode === "js" && ch === "/" && next === "*") {
      state = "block";
      i += 1;
      continue;
    }
    // strings, per language
    if (mode === "python" && ch === "'" && src[i + 1] === "'" && src[i + 2] === "'") {
      state = "tquote";
      i += 2;
      continue;
    }
    if (mode === "python" && ch === '"' && src[i + 1] === '"' && src[i + 2] === '"') {
      state = "tdquote";
      i += 2;
      continue;
    }
    if (ch === "'" ) {
      state = "squote";
      continue;
    }
    if (ch === '"') {
      state = "dquote";
      continue;
    }
    if (mode === "js" && ch === "`") {
      state = "backtick";
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      stack.push({ ch, line });
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      const top = stack.pop();
      if (!top || top.ch !== pairs[ch]) {
        return { balanced: false, problem: `unbalanced '${ch}' near line ${line}` };
      }
    }
  }

  if (state === "block") return { balanced: false, problem: "unterminated block comment" };
  if (state === "squote" || state === "dquote" || state === "backtick") {
    return { balanced: false, problem: "unterminated string" };
  }
  if (state === "tquote" || state === "tdquote") {
    return { balanced: false, problem: "unterminated triple-quoted string" };
  }
  if (stack.length) {
    const top = stack[stack.length - 1];
    return { balanced: false, problem: `unclosed '${top.ch}' from line ${top.line}` };
  }
  return { balanced: true, problem: "" };
}

/** Language-specific "this is actually code" signals. */
const CODE_SIGNALS = {
  python: /\b(def|class|import|from|return|print|if|for|while|assert)\b/,
  javascript: /\b(function|const|let|var|class|return|import|export|if|for|while)\b|=>|;/,
  json: /[{}[\]]/,
};

/**
 * The mechanical check suite. Every artifact must pass before storage.
 *
 * @returns {{ok: boolean, problems: string[], checks: object}}
 *   `problems` is empty exactly when `ok` is true. Nothing here calls a model —
 *   the point of this function is that judgement never rests on one.
 */
export function validateArtifact(code, { language = "python" } = {}) {
  const text = String(code == null ? "" : code);
  const problems = [];
  const checks = {
    size: "fail",
    balanced: "skipped",
    code_like: "fail",
    no_secrets: "pass",
    no_fence_residue: "pass",
    syntax_probe: "skipped",
  };

  if (text.trim().length < 20) {
    problems.push("empty_or_tiny");
  } else if (text.length > 8_000) {
    problems.push("too_large");
  } else {
    checks.size = "pass";
  }

  if (/^```/.test(text.trim())) {
    checks.no_fence_residue = "fail";
    problems.push("fence_residue");
  }

  const lang = String(language || "python").toLowerCase();
  const signal = CODE_SIGNALS[lang] || CODE_SIGNALS.python;
  if (signal.test(text)) {
    checks.code_like = "pass";
  } else {
    problems.push("not_code");
  }

  const balance = checkBalanced(text, { language: lang });
  checks.balanced = balance.balanced ? "pass" : "fail";
  if (!balance.balanced) problems.push(balance.problem);

  // Reuses self-check's secret scanner so "what counts as a secret" is defined
  // exactly once in this codebase.
  if (findSecret(text)) {
    checks.no_secrets = "fail";
    problems.push("secret_pattern");
  }

  // Syntax probe where the runtime can give a real answer. `new Function` is a
  // SYNTAX check only — the result is never called. Python has no interpreter in
  // workerd, so the probe is honestly reported as skipped instead of faked.
  if (lang === "json") {
    try {
      JSON.parse(text);
      checks.syntax_probe = "pass";
    } catch (error) {
      checks.syntax_probe = "fail";
      problems.push(`json_invalid: ${error.message}`);
    }
  } else if (lang === "javascript" || lang === "js") {
    if (/\b(import|export)\b/.test(text)) {
      // Module syntax is legal code but illegal as a Function body; probing it
      // would produce a false failure. Report the skip instead.
      checks.syntax_probe = "skipped";
    } else {
      try {
        // eslint-disable-next-line no-new-func -- syntax probe, never invoked
        new Function(text);
        checks.syntax_probe = "pass";
      } catch (error) {
        checks.syntax_probe = "fail";
        problems.push(`syntax_error: ${error.message}`);
      }
    }
  }

  return { ok: problems.length === 0, problems, checks };
}

/** Builds the one user message for a code call. The rules are never negotiable. */
function buildMessage(rules, body) {
  return normalizeRequest({ messages: [{ role: "user", content: `${rules}\n\nTASK:\n${body}` }] });
}

/**
 * Generates and checks one artifact. Never stores — the caller decides, so the
 * same pipeline serves the nightly loop and the owner's on-demand builds.
 *
 * @returns {{ok, code, problems, checks, provider, task, language, path}}
 */
export async function generateArtifact({ ai, rules = CODEGEN_RULES, body, language, path, task = "" } = {}) {
  const result = {
    ok: false,
    code: "",
    problems: [],
    checks: {},
    provider: "",
    task,
    language,
    path,
    asked: 1,
    failed: [],
  };

  if (!ai || typeof ai.generate !== "function") {
    result.asked = 0;
    result.failed.push("no_teacher_configured");
    return result;
  }

  let answer;
  try {
    const completion = await ai.generate(buildMessage(rules, body));
    answer = typeof completion?.text === "string" ? completion.text : "";
    result.provider = completion?.provider || "";
  } catch (error) {
    result.failed.push(
      isAiError(error) &&
        (error.code === AiErrorCode.NOT_CONFIGURED || error.code === AiErrorCode.UNSUPPORTED)
        ? "no_teacher_configured"
        : "teacher_failed"
    );
    return result;
  }

  const code = extractCode(answer);
  const validation = validateArtifact(code, { language });
  result.code = code;
  result.problems = validation.problems;
  result.checks = validation.checks;
  result.ok = validation.ok;
  if (!validation.ok) result.failed.push("invalid_code");
  return result;
}

/** Nightly builder chain: the no-signup teachers only. Same directive as teach. */
export function createBuilderRouter(env = {}, options = {}) {
  return createTeacherRouter(env, options);
}

/**
 * One scheduled build: today's frozen task → code → checks → store.
 * Failure markers mirror teachTopic so the run report reads the same way.
 */
export async function buildTask({ db, ai, now = new Date(), task } = {}) {
  const resolved = task || resolveBuildTask({ now });
  const run = {
    kind: "build",
    task_id: resolved.id,
    task: resolved.task,
    language: resolved.language,
    path: resolved.path,
    provider: "",
    asked: 0,
    saved: 0,
    failed: [],
    artifact: null,
  };

  if (!db) {
    run.failed.push("no_database");
    return run;
  }

  const generated = await generateArtifact({
    ai,
    body: resolved.task,
    language: resolved.language,
    path: resolved.path,
    task: resolved.task,
  });
  run.asked = generated.asked;
  run.provider = generated.provider;
  if (!generated.ok) {
    run.failed.push(...generated.failed);
    if (!generated.failed.length) run.failed.push("invalid_code");
    run.problems = generated.problems;
    return run;
  }

  const saved = await saveArtifact(db, {
    path: resolved.path,
    language: resolved.language,
    task: resolved.task,
    code: generated.code,
    checks: JSON.stringify(generated.checks),
    now,
  });
  if (saved.saved) {
    run.saved = 1;
    run.artifact = { id: saved.id, version: saved.version };
  } else {
    run.failed.push(saved.reason === "no_database" ? "no_database" : "write_failed");
  }
  return run;
}

/**
 * The self-improvement pass: take the newest stored artifact, ask for an
 * improved version, check it as strictly as a new build, and store it as the
 * NEXT version — the old version stays, so "improve" is never "overwrite".
 */
export async function improveLatest({ db, ai, now = new Date() } = {}) {
  const out = {
    kind: "improve",
    from: null,
    provider: "",
    asked: 0,
    saved: 0,
    failed: [],
    artifact: null,
  };

  if (!db) {
    out.failed.push("no_database");
    return out;
  }

  const [latest] = await listArtifacts(db, { limit: 1 });
  if (!latest) {
    out.skipped = "nothing_to_improve";
    return out;
  }
  out.from = { id: latest.id, path: latest.path, version: latest.version };

  const generated = await generateArtifact({
    ai,
    rules: IMPROVE_RULES,
    body: `CURRENT CODE (${latest.language}, ${latest.path} v${latest.version}):\n${latest.code}`,
    language: latest.language,
    path: latest.path,
    task: `improve ${latest.path} v${latest.version}`,
  });
  out.asked = generated.asked;
  out.provider = generated.provider;
  if (!generated.ok) {
    out.failed.push(...generated.failed);
    if (!generated.failed.length) out.failed.push("invalid_code");
    out.problems = generated.problems;
    return out;
  }

  const saved = await saveArtifact(db, {
    path: latest.path,
    language: latest.language,
    task: `improve of v${latest.version}`,
    code: generated.code,
    checks: JSON.stringify(generated.checks),
    replaces: latest.id,
    now,
  });
  if (saved.saved) {
    out.saved = 1;
    out.artifact = { id: saved.id, version: saved.version };
  } else {
    out.failed.push(saved.reason === "no_database" ? "no_database" : "write_failed");
  }
  return out;
}

/**
 * The scheduled entry point — one build plus one improvement per night, serial
 * and capped. Runs inside the same quiet cron as study and teach.
 *
 * NEVER throws: a nightly job has nobody to show an error to, so every failure
 * is a marker in the returned report instead.
 */
export async function runBuilderSession({ db, env = {}, ai, now = new Date(), task } = {}) {
  const report = { built_at: now.toISOString(), runs: [], asked: 0, saved: 0 };

  let router = ai;
  if (!router) {
    try {
      router = createBuilderRouter(env).router;
    } catch {
      router = null;
    }
  }

  const build = await buildTask({ db, ai: router, now, task });
  report.runs.push(build);
  report.asked += build.asked;
  report.saved += build.saved;

  if (report.asked < MAX_BUILDER_CALLS_PER_RUN) {
    const improved = await improveLatest({ db, ai: router, now });
    report.runs.push(improved);
    report.asked += improved.asked;
    report.saved += improved.saved;
    report.improved = improved;
  } else {
    report.improved = { kind: "improve", failed: ["call_budget"] };
  }

  return report;
}

/**
 * An owner-requested build from the page. The prompt is the owner's own words,
 * so this uses the MAIN chat chain (same providers, same auth, same privacy
 * boundary as /api/chat) — never the teacher chain, which is for frozen tasks.
 */
export async function runInteractiveBuild({ db, env = {}, options = {}, prompt, language = "python", now = new Date() } = {}) {
  const body = String(prompt == null ? "" : prompt).trim();
  const out = {
    kind: "interactive",
    task: body.slice(0, 500),
    language,
    path: "",
    provider: "",
    asked: 0,
    saved: 0,
    failed: [],
    artifact: null,
  };
  if (!db) {
    out.failed.push("no_database");
    return out;
  }
  if (body.length < 4) {
    out.failed.push("bad_input");
    return out;
  }

  const slug =
    body
      .toLowerCase()
      .replace(/[^a-z0-9\u1000-\u109f\s-]/g, "")
      .trim()
      .split(/\s+/)
      .slice(0, 3)
      .join("-")
      .slice(0, 32) || "build";
  const date = now.toISOString().slice(0, 10);
  const ext = EXT[String(language).toLowerCase()] || ".txt";
  out.path = `built/${slug}-${date}${ext}`;

  let router = null;
  try {
    router = createAi(env, options).router;
  } catch {
    router = null;
  }

  const generated = await generateArtifact({
    ai: router,
    body,
    language,
    path: out.path,
    task: body,
  });
  out.asked = generated.asked;
  out.provider = generated.provider;
  if (!generated.ok) {
    out.failed.push(...generated.failed);
    if (!generated.failed.length) out.failed.push("invalid_code");
    out.problems = generated.problems;
    return out;
  }

  const saved = await saveArtifact(db, {
    path: out.path,
    language,
    task: body,
    code: generated.code,
    checks: JSON.stringify(generated.checks),
    now,
  });
  if (saved.saved) {
    out.saved = 1;
    out.artifact = { id: saved.id, version: saved.version };
    out.code = generated.code;
  } else {
    out.failed.push(saved.reason === "no_database" ? "no_database" : "write_failed");
  }
  return out;
}

/**
 * The one honest status line, in the owner's language. The word "ပြီးပြီ" (done)
 * appears only when a version really was stored; anything else says exactly what
 * stopped it. This function exists because the incident of 2026-11-25 was a
 * "done" that never happened.
 */
export function builderStatusLine(run) {
  if (!run) return "";
  if (run.saved) {
    const v = run.artifact ? ` v${run.artifact.version}` : "";
    return `✅ ရေးပြီး စစ်ပြီး သိမ်းပြီး — ${run.path || ""}${v}`;
  }
  if (run.skipped === "nothing_to_improve") return "တိုးတက်အောင် ပြင်စရာ မရှိသေးပါ (ကုဒ် အသစ် မရှိသေး)။";
  const why = (run.failed || []).join(", ") || "အကြောင်းပြချက် မသိရ";
  return `❌ မရေးနိုင်သေးပါ — ${why}`;
}

export { saveArtifact, listArtifacts, getArtifact, deleteArtifact };
