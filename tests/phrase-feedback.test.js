// PF-* : the probe compares bundle-vs-bundle hashes across both workers.
// (PF-1..5 pinned verdicts on the root page, deleted 2026-12-27.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("PF-6: the probe compares bundle-vs-bundle hashes across both workers", () => {
  const yml = readFileSync(".github/workflows/probe.yml", "utf8");
  assert.match(yml, /wrangler deploy --dry-run --outdir probe-build/);
  assert.match(yml, /jervis-v5new\.jr-aungnyeinchan\.workers\.dev/);
  assert.match(yml, /ungnyeinchan\.workers\.dev/);
  assert.match(yml, /probe\/build\.json/);
});
