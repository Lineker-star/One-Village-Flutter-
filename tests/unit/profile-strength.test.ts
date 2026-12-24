import { test } from "node:test";
import assert from "node:assert/strict";
import { profileStrength } from "../../src/lib/profileStrength.ts";
import { checkPhone } from "../../src/lib/phone.ts";

test("empty profile: nothing done", () => {
  const s = profileStrength({ photoCount: 0 });
  assert.equal(s.done, 0);
  assert.equal(s.percent, 0);
  assert.equal(s.items.find((i) => i.key === "photos")!.where, "showcase");
});

test("complete profile: everything done", () => {
  const s = profileStrength({
    avatarUrl: "a", bannerUrl: "b", description: "x".repeat(80), rateFCFA: 5000,
    whatsappNumber: "+237 690000000", languages: ["FR"], photoCount: 3,
  });
  assert.equal(s.done, s.total);
  assert.equal(s.percent, 100);
});

test("partial: short description, two photos, phone counts as contact", () => {
  const s = profileStrength({ description: "Plombier", phone: "690000000", photoCount: 2, languages: [] });
  const by = Object.fromEntries(s.items.map((i) => [i.key, i.done]));
  assert.deepEqual(by, { avatar: false, banner: false, description: false, price: false, contact: true, photos: false, languages: false });
  assert.match(s.items.find((i) => i.key === "description")!.why.fr, /^8\/80/);
});

test("phone check", () => {
  assert.deepEqual(checkPhone("  +237  690 00 00 00 "), { ok: true, value: "+237 690 00 00 00" });
  assert.deepEqual(checkPhone(""), { ok: true, value: "" });
  assert.deepEqual(checkPhone("06-abc"), { ok: false, value: "06-abc", error: "format" });
  assert.deepEqual(checkPhone("1234"), { ok: false, value: "1234", error: "length" });
});
