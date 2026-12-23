import { test } from "node:test";
import assert from "node:assert/strict";
import { approximate, badgesFor, locationFor, type LocationRow } from "../../server/providerFeatures.ts";

const PROVIDER = "aaaaaaaa-0000-4000-8000-00000000000a";
const MEMBER = "aaaaaaaa-0000-4000-8000-00000000000b";
const row = (over: Partial<LocationRow> = {}): LocationRow => ({
  user_id: PROVIDER, latitude: 4.58123, longitude: 13.68789, address_text: "Rue du marché",
  show_exact_location: false, verification_status: "approved", ...over,
});

test("the approximate position is the centre of a fixed ~1 km square", () => {
  assert.deepEqual(approximate(4.58123, 13.68789), { lat: 4.585, lng: 13.685 });
  assert.deepEqual(approximate(4.58999, 13.68001), { lat: 4.585, lng: 13.685 }, "same square, same answer");
});

test("visitors and members only see the area unless the provider opted in", () => {
  const anon = locationFor(row(), null)!;
  assert.equal(anon.exact, false);
  assert.equal(anon.address, null);
  assert.equal(anon.lat, 4.585);
  const member = locationFor(row(), MEMBER)!;
  assert.equal(member.exact, false);
  assert.equal(member.address, null);
});

test("signed-in members see the exact pin when the provider chose to show it; visitors never do", () => {
  const member = locationFor(row({ show_exact_location: true }), MEMBER)!;
  assert.equal(member.exact, true);
  assert.equal(member.lat, 4.58123);
  assert.equal(member.address, "Rue du marché");
  assert.equal(locationFor(row({ show_exact_location: true }), null)!.exact, false);
});

test("the provider sees their own exact pin, even before approval; others see nothing for pending providers", () => {
  const own = locationFor(row({ verification_status: "pending" }), PROVIDER)!;
  assert.equal(own.exact, true);
  assert.equal(own.own, true);
  assert.equal(locationFor(row({ verification_status: "pending" }), MEMBER), null);
  assert.equal(locationFor(row({ latitude: null }), MEMBER), null);
});

test("badges: active within 7 Cameroon days; fast needs 3 replies with a median of an hour or less", () => {
  const today = "2026-12-22";
  assert.equal(badgesFor({ provider_id: PROVIDER, last_active_on: "2026-12-16", replies_30d: 0, median_reply_minutes: null }, today).activeThisWeek, true);
  assert.equal(badgesFor({ provider_id: PROVIDER, last_active_on: "2026-12-15", replies_30d: 0, median_reply_minutes: null }, today).activeThisWeek, false);
  assert.equal(badgesFor({ provider_id: PROVIDER, last_active_on: null, replies_30d: 3, median_reply_minutes: "42.5" }, today).fastResponder, true);
  assert.equal(badgesFor({ provider_id: PROVIDER, last_active_on: null, replies_30d: 2, median_reply_minutes: 5 }, today).fastResponder, false);
  assert.equal(badgesFor({ provider_id: PROVIDER, last_active_on: null, replies_30d: 9, median_reply_minutes: 61 }, today).fastResponder, false);
  assert.deepEqual(badgesFor(undefined, today), { activeThisWeek: false, fastResponder: false, replies30d: 0, medianReplyMinutes: null });
});
