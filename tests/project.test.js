import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { assert, callWorker } from "./helpers.js";
import { memoryD1 } from "../scripts/memory-d1.mjs";
import { resetCompanionRateLimits } from "../src/routes/companion.js";
import {
  approveProject,
  createProject,
  listProjects,
  parseProjectPlan,
  projectDomain,
  renderProjectPack,
  starterFor,
  templatePlan,
  workProject,
} from "../src/lab/project.js";
import { createWork } from "../public/companion/work.js";

const PLAN_JSON = JSON.stringify({
  title: "AI brain",
  goal: "Answer in Burmese and English with memory and voice, on a phone.",
  questions: ["Who uses it?", "What must never happen?"],
  stack: ["Cloudflare Worker + D1", "Workers AI with free-pool failover", "node --test with fakes"],
  milestones: [
    { id: "research", title: "Research & decisions", detail: "Pick providers and licences." },
    { id: "spec", title: "Spec", detail: "Fix the stack." },
    { id: "files", title: "Starter files", detail: "Generate the skeleton." },
  ],
  risks: ["Starter is a skeleton."],
});

const fakeAi = (answer) => ({
  run: async (_, { messages }) =>
    /whole software project/.test(messages[0].content)
      ? { choices: [{ message: { content: answer } }] }
      : { choices: [{ message: { content: "" } }] },
});

test("project: a brain ask gets a brain plan — questions, stack, milestones, risks", () => {
  const plan = templatePlan("AI brain တစ်ခု ဆောက်မယ်");
  assert.equal(plan.domain, "brain");
  assert.match(plan.title, /AI brain/);
  assert.ok(plan.questions.length >= 3);
  assert.ok(plan.stack.some((s) => /provider/i.test(s)), "stack names the provider layer");
  assert.deepEqual(
    plan.milestones.map((m) => m.id),
    ["research", "spec", "files", "tests", "handoff", "review"]
  );
  assert.equal(projectDomain("စကားပြော အသံ လုပ်ပေး"), "voice");
  assert.equal(projectDomain("မြွေဂိမ်း"), "game");
});

test("project: model JSON is read strictly; junk falls back to the template, never to nothing", () => {
  const plan = parseProjectPlan(`here you go: ${PLAN_JSON} done`, "x");
  assert.equal(plan.title, "AI brain");
  assert.equal(plan.milestones.length, 3);
  assert.equal(parseProjectPlan("no json here", "AI brain").domain, "brain");
  const thin = parseProjectPlan('{"title":"T","milestones":[{"title":"only one"}]}', "voice system");
  assert.ok(thin.milestones.length >= 3, "too few milestones -> the template's list");
});

test("project: planning keeps one row per ask, and nothing advances without the owner's yes", async () => {
  const db = memoryD1();
  const ctx = { env: { AI: fakeAi(PLAN_JSON), DB: db }, db, options: {} };
  const { project } = await workProject(ctx, { text: "AI brain တစ်ခု ဆောက်မယ်" });
  assert.equal(project.state, "awaiting");
  assert.equal(project.approved, 0);
  assert.equal(project.current.id, "research");
  const again = await workProject(ctx, { text: "AI brain တစ်ခု ဆောက်မယ်" });
  assert.equal(again.project.id, project.id, "asked twice, planned once");
  assert.equal((await listProjects(db)).length, 1);

  let now = await approveProject(db, project.id);
  assert.deepEqual([now.approved, now.current.id], [1, "spec"]);
  now = await approveProject(db, project.id);
  now = await approveProject(db, project.id);
  assert.deepEqual([now.state, now.approved, now.current], ["done", 3, null]);
  now = await approveProject(db, project.id);
  assert.equal(now.approved, 3, "approving a finished project changes nothing");
});

test("project: no AI at all still leaves a usable template plan", async () => {
  const db = memoryD1();
  const ctx = { env: { DB: db }, db, options: {} };
  const { project } = await workProject(ctx, { text: "AI brain တစ်ခု ဆောက်မယ်" });
  assert.equal(project.plan.domain, "brain");
  assert.ok(project.plan.milestones.length >= 3);
});

test("project: the pack is a real handoff — files, ticked milestones, honest limits", async () => {
  const db = memoryD1();
  let project = await createProject(db, { text: "AI brain တစ်ခု ဆောက်မယ်", plan: templatePlan("AI brain တစ်ခု ဆောက်မယ်") });
  project = await approveProject(db, project.id);
  const pack = renderProjectPack(project);
  assert.match(pack, /### README\.md/);
  assert.match(pack, /### docs\/PLAN\.md/);
  assert.match(pack, /### docs\/DECISIONS\.md/);
  assert.match(pack, /### src\/starter\.js/);
  assert.match(pack, /### tests\/starter\.test\.js/);
  assert.match(pack, /- \[x\] \*\*Research & decisions\*\*/);
  assert.match(pack, /- \[ \] \*\*Spec & architecture\*\*/);
  assert.match(pack, /VS Code/);
  assert.match(pack, /npm run deploy:dry/);
  assert.match(pack, /nothing[\s\S]*deployed/i);
  assert.match(pack, /No secret belongs in this pack/);
});

test("project: every domain's starter code passes its own embedded tests", async () => {
  for (const ask of ["AI brain", "voice system", "memory store", "a small service"]) {
    const starter = starterFor({ text: ask, plan: templatePlan(ask) });
    const dir = await mkdtemp(path.join(tmpdir(), "jervis-project-"));
    await mkdir(path.join(dir, "src"), { recursive: true });
    await mkdir(path.join(dir, "tests"), { recursive: true });
    await writeFile(path.join(dir, starter.file), starter.code);
    await writeFile(path.join(dir, starter.testFile), starter.test);
    const out = spawnSync(process.execPath, ["--test", path.join(dir, starter.testFile)], { encoding: "utf8" });
    assert.equal(out.status, 0, `${ask}: ${out.stdout} ${out.stderr}`);
  }
});

test("project routes: behind the door, plan -> approve -> pack", async () => {
  resetCompanionRateLimits();
  const db = memoryD1();
  const env = { DB: db, AI: fakeAi(PLAN_JSON) };
  const call = async (method, path, body) => {
    const { res, text } = await callWorker(`/api/lab${path}`, { method, body, env });
    return { status: res.status, ...JSON.parse(text) };
  };
  const shut = await call("POST", "/project", { text: "AI brain တစ်ခု ဆောက်မယ်" });
  assert.equal(shut.code, "signed_out", "signed out, nothing is planned");

  const token = (await call("POST", "/main", { salt: "0".repeat(32), key: "a".repeat(64) })).token;
  const callIn = async (method, path, body) => {
    const { res, text } = await callWorker(`/api/lab${path}`, { method, body, env, headers: { "x-lab-session": token } });
    return { status: res.status, ...JSON.parse(text) };
  };
  const { project } = await callIn("POST", "/project", { text: "AI brain တစ်ခု ဆောက်မယ်" });
  assert.equal(project.plan.title, "AI brain");
  assert.equal(project.state, "awaiting");

  const approved = await callIn("POST", "/project/approve", { id: project.id });
  assert.equal(approved.project.approved, 1);

  const goals = await callIn("GET", "/goal");
  assert.equal(goals.projects.length, 1, "the goal room lists the project too");

  const pack = await callIn("POST", "/project/pack", { id: project.id });
  assert.match(pack.pack, /### docs\/PLAN\.md/);
  const missing = await callIn("POST", "/project/pack", { id: 9999 });
  assert.equal(missing.code, "not_found");
});

test("companion: 'AI brain တစ်ခု ဆောက်မယ်' becomes a project job, planned in the lab", async () => {
  const said = [];
  const kept = new Map();
  const seen = [];
  const work = createWork({
    api: async (path, body) => {
      seen.push(path);
      return {
        project: {
          id: 7,
          title: "AI brain",
          plan: { title: "AI brain", goal: "Answer well.", questions: ["Who uses it?"], stack: ["Worker + D1"], milestones: [] },
        },
      };
    },
    unlocked: () => true,
    storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
    repair: async () => {},
    tryOut: async (app) => ({ app, wide: false }),
    putNote: async () => "",
    onNews: (t) => said.push(t),
    onChange: () => {},
  });
  await work.add("build", "AI brain တစ်ခု ဆောက်မယ်");
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen, ["/project"], "a whole-system ask goes to the project builder, not one skill");
  assert.match(said[0], /စီမံကိန်း/);
  assert.equal(work.jobs[0].project.id, 7);
  assert.equal(work.jobs[0].state, "done");
});
