// TH-* : build stamp. The theme toggle and light palette lived on the old
// page and were deleted with it (2026-12-27) — the clean page is dark-only.

import { test } from "node:test";
import assert from "node:assert/strict";

import { healthHandler } from "../src/routes/system.js";

test("TH-3: health reports which UI build is actually deployed", async () => {
  const args = {
    config: { name: "JERVIS V5", version: "5.0.0", environment: "production" },
    capabilities: {},
    routes: [],
    startedAt: Date.now(),
    env: {},
  };
  const first = await (await healthHandler({}, args)).json();
  const second = await (await healthHandler({}, args)).json();
  assert.match(first.build.ui_hash, /^[0-9a-f]{8}$/, "the stamp is a short hex hash");
  assert.strictEqual(first.build.ui_hash, second.build.ui_hash, "the stamp is stable");
});
