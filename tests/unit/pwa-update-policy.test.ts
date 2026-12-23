import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldAutoApplyUpdate, LAUNCH_WINDOW_MS, LONG_BACKGROUND_MS } from "../../src/lib/pwaUpdatePolicy.ts";

const base = { native: true, visible: true, msSinceStart: 5 * 60_000, msInBackground: 0 };

test("website never auto-reloads (keeps the banner)", () => {
  assert.equal(shouldAutoApplyUpdate({ ...base, native: false, msSinceStart: 1000 }), false);
});

test("app applies right after launch", () => {
  assert.equal(shouldAutoApplyUpdate({ ...base, msSinceStart: 3000 }), true);
  assert.equal(shouldAutoApplyUpdate({ ...base, msSinceStart: LAUNCH_WINDOW_MS + 1 }), false);
});

test("app applies when back after a long pause, not after a short one", () => {
  assert.equal(shouldAutoApplyUpdate({ ...base, msInBackground: LONG_BACKGROUND_MS }), true);
  // e.g. back from the photo picker or the camera
  assert.equal(shouldAutoApplyUpdate({ ...base, msInBackground: 30_000 }), false);
});

test("never while the page is hidden", () => {
  assert.equal(shouldAutoApplyUpdate({ ...base, visible: false, msSinceStart: 1000 }), false);
});
