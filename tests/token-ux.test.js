// TU-* : the probe can test the live site like the phone. (The page token
// tests TU-1..3 went with the root page, deleted 2026-12-27.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("TU-4: the probe can test the live site like the phone", () => {
  const yml = readFileSync(".github/workflows/probe.yml", "utf8");
  assert.match(yml, /Talk to the live site like the phone/);
  assert.match(yml, /POST "\$URL\/api\/chat"/);
  assert.match(yml, /skipped:"missing_secrets"/);
  assert.match(yml, /Verify the live UI matches this commit/);
  assert.match(yml, /rm -f probe\/chat-reply\.txt/, "raw answers are never committed — counts only");
});
