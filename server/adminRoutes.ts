// Admin console API, backed by Supabase. Mounted under /api/admin.
//
// Two database clients are used on purpose:
//  - service: the service-role client, for auth users and tables without admin write policies.
//  - asAdmin: PostgREST calls made with the admin's own JWT. The booking and verification triggers
//    only accept an admin's auth.uid(), and it keeps the database's own 2FA policies in force.
import express from "express";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

type Res = express.Response;
const SUSPENDED_PREFIX = "Compte suspendu";
// Supabase has no permanent ban, so use 100 years.
const BAN_FOREVER = "876000h";

export function jwtClaims(token: string): Record<string, any> {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

function fail(res: Res, err: any, status = 500) {
  console.error("Admin API error:", err);
  res.status(status).json({ error: err?.message || "Database error." });
}

function must<T>(r: { data: T; error: any }): T {
  if (r.error) throw r.error;
  return r.data;
}

// PostgREST caps a response at 1000 rows.
async function fetchAll(page: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = must(await page(from, from + 999)) || [];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

async function names(db: SupabaseClient, ids: string[]): Promise<Map<string, { full_name: string; phone: string | null }>> {
  const map = new Map();
  const unique = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 150) {
    const rows = must(await db.from("profiles").select("id, full_name, phone").in("id", unique.slice(i, i + 150))) || [];
    rows.forEach((r: any) => map.set(r.id, r));
  }
  return map;
}

export function mapPromotedAd(row: any, who?: { full_name?: string; phone?: string | null }) {
  return {
    id: row.id,
    providerId: row.provider_id,
    providerName: who?.full_name || "Prestataire",
    providerPhone: who?.phone || "",
    mediaUrl: row.media_url,
    mediaType: row.media_type,
    placement: row.placement,
    budgetFCFA: Number(row.budget_fcfa),
    startDate: row.start_date,
    endDate: row.end_date,
    status: row.status,
    rejectionReason: row.rejection_reason || undefined,
    paymentMethod: row.payment_method || undefined,
    paymentPhone: row.payment_phone || undefined,
    impressions: row.impressions,
    clicks: row.clicks,
    createdAt: row.created_at,
  };
}

export async function withProviderNames(db: SupabaseClient, rows: any[]) {
  const who = await names(db, rows.map((r) => r.provider_id));
  return rows.map((r) => mapPromotedAd(r, who.get(r.provider_id)));
}

export function createAdminRouter(getService: () => SupabaseClient | null, supabaseUrl: () => string) {
  const r = express.Router();

  // requireAdmin has already verified the token, the admin role and 2FA.
  const service = () => {
    const c = getService();
    if (!c) throw new Error("Supabase is not configured on the server.");
    return c;
  };
  const asAdmin = (req: express.Request) =>
    createClient(supabaseUrl(), process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: req.headers.authorization! } },
    });
  const adminId = (res: Res) => res.locals.adminId as string;
  const route = (fn: (req: express.Request, res: Res) => Promise<any>) => (req: express.Request, res: Res) =>
    fn(req, res).catch((err) => fail(res, err));

  // --- Accounts ---------------------------------------------------------------------------------
  r.get("/accounts", route(async (_req, res) => {
    const db = service();
    const authUsers: any[] = [];
    for (let page = 1; ; page++) {
      const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      authUsers.push(...data.users);
      if (data.users.length < 1000) break;
    }
    const [profiles, provs] = await Promise.all([
      fetchAll((a, b) => db.from("profiles").select("id, role, full_name, phone, referral_code, city, created_at").order("created_at", { ascending: false }).range(a, b)),
      fetchAll((a, b) => db.from("service_providers").select("user_id, business_name, description_fr, base_price, rate_unit, languages, neighborhood_id, is_verified, verification_status, rejection_reason").order("user_id").range(a, b)),
    ]);
    const auth = new Map(authUsers.map((u) => [u.id, u]));
    const prov = new Map(provs.map((p) => [p.user_id, p]));
    res.json(profiles.map((p) => {
      const u: any = auth.get(p.id);
      const s: any = prov.get(p.id);
      return {
        id: p.id,
        role: p.role,
        fullName: p.full_name,
        phone: p.phone || "",
        email: u?.email || "",
        city: p.city || "",
        referralCode: p.referral_code || "",
        createdAt: p.created_at,
        lastSignInAt: u?.last_sign_in_at || null,
        isSuspended: !!u?.banned_until && new Date(u.banned_until).getTime() > Date.now(),
        provider: s ? {
          businessName: s.business_name,
          description: s.description_fr,
          rateFCFA: Number(s.base_price || 0),
          rateUnit: s.rate_unit || "jour",
          languages: s.languages || [],
          neighborhoodId: s.neighborhood_id || "",
          verified: s.is_verified,
          status: s.verification_status,
          rejectionReason: s.rejection_reason,
        } : null,
      };
    }));
  }));

  // Suspending blocks sign-in and hides the provider listing; lifting it restores the old status.
  r.post("/accounts/:id/suspend", route(async (req, res) => {
    const { id } = req.params;
    const suspend = !!req.body?.suspend;
    if (id === adminId(res)) return res.status(400).json({ error: "Vous ne pouvez pas suspendre votre propre compte." });
    const { error } = await service().auth.admin.updateUserById(id, { ban_duration: suspend ? BAN_FOREVER : "none" });
    if (error) throw error;

    const db = asAdmin(req);
    const sp: any = must(await db.from("service_providers").select("verification_status, is_verified, rejection_reason").eq("user_id", id).maybeSingle());
    const marked = !!sp?.rejection_reason?.startsWith(SUSPENDED_PREFIX);
    if (sp && suspend && !marked) {
      must(await db.from("service_providers").update({
        is_verified: false,
        verification_status: "rejected",
        rejection_reason: `${SUSPENDED_PREFIX} (${sp.verification_status})`,
      }).eq("user_id", id));
    } else if (sp && !suspend && marked) {
      const previous = /\((pending|approved|rejected)\)/.exec(sp.rejection_reason)?.[1] || "pending";
      must(await db.from("service_providers").update({
        is_verified: previous === "approved",
        verification_status: previous,
        rejection_reason: null,
      }).eq("user_id", id));
    }
    res.json({ success: true, isSuspended: suspend });
  }));

  r.post("/accounts/:id/role", route(async (req, res) => {
    const role = req.body?.role;
    if (!["client", "provider", "admin"].includes(role)) return res.status(400).json({ error: "Rôle invalide." });
    if (req.params.id === adminId(res)) return res.status(400).json({ error: "Vous ne pouvez pas changer votre propre rôle." });
    const rows = must(await service().from("profiles").update({ role, role_confirmed: true }).eq("id", req.params.id).select("id"));
    if (!rows?.length) return res.status(404).json({ error: "Compte introuvable." });
    res.json({ success: true, role });
  }));

  // Deletes the login; profile, listing, bookings and messages go with it (ON DELETE CASCADE).
  r.delete("/accounts/:id", route(async (req, res) => {
    if (req.params.id === adminId(res)) return res.status(400).json({ error: "Vous ne pouvez pas supprimer votre propre compte." });
    const { error } = await service().auth.admin.deleteUser(req.params.id);
    if (error) throw error;
    res.json({ success: true });
  }));

  r.post("/providers/:id/edit", route(async (req, res) => {
    const { id } = req.params;
    const b = req.body || {};
    const patch: Record<string, any> = {};
    if (b.businessName) patch.business_name = String(b.businessName);
    if (b.description) patch.description_fr = String(b.description);
    if (b.neighborhoodId) patch.neighborhood_id = String(b.neighborhoodId);
    if (b.rateUnit) patch.rate_unit = String(b.rateUnit);
    if (Array.isArray(b.languages)) patch.languages = b.languages.map(String);
    if (b.rateFCFA !== undefined) {
      const rate = Number(b.rateFCFA);
      if (!Number.isFinite(rate) || rate < 0) return res.status(400).json({ error: "Tarif invalide." });
      patch.base_price = rate;
      patch.has_fixed_pricing = rate > 0;
    }
    const db = asAdmin(req);
    const current: any = must(await db.from("service_providers").select("is_verified").eq("user_id", id).maybeSingle());
    if (!current) return res.status(404).json({ error: "Prestataire introuvable." });
    if (typeof b.verified === "boolean" && b.verified !== current.is_verified) {
      patch.is_verified = b.verified;
      patch.verification_status = b.verified ? "approved" : "pending";
      patch.rejection_reason = null;
    }
    if (Object.keys(patch).length) must(await db.from("service_providers").update(patch).eq("user_id", id));
    const profile: Record<string, any> = {};
    if (b.name) profile.full_name = String(b.name);
    if (b.phone) profile.phone = String(b.phone);
    if (Object.keys(profile).length) must(await service().from("profiles").update(profile).eq("id", id));
    res.json({ success: true });
  }));

  // --- Categories -------------------------------------------------------------------------------
  const listCategories = async () => {
    const rows = must(await service().from("service_categories").select("id, slug, name_fr, name_en, icon").order("name_fr")) || [];
    return rows.map((c: any) => ({ id: c.id, slug: c.slug, nameFR: c.name_fr, nameEN: c.name_en, icon: c.icon }));
  };
  r.get("/categories", route(async (_req, res) => { res.json({ categories: await listCategories() }); }));

  r.post("/categories", route(async (req, res) => {
    const nameFR = String(req.body?.nameFR || "").trim();
    const nameEN = String(req.body?.nameEN || "").trim() || nameFR;
    const slug = String(req.body?.slug || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
    if (!nameFR || !slug) return res.status(400).json({ error: "Nom et identifiant requis." });
    const { error } = await service().from("service_categories").insert({ name_fr: nameFR, name_en: nameEN, slug, icon: req.body?.icon || null });
    if (error?.code === "23505") return res.status(409).json({ error: "Cet identifiant existe déjà." });
    if (error) throw error;
    res.status(201).json(await listCategories());
  }));

  r.post("/categories/merge", route(async (req, res) => {
    const { sourceSlug, targetSlug } = req.body || {};
    if (!sourceSlug || !targetSlug || sourceSlug === targetSlug) return res.status(400).json({ error: "Choisissez deux catégories différentes." });
    const db = service();
    const cats = must(await db.from("service_categories").select("id, slug").in("slug", [sourceSlug, targetSlug])) || [];
    const source = cats.find((c: any) => c.slug === sourceSlug)?.id;
    const target = cats.find((c: any) => c.slug === targetSlug)?.id;
    if (!source || !target) return res.status(404).json({ error: "Catégorie introuvable." });

    // Copy links first (a provider may already have the target), then move the other references.
    // The source is deleted last, so a failure part-way can simply be retried.
    const links = await fetchAll((a, b) => db.from("provider_services").select("*").eq("category_id", source).order("provider_id").range(a, b));
    if (links.length) {
      must(await db.from("provider_services").upsert(
        links.map((l) => ({ ...l, category_id: target })),
        { onConflict: "provider_id,category_id", ignoreDuplicates: true }
      ));
    }
    must(await asAdmin(req).from("bookings").update({ category_id: target }).eq("category_id", source));
    for (const table of ["community_ads", "job_postings"]) {
      must(await db.from(table).update({ category_id: target }).eq("category_id", source));
    }
    must(await db.from("service_categories").delete().eq("id", source));
    res.json({ success: true, message: `${sourceSlug} fusionnée dans ${targetSlug} (${links.length} prestataire(s) déplacé(s)).` });
  }));

  // --- Bookings ---------------------------------------------------------------------------------
  r.get("/bookings", route(async (_req, res) => {
    const db = service();
    const rows = must(await db.from("bookings").select("id, client_id, provider_id, status, payment_method, agreed_price, scheduled_at, description, created_at").order("created_at", { ascending: false }).limit(500)) || [];
    const who = await names(db, rows.flatMap((b: any) => [b.client_id, b.provider_id]));
    res.json(rows.map((b: any) => ({
      id: b.id,
      status: b.status,
      customerName: who.get(b.client_id)?.full_name || "—",
      customerPhone: who.get(b.client_id)?.phone || "",
      providerName: who.get(b.provider_id)?.full_name || "—",
      providerPhone: who.get(b.provider_id)?.phone || "",
      scheduledDate: b.scheduled_at,
      agreedRateFCFA: Number(b.agreed_price),
      paymentMethod: b.payment_method,
      description: b.description,
    })));
  }));

  r.post("/bookings/:id/force-action", route(async (req, res) => {
    const status = { complete: "completed", cancel: "cancelled" }[String(req.body?.action)];
    if (!status) return res.status(400).json({ error: "Action invalide." });
    const rows = must(await asAdmin(req).from("bookings").update({ status }).eq("id", req.params.id).select("id, status"));
    if (!rows?.length) return res.status(404).json({ error: "Réservation introuvable." });
    res.json({ success: true, status });
  }));

  // --- Reviews ----------------------------------------------------------------------------------
  r.get("/reviews", route(async (_req, res) => {
    const db = service();
    const rows = must(await db.from("ratings").select("id, client_id, provider_id, stars, comment, created_at").order("created_at", { ascending: false }).limit(500)) || [];
    const who = await names(db, rows.flatMap((x: any) => [x.client_id, x.provider_id]));
    res.json(rows.map((x: any) => ({
      id: x.id,
      stars: x.stars,
      text: x.comment || "",
      createdAt: x.created_at,
      reviewerName: who.get(x.client_id)?.full_name || "—",
      providerName: who.get(x.provider_id)?.full_name || "—",
    })));
  }));

  r.delete("/reviews/:id", route(async (req, res) => {
    const db = service();
    const gone = must(await db.from("ratings").delete().eq("id", req.params.id).select("provider_id"));
    if (!gone?.length) return res.status(404).json({ error: "Avis introuvable." });
    // The stats trigger only fires on INSERT, so refresh the provider's average here.
    const providerId = gone[0].provider_id;
    const left = await fetchAll((a, b) => db.from("ratings").select("stars").eq("provider_id", providerId).order("id").range(a, b));
    const stats: Record<string, any> = { review_count: left.length };
    if (left.length) stats.average_rating = Math.round((left.reduce((n, x) => n + x.stars, 0) / left.length) * 100) / 100;
    else stats.average_rating = 5.0; // same default as the column and its trigger
    must(await db.from("service_providers").update(stats).eq("user_id", providerId));
    res.json({ success: true });
  }));

  // --- Community requests and companies ---------------------------------------------------------
  r.get("/content", route(async (_req, res) => {
    const db = service();
    const [ads, companies] = await Promise.all([
      db.from("community_ads").select("id, poster_id, title, description, status, city, created_at").order("created_at", { ascending: false }).limit(500).then(must),
      db.from("companies").select("id, owner_id, name, industry, city, created_at").order("created_at", { ascending: false }).limit(500).then(must),
    ]);
    const who = await names(db, [...(ads || []).map((a: any) => a.poster_id), ...(companies || []).map((c: any) => c.owner_id)]);
    res.json({
      ads: (ads || []).map((a: any) => ({ id: a.id, title: a.title, description: a.description, status: a.status, city: a.city, createdAt: a.created_at, author: who.get(a.poster_id)?.full_name || "—" })),
      companies: (companies || []).map((c: any) => ({ id: c.id, name: c.name, industry: c.industry, city: c.city, createdAt: c.created_at, owner: who.get(c.owner_id)?.full_name || "—" })),
    });
  }));

  r.post("/community-ads/:id/status", route(async (req, res) => {
    const status = req.body?.status;
    if (!["open", "closed"].includes(status)) return res.status(400).json({ error: "Statut invalide." });
    must(await service().from("community_ads").update({ status }).eq("id", req.params.id));
    res.json({ success: true });
  }));
  r.delete("/community-ads/:id", route(async (req, res) => {
    must(await service().from("community_ads").delete().eq("id", req.params.id));
    res.json({ success: true });
  }));
  r.delete("/companies/:id", route(async (req, res) => {
    must(await service().from("companies").delete().eq("id", req.params.id));
    res.json({ success: true });
  }));

  // --- Promoted ads -----------------------------------------------------------------------------
  r.get("/promoted-ads", route(async (_req, res) => {
    const db = service();
    const rows = must(await db.from("promoted_ads").select("*").order("created_at", { ascending: false }).limit(500)) || [];
    res.json(await withProviderNames(db, rows));
  }));

  r.post("/promoted-ads/:id/moderate", route(async (req, res) => {
    const { action, reason } = req.body || {};
    if (!["approve", "reject"].includes(action)) return res.status(400).json({ error: "Action invalide." });
    const rows = must(await service().from("promoted_ads").update({
      status: action === "approve" ? "approved" : "rejected",
      rejection_reason: action === "reject" ? String(reason || "Non conforme aux critères.").slice(0, 300) : null,
    }).eq("id", req.params.id).select("id"));
    if (!rows?.length) return res.status(404).json({ error: "Publicité introuvable." });
    res.json({ success: true });
  }));

  return r;
}
