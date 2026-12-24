import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeText, matchesQuery, compareByRating, compareByPrice, rankRating } from "../../src/lib/browse.ts";

test("normalize: accents, case, punctuation", () => {
  assert.equal(normalizeText("  Électricien-Bâtiment, Bertoua! "), "electricien batiment bertoua");
});

test("query: words in any order, accents ignored, plural", () => {
  const text = "Électricien du bâtiment à Bertoua — installations";
  assert.ok(matchesQuery(text, "electricien"));
  assert.ok(matchesQuery(text, "bertoua electricien"));
  assert.ok(matchesQuery(text, "BATIMENT"));
  assert.ok(matchesQuery(text, "installation"));
  assert.ok(matchesQuery("Coiffeuse à domicile", "coiffeuses"));
  assert.ok(!matchesQuery(text, "plombier bertoua"));
  assert.ok(matchesQuery(text, "   "));
});

test("rating sort: reviewed first, no fake 5 stars", () => {
  const list = [
    { id: "new", rating: 5, reviewCount: 0 },
    { id: "good", rating: 4.2, reviewCount: 10 },
    { id: "great", rating: 4.8, reviewCount: 2 },
    { id: "great-more", rating: 4.8, reviewCount: 6 },
  ];
  assert.deepEqual([...list].sort(compareByRating).map((p) => p.id), ["great-more", "great", "good", "new"]);
  assert.equal(rankRating({ rating: 5, reviewCount: 0 }), 4);
  assert.equal(rankRating({ rating: 4.5, reviewCount: 1 }), 4.5);
});

test("price sort: no price stays last both ways", () => {
  const list = [{ id: "none", rateFCFA: 0 }, { id: "cheap", rateFCFA: 2000 }, { id: "dear", rateFCFA: 9000 }];
  assert.deepEqual([...list].sort(compareByPrice("asc")).map((p) => p.id), ["cheap", "dear", "none"]);
  assert.deepEqual([...list].sort(compareByPrice("desc")).map((p) => p.id), ["dear", "cheap", "none"]);
});

import { suggestCategories } from "../../src/lib/browse.ts";
import { withViewed } from "../../src/lib/recentProviders.ts";

test("category suggestions: typos and endings", () => {
  const cats = [
    { slug: "plomberie", nameFr: "Plomberie", nameEn: "Plumbing" },
    { slug: "menuiserie", nameFr: "Menuiserie", nameEn: "Carpentry" },
    { slug: "coiffure", nameFr: "Coiffure & Beauté", nameEn: "Hair & Beauty" },
  ];
  assert.deepEqual(suggestCategories("plombie", cats).map((c) => c.slug), ["plomberie"]);
  assert.deepEqual(suggestCategories("menuisiers à bertoua", cats).map((c) => c.slug), ["menuiserie"]);
  assert.deepEqual(suggestCategories("beaute", cats).map((c) => c.slug), ["coiffure"]);
  assert.deepEqual(suggestCategories("abc", cats), []);
});

test("recently viewed: newest first, no duplicates, capped", () => {
  assert.deepEqual(withViewed(["a", "b", "c"], "b"), ["b", "a", "c"]);
  assert.deepEqual(withViewed(["a", "b"], "c", 2), ["c", "a"]);
});
