# Documentation map

Start here if you are lost. The current guides describe the system as it runs;
the historical reports are kept because they explain *why* something is the way
it is — they do not override the current guides.

## Current guides

| Topic | Read |
|---|---|
| Start / what exists | `START-HERE.md`, then `../README.md` |
| The companion (voice loop) | `COMPANION.md` |
| Athena voice (settings, moods, on-device Burmese) | `VOICE.md` |
| The lab, skills, learning, Main password | `LAB.md`, `OWNER-UNLOCK.md` |
| AI providers and free pools | `PROVIDERS.md`, `BRAIN.md`, `FREE-RESOURCES.md` |
| Memory setup | `MEMORY-SETUP.md` |
| Deploying | `DEPLOY-FROM-PHONE.md`, `DEPLOY-TERMUX.md`, `CLOUDFLARE-CLICKS.md`, `ROLLBACK.md` |
| Secrets | `SECRETS-3-STEPS.md` |
| Probe / seeing production from CI | `PROBE-SETUP.md` |
| Builder and teach loop | `BUILDER.md`, `TEACH-LOOP.md` |
| Owner rules and honesty checks | `OWNER-NOTE.md`, `STAGE-8.3-HONESTY-SELF-CHECK.md`, `STAGE-8-LANGUAGE-STYLE-STUDY.md` |
| Editor / IDE setup (VS Code, JetBrains, CI) | `IDE-SETUP.md` |

## Historical reports (kept, not current instructions)

Stage audits and acceptance reports (`AUDIT.md`, `STAGE-6-*.md`,
`STAGING-*.md`, `PR-2-*.md`) record what was verified at that stage. Treat
their "todo" and status lines as dated snapshots; check the current guides
and the live endpoints before acting on them.

## Editor setup

The repository is set up for VS Code (`.vscode/`, `.devcontainer/`, and
`.editorconfig` at the root) and for JetBrains IDEs (`.editorconfig`,
`.idea/codeStyles/`, `.run/`). Opening the folder in VS Code gives consistent
2-space indentation, LF endings, and one-click tasks (`check: syntax`,
`test: all`, `test: voice settings`, `rehearse: local companion`,
`deploy: dry run`); the devcontainer/Codespaces path provisions Node 22 and
runs `npm ci` automatically. No formatter runs on save by design — this
codebase is hand-formatted, and a surprise reformat would bury real changes.
GitHub Actions (`.github/workflows/verify.yml`) runs the same
check/test/dry-run gate on every pull request. See `IDE-SETUP.md` for the
full picture, including why Visual Studio is not used for this stack.
