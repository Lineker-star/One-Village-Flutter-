import { test } from "node:test";
import assert from "node:assert/strict";
import { providerQueue, recentRegistrations, registrationCounts, sinceText, whatsappLink, type AdminAccountRow } from "../../src/lib/adminRegistrations.ts";
import { decisionText, missingSentence, parseMissing } from "../../server/providerDecision.ts";

const NOW = Date.parse("2026-12-25T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86400_000).toISOString();
const acc = (id: string, role: string, createdDaysAgo: number, provider: AdminAccountRow["provider"] = null, extra: Partial<AdminAccountRow> = {}): AdminAccountRow =>
  ({ id, role, fullName: `Membre ${id}`, phone: "", createdAt: ago(createdDaysAgo), provider, ...extra });

const accounts: AdminAccountRow[] = [
  acc("c1", "client", 0.2),
  acc("c2", "client", 3),
  acc("p-ready-new", "provider", 2, { status: "pending", createdAt: ago(2), missing: [] }),
  acc("p-ready-old", "provider", 9, { status: "pending", createdAt: ago(9), missing: [] }),
  acc("p-incomplete", "provider", 5, { status: "pending", createdAt: ago(5), missing: ["selfie"] }),
  acc("p-approved", "provider", 40, { status: "approved", createdAt: ago(40), missing: [] }),
  acc("p-unfinished", "provider", 1),
  acc("p-suspended", "provider", 4, { status: "pending", createdAt: ago(4), missing: [] }, { isSuspended: true }),
];

test("provider queue: ready, incomplete and unfinished, oldest first, suspended left out", () => {
  const q = providerQueue(accounts);
  assert.deepEqual(q.ready.map((a) => a.id), ["p-ready-old", "p-ready-new"]);
  assert.deepEqual(q.incomplete.map((a) => a.id), ["p-incomplete"]);
  assert.deepEqual(q.unfinished.map((a) => a.id), ["p-unfinished"]);
});

test("registration counts and newest first", () => {
  assert.deepEqual(registrationCounts(accounts, NOW), { day: 1, week: 6, month: 7 });
  assert.deepEqual(recentRegistrations(accounts, 3).map((a) => a.id), ["c1", "p-unfinished", "p-ready-new"]);
});

test("since text", () => {
  assert.equal(sinceText(ago(0.1), NOW), "aujourd'hui");
  assert.equal(sinceText(ago(1.2), NOW), "hier");
  assert.equal(sinceText(ago(5), NOW), "il y a 5 j");
  assert.equal(sinceText(null, NOW), "—");
});

test("WhatsApp link: Cameroon numbers get 237, short numbers none", () => {
  assert.equal(whatsappLink("6 77 12 34 56", "Bonjour"), "https://wa.me/237677123456?text=Bonjour");
  assert.equal(whatsappLink("+237 677 12 34 56", "x"), "https://wa.me/237677123456?text=x");
  assert.equal(whatsappLink("00237677123456", "x"), "https://wa.me/237677123456?text=x");
  assert.equal(whatsappLink("123", "x"), null);
  assert.equal(whatsappLink(undefined, "x"), null);
});

test("decision message: approval and rejection, French and English", () => {
  const ok = decisionText("Amina Bello", true, "", "fr");
  assert.match(ok.title, /en ligne/);
  assert.match(ok.body, /^Bonjour Amina,/);
  const no = decisionText("", false, "photo floue", "en");
  assert.match(no.body, /^Hello, /);
  assert.match(no.body, /Reason: photo floue\./);
  for (const t of [ok, no]) {
    assert.ok(t.title.length <= 120);
    assert.ok(t.body.length <= 2000);
  }
});

test("refused approval: missing items are read from the database error", () => {
  const err = { code: "23514", message: "Verification incomplete (missing: selfie, gps). Ask the provider to complete it before approval." };
  assert.deepEqual(parseMissing(err), ["selfie", "gps"]);
  assert.equal(parseMissing({ code: "42501", message: "permission denied" }), null);
  assert.equal(parseMissing(null), null);
  assert.match(missingSentence(["selfie", "gps"]), /Il manque : selfie, position GPS\./);
});
