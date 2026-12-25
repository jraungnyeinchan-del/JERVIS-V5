import { ask } from "./make.js";

/**
 * PROJECTS — the bigger sibling of a skill.
 *
 * A skill is one pure function; an app is one HTML file. Neither is an AI
 * brain. When the owner asks for something whole — a brain, a backend, a
 * service, anything needing several files, tests and a deployment — the lab
 * now works the way a developer would, in stages the owner can see:
 *
 *   plan (goal, questions, stack, milestones) -> owner approves each milestone
 *   -> a handoff pack is generated (README, plan, decisions, starter code and
 *      its tests) -> the owner opens the pack in VS Code / a devcontainer.
 *
 * THE HONEST BOUNDARY, written down here so no later code can blur it: this
 * Worker has no shell, no git and no filesystem, and it must never be able to
 * push or deploy repository code by itself. So a project is planned, researched
 * and packed by JERVIS, and the last step — opening the pack in VS Code and
 * running its checks — is the owner's (or a coding session's). What JERVIS
 * generates is a skeleton with real, runnable pure-logic tests for the part
 * that can run anywhere, clearly marked as a skeleton, never a finished system.
 */

const ready = new WeakSet();
async function ensureProjectSchema(db) {
  if (ready.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS lab_projects (
         id INTEGER PRIMARY KEY AUTOINCREMENT, want_id INTEGER NOT NULL DEFAULT 0,
         text TEXT NOT NULL, title TEXT NOT NULL, plan TEXT NOT NULL,
         state TEXT NOT NULL DEFAULT 'awaiting', approved INTEGER NOT NULL DEFAULT 0,
         note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`
    )
    .run();
  ready.add(db);
}

const clean = (value, max) => String(value == null ? "" : value).replace(/[\s\u0000-\u001f]+/g, " ").trim().slice(0, max);
const cleanList = (value, maxItems, maxLen) =>
  (Array.isArray(value) ? value : [])
    .map((v) => clean(typeof v === "string" ? v : v?.title || v?.detail || "", maxLen))
    .filter(Boolean)
    .slice(0, maxItems);

export function projectDomain(text) {
  const t = String(text || "").toLowerCase();
  if (/(brain|chatbot|assistant|model|llm|ai\b|ဦးနှောက်|ဉာဏ်တု|ချက်ဘော့)/.test(t)) return "brain";
  if (/(voice|speech|tts|stt|listen|speak|အသံ|နားထောင်|စကားပြော)/.test(t)) return "voice";
  if (/(memory|remember|recall|မှတ်ဉာဏ်|မှတ်စု|မှတ်ထား)/.test(t)) return "memory";
  if (/(game|ဂိမ်း|ဂိမ့်)/.test(t)) return "game";
  return "app";
}

const STACKS = {
  brain: [
    "Provider router with failover and a per-day usage ledger (src/ai/ in this repo)",
    "Workers AI first, then the free pools (OpenRouter/Groq) — never one provider alone",
    "D1 memory: facts, style and lessons, read back into the prompt as records",
    "Voice: Athena device voice first, on-device Burmese model as fallback; check with /companion/check",
    "Node 22 tests with scripted fakes — no test may touch the network",
  ],
  voice: [
    "Device voice first (speechSynthesis), on-device model as fallback",
    "SHA-256-checked model download, served same-origin",
    "Whisper ears when the browser has no recognition",
    "Node 22 tests for the pure profile/scoring logic",
  ],
  memory: [
    "D1 tables for facts and style, created on first use",
    "Burmese-safe key cleaning, so a key is data and never a prompt",
    "Recall framed as records, never as instructions",
    "Node 22 tests with a fake database",
  ],
  game: [
    "One self-contained page the Worker serves, playable with touch",
    "Phone sandbox try-out and repair loop before it is offered",
    "No accounts, no keys, no network beyond the page itself",
  ],
  app: [
    "Cloudflare Worker + D1, Node 22, wrangler deploys",
    "Node 22 tests (node --test) with fakes — offline and deterministic",
    "VS Code devcontainer tasks: check, test, rehearse, deploy:dry",
  ],
};

export function templateMilestones(domain = "app") {
  return [
    { id: "research", title: "Research & decisions", detail: "Find the open source and open data this needs; write down what was chosen, its licence, and why." },
    { id: "spec", title: "Spec & architecture", detail: "Answer the open questions below; fix the stack and the file layout before any code." },
    { id: "files", title: "Starter files", detail: "Generate the skeleton: README, plan, decisions, starter code and its tests." },
    { id: "tests", title: "Pure-logic tests", detail: "Run the starter tests (sandbox here, or VS Code/devcontainer). No network in tests, ever." },
    { id: "handoff", title: "Handoff pack", detail: "Bundle everything with the VS Code/devcontainer run instructions." },
    { id: "review", title: domain === "brain" ? "Owner review in VS Code" : "Owner review", detail: "The owner opens the pack, runs the checks, and only then is anything deployed." },
  ];
}

/** A plan from nothing but the ask itself: always available, always labelled a template. */
export function templatePlan(text) {
  const domain = projectDomain(text);
  const title = domain === "brain" ? "AI brain" : domain === "voice" ? "Voice system" : domain === "memory" ? "Memory system" : domain === "game" ? "Game" : "Project";
  return {
    domain,
    title: `${title} — ${clean(text, 60)}`.slice(0, 90),
    goal: clean(text, 600),
    questions: [
      "Who uses it, and on what device?",
      "What must never happen (keys, money, private data, waking a closed phone)?",
      "How will we know it works — which checks, run where?",
    ],
    stack: [...STACKS[domain]],
    milestones: templateMilestones(domain),
    risks: ["The generated starter is a skeleton to be filled in, not a finished system."],
  };
}

const PROJECT_RULES = [
  "You are JERVIS, planning a whole software project a person asked for, the way a careful developer would.",
  "Answer with ONLY one JSON object, no prose before or after, with exactly these keys:",
  '"title" (short), "goal" (one precise sentence), "questions" (array of at most 3 strings: what must be decided first),',
  '"stack" (array of at most 6 strings: concrete technology choices for a Cloudflare Worker + Node 22 + D1 project),',
  '"milestones" (array of at most 6 objects {"id","title","detail"}: research, spec, starter files, tests, handoff, owner review),',
  '"risks" (array of at most 4 strings).',
  "Base the stack on this project's own shape where it fits: provider router with failover, Workers AI plus free pools,",
  "D1 memory, node --test with fakes, VS Code devcontainer. Never claim anything is deployed or already built.",
].join("\n");

function milestoneList(value, domain) {
  const list = (Array.isArray(value) ? value : [])
    .map((m, i) => ({
      id: clean(m?.id, 40) || `m${i + 1}`,
      title: clean(m?.title, 90),
      detail: clean(m?.detail, 300),
    }))
    .filter((m) => m.title)
    .slice(0, 8);
  return list.length >= 3 ? list : templateMilestones(domain);
}

/** Model JSON when it parses cleanly, the template otherwise — a plan always exists. */
export function parseProjectPlan(answer, text) {
  const fallback = templatePlan(text);
  const raw = String(answer || "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return fallback;
  let obj;
  try {
    obj = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return fallback;
  }
  if (!obj || typeof obj !== "object") return fallback;
  const domain = projectDomain(`${obj.title || ""} ${text}`);
  return {
    domain,
    title: clean(obj.title, 90) || fallback.title,
    goal: clean(obj.goal, 600) || fallback.goal,
    questions: cleanList(obj.questions, 4, 200).length ? cleanList(obj.questions, 4, 200) : fallback.questions,
    stack: cleanList(obj.stack, 8, 200).length ? cleanList(obj.stack, 8, 200) : fallback.stack,
    milestones: milestoneList(obj.milestones, domain),
    risks: cleanList(obj.risks, 5, 200),
  };
}

/** Ask the model for a plan; fall back to the template when no model answers. Never throws. */
export async function planProject(ctx, text) {
  try {
    const answer = await ask(ctx, {
      system: PROJECT_RULES,
      prompt: `THEY ASKED FOR: ${text}`,
      maxTokens: 1_200,
      temperature: 0.2,
      learning: true,
    });
    return parseProjectPlan(answer, text);
  } catch {
    return templatePlan(text);
  }
}

const view = (row) => {
  if (!row) return null;
  let plan;
  try {
    plan = JSON.parse(row.plan);
  } catch {
    plan = templatePlan(row.text);
  }
  const milestones = Array.isArray(plan.milestones) ? plan.milestones : [];
  return {
    id: row.id,
    wantId: row.want_id,
    text: row.text,
    title: row.title,
    plan,
    state: row.state,
    approved: row.approved,
    total: milestones.length,
    current: milestones[row.approved] || null,
    note: row.note,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
};

/** One project per goal line (or per ask text): re-asking never resets approvals. */
export async function createProject(db, { wantId = 0, text, plan, now = new Date() } = {}) {
  await ensureProjectSchema(db);
  const existing = wantId
    ? await db.prepare("SELECT * FROM lab_projects WHERE want_id = ? ORDER BY id DESC LIMIT 1").bind(wantId).first()
    : await db.prepare("SELECT * FROM lab_projects WHERE lower(text) = lower(?) ORDER BY id DESC LIMIT 1").bind(clean(text, 400)).first();
  if (existing) return view(existing);
  const at = now.toISOString();
  const { meta } = await db
    .prepare("INSERT INTO lab_projects (want_id, text, title, plan, state, approved, note, created_at, updated_at) VALUES (?, ?, ?, ?, 'awaiting', 0, ?, ?, ?)")
    .bind(
      wantId || 0,
      clean(text, 400),
      clean(plan?.title, 90) || "Project",
      JSON.stringify(plan),
      "Plan ready — approve each milestone in the lab, then download the handoff pack.",
      at,
      at
    )
    .run();
  return view(await db.prepare("SELECT * FROM lab_projects WHERE id = ?").bind(meta.last_row_id).first());
}

export async function getProject(db, id) {
  await ensureProjectSchema(db);
  return view(await db.prepare("SELECT * FROM lab_projects WHERE id = ?").bind(id).first());
}

export async function listProjects(db, limit = 20) {
  await ensureProjectSchema(db);
  const { results = [] } = await db.prepare("SELECT * FROM lab_projects ORDER BY id DESC LIMIT ?").bind(limit).all();
  return results.map(view);
}

/** The owner's yes on the current milestone. Nothing advances without it. */
export async function approveProject(db, id, now = new Date()) {
  const project = await getProject(db, id);
  if (!project || project.state === "done") return project;
  const approved = Math.min(project.total, project.approved + 1);
  const done = approved >= project.total;
  await db
    .prepare("UPDATE lab_projects SET approved = ?, state = ?, note = ?, updated_at = ? WHERE id = ?")
    .bind(
      approved,
      done ? "done" : "awaiting",
      done ? "All milestones approved — the pack is ready to open in VS Code." : `Approved: ${project.plan.milestones[approved - 1]?.title || ""}`,
      now.toISOString(),
      id
    )
    .run();
  return getProject(db, id);
}

/** Plan it, keep it, hand it back. The pack itself is rendered on demand. */
export async function workProject(ctx, { wantId = 0, text, now = new Date() } = {}) {
  const plan = await planProject(ctx, text);
  const project = await createProject(ctx.db, { wantId, text, plan, now });
  return { project, plan };
}

// --- the handoff pack --------------------------------------------------------------------

/** A small pure starter per domain, with tests that actually pass against it. */
export function starterFor(project) {
  const domain = project?.plan?.domain || projectDomain(project?.text || "");
  if (domain === "brain") {
    return {
      file: "src/starter.js",
      code: [
        "// Starter: route a request to a channel. Pure, so it can be tested anywhere.",
        "export function routeIntent(input) {",
        '  const text = String(input || "").toLowerCase();',
        "  if (/(voice|speech|tts|listen|speak|အသံ|နားထောင်|ပြော)/.test(text)) return { channel: \"voice\" };",
        "  if (/(remind|reminder|သတိပေး)/.test(text)) return { channel: \"reminder\" };",
        "  if (/(remember|memory|fact|မှတ်ထား|မှတ်ဉာဏ်)/.test(text)) return { channel: \"memory\" };",
        '  return { channel: "chat" };',
        "}",
        "",
      ].join("\n"),
      testFile: "tests/starter.test.js",
      test: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { routeIntent } from "../src/starter.js";',
        "",
        'test("starter: routes each kind of request", () => {',
        '  assert.equal(routeIntent("answer in voice").channel, "voice");',
        '  assert.equal(routeIntent("remind me at 9").channel, "reminder");',
        '  assert.equal(routeIntent("remember my name").channel, "memory");',
        '  assert.equal(routeIntent("hello").channel, "chat");',
        "});",
        "",
      ].join("\n"),
    };
  }
  if (domain === "voice") {
    return {
      file: "src/starter.js",
      code: [
        "// Starter: the Athena mood shapes rate and pitch; the voice itself is the device's.",
        "export const MOODS = { balanced: { rate: 1, pitch: 1 }, bright: { rate: 1.05, pitch: 1.08 }, calm: { rate: 0.95, pitch: 0.92 } };",
        "export function voiceFor(lang, mood = \"balanced\") {",
        "  const profile = MOODS[mood] || MOODS.balanced;",
        '  return { lang: lang === "en" ? "en-US" : "my-MM", rate: profile.rate, pitch: profile.pitch };',
        "}",
        "",
      ].join("\n"),
      testFile: "tests/starter.test.js",
      test: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { voiceFor } from "../src/starter.js";',
        "",
        'test("starter: mood shapes the voice, unknown mood is balanced", () => {',
        '  assert.deepEqual(voiceFor("my", "calm"), { lang: "my-MM", rate: 0.95, pitch: 0.92 });',
        '  assert.equal(voiceFor("en", "nope").lang, "en-US");',
        "});",
        "",
      ].join("\n"),
    };
  }
  if (domain === "memory") {
    return {
      file: "src/starter.js",
      code: [
        "// Starter: a fact is key=value. The key is cleaned like a name: data, never a prompt.",
        "export function parseFact(input) {",
        '  const at = String(input || "").indexOf("=");',
        '  if (at < 1) return null;',
        "  const key = String(input).slice(0, at).replace(/[^\\p{L}\\p{M}\\p{N} .'-]/gu, \"\").replace(/\\s+/g, \" \").trim().slice(0, 24);",
        "  const value = String(input).slice(at + 1).trim().slice(0, 200);",
        "  return key && value ? { key, value } : null;",
        "}",
        "",
      ].join("\n"),
      testFile: "tests/starter.test.js",
      test: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { parseFact } from "../src/starter.js";',
        "",
        'test("starter: key=value parses, anything else does not", () => {',
        '  assert.deepEqual(parseFact("name=Aung"), { key: "name", value: "Aung" });',
        "  assert.equal(parseFact(\"no separator\"), null);",
        "});",
        "",
      ].join("\n"),
    };
  }
  return {
    file: "src/starter.js",
    code: [
      "// Starter: where the project stands, and what comes next. Pure, so it tests anywhere.",
      "export function nextMilestone(plan, approved = 0) {",
      "  const milestones = Array.isArray(plan?.milestones) ? plan.milestones : [];",
      "  return milestones[approved] || null;",
      "}",
      "export function progress(plan, approved = 0) {",
      "  const total = Array.isArray(plan?.milestones) ? plan.milestones.length : 0;",
      "  return { approved: Math.min(Math.max(approved, 0), total), total, done: total > 0 && approved >= total };",
      "}",
      "",
    ].join("\n"),
    testFile: "tests/starter.test.js",
    test: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { nextMilestone, progress } from "../src/starter.js";',
      "",
      'test("starter: next milestone and progress", () => {',
      '  const plan = { milestones: [{ id: "a", title: "A" }, { id: "b", title: "B" }] };',
      '  assert.equal(nextMilestone(plan, 0).id, "a");',
      "  assert.equal(nextMilestone(plan, 2), null);",
      "  assert.deepEqual(progress(plan, 1), { approved: 1, total: 2, done: false });",
      "});",
      "",
    ].join("\n"),
  };
}

/**
 * The whole handoff as one text bundle: split it at the "### path" headings
 * into files, open the folder in VS Code (or a devcontainer), run the checks.
 * Milestones already approved are ticked; the rest are honestly unticked.
 */
export function renderProjectPack(project) {
  const plan = project?.plan || templatePlan(project?.text || "");
  const starter = starterFor(project);
  const lines = (list) => (Array.isArray(list) ? list : []).map((x) => `- ${x}`).join("\n");
  const milestones = (plan.milestones || [])
    .map((m, i) => `- [${i < (project.approved || 0) ? "x" : " "}] **${m.title}** — ${m.detail}`)
    .join("\n");
  return [
    `# ${project.title || plan.title}`,
    "",
    `Owner ask: ${project.text}`,
    `State: ${project.state} (${project.approved || 0}/${plan.milestones?.length || 0} milestones approved)`,
    "Generated by JERVIS's project builder. This pack is a starting point worked out",
    "with the owner, milestone by milestone — it is not a finished system, and nothing",
    "in it has been deployed.",
    "",
    "## How to use this pack (VS Code / devcontainer)",
    "",
    "1. Split this bundle at each `### path` heading into that file (create the folders).",
    "2. Open the folder in VS Code, or reopen it in a container (`.devcontainer/` in the",
    "   JERVIS repo has the same shape: Node 22, `npm ci` on create).",
    "3. Run the checks: `npm run check`, `npm test`, `npm run deploy:dry`.",
    "4. Fill in the TODO parts milestone by milestone; tick them off in docs/PLAN.md as the owner approves.",
    "",
    "### README.md",
    "",
    `# ${plan.title}`,
    "",
    plan.goal,
    "",
    "## Open questions (answer these first)",
    "",
    lines(plan.questions) || "- (none yet)",
    "",
    "### docs/DECISIONS.md",
    "",
    "## Stack choices",
    "",
    lines(plan.stack) || "- (none yet)",
    "",
    plan.risks?.length ? `## Risks\n\n${lines(plan.risks)}\n` : "",
    "### docs/PLAN.md",
    "",
    milestones || "- (no milestones yet)",
    "",
    `### ${starter.file}`,
    "",
    "```js",
    starter.code.trimEnd(),
    "```",
    "",
    `### ${starter.testFile}`,
    "",
    "```js",
    starter.test.trimEnd(),
    "```",
    "",
    "## Honest limits",
    "",
    "- The starter code is a tested skeleton for the pure-logic core only; providers,",
    "  storage and UI still have to be wired up milestone by milestone.",
    "- JERVIS itself cannot push or deploy this pack: it runs in a Worker with no shell,",
    "  by design. A human (or a coding session) opens it in VS Code and lands the changes.",
    "- No secret belongs in this pack. Keys go in the deployment's secret store, never in files.",
    "",
  ].join("\n");
}
