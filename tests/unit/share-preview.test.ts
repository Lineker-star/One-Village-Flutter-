import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeHtml, previewFor, renderPreview, createSharePreview } from "../../server/sharePreview.ts";

const ID = "11111111-2222-4333-8444-555555555555";

test("preview text: name, trade, town, verified and rating", () => {
  const p = previewFor(
    { provider_id: ID, business_name: "Atelier Mballa", city: "Bertoua", average_rating: 4.5, review_count: 3, is_verified: true, description_fr: "Couture  sur\nmesure." },
    { trade: "Couture" },
  );
  assert.equal(p.title, "Atelier Mballa — Couture à Bertoua");
  assert.equal(p.description, "Prestataire vérifié · ★ 4.5 (3 avis) — Couture sur mesure.");
  assert.equal(p.target, `/?providerId=${ID}&ref=profile_share`);
  assert.match(p.image, /og-image\.jpg$/);
});

test("photo: work photo first, then banner; only https", () => {
  assert.equal(previewFor({ provider_id: ID, banner_url: "https://x.test/b.jpg" }, { photo: "https://x.test/w.jpg" }).image, "https://x.test/w.jpg");
  assert.equal(previewFor({ provider_id: ID, banner_url: "https://x.test/b.jpg" }).image, "https://x.test/b.jpg");
  assert.match(previewFor({ provider_id: ID, banner_url: "javascript:alert(1)" }).image, /og-image\.jpg$/);
});

test("everything is escaped in the page", () => {
  const html = renderPreview(previewFor({ provider_id: ID, business_name: `"><script>alert(1)</script>` }), `https://www.onevillage.site/p/${ID}`);
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.equal(escapeHtml(`a&b<'"`), "a&amp;b&lt;&#39;&quot;");
});

function fakeDb(card: any, role = "provider") {
  const q = (table: string) => {
    const chain: any = {
      select: () => chain, eq: () => chain, order: () => chain, limit: () => chain,
      maybeSingle: async () => ({ data: table === "public_provider_cards" ? card : table === "profiles" ? { role } : table === "service_categories" ? { name_fr: "Plomberie" } : null }),
    };
    return chain;
  };
  return { from: q, storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://s.test/${p}` } }) }) } };
}
async function run(db: any, id: string) {
  const out: any = { headers: {} };
  const res: any = {
    setHeader: (k: string, v: string) => { out.headers[k] = v; },
    redirect: (code: number, to: string) => { out.code = code; out.to = to; },
    type: () => res,
    send: (body: string) => { out.code = 200; out.body = body; },
  };
  await createSharePreview(() => db)({ params: { id } } as any, res);
  return out;
}

test("route: approved provider gets a preview page", async () => {
  const r = await run(fakeDb({ provider_id: ID, business_name: "Plombier Pro", city: "Douala", category_slugs: ["plomberie"], subcategories: [] }), ID);
  assert.equal(r.code, 200);
  assert.ok(r.body.includes(`<meta property="og:title" content="Plombier Pro — Plomberie à Douala">`));
  assert.ok(r.body.includes(`url=/?providerId=${ID}&amp;ref=profile_share`));
});

test("route: unknown, not approved, admin or bad id get no preview", async () => {
  assert.equal((await run(fakeDb(null), ID)).to, "/");
  assert.equal((await run(fakeDb({ provider_id: ID, business_name: "X" }, "admin"), ID)).to, "/");
  assert.equal((await run(fakeDb(null), "not-a-uuid")).to, "/");
});
