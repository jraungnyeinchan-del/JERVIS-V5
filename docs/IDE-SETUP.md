# IDE setup — VS Code, JetBrains, Visual Studio, and what JERVIS itself can use

An IDE is a tool for the developer editing this repository. JERVIS itself runs
as a phone page plus a Cloudflare Worker: it has no desktop operating system,
no GUI, and no shell, so no IDE can be "installed into" JERVIS or operated by
it while it talks. What can be set up — professionally, once — is the
repository so that every common editor opens it correctly, runs the same
checks, and cannot silently damage the formatting. That setup is the tooling
below.

## VS Code — the recommended editor for this stack

This project is JavaScript on Node 22 + Wrangler, which is VS Code's home
ground. The setup is already in the repo:

- `.vscode/settings.json` — 2-space indent, LF endings, no format-on-save
  (hand-formatted code; a surprise reformat would bury real changes).
- `.vscode/tasks.json` — one-click **check: syntax**, **test: all**,
  **test: voice settings**, **rehearse: local companion**, **deploy: dry run**.
- `.vscode/launch.json` — debug the current file or the test suites.
- `.vscode/extensions.json` — recommends Wrangler, EditorConfig, and the
  GitHub Pull Requests extension.
- `.devcontainer/devcontainer.json` — open the folder in a container
  (VS Code *Reopen in Container*, or GitHub Codespaces) and Node 22, git,
  the GitHub CLI, and `npm ci` are already done. On a phone, Codespaces /
  VS Code for the Web is the way to get this environment; desktop VS Code
  itself does not install on Android.

## JetBrains IDEs (WebStorm / IntelliJ IDEA)

WebStorm is a perfectly good alternative editor for this codebase on a
desktop. Shared, committed settings live in:

- `.editorconfig` at the root — JetBrains reads it natively, so indent and
  line endings match VS Code without any plugin.
- `.idea/codeStyles/` — tells the IDE to use the per-project style.
- `.run/*.run.xml` — shared run configurations: **check: syntax**,
  **test: all**, **rehearse: local companion**.

Personal IDE state (`.idea/workspace.xml`, tasks, shelf) is git-ignored; only
the shared settings above are committed.

## Visual Studio Community — not for this project

Visual Studio is a Windows/.NET environment (C#, C++, desktop and game
development). JERVIS is JavaScript deployed to Cloudflare Workers, so Visual
Studio has nothing to build or debug here. If a separate C#/.NET application
is ever started, it should be its own repository with its own tooling —
for this repo, VS Code or WebStorm is the right choice.

## The check that needs no editor at all

`.github/workflows/verify.yml` runs `npm run check`, `npm test`, and
`npm run deploy:dry` on every pull request and on pushes to `main`. That is
the same gate the VS Code tasks and JetBrains run configurations trigger
locally, enforced by the host — useful precisely because the owner works
from a phone and may go days without opening an editor.

## What "JERVIS using tools" honestly means

The deployed companion's tools are the ones wired in the Worker and the page
(web search/fetch, the skill sandbox, the lab scan and repair loop, the
on-device voice) — see `COMPANION.md` and `LAB.md`. Editor tooling improves
how safely and quickly the repository can be changed; it does not add
abilities to the talking companion, and no document here should be read as
claiming otherwise.
