// GET /sitemap.xml: the home page plus one share page (/p/<id>) per approved provider, so search
// engines can find providers by name, trade and town. It lists only providers the public browse
// list already shows (public_provider_cards), and never an admin account.
import type express from "express";

type GetDb = () => any;

const SITE = "https://www.onevillage.site";
const MAX_URLS = 5000; // well under the 50,000 a sitemap may hold

const xmlEscape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

export type SitemapEntry = { loc: string; lastmod?: string | null };

/** Pure: the XML for a list of entries. */
export function renderSitemap(entries: SitemapEntry[]): string {
  const urls = entries.map((e) => {
    const day = e.lastmod && /^\d{4}-\d{2}-\d{2}/.test(e.lastmod) ? e.lastmod.slice(0, 10) : null;
    return `  <url><loc>${xmlEscape(e.loc)}</loc>${day ? `<lastmod>${day}</lastmod>` : ""}</url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

/** Pure: the entries for provider rows, minus admin accounts and malformed ids. */
export function sitemapEntries(rows: { provider_id: string; created_at?: string | null }[], adminIds: Set<string>): SitemapEntry[] {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const seen = new Set<string>();
  const out: SitemapEntry[] = [{ loc: `${SITE}/` }];
  for (const r of rows) {
    const id = String(r.provider_id || "");
    if (!UUID.test(id) || adminIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ loc: `${SITE}/p/${id}`, lastmod: r.created_at || null });
    if (out.length >= MAX_URLS) break;
  }
  return out;
}

export function createSitemap(getDb: GetDb) {
  return async function sitemap(_req: express.Request, res: express.Response) {
    const send = (entries: SitemapEntry[], maxAge: number) => {
      res.setHeader("Cache-Control", `public, max-age=${maxAge}`);
      res.type("application/xml").send(renderSitemap(entries));
    };
    const db = getDb();
    if (!db) return send([{ loc: `${SITE}/` }], 300);
    try {
      const { data: rows, error } = await db
        .from("public_provider_cards")
        .select("provider_id, created_at")
        .order("created_at", { ascending: false })
        .limit(MAX_URLS);
      if (error) throw error;
      const ids = (rows || []).map((r: any) => r.provider_id).filter(Boolean);
      let adminIds = new Set<string>();
      if (ids.length) {
        const { data: admins, error: e2 } = await db.from("profiles").select("id").eq("role", "admin").in("id", ids);
        if (e2) throw e2; // never risk listing an admin
        adminIds = new Set((admins || []).map((a: any) => a.id));
      }
      send(sitemapEntries(rows || [], adminIds), 3600);
    } catch (e: any) {
      console.warn("sitemap:", e?.message || e);
      send([{ loc: `${SITE}/` }], 300);
    }
  };
}
