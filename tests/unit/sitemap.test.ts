import { test } from "node:test";
import assert from "node:assert/strict";
import { renderSitemap, sitemapEntries, createSitemap } from "../../server/sitemap.ts";

const A = "11111111-2222-4333-8444-555555555555";
const B = "66666666-7777-4888-9999-aaaaaaaaaaaa";

test("entries: home first, providers, admins and bad ids left out", () => {
  const e = sitemapEntries(
    [{ provider_id: A, created_at: "2026-12-01T10:00:00Z" }, { provider_id: B }, { provider_id: "nope" }, { provider_id: A }],
    new Set([B]),
  );
  assert.deepEqual(e.map((x) => x.loc), ["https://www.onevillage.site/", `https://www.onevillage.site/p/${A}`]);
});

test("xml: escaped, lastmod is a day", () => {
  const xml = renderSitemap([{ loc: "https://x.test/?a=1&b=2", lastmod: "2026-12-01T10:00:00Z" }]);
  assert.ok(xml.startsWith(`<?xml version="1.0" encoding="UTF-8"?>`));
  assert.ok(xml.includes("<loc>https://x.test/?a=1&amp;b=2</loc><lastmod>2026-12-01</lastmod>"));
});

function fakeDb(rows: any[], admins: any[], failAdmins = false) {
  return {
    from: (table: string) => {
      const chain: any = {
        select: () => chain, order: () => chain, eq: () => chain,
        limit: async () => ({ data: rows, error: null }),
        in: async () => (failAdmins ? { data: null, error: new Error("x") } : { data: table === "profiles" ? admins : [], error: null }),
      };
      return chain;
    },
  };
}
async function run(db: any) {
  const out: any = { headers: {} };
  const res: any = { setHeader: (k: string, v: string) => { out.headers[k] = v; }, type: () => res, send: (b: string) => { out.body = b; } };
  await createSitemap(() => db)({} as any, res);
  return out;
}

test("route: lists approved providers, never admins", async () => {
  const r = await run(fakeDb([{ provider_id: A }, { provider_id: B }], [{ id: B }]));
  assert.ok(r.body.includes(`/p/${A}`));
  assert.ok(!r.body.includes(`/p/${B}`));
  assert.equal(r.headers["Cache-Control"], "public, max-age=3600");
});

test("route: if the admin check fails, only the home page is listed", async () => {
  const r = await run(fakeDb([{ provider_id: A }], [], true));
  assert.ok(!r.body.includes("/p/"));
  assert.ok(r.body.includes("<loc>https://www.onevillage.site/</loc>"));
});
