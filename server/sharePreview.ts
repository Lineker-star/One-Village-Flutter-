// Share links for provider profiles: GET /p/:id answers a tiny HTML page whose Open Graph tags
// give WhatsApp / Facebook / X a proper preview (name, trade, town, rating, a photo), then sends a
// person on to the profile in the app (/?providerId=…). Only what the public browse list already
// shows is used, only for approved providers, and never for an admin account.
import type express from "express";

type GetDb = () => any;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SITE = "https://www.onevillage.site";
const DEFAULT_IMAGE = `${SITE}/og-image.jpg`;

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

export type SharePreview = { title: string; description: string; image: string; target: string };

/** The preview text for one provider row (pure, so it can be tested without a database). */
export function previewFor(row: {
  provider_id: string;
  provider_name?: string | null;
  business_name?: string | null;
  description_fr?: string | null;
  banner_url?: string | null;
  city?: string | null;
  average_rating?: number | string | null;
  review_count?: number | null;
  is_verified?: boolean | null;
}, extra: { trade?: string | null; photo?: string | null } = {}): SharePreview {
  const name = (row.business_name || row.provider_name || "Prestataire").trim();
  const city = (row.city || "").trim();
  const trade = (extra.trade || "").trim();
  const where = [trade, city && `à ${city}`].filter(Boolean).join(" ");
  const rating = Number(row.average_rating || 0);
  const reviews = Number(row.review_count || 0);
  const stars = reviews > 0 && rating > 0 ? `★ ${rating.toFixed(1)} (${reviews} avis)` : "";
  const lead = [row.is_verified ? "Prestataire vérifié" : "", stars].filter(Boolean).join(" · ");
  const about = (row.description_fr || "").replace(/\s+/g, " ").trim();
  const https = (u?: string | null) => (u && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : "");
  return {
    title: clip(where ? `${name} — ${where}` : name, 90),
    description: clip([lead, about || "Contactez ce prestataire sur One Village."].filter(Boolean).join(" — "), 200),
    image: https(extra.photo) || https(row.banner_url) || DEFAULT_IMAGE,
    // ref: counted as a traffic source in the admin statistics (server/analytics.ts sourceOf).
    target: `/?providerId=${row.provider_id}&ref=profile_share`,
  };
}

export function renderPreview(p: SharePreview, url: string): string {
  const e = escapeHtml;
  const target = e(p.target);
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>${e(p.title)} · One Village</title>
<meta name="description" content="${e(p.description)}">
<meta property="og:type" content="profile">
<meta property="og:site_name" content="One Village">
<meta property="og:title" content="${e(p.title)}">
<meta property="og:description" content="${e(p.description)}">
<meta property="og:image" content="${e(p.image)}">
<meta property="og:url" content="${e(url)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${e(url)}">
<meta http-equiv="refresh" content="0; url=${target}">
</head>
<body><p><a href="${target}">Ouvrir le profil sur One Village</a></p></body>
</html>`;
}

export function createSharePreview(getDb: GetDb) {
  return async function sharePreview(req: express.Request, res: express.Response) {
    const id = String(req.params.id || "");
    if (!UUID.test(id)) return res.redirect(302, "/");
    const db = getDb();
    if (!db) return res.redirect(302, `/?providerId=${id}`);
    try {
      const [{ data: card }, { data: prof }] = await Promise.all([
        db.from("public_provider_cards")
          .select("provider_id, provider_name, business_name, description_fr, banner_url, city, average_rating, review_count, is_verified, category_slugs, subcategories")
          .eq("provider_id", id).maybeSingle(),
        db.from("profiles").select("role").eq("id", id).maybeSingle(),
      ]);
      // Not approved (not in the public view) or an admin account: no preview, just the app.
      if (!card || prof?.role === "admin") {
        res.setHeader("Cache-Control", "public, max-age=300");
        return res.redirect(302, "/");
      }
      const slug = Array.isArray(card.category_slugs) ? card.category_slugs[0] : null;
      const [{ data: cat }, { data: photo }] = await Promise.all([
        slug ? db.from("service_categories").select("name_fr").eq("slug", slug).maybeSingle() : Promise.resolve({ data: null }),
        db.from("provider_portfolio_items").select("storage_path").eq("provider_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      ]);
      const trade = (Array.isArray(card.subcategories) && card.subcategories[0]) || cat?.name_fr || null;
      const photoUrl = photo?.storage_path ? db.storage.from("provider-portfolio").getPublicUrl(photo.storage_path).data?.publicUrl : null;
      const html = renderPreview(previewFor(card, { trade, photo: photoUrl }), `${SITE}/p/${id}`);
      res.setHeader("Cache-Control", "public, max-age=600");
      res.type("html").send(html);
    } catch (e: any) {
      console.warn("share preview:", e?.message || e);
      res.redirect(302, `/?providerId=${id}`);
    }
  };
}
