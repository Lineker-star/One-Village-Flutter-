/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import express from "express";
import path from "path";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import dotenv from "dotenv";
import { ServiceProvider, ServiceCategory } from "./src/types.ts";
import { createAdminRouter, jwtClaims, mapPromotedAd, withProviderNames } from "./server/adminRoutes.ts";
import { createClaimRouter } from "./server/claimRoutes.ts";
import { createAiEngine, NoAiAvailable, parseJsonObject } from "./server/ai/engine.ts";
import { createKnowledge, PromptContext } from "./server/ai/knowledge.ts";
import { createAiAdminRouter } from "./server/ai/adminRoutes.ts";
import { createKycReminderRouter } from "./server/kycReminders.ts";
import { createAnalytics, createAnalyticsAdminRouter } from "./server/analytics.ts";
import type { Turn as ChatTurn } from "./server/ai/providers.ts";
import { schemas, validateBody, imageMagicMatches } from "./server/validation.ts";
import { scrubText } from "./src/lib/scrub.ts";
import { CATEGORY_DETAILS, SUB_CATEGORIES, BERTOUA_NEIGHBORHOODS } from "./src/data/bertouaData.ts";
import { getNeighborhoodsForCity, getRegionForCity, resolveCityName } from "./src/data/cameroonCities.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import * as webpushNs from "web-push";
const webpush: typeof import("web-push") = (webpushNs as any).default || webpushNs;

// Plain dotenv.config() only ever loads a file literally named ".env", which doesn't exist in
// this project — GEMINI_API_KEY (and everything else) actually lives in .env.local, matching
// Vite's own frontend convention. Without this, the server silently ran in "mock mode" forever
// even with a real key configured, since process.env.GEMINI_API_KEY was simply never populated.
dotenv.config();
dotenv.config({ path: ".env.local", override: true });

const app = express();
app.disable("x-powered-by");
// Render (and most Node hosts) assign the actual listening port dynamically via process.env.PORT —
// binding to a hardcoded 3000 regardless would make the deployed service unreachable, since Render's
// router only forwards traffic to the port it told the app to use. 3000 remains the local-dev fallback.
const PORT = Number(process.env.PORT) || 3000;

// Vercel's edge sets X-Forwarded-For itself, so req.ip is the real client there (per-IP limits
// would otherwise see one shared address for everyone).
if (process.env.VERCEL) app.set("trust proxy", true);

// Photos for the assistant's image analysis arrive as base64 JSON; everything else stays small.
const jsonSmall = express.json();
const jsonImages = express.json({ limit: "6mb" });
app.use((req, res, next) => (req.path === "/api/ai-vision" ? jsonImages : jsonSmall)(req, res, next));

// Simple fixed-window limiter, per client IP and bucket: the AI endpoints (each call costs model
// quota) and the public counters. In-memory, so per server instance — a soft limit, not a quota.
const aiHits = new Map<string, { n: number; reset: number }>();
function aiLimited(req: express.Request, bucket: string, max: number, windowMs = 60_000): boolean {
  const key = `${bucket}:${req.ip || "?"}`;
  const now = Date.now();
  const hit = aiHits.get(key);
  if (!hit || hit.reset < now) {
    aiHits.set(key, { n: 1, reset: now + windowMs });
    if (aiHits.size > 5000) for (const [k, v] of aiHits) if (v.reset < now) aiHits.delete(k);
    return false;
  }
  hit.n += 1;
  return hit.n > max;
}

// Route middleware form of the same limiter, for public write endpoints.
const perIp = (bucket: string, max: number): express.RequestHandler => (req, res, next) =>
  aiLimited(req, bucket, max) ? res.status(429).json({ error: "Too many requests." }) : next();

const GITHUB_REPO = "Lineker-star/One-Village-Flutter-";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Constant-time comparison for shared secrets (cron bearer token).
function secretMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// --- Per-request city (One Village is nationwide) ---------------------------------------
// The client sends its active city as `x-ov-city` (URI-encoded). Everything the assistant says is
// grounded in that city instead of assuming Bertoua. AsyncLocalStorage keeps it request-scoped
// across awaits without threading a parameter through every helper.
const cityStore = new AsyncLocalStorage<string>();
app.use((req, _res, next) => {
  let raw = "";
  try {
    raw = decodeURIComponent(String(req.headers["x-ov-city"] || "")).slice(0, 60);
  } catch {
    raw = "";
  }
  const cleaned = raw.replace(/[^\p{L}\p{N}\s'’.-]/gu, "").trim();
  const city = cleaned === "ALL" ? "ALL" : resolveCityName(cleaned) || "Bertoua";
  cityStore.run(city, next);
});
/** Active city for prompts — "le Cameroun" when browsing nationwide. */
function cityNow(): string {
  const c = cityStore.getStore() || "Bertoua";
  return c === "ALL" ? "Cameroun" : c;
}
function regionLabel(lang: "fr" | "en"): string {
  const r = getRegionForCity(cityStore.getStore());
  if (!r) return lang === "en" ? "Cameroon" : "Cameroun";
  return lang === "en" ? `${r.nameEN} Region, Cameroon` : `région ${r.nameFR === "Est" || r.nameFR === "Ouest" || r.nameFR === "Extrême-Nord" ? "de l'" : "du "}${r.nameFR}, Cameroun`.replace("du Extrême", "de l'Extrême");
}
function regionLanguages(): string {
  const r = getRegionForCity(cityStore.getStore());
  return (r ? r.languages : ["Pidgin", "Ewondo", "Duala", "Fulfulde"]).join(", ");
}

// Lazy-loaded Supabase admin client, using the service role key (server-only — it must never be
// VITE_-prefixed or it would get bundled into the client). Used to verify the caller's JWT and look
// up their role directly, bypassing RLS, since this is the trusted server-side admin boundary.
let supabaseAdmin: SupabaseClient | null = null;
// Public Supabase project URL. It is safe to hardcode as a fallback (the URL is public; only the
// service-role key is secret). This keeps server-side admin working even if VITE_SUPABASE_URL is
// not exported into the serverless runtime environment — only SUPABASE_SERVICE_ROLE_KEY is needed.
const SUPABASE_URL_FALLBACK = "https://meqegazofwxrzvviixhl.supabase.co";
const supabaseUrl = () => process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || SUPABASE_URL_FALLBACK;
function getSupabaseAdmin(): SupabaseClient | null {
  if (!supabaseAdmin) {
    const url = supabaseUrl();
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!serviceRoleKey) {
      console.warn("SUPABASE_SERVICE_ROLE_KEY is not defined. Admin routes will reject all requests.");
      return null;
    }
    supabaseAdmin = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return supabaseAdmin;
}

// Verifies the Supabase JWT sent in the Authorization header server-side (via the service role
// key), then looks up that user's role in profiles. Only requests from a user whose profile has
// role = 'admin' are allowed through — replaces the old client-trusted "x-user-role" header, which
// any caller could have set to anything.
async function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: "Missing bearer token." });
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return res.status(503).json({ error: "Admin verification is not configured." });
  }

  try {
    const { data: { user }, error: userError } = await admin.auth.getUser(token);
    if (userError || !user) {
      return res.status(401).json({ error: "Invalid or expired session." });
    }

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    if (profileError || !profile || profile.role !== "admin") {
      return res.status(403).json({ error: "Admin access required." });
    }

    // Password alone is not enough: the session must have passed the TOTP step. The token's
    // signature was verified by getUser above, so its claims can be trusted.
    if (jwtClaims(token).aal !== "aal2") {
      return res.status(403).json({ error: "Two-factor authentication required.", code: "mfa_required" });
    }

    res.locals.adminId = user.id;
    next();
  } catch (err) {
    console.error("requireAdmin verification failed:", err);
    res.status(500).json({ error: "Admin verification failed." });
  }
}

// --- AI assistant ------------------------------------------------------------------------------
// Keys, settings and the knowledge base are managed from the admin console (Assistant IA tab); see
// server/ai/. GEMINI_API_KEY / COARENA_API_KEY still work, tried after the console's keys.
const aiEngine = createAiEngine(getSupabaseAdmin);
const aiKnowledge = createKnowledge({
  getDb: getSupabaseAdmin,
  categoryBlock: (live) => buildCategoryContextBlock(live),
  neighborhoods: (city) => (getNeighborhoodsForCity(city) || []).map((n: any) => n.name || n.label || n.id).filter(Boolean),
  regionLabel,
  regionLanguages,
});
// Must come before the general /api/admin router: that one writes request bodies to the audit log,
// and an API key must never be stored in clear.
app.use("/api/admin/ai", requireAdmin, createAiAdminRouter(getSupabaseAdmin, aiEngine, aiKnowledge));
// Identity-verification reminders to providers (inbox + push + e-mail).
app.use("/api/admin/kyc-reminders", requireAdmin, createKycReminderRouter(
  getSupabaseAdmin,
  (userId, payload) => sendPushToUser(userId, payload),
  () => process.env.PUBLIC_SITE_URL || "https://www.onevillage.site",
));
// Site analytics summary (visits, downloads, engagement).
app.use("/api/admin/analytics", requireAdmin, createAnalyticsAdminRouter(getSupabaseAdmin, GITHUB_REPO));
app.use("/api/admin", requireAdmin, createAdminRouter(getSupabaseAdmin, supabaseUrl));
// Public: offline providers claiming the account an admin created for them.
app.use("/api/claim", createClaimRouter(getSupabaseAdmin, supabaseUrl));

// Builds a French-language summary of the category/sub-category list so AI prompts are grounded in
// what actually exists in the app instead of relying on Gemini's own (potentially incomplete or
// hallucinated) idea of what's available. Prefers the live list (aiKnowledge.liveCategories);
// falls back to the static built-in ServiceCategory enum only when Supabase isn't reachable.
function buildCategoryContextBlock(liveCategories: Array<{ slug: string; nameFr: string; nameEn: string }>): string {
  const slugs = liveCategories.length > 0 ? liveCategories.map((c) => c.slug) : Object.values(ServiceCategory);
  return slugs
    .map((slug) => {
      const builtIn = CATEGORY_DETAILS[slug as ServiceCategory] as { nameFR: string; descriptionFR: string } | undefined;
      const live = liveCategories.find((c) => c.slug === slug);
      const nameFr = builtIn?.nameFR || live?.nameFr || slug;
      const descriptionFr = builtIn?.descriptionFR || nameFr;
      const subs = SUB_CATEGORIES.filter((s) => s.cat === slug).map((s) => s.labelFR.replace(/[^\p{L}\s&/()'-]/gu, "").trim());
      return `- ${slug} (${nameFr}): ${descriptionFr}${subs.length ? ` — métiers spécifiques : ${subs.join(", ")}` : ""}`;
    })
    .join("\n");
}

// In-Memory Database
const providers: ServiceProvider[] = [
  {
    id: "p1",
    name: "Jean-Pierre Ndouan",
    businessName: "Agro-Est Services",
    phone: "+237 677 89 45 12",
    whatsappNumber: "+237 677 89 45 12",
    category: ServiceCategory.AGRICULTURE,
    neighborhoodId: "ndouan",
    rateFCFA: 5000,
    rateUnit: "jour",
    description: "Expert en préparation de sols pour le manioc et le cacao. Je prépare vos champs avec soin pour la saison des pluies.",
    languages: ["FR", "Gbaya", "Makaa"],
    rating: 4.8,
    reviewCount: 24,
    verified: true,
    available: true,
    bannerUrl: "https://images.unsplash.com/photo-1593113598332-cd288d649433?auto=format&fit=crop&w=600&q=80",
    city: "Bertoua",
    bookingsCount: 38,
    recencyScore: 0.9,
  },
  {
    id: "p2",
    name: "Alhadji Bouba",
    businessName: "Rapide Moto-Kano",
    phone: "+237 699 12 34 56",
    whatsappNumber: "+237 699 12 34 56",
    category: ServiceCategory.TRANSPORT,
    neighborhoodId: "kano",
    rateFCFA: 1500,
    rateUnit: "course",
    description: "Moto-taxi professionnel à Kano. Disponible pour vos déplacements rapides et la livraison sécurisée de vos marchandises à Bertoua.",
    languages: ["FR", "Fulfulde", "EN"],
    rating: 4.9,
    reviewCount: 52,
    verified: true,
    available: true,
    bannerUrl: "https://images.unsplash.com/photo-1558981806-ec527fa84c39?auto=format&fit=crop&w=600&q=80",
    city: "Bertoua",
    bookingsCount: 84,
    recencyScore: 0.95,
  },
  {
    id: "p3",
    name: "Maman Solange",
    businessName: "Maison de Couture Solange",
    phone: "+237 655 43 21 09",
    whatsappNumber: "+237 655 43 21 09",
    category: ServiceCategory.TAILORING,
    neighborhoodId: "mokolo",
    rateFCFA: 8000,
    rateUnit: "tâche",
    description: "Couturière de référence au marché de Mokolo. Spécialiste des robes de mariage en pagne et tenues traditionnelles Gbaya et Makaa.",
    languages: ["FR", "Gbaya", "Makaa", "EN"],
    rating: 4.7,
    reviewCount: 37,
    verified: true,
    available: true,
    bannerUrl: "https://images.unsplash.com/photo-1556905055-8f358a7a47b2?auto=format&fit=crop&w=600&q=80",
    city: "Bertoua",
    bookingsCount: 57,
    recencyScore: 0.85,
  },
  {
    id: "p4",
    name: "Abel Dzang",
    businessName: "Bâtisseurs Dzang",
    phone: "+237 675 32 89 43",
    whatsappNumber: "+237 675 32 89 43",
    category: ServiceCategory.CONSTRUCTION,
    neighborhoodId: "tigaza",
    rateFCFA: 6000,
    rateUnit: "jour",
    description: "Maçon qualifié avec 10 ans d'expérience. Construction de maisons, pose de briques de terre stabilisée et rénovations diverses.",
    languages: ["FR", "Makaa"],
    rating: 4.6,
    reviewCount: 18,
    verified: false,
    available: true,
    bannerUrl: "/images/providers/macon-bricklayer.jpg",
    city: "Bertoua",
    bookingsCount: 12,
    recencyScore: 0.5,
  },
  {
    id: "p5",
    name: "Clarisse Belinga",
    businessName: "Nounou de Confiance Énia",
    phone: "+237 691 54 87 23",
    whatsappNumber: "+237 691 54 87 23",
    category: ServiceCategory.CHILDCARE,
    neighborhoodId: "enia",
    rateFCFA: 1200,
    rateUnit: "heure",
    description: "Maman de confiance et garde d'enfants à Enia. Je m'occupe de vos tout-petits avec des activités éducatives après l'école.",
    languages: ["FR", "EN", "Gbaya"],
    rating: 4.9,
    reviewCount: 15,
    verified: true,
    available: true,
    bannerUrl: "https://images.unsplash.com/photo-1502086223501-7ea6ecd79368?auto=format&fit=crop&w=600&q=80",
    city: "Bertoua",
    bookingsCount: 19,
    recencyScore: 0.75,
  },
];

const bookings: any[] = [
  {
    id: "b1",
    providerId: "p2",
    providerName: "Alhadji Bouba",
    customerName: "Fidèle Ngo",
    customerPhone: "+237 671 22 33 44",
    category: "TRANSPORT",
    serviceDate: "2026-07-10",
    serviceTime: "09:00",
    description: "Transport de cartons de poisson depuis le carrefour Kano jusqu'à l'entrée Mokolo.",
    estimatedFCFA: 3000,
    status: "PAID",
    paymentMethod: "MTN_MOMO",
    paymentPhone: "+237 671 22 33 44",
    createdAt: "2026-07-09T10:00:00Z",
  }
];

const chats: Record<string, any[]> = {
  "p1": [
    { id: "m1", sender: "provider", text: "Bonjour ! Est-ce que votre champ à Ndouan est facile d'accès par la route ?", createdAt: "2026-07-09T11:00:00Z" }
  ],
  "p2": [
    { id: "m2", sender: "provider", text: "Bonjour mon frère, je suis prêt pour la course à Kano. Confirmez-moi l'heure !", createdAt: "2026-07-09T11:30:00Z" }
  ],
  "p3": [
    { id: "m3", sender: "provider", text: "Salut ma fille, passe à mon atelier à Mokolo pour que je prenne tes mesures pour le pagne.", createdAt: "2026-07-09T11:45:00Z" }
  ]
};

// API Routes

// Health Check
// Browser error reports (src/lib/errorReport.ts). Scrubbed again here so a modified client cannot
// put personal data into the logs; read them in Vercel → Logs, filter "[client-error]".
app.post("/api/client-error", perIp("client-error", 20), validateBody(schemas.clientError), (req, res) => {
  const { kind, name, message, stack, route } = req.body;
  console.error("[client-error]", JSON.stringify({
    kind,
    name: scrubText(name, 60),
    message: scrubText(message),
    stack: scrubText(stack, 3000),
    route: /^[a-z]{1,20}$/.test(route) ? route : "other",
  }));
  res.status(204).end();
});

// Anonymous analytics (server/analytics.ts): no cookies, no IP or user id stored.
const analytics = createAnalytics(getSupabaseAdmin);
app.post("/api/ov-event", perIp("ov-event", 60), validateBody(schemas.trackEvent), analytics.track);
// Android app download: counted, then redirected to the latest APK on GitHub Releases. vercel.json
// sends /download/android and /download/apk here.
app.get(["/download/android", "/download/apk", "/api/download/android"], perIp("apk", 20), analytics.download(
  `https://github.com/${GITHUB_REPO}/releases/download/android-latest/OneVillage.apk`,
));

app.get("/api/health", async (req, res) => {
  // Reports ONLY generic booleans (never provider/model names or secret values), so the
  // underlying AI infrastructure stays fully anonymous to the client.
  const aiConfigured = await aiEngine.status().then((st) => st.chat).catch(() => false);
  res.json({
    status: "ok",
    ai: aiConfigured,
    supabase: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
  });
});


// Home search box: matches a need written in plain words to a category, then lists real approved
// providers of that category in the active city. Keyword rules answer instantly when no AI key
// works; the AI refines the answer when one does.
app.post("/api/ai-search", validateBody(schemas.aiSearch), async (req, res) => {
  if (aiLimited(req, "search", 40)) return res.status(429).json({ error: "Trop de recherches. Patientez une minute." });
  const { query } = req.body;
  const en = req.body.lang === "en";

  const queryLower = query.toLowerCase();
  let categoryMatch = "";
  let fallbackExplanation = en
    ? "I couldn't pin down the exact category — here are the providers available."
    : "Je n'ai pas pu identifier la catégorie exacte, voici les prestataires disponibles.";
  const rule = (slug: string, fr: string, enText: string) => { categoryMatch = slug; fallbackExplanation = en ? enText : fr; };

  if (queryLower.match(/(manioc|champ|terre|agri|labour|plante|cacao|banane|ferme|sol|cultiv|bétail|élevage|volaille|farm|crop|field)/)) {
    rule("AGRICULTURE", "La catégorie Agriculture convient pour préparer vos sols ou cultiver vos parcelles.", "Agriculture is the right category for preparing land or working your fields.");
  } else if (queryLower.match(/(moto|taxi|course|livr|transport|bagage|camion|déplace|colis|marchandise|deliver|ride|truck)/)) {
    rule("TRANSPORT", `La catégorie Transport & Moto-Taxi convient pour vos courses à ${cityNow()}.`, `Transport & Moto-Taxi fits trips and deliveries in ${cityNow()}.`);
  } else if (queryLower.match(/(ménage|nettoy|lessive|blanchisserie|pressing|cuisine|ordure|poubelle|déchet|clean|laundry|cook)/)) {
    rule("HOME_HELP", "La catégorie Aide à domicile & Ménage convient pour ce besoin.", "Home help & cleaning fits this need.");
  } else if (queryLower.match(/(bébé|enfant|garde|nounou|maman|crèche|maternelle|garderie|baby|child|nanny)/)) {
    rule("CHILDCARE", "La catégorie Garde d'enfants vous aide à trouver une personne de confiance.", "Childcare helps you find someone you can trust.");
  } else if (queryLower.match(/(maçon|brique|construct|ciment|maison|rénov|mur|bâtiment|fondation|électric|plomb|menuis|charpente|build|plumb|electric|carpent)/)) {
    rule("CONSTRUCTION", "La catégorie Bâtiment & Maçonnerie convient pour vos travaux.", "Construction & masonry fits building and repair work.");
  } else if (queryLower.match(/(couture|couturi|robe|pagne|habill|mesure|tissu|uniforme|chaussure|cordonn|tailor|dress|sew|shoe)/)) {
    rule("TAILORING", "La catégorie Couture & Mode convient pour vos besoins vestimentaires.", "Tailoring & fashion fits clothing needs.");
  } else if (queryLower.match(/(répétit|cours|école|examen|informatique|ordinateur|réseau|juridique|avocat|droit|contenu|photo|vidéo|communication|tutor|lesson|computer|lawyer)/)) {
    rule("EDUCATION", "La catégorie Soutien scolaire (qui couvre aussi l'informatique, le numérique et le juridique) convient.", "Education (which also covers IT, digital content and legal advice) fits this need.");
  } else if (queryLower.match(/(santé|soin|malade|infirmi|tisane|massage|frigo|réfrigérateur|climatisation|congélateur|téléphone|télé|télévision|dépannage|électronique|health|nurse|fridge|phone)/)) {
    rule("HEALTH", "La catégorie Santé & Soins (qui couvre aussi la réparation d'appareils) convient.", "Health & care (which also covers appliance and phone repair) fits this need.");
  }

  let categoryResult = categoryMatch;
  let explanationResult = fallbackExplanation;
  const cats = await aiKnowledge.liveCategories();
  const validSlugs: string[] = cats.length > 0 ? cats.map((c) => c.slug) : Object.values(ServiceCategory);
  try {
    const system = `You match a user's need to ONE category of One Village, a local services platform in ${cityNow()}, Cameroon. The real categories and their trades:
${buildCategoryContextBlock(cats)}

Return ONLY a JSON object: {"category": "<one exact slug from: ${validSlugs.join(", ")}; or empty string if none truly fits>", "explanation": "<one short, friendly sentence (max 20 words) in ${en ? "English" : "French"} saying why, naming the specific trade when relevant>"}. Never force an unrelated category. No religious expressions.`;
    const out = await aiEngine.run({ feature: "search", system, turns: [{ role: "user", content: query }], json: true, temperature: 0.2, maxTokens: 300, timeoutMs: 12_000 });
    const parsed = parseJsonObject(out.text);
    const slug = String(parsed?.category || "").trim().toUpperCase();
    if (slug && validSlugs.includes(slug)) {
      categoryResult = slug;
      if (parsed?.explanation) explanationResult = String(parsed.explanation).slice(0, 240);
    } else if (parsed && parsed.category === "" && parsed.explanation) {
      categoryResult = "";
      explanationResult = String(parsed.explanation).slice(0, 240);
    }
  } catch (err: any) {
    // The keyword rules above already gave an answer; the reason is logged by the engine.
    if (!(err instanceof NoAiAvailable)) console.warn("[ai-search]", err?.message || err);
  }

  // Real approved providers only (the public card view: no phone numbers, no ID data).
  let matched: any[] = [];
  const db = getSupabaseAdmin();
  if (db && categoryResult) {
    const city = cityStore.getStore() || "Bertoua";
    let q = db.from("public_provider_cards")
      .select("provider_id, provider_name, business_name, category_slugs, neighborhood_id, city, base_price, has_fixed_pricing, rate_unit, is_verified, average_rating, review_count, banner_url")
      .contains("category_slugs", [categoryResult])
      .order("is_verified", { ascending: false })
      .limit(12);
    if (city !== "ALL") q = q.ilike("city", city);
    const { data } = await q;
    matched = data || [];
  }

  res.json({ category: categoryResult, explanation: explanationResult, providers: matched });
});


// Providers, bookings and referrals live in Supabase; the old in-memory demo routes are gone.

// In-Memory Database for reviews with response & safety mechanisms
interface Review {
  id: string;
  providerId: string;
  bookingId: string;
  rating: number;
  text?: string;
  reviewerName: string;
  createdAt: string;
  response?: string;
  responseCreatedAt?: string;
}

const reviews: Review[] = [
  {
    id: "rev1",
    providerId: "p1",
    bookingId: "b_old_1",
    rating: 5,
    text: "Excellent travail ! Toujours à l'heure et très respectueux de nos consignes au champ de Ndouan. Je recommande vivement !",
    reviewerName: "Ernestine Ndengue",
    createdAt: "2026-07-06T10:00:00Z",
    response: "Merci beaucoup Ernestine, c'est toujours un plaisir de travailler pour vous !"
  },
  {
    id: "rev2",
    providerId: "p1",
    bookingId: "b_old_2",
    rating: 4,
    text: "Très sérieux et courageux pour le labour de mon champ de manioc. Je recommande Jean-Pierre.",
    reviewerName: "Abel Dzang",
    createdAt: "2026-07-01T15:00:00Z"
  },
  {
    id: "rev3",
    providerId: "p2",
    bookingId: "b_old_3",
    rating: 5,
    text: "Trés poli et efficace. Le tarif est très honnête et les explications en Gbaya ont facilité notre accord immédiatement.",
    reviewerName: "Fidèle Ngo",
    createdAt: "2026-07-07T09:30:00Z"
  },
  {
    id: "rev4",
    providerId: "p3",
    bookingId: "b_old_4",
    rating: 5,
    text: "La confection de mes tenues traditionnelles Gbaya et Makaa est incroyable ! Maman Solange est la meilleure de Mokolo.",
    reviewerName: "Clarisse Belinga",
    createdAt: "2026-07-05T14:20:00Z",
    response: "Merci ma fille ! Reviens quand tu veux pour tes prochains modèles."
  }
];

const profileViews: Record<string, { today: number; week: number; month: number }> = {
  "p1": { today: 8, week: 42, month: 152 },
  "p2": { today: 15, week: 94, month: 310 },
  "p3": { today: 6, week: 28, month: 110 },
  "p4": { today: 2, week: 14, month: 45 },
  "p5": { today: 4, week: 21, month: 65 },
};

function getBookingsWindowedCount(providerId: string, daysLimit: number): number {
  const limitDate = new Date();
  limitDate.setDate(limitDate.getDate() - daysLimit);
  return bookings.filter(b => b.providerId === providerId && new Date(b.createdAt) >= limitDate).length;
}

function recalculatePopularity() {
  console.log("[Job] Refreshing service_popularity metrics...");
  providers.forEach(p => {
    const bookingsToday = (p.id === "p2" ? 3 : p.id === "p1" ? 1 : p.id === "p3" ? 1 : 0) + getBookingsWindowedCount(p.id, 1);
    const bookingsWeek = (p.id === "p2" ? 18 : p.id === "p1" ? 8 : p.id === "p3" ? 12 : p.id === "p5" ? 4 : 2) + getBookingsWindowedCount(p.id, 7);
    const bookingsMonth = (p.bookingsCount || 10) + getBookingsWindowedCount(p.id, 30);

    const views = profileViews[p.id] || { today: 2, week: 10, month: 30 };

    const chatsSeed = {
      p1: { today: 2, week: 12, month: 35 },
      p2: { today: 5, week: 28, month: 82 },
      p3: { today: 1, week: 9, month: 24 },
      p4: { today: 0, week: 3, month: 10 },
      p5: { today: 1, week: 5, month: 15 },
    }[p.id] || { today: 1, week: 3, month: 10 };

    const actualChatsCount = chats[p.id] ? chats[p.id].length : 0;
    const chatsToday = chatsSeed.today + (actualChatsCount > 0 ? 1 : 0);
    const chatsWeek = chatsSeed.week + actualChatsCount;
    const chatsMonth = chatsSeed.month + actualChatsCount;

    p.popularityBookingsToday = bookingsToday;
    p.popularityBookingsWeek = bookingsWeek;
    p.popularityBookingsMonth = bookingsMonth;

    p.popularityViewsToday = views.today;
    p.popularityViewsWeek = views.week;
    p.popularityViewsMonth = views.month;

    p.popularityChatsToday = chatsToday;
    p.popularityChatsWeek = chatsWeek;
    p.popularityChatsMonth = chatsMonth;

    p.popularityScore = (bookingsMonth * 10) + (chatsMonth * 5) + p.popularityViewsMonth;
  });
  console.log("[Job] service_popularity cached successfully.");
}

// Initial aggregation run on start
setTimeout(recalculatePopularity, 1000);

// Emulate daily schedule (refresh daily)
setInterval(recalculatePopularity, 24 * 60 * 60 * 1000);

// NOTE: the old GET/POST /api/providers/:id/reviews and POST /api/reviews/:reviewId/response
// routes were removed here — ratings are now wired directly to Supabase (see
// supabaseService.submitRating/getProviderRatings/respondToRating and the
// 20260715020000_chat_realtime_and_ratings.sql migration). The mock `reviews` array below is kept:
// the admin moderation/flagging endpoints further down still operate on it, which wasn't part of
// this pass.

// Track profile view
// Public and unauthenticated, so: provider ids only (UUID), a per-IP limit, and a cap on how many
// distinct ids the in-memory counter holds.
app.post("/api/providers/:id/view", (req, res) => {
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) return res.status(400).json({ error: "Invalid provider id." });
  if (aiLimited(req, "view", 60)) return res.status(429).json({ error: "Too many requests." });
  if (!profileViews[id] && Object.keys(profileViews).length >= 20_000) return res.json({ success: true });
  if (!profileViews[id]) {
    profileViews[id] = { today: 0, week: 0, month: 0 };
  }
  profileViews[id].today += 1;
  profileViews[id].week += 1;
  profileViews[id].month += 1;
  
  recalculatePopularity();
  res.json({ success: true });
});

// Trigger daily popularity job via CRON endpoint. Needs `Authorization: Bearer <CRON_SECRET>`
// (Vercel Cron sends exactly that when CRON_SECRET is set); without CRON_SECRET it is switched off.
app.get("/api/cron/refresh-popularity", (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(404).json({ error: "Not found." });
  if (!secretMatches(String(req.headers.authorization || ""), `Bearer ${secret}`)) {
    return res.status(401).json({ error: "Unauthorized." });
  }
  recalculatePopularity();
  res.json({ success: true, message: "Service popularity statistics aggregated successfully!" });
});

// NOTE: the old /api/momo/webhook and POST /api/bookings/:id/pay simulation endpoints were
// removed here — they only ever served BookingModal's old fake USSD/PIN payment step, which no
// longer exists (Mobile Money is now an honest "coming soon" notice; both cash and mobile_money
// bookings flow through the same real two-sided completion confirmation — see BookingModal.tsx
// and the 20260715010000 migration).

// NOTE: /api/ads (GET/POST) was removed here — community ads now read/write directly against the
// real community_ads table (see supabaseService.getCommunityAds/createCommunityAd/updateCommunityAd
// /setCommunityAdStatus/deleteCommunityAd and AdBoard.tsx), so this in-memory mock has no callers
// left at all.

// NOTE: the old GET/POST /api/chats/:providerId routes (including the AI-simulated provider
// auto-reply and the chat-auto-booking side effect) were removed here — chat is now wired directly
// to Supabase Realtime between two real people (see ChatInterface.tsx and
// supabaseService.getOrCreateChat/getChatMessages/sendChatMessage/subscribeToChatMessages). There's
// no more artificial "provider" reply since a real provider now types their own responses. The
// `chats` in-memory object below is kept only because the popularity/trending stats further up
// still read `chats[p.id].length` as a proxy chat-activity signal — unrelated to this pass.

// --- AI assistant endpoints -----------------------------------------------------------------------
// The client holds the transcript (localStorage) and sends it with each request; the server keeps
// no copy. Every answer goes through aiEngine (server/ai/engine.ts), which tries the admin's keys in
// priority order and fails over to the next one. Provider and model names never reach the client.

const CHAT_MAX_TURNS = 30; // cap history sent to the model to bound tokens
const CHAT_MAX_CHARS = 4000; // per message

/** Well-formed user/assistant turns only, each capped, the last N kept. */
function cleanTurns(messages: any[]): ChatTurn[] {
  return messages
    .filter((m: any) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-CHAT_MAX_TURNS)
    .map((m: any) => ({ role: m.role, content: String(m.content).slice(0, CHAT_MAX_CHARS) }));
}

async function aiContext(req: express.Request, lang: "fr" | "en", query?: string): Promise<PromptContext> {
  const [state, userId] = await Promise.all([aiEngine.load(), userIdFromRequest(req)]);
  return { lang, city: cityStore.getStore() || "Bertoua", userId, settings: state.settings, query };
}

/** User-facing message and status for an AI failure (never names the provider). */
function aiFailure(err: any, lang: "fr" | "en"): { status: number; message: string } {
  const en = lang === "en";
  if (err instanceof NoAiAvailable && err.reason === "disabled") {
    return { status: 503, message: en ? "The assistant is switched off for now. Please come back later." : "L'assistant est désactivé pour le moment. Revenez plus tard." };
  }
  if (err instanceof NoAiAvailable && err.lastError?.kind === "quota") {
    return { status: 503, message: en ? "The assistant is very busy right now. Please try again in a minute." : "L'assistant est très sollicité en ce moment. Réessayez dans une minute." };
  }
  if (!(err instanceof NoAiAvailable)) console.error("[ai]", err?.message || err);
  return { status: 503, message: en ? "The assistant is temporarily unavailable. Please try again shortly." : "L'assistant est momentanément indisponible. Réessayez dans un instant." };
}

const langOf = (v: unknown): "fr" | "en" => (v === "en" ? "en" : "fr");

// Tools in the assistant's other tabs (translate / polish / pricing) and the provider wizard.
app.post("/api/ai-guide", validateBody(schemas.aiGuide), async (req, res) => {
  if (aiLimited(req, "guide", 20)) return res.status(429).json({ error: "Trop de demandes. Patientez une minute." });
  const { prompt, task, targetLang } = req.body;
  const lang = langOf(req.body.lang);
  const tasks: Record<string, string> = {
    translate: `Translate the user's text faithfully into ${String(targetLang || "English").slice(0, 40)}. Give the translation first, then one short line on pronunciation or polite local usage if useful. No complex markdown.`,
    polish: "The user is a local provider listing a service on One Village. From their rough notes, write a catchy title and a clear, professional first-person description (3–5 sentences) in the same language as their notes. Highlight skills and reliability; do not invent qualifications, prices or years of experience they did not give.",
    pricing: `The user asks about fair prices in ${cityNow()} for a service. Give a typical range in FCFA in 2–4 sentences, using the prices of real providers in the live data when there are any (say so), otherwise say it is an estimate. Add at most one negotiation tip.`,
  };
  const light = task === "translate" || task === "polish";
  try {
    const ctx = await aiContext(req, lang, prompt);
    const system = await aiKnowledge.systemPrompt(ctx, tasks[task || ""] || "Answer the user's question briefly and directly.", { light });
    const out = await aiEngine.run({ feature: "guide", system, turns: [{ role: "user", content: prompt }], timeoutMs: 25_000 });
    res.json({ text: out.text });
  } catch (err) {
    const f = aiFailure(err, lang);
    res.status(f.status).json({ error: f.message });
  }
});

// Which AI features work right now — cheap, no model call.
app.get("/api/ai/status", async (_req, res) => {
  const s = await aiEngine.status().catch(() => ({ chat: false, vision: false }));
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json({ chat: s.chat, vision: s.vision });
});

// Public assistant settings for the chat screen: name, welcome text, suggested questions.
app.get("/api/ai/config", async (_req, res) => {
  const { settings: s } = await aiEngine.load();
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json({
    enabled: s.enabled,
    name: s.assistantName,
    welcome: { fr: s.welcomeFr, en: s.welcomeEn },
    suggestions: { fr: s.suggestionsFr, en: s.suggestionsEn },
  });
});

// Thumbs up / down on an answer. Stores the rating and an optional comment, never the conversation.
app.post("/api/ai/feedback", perIp("ai-feedback", 30), validateBody(schemas.aiFeedback), async (req, res) => {
  const db = getSupabaseAdmin();
  if (!db) return res.status(204).end();
  const userId = await userIdFromRequest(req);
  const { error } = await db.from("ai_feedback").insert({
    user_id: userId,
    rating: req.body.rating,
    feature: req.body.feature || "chat",
    lang: langOf(req.body.lang),
    comment: req.body.comment ? scrubText(req.body.comment).slice(0, 500) : null,
  });
  if (error) console.warn("[ai-feedback]", error.message);
  res.status(204).end();
});

app.post("/api/chat", validateBody(schemas.chat), async (req, res) => {
  if (aiLimited(req, "chat", 20)) return res.status(429).json({ error: "Vous envoyez beaucoup de messages. Patientez une minute." });
  const { sessionId, messages } = req.body;
  const lang = langOf(req.body.lang);
  const turns = cleanTurns(messages);
  if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
    return res.status(400).json({ error: "The last message must be from the user." });
  }
  const sid = String(sessionId || "").slice(0, 64) || `sess_${Date.now()}`;
  try {
    const ctx = await aiContext(req, lang, turns[turns.length - 1].content);
    const system = await aiKnowledge.systemPrompt(ctx);
    const out = await aiEngine.run({ feature: "chat", system, turns });
    res.json({ reply: out.text, conversationId: sid });
  } catch (err) {
    const f = aiFailure(err, lang);
    res.status(f.status).json({ error: f.message, conversationId: sid });
  }
});

// Same contract as /api/chat, streamed as Server-Sent Events:
//   data: {"delta":"..."}  -> append this text
//   data: {"done":true}    -> complete
//   data: {"error":"..."}  -> failed before any text
app.post("/api/chat/stream", validateBody(schemas.chat), async (req, res) => {
  if (aiLimited(req, "chat", 20)) return res.status(429).json({ error: "Vous envoyez beaucoup de messages. Patientez une minute." });
  const { sessionId, messages } = req.body;
  const lang = langOf(req.body.lang);
  const turns = cleanTurns(messages);
  if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
    return res.status(400).json({ error: "The last message must be from the user." });
  }
  const sid = String(sessionId || "").slice(0, 64) || `sess_${Date.now()}`;

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  (res as any).flushHeaders?.();

  // Stop generating (and spending quota) as soon as the reader leaves or presses Stop.
  const controller = new AbortController();
  let closed = false;
  res.on("close", () => { closed = true; controller.abort(); });
  let sent = false;
  const send = (obj: any) => { if (!closed) res.write(`data: ${JSON.stringify(obj)}\n\n`); };

  try {
    const ctx = await aiContext(req, lang, turns[turns.length - 1].content);
    const system = await aiKnowledge.systemPrompt(ctx);
    const out = await aiEngine.run({
      feature: "stream",
      system,
      turns,
      signal: controller.signal,
      onDelta: (d) => { sent = true; send({ delta: d }); },
    });
    if (!sent && out.text) send({ delta: out.text });
    send({ done: true, conversationId: sid });
  } catch (err) {
    if (!closed) {
      if (sent) send({ done: true, conversationId: sid });
      else send({ error: aiFailure(err, lang).message });
    }
  }
  res.end();
});

// Photo analysis: describe the photo and, when it shows a need, point to the right trade and
// real providers.
app.post("/api/ai-vision", validateBody(schemas.aiVision), async (req, res) => {
  if (aiLimited(req, "vision", 8)) return res.status(429).json({ error: "Trop d'images analysées. Patientez une minute." });
  const { imageBase64, mimeType, prompt } = req.body;
  const lang = langOf(req.body.lang);
  const data = String(imageBase64).replace(/^data:[^,]*,/, "");
  // The label is client-supplied: check the bytes really are an image before paying for a model call.
  if (!imageMagicMatches(data)) return res.status(400).json({ error: "Unsupported image type." });
  const question = prompt && String(prompt).trim()
    ? String(prompt).slice(0, 1000)
    : (lang === "en" ? "What is in this photo, and which One Village service could help?" : "Qu'y a-t-il sur cette photo, et quel service One Village peut aider ?");
  try {
    const ctx = await aiContext(req, lang, question);
    const system = await aiKnowledge.systemPrompt(ctx,
      "The user attached a photo. Describe what matters in it briefly. If it shows a problem or a need (something broken, a repair, a crop, a garment, building work, a document to read…), name the One Village category and trade that fits and recommend up to 3 matching providers from the live data with their links. Read any text in the image if asked. Do not identify real people from their faces.");
    const out = await aiEngine.run({
      feature: "vision",
      system,
      turns: [{ role: "user", content: question }],
      image: { mimeType: mimeType || "image/jpeg", data },
      timeoutMs: 40_000,
    });
    res.json({ text: out.text });
  } catch (err) {
    const f = aiFailure(err, lang);
    res.status(f.status).json({ error: f.message });
  }
});

// Kept for older clients: transcripts are never stored server-side, so there is nothing to clear.
app.post("/api/chat/reset", (_req, res) => {
  res.json({ ok: true });
});


// --- Web Push (VAPID) --------------------------------------------------------------------------
// Device subscriptions live in public.push_subscriptions (RLS on, no policies — service role only).
// Binding a subscription to a user requires that user's own JWT, so nobody can subscribe a device
// to someone else's notifications. Per-user pushes are sent by /api/push/event, which re-reads the
// triggering row server-side and only lets the person who created it notify the other party.
const pushSubscriptions = new Map<string, any>(); // local-dev fallback when Supabase is absent
let vapidReady: boolean | null = null;
function ensureVapid(): boolean {
  if (vapidReady !== null) return vapidReady;
  const pub = process.env.VITE_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) { vapidReady = false; return false; }
  try {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@onevillage.site", pub, priv);
    vapidReady = true;
  } catch (err: any) {
    console.warn("[push] invalid VAPID configuration:", err?.message);
    vapidReady = false;
  }
  return vapidReady;
}

async function userIdFromRequest(req: express.Request): Promise<string | null> {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : null;
  const admin = getSupabaseAdmin();
  if (!token || !admin) return null;
  try {
    const { data: { user } } = await admin.auth.getUser(token);
    return user?.id || null;
  } catch {
    return null;
  }
}

type PushPayload = { title: string; body: string; url?: string; tag?: string; data?: Record<string, any> };

async function sendWebPush(subs: Array<{ endpoint: string; p256dh: string | null; auth: string | null }>, payload: PushPayload) {
  if (!ensureVapid()) return { sent: 0, pruned: 0, total: subs.length, configured: false };
  const admin = getSupabaseAdmin();
  const body = JSON.stringify({ ...payload, url: payload.url || "/" });
  let sent = 0, pruned = 0;
  await Promise.all(
    subs.map(async (s) => {
      if (!s.p256dh || !s.auth) return;
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 60 * 60 * 24 });
        sent++;
      } catch (err: any) {
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          pruned++;
          if (admin) await admin.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
          else pushSubscriptions.delete(s.endpoint);
        } else {
          console.warn("[push] send failed:", err?.statusCode, err?.message);
        }
      }
    })
  );
  return { sent, pruned, total: subs.length, configured: true };
}

async function sendPushToUser(userId: string, payload: PushPayload) {
  const admin = getSupabaseAdmin();
  if (!admin) return { sent: 0 };
  const { data } = await admin.from("push_subscriptions").select("endpoint, p256dh, auth").eq("user_id", userId);
  return sendWebPush(data || [], payload);
}

app.get("/api/push/config", (_req, res) => {
  res.json({ publicKey: process.env.VITE_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY || null });
});

app.post("/api/push/subscribe", perIp("push-subscribe", 10), validateBody(schemas.pushSubscribe), async (req, res) => {
  const { endpoint, keys, userAgent } = req.body || {};
  if (!endpoint || typeof endpoint !== "string" || !/^https:\/\//.test(endpoint) || endpoint.length > 1000) {
    return res.status(400).json({ error: "A valid endpoint is required." });
  }
  const p256dh = typeof keys?.p256dh === "string" ? keys.p256dh.slice(0, 200) : null;
  const auth = typeof keys?.auth === "string" ? keys.auth.slice(0, 100) : null;
  // The user binding comes from the verified JWT only — never from the request body.
  const userId = await userIdFromRequest(req);
  const admin = getSupabaseAdmin();
  if (admin) {
    const { error } = await admin.from("push_subscriptions").upsert(
      {
        endpoint, p256dh, auth,
        user_id: userId,
        user_agent: typeof userAgent === "string" ? userAgent.slice(0, 300) : null,
        city: cityNow(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "endpoint" }
    );
    if (!error) return res.json({ ok: true, persisted: "supabase", bound: !!userId });
    console.error("[push] Supabase upsert failed:", error.message);
  }
  pushSubscriptions.set(endpoint, { endpoint, p256dh, auth, userId, updatedAt: Date.now() });
  res.json({ ok: true, persisted: "memory", bound: !!userId });
});

// Removing a subscription needs proof of owning it: the subscription's own `auth` secret (only the
// device that subscribed has it) or a session of the user it is bound to. The endpoint URL alone
// is not enough.
app.post("/api/push/unsubscribe", perIp("push-subscribe", 10), validateBody(schemas.pushUnsubscribe), async (req, res) => {
  const { endpoint, keys } = req.body || {};
  if (!endpoint || typeof endpoint !== "string") return res.status(400).json({ error: "endpoint is required" });
  const givenAuth = typeof keys?.auth === "string" ? keys.auth : "";
  const uid = await userIdFromRequest(req);
  const owns = (row: { auth?: string | null; user_id?: string | null; userId?: string | null } | null | undefined) =>
    !!row && ((!!row.auth && !!givenAuth && secretMatches(givenAuth, row.auth)) || (!!uid && (row.user_id ?? row.userId) === uid));
  const admin = getSupabaseAdmin();
  if (!admin && !pushSubscriptions.has(endpoint)) return res.json({ ok: true });
  let allowed = owns(pushSubscriptions.get(endpoint));
  if (admin) {
    const { data: row } = await admin.from("push_subscriptions").select("auth, user_id").eq("endpoint", endpoint).maybeSingle();
    if (!row && !pushSubscriptions.has(endpoint)) return res.json({ ok: true });
    allowed = allowed || owns(row);
    if (allowed && row) await admin.from("push_subscriptions").delete().eq("endpoint", endpoint);
  }
  if (!allowed) return res.status(403).json({ error: "Not your subscription." });
  pushSubscriptions.delete(endpoint);
  res.json({ ok: true });
});

app.get("/api/push/subscription-count", requireAdmin, async (_req, res) => {
  const admin = getSupabaseAdmin();
  if (admin) {
    const { count } = await admin.from("push_subscriptions").select("*", { count: "exact", head: true });
    return res.json({ count: count || 0 });
  }
  res.json({ count: pushSubscriptions.size });
});

// Event-driven pushes. The client calls this right after it creates a row (message, booking,
// application, status change); the server re-reads that row with the service role, checks the
// caller is the one who made it, and notifies the other party. Each event fires at most once.
const firedPushEvents = new Map<string, number>();
app.post("/api/push/event", perIp("push-event", 30), validateBody(schemas.pushEvent), async (req, res) => {
  const { type, id } = req.body || {};
  if (typeof type !== "string" || typeof id !== "string" || id.length > 64) {
    return res.status(400).json({ error: "type and id are required." });
  }
  const callerId = await userIdFromRequest(req);
  const admin = getSupabaseAdmin();
  if (!callerId || !admin) return res.status(401).json({ error: "Sign-in required." });

  const nameOf = async (uid: string) => {
    const { data } = await admin.from("profiles").select("full_name").eq("id", uid).maybeSingle();
    return (data?.full_name as string) || "Quelqu'un";
  };
  const clip = (s: string, n = 120) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

  try {
    let recipient: string | null = null;
    let payload: PushPayload | null = null;
    let dedupeKey = `${type}:${id}`;

    if (type === "chat_message") {
      const { data: m } = await admin.from("chat_messages").select("id, chat_id, sender_id, message_type, content").eq("id", id).maybeSingle();
      if (!m || m.sender_id !== callerId) return res.status(403).json({ error: "Not allowed." });
      const { data: c } = await admin.from("chats").select("participant_one_id, participant_two_id").eq("id", m.chat_id).maybeSingle();
      if (!c) return res.status(404).json({ error: "Chat not found." });
      recipient = c.participant_one_id === callerId ? c.participant_two_id : c.participant_one_id;
      const who = await nameOf(callerId);
      payload = {
        title: who,
        body: m.message_type === "image" ? "📷 Photo" : clip(String(m.content || "")),
        url: `/?view=messages&thread=${m.chat_id}`,
        tag: `chat-${m.chat_id}`,
        data: { kind: "chat", chatId: m.chat_id, activeView: "messages" },
      };
    } else if (type === "booking_created" || type === "booking_status") {
      const { data: b } = await admin.from("bookings").select("id, client_id, provider_id, status, scheduled_at").eq("id", id).maybeSingle();
      if (!b || (b.client_id !== callerId && b.provider_id !== callerId)) return res.status(403).json({ error: "Not allowed." });
      if (type === "booking_created" && b.client_id !== callerId) return res.status(403).json({ error: "Not allowed." });
      recipient = b.client_id === callerId ? b.provider_id : b.client_id;
      dedupeKey = `${type}:${id}:${b.status}`;
      const who = await nameOf(callerId);
      const statusFr: Record<string, string> = {
        requested: "en attente", pending: "en attente", accepted: "acceptée", confirmed: "confirmée", rejected: "refusée", declined: "refusée",
        cancelled: "annulée", in_progress: "en cours", completed: "terminée",
      };
      payload = type === "booking_created"
        ? { title: "Nouvelle réservation", body: `${who} souhaite réserver vos services.`, url: "/?view=dashboard", tag: `booking-${b.id}`, data: { kind: "booking", bookingId: b.id, activeView: "dashboard" } }
        : { title: "Réservation mise à jour", body: `${who} : réservation ${statusFr[b.status] || b.status}.`, url: "/?view=dashboard", tag: `booking-${b.id}`, data: { kind: "booking", bookingId: b.id, activeView: "dashboard" } };
    } else if (type === "job_application") {
      const { data: a } = await admin.from("job_applications").select("id, job_id, applicant_id").eq("id", id).maybeSingle();
      if (!a || a.applicant_id !== callerId) return res.status(403).json({ error: "Not allowed." });
      const { data: j } = await admin.from("job_postings").select("id, title, posted_by").eq("id", a.job_id).maybeSingle();
      if (!j) return res.status(404).json({ error: "Job not found." });
      recipient = j.posted_by;
      const who = await nameOf(callerId);
      payload = { title: "Nouvelle candidature", body: clip(`${who} a postulé à « ${j.title} »`), url: `/job/${j.id}`, tag: `job-${j.id}`, data: { kind: "job", jobId: j.id } };
    } else {
      return res.status(400).json({ error: "Unknown event type." });
    }

    if (!recipient || recipient === callerId || !payload) return res.json({ ok: true, sent: 0 });
    const now = Date.now();
    for (const [k, t] of firedPushEvents) if (now - t > 6 * 60 * 60 * 1000) firedPushEvents.delete(k);
    if (firedPushEvents.has(dedupeKey)) return res.json({ ok: true, sent: 0, duplicate: true });
    firedPushEvents.set(dedupeKey, now);

    const result = await sendPushToUser(recipient, payload);
    res.json({ ok: true, ...result });
  } catch (err: any) {
    console.error("[push] event failed:", err?.message);
    res.status(500).json({ error: "Push event failed." });
  }
});

// Broadcast to every subscribed device, optionally only one city (admin only — /api/admin is
// guarded by requireAdmin above).
app.post("/api/admin/push/broadcast", validateBody(schemas.adminPushBroadcast), async (req, res) => {
  const { title, body, url, data, city } = req.body || {};
  if (!title) return res.status(400).json({ error: "title is required" });
  if (!ensureVapid()) return res.status(503).json({ error: "Web Push not configured (missing VAPID keys)." });
  const admin = getSupabaseAdmin();
  let subs: Array<{ endpoint: string; p256dh: string | null; auth: string | null }> = [];
  if (admin) {
    let q = admin.from("push_subscriptions").select("endpoint, p256dh, auth");
    if (typeof city === "string" && city.trim()) q = q.ilike("city", city.trim());
    const { data: rows } = await q;
    subs = rows || [];
  } else {
    subs = Array.from(pushSubscriptions.values());
  }
  const result = await sendWebPush(subs, { title: String(title).slice(0, 80), body: String(body || "").slice(0, 240), url: url || "/", data: data || {} });
  res.json({ ok: true, ...result });
});

// --- Phase 11 & 12: Referrals & Admin API Endpoints ---

// Referrals, stored in public.referrals (one row per referred member) with each member's code in
// profiles.referral_code. Server-side with the service role: a member can read only their own
// referrals, and names of the people they referred come from profiles, which RLS would hide.
// A referral counts as successful once the referred member has a completed booking (as client or
// provider); it is then marked "credited" with its trust points (reward_amount_or_credit).
const REFERRAL_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newReferralCode = () => "OV-" + Array.from(randomBytes(6), (b) => REFERRAL_ALPHABET[b % REFERRAL_ALPHABET.length]).join("");

async function ensureReferralCode(db: SupabaseClient, uid: string): Promise<string | null> {
  const { data } = await db.from("profiles").select("referral_code").eq("id", uid).maybeSingle();
  if (data?.referral_code) return data.referral_code;
  for (let i = 0; i < 5; i++) {
    const code = newReferralCode();
    const { error } = await db.from("profiles").update({ referral_code: code }).eq("id", uid).is("referral_code", null);
    if (!error) {
      const { data: again } = await db.from("profiles").select("referral_code").eq("id", uid).maybeSingle();
      return again?.referral_code || code;
    }
    if (error.code !== "23505") throw error; // anything but a code collision
  }
  return null;
}

app.get("/api/referrals/me", async (req, res) => {
  const uid = await userIdFromRequest(req);
  if (!uid) return res.status(401).json({ error: "Sign in required." });
  const db = getSupabaseAdmin();
  if (!db) return res.status(503).json({ error: "Service unavailable." });
  try {
    const code = await ensureReferralCode(db, uid);
    const { data: rows, error } = await db.from("referrals")
      .select("id, referred_id, reward_status, reward_amount_or_credit, created_at")
      .eq("referrer_id", uid).order("created_at", { ascending: false });
    if (error) throw error;
    const ids = (rows || []).map((r) => r.referred_id);
    const [{ data: people }, { data: done }] = ids.length
      ? await Promise.all([
          db.from("profiles").select("id, full_name").in("id", ids),
          db.from("bookings").select("client_id, provider_id").eq("status", "completed").or(`client_id.in.(${ids.join(",")}),provider_id.in.(${ids.join(",")})`),
        ])
      : [{ data: [] as any[] }, { data: [] as any[] }];
    const name = new Map((people || []).map((p: any) => [p.id, p.full_name]));
    const active = new Set((done || []).flatMap((b: any) => [b.client_id, b.provider_id]));
    const toCredit = (rows || []).filter((r) => r.reward_status !== "credited" && active.has(r.referred_id)).map((r) => r.id);
    if (toCredit.length) await db.from("referrals").update({ reward_status: "credited" }).in("id", toCredit);
    const list = (rows || []).map((r) => {
      const credited = r.reward_status === "credited" || active.has(r.referred_id);
      // First name only: enough to recognise a neighbour without exposing full identities.
      const full = String(name.get(r.referred_id) || "").trim();
      return {
        id: r.id,
        referredName: full ? full.split(/\s+/)[0] : "Membre",
        status: credited ? "completed" : "pending",
        points: credited ? Number(r.reward_amount_or_credit) || 0 : 0,
        createdAt: r.created_at,
      };
    });
    res.json({ code, referrals: list, points: list.reduce((n, r) => n + r.points, 0) });
  } catch (err: any) {
    console.error("referrals/me:", err);
    res.status(500).json({ error: "Could not load your referrals." });
  }
});

// Records "this member was referred by <code>". Once per member, only for accounts under 30 days old.
app.post("/api/referrals", perIp("referral", 10), validateBody(schemas.referral), async (req, res) => {
  const uid = await userIdFromRequest(req);
  if (!uid) return res.status(401).json({ error: "Sign in required." });
  const db = getSupabaseAdmin();
  if (!db) return res.status(503).json({ error: "Service unavailable." });
  const code = String(req.body?.code || "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,20}$/.test(code)) return res.status(400).json({ error: "Code de parrainage invalide." });
  try {
    const [{ data: referrer }, { data: me }] = await Promise.all([
      db.from("profiles").select("id").eq("referral_code", code).maybeSingle(),
      db.from("profiles").select("id, created_at, referred_by").eq("id", uid).maybeSingle(),
    ]);
    if (!referrer) return res.status(404).json({ error: "Code de parrainage invalide. Vérifiez le code et réessayez." });
    if (referrer.id === uid) return res.status(400).json({ error: "Vous ne pouvez pas utiliser votre propre code de parrainage." });
    if (!me) return res.status(404).json({ error: "Profil introuvable." });
    if (me.referred_by && me.referred_by !== referrer.id) return res.status(409).json({ error: "Un parrain est déjà enregistré pour ce compte." });
    if (Date.now() - new Date(me.created_at).getTime() > 30 * 864e5) return res.status(400).json({ error: "Le parrainage n'est possible qu'à l'inscription." });
    const { error } = await db.from("referrals").insert({ referrer_id: referrer.id, referred_id: uid });
    if (error && error.code !== "23505") throw error; // 23505: already recorded
    if (!me.referred_by) await db.from("profiles").update({ referred_by: referrer.id }).eq("id", uid);
    res.json({ success: true });
  } catch (err: any) {
    console.error("referrals:", err);
    res.status(500).json({ error: "Could not record the referral." });
  }
});

// --- Provider advertising -------------------------------------------------------------------
// Stored in public.promoted_ads; moderation lives in server/adminRoutes.ts. No payment provider is
// connected, so "pay" only records how the provider says they paid: an admin must check the money
// actually arrived before approving the campaign.
app.get("/api/promoted-ads", async (req, res) => {
  const db = getSupabaseAdmin();
  if (!db) return res.json([]);
  const today = new Date().toISOString().slice(0, 10);
  let q = db.from("promoted_ads").select("*").eq("status", "approved").lte("start_date", today).gte("end_date", today);
  const placement = req.query.placement;
  if (typeof placement === "string" && placement) q = q.in("placement", [placement, "home"]);
  const { data, error } = await q.limit(20);
  if (error) {
    console.error("Failed to load promoted ads:", error);
    return res.json([]);
  }
  try {
    // Public response: no payment details.
    res.json((await withProviderNames(db, data || [])).map(({ paymentMethod, paymentPhone, ...ad }) => ad));
  } catch (err) {
    console.error("Failed to load promoted ad owners:", err);
    res.json([]);
  }
});

app.get("/api/promoted-ads/mine", async (req, res) => {
  const uid = await userIdFromRequest(req);
  if (!uid) return res.status(401).json({ error: "Sign in required." });
  const { data, error } = await getSupabaseAdmin()!.from("promoted_ads").select("*").eq("provider_id", uid).order("created_at", { ascending: false });
  if (error) return res.status(500).json({ error: "Could not load your campaigns." });
  res.json((data || []).map((row) => mapPromotedAd(row)));
});

app.post("/api/promoted-ads", perIp("promoted-ad", 5), validateBody(schemas.promotedAd), async (req, res) => {
  const uid = await userIdFromRequest(req);
  if (!uid) return res.status(401).json({ error: "Sign in required." });
  const { mediaUrl, mediaType, placement, budgetFCFA, startDate, endDate } = req.body || {};
  const isDate = (d: any) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
  if (!/^https:\/\//.test(String(mediaUrl || "")) || !placement || !(Number(budgetFCFA) > 0) || !isDate(startDate) || !isDate(endDate) || endDate < startDate) {
    return res.status(400).json({ error: "Missing or invalid fields for ad promotion." });
  }
  const { data, error } = await getSupabaseAdmin()!.from("promoted_ads").insert({
    provider_id: uid,
    media_url: mediaUrl,
    media_type: mediaType === "video" ? "video" : "image",
    placement: String(placement),
    budget_fcfa: Number(budgetFCFA),
    start_date: startDate,
    end_date: endDate,
  }).select("*").single();
  if (error) {
    console.error("Failed to create promoted ad:", error);
    // 23503: the caller has no service_providers row.
    return res.status(error.code === "23503" ? 403 : 500).json({ error: error.code === "23503" ? "Only providers can advertise." : "Could not create the campaign." });
  }
  res.status(201).json(mapPromotedAd(data));
});

app.post("/api/promoted-ads/:id/pay", perIp("promoted-ad-pay", 5), validateBody(schemas.promotedAdPay), async (req, res) => {
  const uid = await userIdFromRequest(req);
  if (!UUID_RE.test(String(req.params.id))) return res.status(400).json({ error: "Invalid ad id." });
  if (!uid) return res.status(401).json({ error: "Sign in required." });
  const { paymentMethod, paymentPhone } = req.body || {};
  if (!paymentMethod || !paymentPhone) return res.status(400).json({ error: "Missing payment method or phone number." });
  const { data, error } = await getSupabaseAdmin()!.from("promoted_ads")
    .update({ status: "pending_approval", payment_method: String(paymentMethod).slice(0, 40), payment_phone: String(paymentPhone).slice(0, 30) })
    .eq("id", String(req.params.id)).eq("provider_id", uid).eq("status", "pending_payment")
    .select("*").maybeSingle();
  if (error) return res.status(500).json({ error: "Could not update the campaign." });
  if (!data) return res.status(404).json({ error: "Promoted ad not found." });
  res.json({
    success: true,
    message: "Demande envoyée. Un administrateur vérifiera votre paiement avant la mise en ligne.",
    ad: mapPromotedAd(data),
  });
});

// Best-effort counters (read then write): fine for display, not for billing.
// Public, so ids are validated and each IP is limited per ad and counter.
const trackAd = (column: "impressions" | "clicks") => async (req: express.Request, res: express.Response) => {
  if (!UUID_RE.test(String(req.params.id))) return res.status(400).json({ error: "Invalid ad id." });
  if (aiLimited(req, `ad-${column}:${String(req.params.id)}`, column === "clicks" ? 5 : 20)) {
    return res.status(429).json({ error: "Too many requests." });
  }
  const db = getSupabaseAdmin();
  if (!db) return res.status(503).json({ error: "Not configured." });
  const { data } = await db.from("promoted_ads").select("impressions, clicks").eq("id", String(req.params.id)).maybeSingle();
  if (!data) return res.status(404).json({ error: "Ad not found" });
  const value = data[column] + 1;
  await db.from("promoted_ads").update({ [column]: value }).eq("id", String(req.params.id));
  res.json({ success: true, [column]: value });
};
app.post("/api/promoted-ads/:id/track-impression", trackAd("impressions"));
app.post("/api/promoted-ads/:id/track-click", trackAd("clicks"));

// --- Push Notifications (Median.co-wrapped mobile app, backed by OneSignal) ---
// Sends via OneSignal's own REST API directly, not a Median-specific endpoint — this is exactly
// what Median's docs point to for server-triggered sends (docs.median.co/docs/programmatic-
// notifications). Requires ONESIGNAL_APP_ID and ONESIGNAL_REST_API_KEY as env vars (server-side
// only — never bundled to the client; see .env.example). Targets by "external_id", which the
// client associates via median.onesignal.login(userId) (src/lib/push.ts) — so the ids here are
// this app's own Supabase user ids, not OneSignal-specific device/player tokens; there is no device
// token stored anywhere in this project (see 20260726000000_push_subscribers.sql for why).
app.post("/api/admin/push/send", validateBody(schemas.adminPushSend), async (req, res) => {
  const { userIds, broadcast, title, body, data } = req.body as {
    userIds?: string[];
    broadcast?: boolean;
    title: string;
    body: string;
    data?: Record<string, any>; // e.g. { activeView: "jobs" } — see src/lib/push.ts's tap handler
  };

  if (!title || !body) {
    return res.status(400).json({ error: "title and body are required." });
  }
  if (!broadcast && (!userIds || userIds.length === 0)) {
    return res.status(400).json({ error: "userIds (or broadcast: true) is required." });
  }

  const appId = process.env.ONESIGNAL_APP_ID;
  const restApiKey = process.env.ONESIGNAL_REST_API_KEY;
  if (!appId || !restApiKey) {
    return res.status(503).json({ error: "Push notifications are not configured (missing ONESIGNAL_APP_ID / ONESIGNAL_REST_API_KEY)." });
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return res.status(503).json({ error: "Admin Supabase client is not configured." });
  }

  try {
    // Only ever target ids actually known to be subscribed — sending to an arbitrary external_id
    // that was never registered is harmless (OneSignal just won't find a match) but this keeps the
    // response honest about who was actually reachable, and is what makes "broadcast" meaningful.
    let query = admin.from("push_subscribers").select("user_id").eq("enabled", true);
    if (!broadcast) query = query.in("user_id", userIds!);
    const { data: subs, error } = await query;
    if (error) throw error;
    const targetIds = (subs || []).map((s: any) => s.user_id);

    if (targetIds.length === 0) {
      return res.json({ success: true, sent: 0, message: "No subscribed recipients matched." });
    }

    const oneSignalRes = await fetch("https://api.onesignal.com/notifications", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Key ${restApiKey}`,
      },
      body: JSON.stringify({
        app_id: appId,
        target_channel: "push",
        headings: { en: title, fr: title },
        contents: { en: body, fr: body },
        include_aliases: { external_id: targetIds },
        data: data || {},
      }),
    });

    const result: any = await oneSignalRes.json();
    if (!oneSignalRes.ok) {
      console.error("OneSignal send failed:", result);
      return res.status(502).json({ error: "OneSignal rejected the notification." });
    }

    res.json({ success: true, sent: targetIds.length, oneSignalId: result.id });
  } catch (err: any) {
    console.error("Push send error:", err);
    res.status(500).json({ error: "Failed to send push notification." });
  }
});

// Vite & Static Asset Handling
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    // Loaded dynamically (and kept external in the esbuild bundle) so the production bundle
    // never pulls Vite in — Vite is a dev-only dependency and its module has top-level code
    // that breaks when bundled to CJS. On Vercel, startServer() doesn't run at all.
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("/{*splat}", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on port ${PORT}`);
  });
}

// --- Vercel serverless adapter ----------------------------------------------------------
// Vercel runs `api/server.js` as a serverless function and forwards every /api/* request to
// it. Rather than re-implementing 40+ Express routes as individual functions, we expose the
// same Express `app` instance here and let Vercel's @vercel/node runtime invoke it.
//
// CRITICAL: startServer() must NOT run inside the Vercel function. In a serverless runtime
// there is no long-lived port to bind, and NODE_ENV is not guaranteed to be "production", so
// the dev branch would try to boot Vite (vite.config.ts isn't present in the function bundle)
// and crash the function with a 500. On Vercel (process.env.VERCEL is set) we only export the
// app and let the platform invoke it per-request. Static assets are served by Vercel's CDN
// from dist/ directly, and the SPA fallback is handled by the vercel.json rewrite — the
// Express static/catch-all is only needed for the standalone `npm start`/Docker path.
export { app as vercelHandler };

if (!process.env.VERCEL) {
  startServer();
}
