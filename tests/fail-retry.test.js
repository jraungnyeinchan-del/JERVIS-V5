// FR-* : health capabilities answer 'will JERVIS reply at all' honestly.
// (FR-1..5 pinned the root page's failure notes, deleted with that page
// 2026-12-27; the server-side honesty contract here remains.)
import { test } from "node:test";
import assert from "node:assert/strict";

import { getCapabilities } from "../src/config/app.js";

test("FR-6: health capabilities answer 'will JERVIS reply at all' honestly", () => {
  const caps = getCapabilities({});
  assert.strictEqual(typeof caps.ai_keyless.configured, "boolean");
  assert.ok(caps.ai_primary && "configured" in caps.ai_primary);
  assert.ok(caps.ai_fallback && "configured" in caps.ai_fallback);
  const withAi = getCapabilities({ AI: { run() {} } });
  assert.strictEqual(withAi.ai_keyless.configured, true, "a bound AI binding counts as configured");
});
