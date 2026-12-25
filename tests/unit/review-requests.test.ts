import { test } from "node:test";
import assert from "node:assert/strict";
import { adminAlertText, isMissingFunction, reviewRequestOutcome } from "../../server/reviewRequests.ts";

const complete = {
  id_card_number: "123", id_card_front_url: "u/f.jpg", id_card_back_url: "u/b.jpg", selfie_url: "u/s.jpg",
  kyc_latitude: 4.5, kyc_longitude: 13.7,
};

test("outcome: pending and complete → ready; rejected and complete → review", () => {
  assert.deepEqual(reviewRequestOutcome({ ...complete, verification_status: "pending" }), { kind: "ready" });
  assert.deepEqual(reviewRequestOutcome({ ...complete, verification_status: "rejected", rejection_reason: "photo floue" }), { kind: "review" });
});

test("outcome: approved, suspended and incomplete files are refused", () => {
  assert.deepEqual(reviewRequestOutcome({ ...complete, verification_status: "approved" }), { refused: "approved" });
  assert.deepEqual(reviewRequestOutcome({ ...complete, verification_status: "rejected", rejection_reason: "Compte suspendu (approved)" }), { refused: "suspended" });
  assert.deepEqual(reviewRequestOutcome({ ...complete, selfie_url: null, verification_status: "pending" }), { refused: "incomplete", missing: ["selfie"] });
});

test("admin alert text: name in the title, previous reason in a review request, length limits", () => {
  const ready = adminAlertText("ready", "Amina Bello", "Couture Amina", null);
  assert.equal(ready.title, "Dossier prêt à approuver : Amina Bello (Couture Amina)");
  const review = adminAlertText("review", "Paul", "Paul", "CNI illisible");
  assert.equal(review.title, "Nouvelle vérification demandée : Paul");
  assert.match(review.body, /« CNI illisible »/);
  const long = adminAlertText("ready", "x".repeat(300), null, null);
  assert.ok(long.title.length <= 120);
  assert.equal(adminAlertText("ready", "", null, null).title, "Dossier prêt à approuver : Un prestataire");
});

test("reopened file: admins are pointed to Vérifications instead of Rejetés", () => {
  assert.match(adminAlertText("review", "Paul", null, "CNI floue", true).body, /de nouveau en attente dans Vérifications/);
  assert.match(adminAlertText("review", "Paul", null, "CNI floue", false).body, /Comptes → Rejetés/);
});

test("missing database function (migration not applied) is recognised", () => {
  assert.equal(isMissingFunction({ code: "PGRST202", message: "Could not find the function public.request_provider_review" }), true);
  assert.equal(isMissingFunction({ code: "42883", message: "function public.request_provider_review() does not exist" }), true);
  assert.equal(isMissingFunction({ code: "23514", message: "Identity verification required (missing: selfie)." }), false);
});
