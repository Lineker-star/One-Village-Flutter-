// Admin console API, backed by Supabase. Mounted under /api/admin.
//
// Two database clients are used on purpose:
//  - service: the service-role client, for auth users and tables without admin write policies.
//  - asAdmin: PostgREST calls made with the admin's own JWT. The booking and verification triggers
//    only accept an admin's auth.uid(), and it keeps the database's own 2FA policies in force.
import express from "express";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { dropVerifier, isVerifier, issueClaimToken, sweepVerifiers } from "./claimRoutes.ts";
import { requireUuidParam } from "./validation.ts";
import { missingItems } from "./kycReminders.ts";
import { decisionText, missingSentence, parseMissing } from "./providerDecision.ts";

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

type Notify = (userId: string, payload: { title: string; body: string; url?: string; tag?: string }) => Promise<unknown>;

export function createAdminRouter(getService: () => SupabaseClient | null, supabaseUrl: () => string, notify?: Notify) {
  const r = express.Router();
  r.param("id", requireUuidParam); // every :id here is a row or account uuid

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

  // Every successful change is written to admin_audit_log (best effort: a missing table never
  // blocks the action itself).
  r.use((req, res, next) => {
    if (req.method === "GET") return next();
    res.on("finish", () => {
      if (res.statusCode >= 400 || req.path === "/uploads") return;
      const body = { ...(req.body || {}) };
      delete body.password;
      delete body.idCardNumber;
      service().from("admin_audit_log").insert({
        admin_id: res.locals.adminId,
        action: `${req.method} ${req.path}`,
        target: res.locals.auditTarget || req.path.split("/").filter(Boolean)[1] || null,
        details: body,
      }).then(({ error }) => error && console.warn("audit log:", error.message));
    });
    next();
  });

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
      fetchAll((a, b) => db.from("service_providers").select("user_id, business_name, description_fr, base_price, rate_unit, languages, neighborhood_id, is_verified, verification_status, rejection_reason, created_at, id_card_number, id_card_front_url, id_card_back_url, selfie_url, kyc_latitude, kyc_longitude").order("user_id").range(a, b)),
    ]);
    sweepVerifiers(db, authUsers);
    const auth = new Map(authUsers.map((u) => [u.id, u]));
    const prov = new Map(provs.map((p) => [p.user_id, p]));
    // Claim verifiers are short-lived helper accounts (see claimRoutes.ts), not members.
    res.json(profiles.filter((p) => !isVerifier(auth.get(p.id))).map((p) => {
      const u: any = auth.get(p.id);
      const s: any = prov.get(p.id);
      return {
        id: p.id,
        role: p.role,
        fullName: p.full_name,
        phone: p.phone || "",
        email: u?.app_metadata?.offline ? "" : u?.email || "",
        city: p.city || "",
        referralCode: p.referral_code || "",
        createdAt: p.created_at,
        lastSignInAt: u?.last_sign_in_at || null,
        isSuspended: !!u?.banned_until && new Date(u.banned_until).getTime() > Date.now(),
        createdByAdmin: !!u?.app_metadata?.created_by_admin,
        offline: !!u?.app_metadata?.offline,
        claimedAt: u?.app_metadata?.claimed_at || null,
        claimLinkExpiresAt: u?.app_metadata?.claim?.expires_at || null,
        claimPendingEmail: u?.app_metadata?.claim?.pending?.email || null,
        claimCodeSentAt: u?.app_metadata?.claim?.pending?.sent_at || null,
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
          createdAt: s.created_at,
          // Only the names of the missing identity items: the documents themselves never leave here.
          missing: missingItems(s),
        } : null,
      };
    }));
  }));

  // Suspending blocks sign-in and hides the provider listing; lifting it restores the old status.
  r.post("/accounts/:id/suspend", route(async (req, res) => {
    const id = String(req.params.id);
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

  // One-time link letting an offline provider set their own email and password (see claimRoutes.ts).
  // Issuing a new link replaces any earlier one. The token is returned once and only its hash kept.
  r.post("/accounts/:id/claim-link", route(async (req, res) => {
    const db = service();
    const { data, error } = await db.auth.admin.getUserById(String(req.params.id));
    if (error || !data?.user) return res.status(404).json({ error: "Compte introuvable." });
    const meta: any = data.user.app_metadata || {};
    if (!meta.created_by_admin) return res.status(400).json({ error: "Seuls les comptes créés depuis la console peuvent être réclamés." });
    if (meta.claimed_at) return res.status(409).json({ error: "Ce compte a déjà été réclamé par son propriétaire." });
    const profile: any = must(await db.from("profiles").select("role").eq("id", String(req.params.id)).maybeSingle());
    if (profile?.role === "admin") return res.status(400).json({ error: "Impossible pour un compte administrateur." });
    await dropVerifier(db, meta.claim);
    const { token, claim } = issueClaimToken();
    const { error: upd } = await db.auth.admin.updateUserById(String(req.params.id), { app_metadata: { claim } });
    if (upd) throw upd;
    res.json({ userId: String(req.params.id), token, expiresAt: claim.expires_at });
  }));

  r.delete("/accounts/:id/claim-link", route(async (req, res) => {
    const { data } = await service().auth.admin.getUserById(String(req.params.id));
    await dropVerifier(service(), (data?.user?.app_metadata as any)?.claim);
    const { error } = await service().auth.admin.updateUserById(String(req.params.id), { app_metadata: { claim: null } });
    if (error) throw error;
    res.json({ success: true });
  }));

  r.post("/accounts/:id/role", route(async (req, res) => {
    const role = req.body?.role;
    if (!["client", "provider", "admin"].includes(role)) return res.status(400).json({ error: "Rôle invalide." });
    if (String(req.params.id) === adminId(res)) return res.status(400).json({ error: "Vous ne pouvez pas changer votre propre rôle." });
    const rows = must(await service().from("profiles").update({ role, role_confirmed: true }).eq("id", String(req.params.id)).select("id"));
    if (!rows?.length) return res.status(404).json({ error: "Compte introuvable." });
    res.json({ success: true, role });
  }));

  // Deletes the login; profile, listing, bookings and messages go with it (ON DELETE CASCADE).
  r.delete("/accounts/:id", route(async (req, res) => {
    if (String(req.params.id) === adminId(res)) return res.status(400).json({ error: "Vous ne pouvez pas supprimer votre propre compte." });
    const { error } = await service().auth.admin.deleteUser(String(req.params.id));
    if (error) throw error;
    res.json({ success: true });
  }));

  r.post("/providers/:id/edit", route(async (req, res) => {
    const id = String(req.params.id);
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
    const rows = must(await asAdmin(req).from("bookings").update({ status }).eq("id", String(req.params.id)).select("id, status"));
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
    const gone = must(await db.from("ratings").delete().eq("id", String(req.params.id)).select("provider_id"));
    if (!gone?.length) return res.status(404).json({ error: "Avis introuvable." });
    // The stats trigger also runs on DELETE since 20261222120000; refreshing here keeps this
    // correct on a database without that migration.
    const providerId = gone[0].provider_id;
    const left = await fetchAll((a, b) => db.from("ratings").select("stars").eq("provider_id", providerId).order("id").range(a, b));
    const stats: Record<string, any> = { review_count: left.length };
    if (left.length) stats.average_rating = Math.round((left.reduce((n, x) => n + x.stars, 0) / left.length) * 100) / 100;
    else stats.average_rating = 5.0; // same default as the column and its trigger
    must(await db.from("service_providers").update(stats).eq("user_id", providerId));
    res.json({ success: true });
  }));

  // --- Work photos (provider-portfolio) ----------------------------------------------------------
  r.get("/portfolio", route(async (_req, res) => {
    const db = service();
    const rows = must(await db.from("provider_portfolio_items").select("id, provider_id, storage_path, caption, created_at").order("created_at", { ascending: false }).limit(200)) || [];
    const who = await names(db, rows.map((x: any) => x.provider_id));
    res.json(rows.map((x: any) => ({
      id: x.id,
      providerId: x.provider_id,
      providerName: who.get(x.provider_id)?.full_name || "—",
      caption: x.caption || "",
      createdAt: x.created_at,
      url: db.storage.from("provider-portfolio").getPublicUrl(x.storage_path).data.publicUrl,
    })));
  }));

  r.delete("/portfolio/:id", route(async (req, res) => {
    const db = service();
    const gone = must(await db.from("provider_portfolio_items").delete().eq("id", String(req.params.id)).select("provider_id, storage_path"));
    if (!gone?.length) return res.status(404).json({ error: "Photo introuvable." });
    res.locals.auditTarget = gone[0].provider_id;
    const { error } = await db.storage.from("provider-portfolio").remove([gone[0].storage_path]);
    if (error) console.warn("portfolio file left in storage:", error.message);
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
    must(await service().from("community_ads").update({ status }).eq("id", String(req.params.id)));
    res.json({ success: true });
  }));
  r.delete("/community-ads/:id", route(async (req, res) => {
    must(await service().from("community_ads").delete().eq("id", String(req.params.id)));
    res.json({ success: true });
  }));
  r.delete("/companies/:id", route(async (req, res) => {
    must(await service().from("companies").delete().eq("id", String(req.params.id)));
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
    }).eq("id", String(req.params.id)).select("id"));
    if (!rows?.length) return res.status(404).json({ error: "Publicité introuvable." });
    res.json({ success: true });
  }));

  // --- Provider verification decision ----------------------------------------------------------
  // Written with the admin's own session, so the database still refuses an approval while identity
  // items are missing, then the provider is told in their inbox and by push notification.
  r.post("/providers/:id/decision", route(async (req, res) => {
    const id = String(req.params.id);
    const approve = req.body?.approve === true;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
    if (!approve && !reason) return res.status(400).json({ error: "Indiquez la raison du rejet." });
    res.locals.auditTarget = id;

    const { data, error } = await asAdmin(req).from("service_providers")
      .update({ verification_status: approve ? "approved" : "rejected", is_verified: approve, rejection_reason: approve ? null : reason })
      .eq("user_id", id)
      .select("user_id")
      .maybeSingle();
    if (error) {
      const missing = parseMissing(error);
      if (missing) return res.status(409).json({ error: missingSentence(missing), missing });
      throw error;
    }
    if (!data) return res.status(404).json({ error: "Prestataire introuvable." });

    let notified = false;
    try {
      const db = service();
      const { data: p } = await db.from("profiles").select("full_name, preferred_language").eq("id", id).maybeSingle();
      const text = decisionText((p as any)?.full_name || "", approve, reason, (p as any)?.preferred_language === "en" ? "en" : "fr");
      const { error: noticeError } = await db.from("member_notices")
        .insert({ user_id: id, kind: "system", title: text.title, body: text.body, view: "dashboard", created_by: adminId(res) });
      if (noticeError) throw noticeError;
      notified = true;
      if (notify) await notify(id, { title: text.title, body: text.body.slice(0, 180), url: "/?view=dashboard", tag: "provider-decision" }).catch(() => {});
    } catch (err: any) {
      // The decision stands even if the message could not be sent.
      console.warn("provider decision notice:", err?.message || err);
    }
    res.json({ success: true, status: approve ? "approved" : "rejected", notified });
  }));

  // --- Overview counters ------------------------------------------------------------------------
  r.get("/stats", route(async (_req, res) => {
    const db = service();
    const count = async (table: string, filter?: (q: any) => any) => {
      let q: any = db.from(table).select("*", { count: "exact", head: true });
      if (filter) q = filter(q);
      const { count: n, error } = await q;
      if (error) {
        // A missing table (migration not applied yet) shouldn't blank the whole overview.
        console.warn(`stats: ${table}:`, error.message);
        return null;
      }
      return n ?? 0;
    };
    const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
    const [users, providers, clients, admins, newUsers, pendingIds, approved, suggestions, adsToCheck, openRequests, bookingsOpen, bookingsDone, jobsOpen, reviews] = await Promise.all([
      count("profiles"),
      count("profiles", (q) => q.eq("role", "provider")),
      count("profiles", (q) => q.eq("role", "client")),
      count("profiles", (q) => q.eq("role", "admin")),
      count("profiles", (q) => q.gte("created_at", weekAgo)),
      count("service_providers", (q) => q.eq("verification_status", "pending")),
      count("service_providers", (q) => q.eq("verification_status", "approved")),
      count("category_suggestions", (q) => q.eq("status", "pending")),
      count("promoted_ads", (q) => q.eq("status", "pending_approval")),
      count("community_ads", (q) => q.eq("status", "open")),
      count("bookings", (q) => q.in("status", ["requested", "accepted", "in_progress"])),
      count("bookings", (q) => q.eq("status", "completed")),
      count("job_postings", (q) => q.eq("status", "open")),
      count("ratings"),
    ]);
    res.json({ users, providers, clients, admins, newUsers, pendingIds, approved, suggestions, adsToCheck, openRequests, bookingsOpen, bookingsDone, jobsOpen, reviews });
  }));

  // --- Offline provider: a real account + public listing for someone who can't sign up alone ----
  r.post("/providers", route(async (req, res) => {
    const b = req.body || {};
    const str = (v: any, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
    const fullName = str(b.fullName, 120);
    const phone = str(b.phone, 30);
    const city = str(b.city, 80);
    const email = str(b.email, 200).toLowerCase();
    const descriptionFR = str(b.descriptionFR, 2000);
    const rate = Number(b.rateFCFA) || 0;
    const missing = [!fullName && "nom", !phone && "téléphone", !city && "ville", !b.categorySlug && "métier", !descriptionFR && "description"].filter(Boolean);
    if (missing.length) return res.status(400).json({ error: `Champs requis : ${missing.join(", ")}.` });
    if (email && !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: "Adresse e-mail invalide." });
    if (rate < 0 || !Number.isFinite(rate)) return res.status(400).json({ error: "Tarif invalide." });

    const db = service();
    const category: any = must(await db.from("service_categories").select("id").eq("slug", String(b.categorySlug)).maybeSingle());
    if (!category) return res.status(400).json({ error: "Métier inconnu." });

    // No email: an internal address no one can sign in with until an admin gives a real one.
    const { randomBytes, randomUUID } = await import("node:crypto");
    const loginEmail = email || `offline-${randomUUID()}@offline.onevillage.site`;
    const neighborhood = str(b.neighborhoodId, 80);
    const { data: created, error: createError } = await db.auth.admin.createUser({
      email: loginEmail,
      password: randomBytes(24).toString("base64url"),
      email_confirm: true,
      user_metadata: { full_name: fullName, phone, role: "provider", city, neighborhood },
      app_metadata: { created_by_admin: true, created_by: adminId(res), offline: !email },
    });
    if (createError) {
      const taken = /already|registered|exists/i.test(createError.message);
      return res.status(taken ? 409 : 500).json({ error: taken ? "Un compte existe déjà avec cet e-mail." : createError.message });
    }
    const id = created.user.id;

    try {
      // handle_new_user created the profile from the metadata; complete it.
      must(await db.from("profiles").update({
        full_name: fullName,
        phone,
        whatsapp_number: str(b.whatsapp, 30) || phone,
        role: "provider",
        role_confirmed: true,
        city,
        neighborhood: neighborhood || null,
      }).eq("id", id));
      const verified = b.verified !== false;
      must(await db.from("service_providers").insert({
        user_id: id,
        business_name: str(b.businessName, 120) || fullName,
        description_fr: descriptionFR,
        description_en: str(b.descriptionEN, 2000) || descriptionFR,
        address_text: str(b.address, 200) || [neighborhood, city].filter(Boolean).join(", "),
        city,
        neighborhood_id: neighborhood || null,
        is_verified: verified,
        verification_status: verified ? "approved" : "pending",
        id_card_number: str(b.idCardNumber, 40) || null,
        has_fixed_pricing: rate > 0,
        base_price: rate > 0 ? rate : null,
        currency: "XAF",
        rate_unit: str(b.rateUnit, 20) || "jour",
        languages: Array.isArray(b.languages) && b.languages.length ? b.languages.map((l: any) => String(l).slice(0, 20)) : ["FR"],
      }));
      must(await db.from("provider_services").insert({
        provider_id: id,
        category_id: category.id,
        subcategory: str(b.subcategory, 120) || null,
      }));
    } catch (err) {
      // Never leave a half-made account behind; the cascade removes the profile and listing.
      await db.auth.admin.deleteUser(id).catch(() => {});
      throw err;
    }
    res.locals.auditTarget = id;
    res.status(201).json({ id, loginEmail: email || null });
  }));

  // Signed upload slot so the admin can store photos in the new provider's own folder (storage RLS
  // only lets users write to their own folder).
  r.post("/uploads", route(async (req, res) => {
    const { userId, bucket, kind } = req.body || {};
    if (!["provider-media", "id-verification"].includes(bucket)) return res.status(400).json({ error: "Bucket invalide." });
    if (!/^[0-9a-f-]{36}$/i.test(String(userId)) || !/^[a-z_]{2,20}$/.test(String(kind))) return res.status(400).json({ error: "Paramètres invalides." });
    const path = `${userId}/${kind}-${Date.now()}.jpg`;
    const { data, error } = await service().storage.from(bucket).createSignedUploadUrl(path);
    if (error) throw error;
    const publicUrl = bucket === "provider-media" ? service().storage.from(bucket).getPublicUrl(path).data.publicUrl : null;
    res.json({ path, token: data.token, publicUrl });
  }));

  r.post("/providers/:id/media", route(async (req, res) => {
    const id = String(req.params.id);
    const b = req.body || {};
    const own = (v: any) => typeof v === "string" && v.startsWith(`${id}/`);
    const ownPublic = (v: any) => typeof v === "string" && v.includes(`/provider-media/${id}/`);
    const sp: Record<string, any> = {};
    if (ownPublic(b.bannerUrl)) sp.banner_url = b.bannerUrl;
    if (own(b.idCardFrontPath)) sp.id_card_front_url = b.idCardFrontPath;
    if (own(b.idCardBackPath)) sp.id_card_back_url = b.idCardBackPath;
    if (Object.keys(sp).length) must(await service().from("service_providers").update(sp).eq("user_id", id));
    if (ownPublic(b.avatarUrl)) must(await service().from("profiles").update({ avatar_url: b.avatarUrl }).eq("id", id));
    res.json({ success: true });
  }));

  // --- Audit log --------------------------------------------------------------------------------
  r.get("/audit", route(async (_req, res) => {
    const db = service();
    const { data, error } = await db.from("admin_audit_log").select("*").order("created_at", { ascending: false }).limit(300);
    if (error) return res.status(503).json({ error: "Journal indisponible : appliquez la migration 20261218000000_admin_audit_log.sql dans Supabase." });
    // Security events written by database triggers (20261221070000_security_audit_log.sql): role
    // changes, ID-verification decisions, booking status changes and account deletions, whoever
    // made them. Shown in the same list; skipped if the migration is not applied yet.
    const { data: security } = await db.from("audit_log").select("*").order("occurred_at", { ascending: false }).limit(300);
    const securityRows = (security || []).map((x: any) => ({
      id: `s${x.id}`,
      admin_id: x.actor_id,
      action: `SECURITY ${x.event}`,
      target: `${x.entity_table}/${x.entity_id}`,
      details: { before: x.old_value, after: x.new_value, via: x.actor_role },
      created_at: x.occurred_at,
      system: !x.actor_id,
    }));
    const all = [...(data || []), ...securityRows]
      .sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, 300);
    const who = await names(db, all.map((x: any) => x.admin_id));
    res.json(all.map((x: any) => ({
      ...x,
      adminName: x.admin_id ? who.get(x.admin_id)?.full_name || "—" : x.system ? "Système" : "Prestataire",
    })));
  }));

  return r;
}
