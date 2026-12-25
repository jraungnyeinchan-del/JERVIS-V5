import test from "node:test";
import { readFile } from "node:fs/promises";
import { assert } from "./helpers.js";

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), "utf8");

test("ide: the dev container provisions the same Node the workflows use", async () => {
  const container = JSON.parse(await read(".devcontainer/devcontainer.json"));
  assert.match(container.image, /javascript-node:1-22-/, "Node 22, like CI and wrangler deploys");
  assert.equal(container.postCreateCommand, "npm ci");
  const extensions = container.customizations.vscode.extensions;
  assert.ok(extensions.includes("Cloudflare.wrangler"), "Wrangler is recommended inside the container too");
  assert.ok(container.forwardPorts.includes(8787), "wrangler dev port is forwarded");
});

test("ide: CI verify runs check, test, and the dry-run build — and deploys nothing", async () => {
  const wf = await read(".github/workflows/verify.yml");
  for (const command of ["npm run check", "npm test", "npm run deploy:dry"]) {
    assert.ok(wf.includes(command), `verify workflow runs ${command}`);
  }
  assert.match(wf, /pull_request:/, "the gate runs before merge");
  assert.doesNotMatch(wf, /secrets\.|wrangler deploy(?!--dry-run)|deploy\.yml/, "verify reads no secret and deploys nothing");
  assert.match(wf, /contents:\s*read/, "least-privilege token");
});

test("ide: JetBrains shares style and run configs, but keeps personal state out of git", async () => {
  const style = await read(".idea/codeStyles/Project.xml");
  assert.match(style, /ProjectCodeStyleConfiguration/);
  for (const [file, command] of [
    [".run/check.run.xml", "npm run check"],
    [".run/test-all.run.xml", "npm test"],
    [".run/rehearse.run.xml", "npm run rehearse"],
  ]) {
    const run = await read(file);
    assert.ok(run.includes(command), `${file} runs ${command}`);
    assert.ok(run.includes("$PROJECT_DIR$"), `${file} is anchored to the project root`);
  }
  const gitignore = await read(".gitignore");
  for (const ignored of [".idea/workspace.xml", ".idea/tasks.xml", "*.iml"]) {
    assert.ok(gitignore.includes(ignored), `${ignored} stays out of git`);
  }
  assert.doesNotMatch(gitignore, /^\.idea\/$/m, "the shared .idea/codeStyles is not blanket-ignored");
});

test("ide: the setup guide is honest about what an IDE can and cannot do here", async () => {
  const guide = await read("docs/IDE-SETUP.md");
  assert.match(guide, /VS Code — the recommended editor/);
  assert.match(guide, /Visual Studio Community — not for this project/);
  assert.match(guide, /no IDE can be "installed into" JERVIS/);
  assert.match(guide, /verify\.yml/);
});
