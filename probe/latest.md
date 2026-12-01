# Probe report

Generated: 2026-12-01T18:56:51.946Z

Written by `.github/workflows/probe.yml`. It runs on a push to an `arena/**`
branch because the coding agent cannot reach Cloudflare from its sandbox.
It deploys nothing and changes no secret.

## Reachability

- `/api/health` — **200, healthy**.

| Field | Value |
|---|---|
| `service` | `jervis-v5-api` |
| `version` | `5.0.0` |
| `environment` | `production` |
| `auth.state` | `open` |
| `auth.fail_closed` | `false` |
| `shield.scope` | `durable` |
| `shield.durable_objects_bound` | `true` |
| `memory.brain` | `durable` |
| `memory.database` | `bound` |
| `owner.state` | `available` |
| `ai keyless configured` | `true` |
| `ai primary configured` | `false` |

### What those two memory fields mean

- `memory.brain: durable` — the Durable Object is bound and the brain works
  **without any database setup**. This is the one that matters on a fresh
  deployment.
- `memory.database: absent` — D1 has not been created. Facts, style rules
  and study notes read from D1, so those stay off until it exists. This is
  expected, and it is reported as a warning by `/api/selfcheck`.

## Workers AI

- **Skipped**: `missing_secrets`. Nothing was called, so this is not
  evidence that the model works or does not.

## What this report cannot tell you

- It does not exercise `/api/chat`, because that needs the owner's bearer
  token, and putting a token in a public workflow log would be worse than
  not testing.
- It does not prove a *good* answer, only a non-empty one in the right script.
- A red run means the account, the model name or the deployment needs
  attention; it does not say which.
