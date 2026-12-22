import { test } from "node:test";
import assert from "node:assert/strict";
import { rankProviders, trendingScore } from "../../server/providerStats.ts";

test("a booking outweighs a conversation, which outweighs a contact tap, then a view", () => {
  assert.equal(trendingScore({ bookings: 1, chats: 0, contacts: 0, views: 0 }), 10);
  assert.equal(trendingScore({ bookings: 0, chats: 1, contacts: 0, views: 0 }), 5);
  assert.equal(trendingScore({ bookings: 0, chats: 0, contacts: 1, views: 0 }), 3);
  assert.equal(trendingScore({ bookings: 0, chats: 0, contacts: 0, views: 1 }), 1);
});

test("providers are ranked by real activity; inactive ones are left out", () => {
  const c = (bookings: number, chats: number, contacts: number, views: number) => ({ bookings, chats, contacts, views });
  const ranked = rankProviders(new Map([
    ["a", c(0, 0, 0, 12)],
    ["b", c(1, 1, 0, 0)],
    ["c", c(0, 0, 0, 0)],
    ["d", c(0, 2, 1, 0)],
  ]));
  assert.deepEqual(ranked, ["b", "d", "a"]);
});
