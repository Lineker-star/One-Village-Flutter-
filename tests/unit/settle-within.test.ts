import test from "node:test";
import assert from "node:assert/strict";
import { settleWithin } from "../../src/lib/settleWithin.ts";

test("settleWithin returns the value when it arrives in time", async () => {
  assert.equal(await settleWithin(Promise.resolve("ok"), 50, "late"), "ok");
});

test("settleWithin returns the fallback when the promise is too slow", async () => {
  const slow = new Promise((r) => setTimeout(() => r("ok"), 200));
  assert.equal(await settleWithin(slow, 20, "late"), "late");
});

test("settleWithin returns the fallback when the promise fails", async () => {
  assert.equal(await settleWithin(Promise.reject(new Error("down")), 50, null), null);
});
