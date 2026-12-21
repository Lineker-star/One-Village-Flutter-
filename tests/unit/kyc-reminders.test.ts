import { test } from "node:test";
import assert from "node:assert/strict";
import { missingItems, reminderText } from "../../server/kycReminders.ts";

test("missing items follow the database rule", () => {
  assert.deepEqual(missingItems({}), ["id_number", "id_front", "id_back", "selfie", "gps"]);
  assert.deepEqual(missingItems({ id_card_number: "  ", id_card_front_url: "u/f.jpg", id_card_back_url: "u/b.jpg", selfie_url: null, kyc_latitude: 4.5, kyc_longitude: null }), ["id_number", "selfie", "gps"]);
  assert.deepEqual(missingItems({ id_card_number: "123", id_card_front_url: "a", id_card_back_url: "b", selfie_url: "c", kyc_latitude: 0, kyc_longitude: 0 }), []);
});

test("the reminder lists exactly what is missing, in the member's language", () => {
  const fr = reminderText("Amina Bello", ["selfie", "gps"], "fr", "unapproved");
  assert.match(fr.body, /^Bonjour Amina,/);
  assert.match(fr.body, /un selfie pris avec l'appareil photo avant et votre position GPS/);
  assert.match(fr.body, /ne pourra pas être approuvé/);
  const en = reminderText("", ["id_back"], "en", "approved");
  assert.match(en.body, /^Hello, /);
  assert.match(en.body, /missing a photo of the back of your ID card\./);
  assert.doesNotMatch(en.body, /cannot be approved/);
});

test("reminder e-mails escape every value placed in the HTML", async () => {
  const { reminderEmailHtml } = await import("../../server/email.ts");
  const html = reminderEmailHtml({ title: "<b>x</b>", body: "a & \"b\" <script>", cta: "Go" }, "https://x.test/?a=1&b=\"2\"", "fr");
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;b&gt;x&lt;/b&gt;"));
  assert.ok(html.includes("a &amp; &quot;b&quot; &lt;script&gt;"));
  assert.ok(html.includes('href="https://x.test/?a=1&amp;b=&quot;2&quot;"'));
});
