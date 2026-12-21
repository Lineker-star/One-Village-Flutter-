/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import express from "express";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import dotenv from "dotenv";
import { ServiceProvider, ServiceCategory } from "./src/types.ts";
import { createAdminRouter, jwtClaims, mapPromotedAd, withProviderNames } from "./server/adminRoutes.ts";
import { createClaimRouter } from "./server/claimRoutes.ts";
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

app.use("/api/admin", requireAdmin, createAdminRouter(getSupabaseAdmin, supabaseUrl));
// Public: offline providers claiming the account an admin created for them.
app.use("/api/claim", createClaimRouter(getSupabaseAdmin, supabaseUrl));

// Lazy-loaded Gemini client
let aiInstance: any = null;
function getGeminiClient() {
  if (!aiInstance) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.warn("GEMINI_API_KEY is not defined. AI Guide will operate in mock mode.");
      return null;
    }
    aiInstance = new GoogleGenAI({
      apiKey: apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return aiInstance;
}

// --- Coarena AI client (OpenAI-compatible) ---------------------------------------------
// Coarena exposes an OpenAI-style Chat Completions API at ${COARENA_URL}/chat/completions
// with Bearer auth. We use it as a SECOND reasoner alongside Gemini: the conversational
// /api/chat endpoint tries Gemini first and transparently falls back to Coarena if Gemini is
// unavailable/quota-limited, so the assistant stays online even when one provider is down.
// Model can be overridden via COARENA_MODEL; defaults to a fast, strong general model.
function getCoarenaConfig(): { url: string; key: string; model: string } | null {
  const key = process.env.COARENA_API_KEY;
  if (!key) return null;
  const url = (process.env.COARENA_URL || "https://coarena.ai/api/v1").replace(/\/+$/, "");
  const model = process.env.COARENA_MODEL || "gpt-6-luna";
  return { url, key, model };
}

// Calls Coarena's OpenAI-compatible chat completions endpoint with the full message history
// (system + prior turns) and returns the assistant's text. Throws on non-2xx so callers can
// fall back / surface an error. Uses the global fetch available on Node 18+ / Vercel.
async function generateWithCoarena(
  messages: Array<{ role: string; content: string }>,
  systemInstruction: string,
  label: string
): Promise<string> {
  const cfg = getCoarenaConfig();
  if (!cfg) throw new Error("COARENA_API_KEY is not configured");

  const payload = {
    model: cfg.model,
    messages: [
      { role: "system", content: systemInstruction },
      ...messages.map((m) => ({ role: m.role, content: m.content })),
    ],
    temperature: 0.7,
  };

  const resp = await fetch(`${cfg.url}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    throw new Error(`[${label}] Coarena ${resp.status}: ${detail.slice(0, 300)}`);
  }
  const data: any = await resp.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error(`[${label}] Coarena returned no content`);
  return text as string;
}

// --- AI guide performance/reliability helpers (Part A) ---

const GEMINI_TIMEOUT_MS = 18000;

// Races a promise against a hard timeout. Doesn't actually cancel the underlying Gemini request
// (the SDK gives us no cancellation hook), but it does guarantee the user gets a timely response
// either way — an orphaned request that finishes late is simply ignored.
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err: any = new Error(`${label} timed out after ${ms}ms`);
      err.code = "TIMEOUT";
      reject(err);
    }, ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

// Gemini quota/rate-limit errors surface as HTTP 429 (sometimes wrapped, sometimes with a
// RESOURCE_EXHAUSTED message) — detected distinctly so callers can show "too many requests" rather
// than a generic failure, and so retry logic below skips them (retrying a quota error just burns
// more of the same exhausted quota).
function isQuotaError(err: any): boolean {
  const status = err?.status ?? err?.code;
  const message = String(err?.message || err || "");
  return status === 429 || /\b429\b|quota|resource_exhausted/i.test(message);
}

// Wraps a Gemini generateContent call with a hard timeout and one retry after a short delay for
// transient failures (network blips, 5xx). Quota errors and timeouts are NOT retried — a quota
// error will just fail again immediately, and retrying a timeout would double the user's wait for
// a request that's already slow.
async function generateContentWithResilience(ai: any, params: any, label: string): Promise<any> {
  try {
    return await withTimeout(ai.models.generateContent(params), GEMINI_TIMEOUT_MS, label);
  } catch (err: any) {
    if (isQuotaError(err) || err?.code === "TIMEOUT") throw err;
    console.warn(`[${label}] Gemini call failed transiently, retrying once — status: ${err?.status ?? "n/a"}, message: ${err?.message || err}`);
    await new Promise((resolve) => setTimeout(resolve, 800));
    return await withTimeout(ai.models.generateContent(params), GEMINI_TIMEOUT_MS, `${label} (retry)`);
  }
}

// Part A, Item 1: only fetch/include the job-postings context block when the user's message
// actually looks work/employment-related — kept as a simple keyword check, not a second AI call.
function isJobRelatedQuery(text: string): boolean {
  return /emploi|travail|job|embauch|recrut|postul|cherche du travail|cv\b|carri[eè]re|hiring|work\b|career/i.test(text);
}

// Fetches the LIVE category list straight from service_categories on every call — built-in
// categories AND any admin-approved "Autre" suggestion (e.g. "Informatique (TIC)") — so a
// newly-approved category is reflected in the AI's grounding immediately, with no server restart.
// Returns [] if Supabase isn't configured or the query fails; callers fall back to the static
// built-in ServiceCategory enum in that case (same behavior as before this existed).
async function fetchLiveCategories(): Promise<Array<{ slug: string; nameFr: string; nameEn: string }>> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];
  try {
    const { data, error } = await admin
      .from("service_categories")
      .select("slug, name_fr, name_en")
      .order("name_fr", { ascending: true });
    if (error || !data) return [];
    return data
      .filter((row: any) => !!row.slug)
      .map((row: any) => ({ slug: row.slug, nameFr: row.name_fr, nameEn: row.name_en }));
  } catch (err) {
    console.error("Failed to fetch live service_categories for AI grounding, falling back to static list:", err);
    return [];
  }
}

// Fetches a live sample of real approved providers (public_provider_cards) for AI grounding, so the
// prompt's example set includes providers that actually registered — including under a brand new
// category — rather than only the static mock providers below. Returns [] if Supabase isn't
// configured or the query fails; callers fall back to the mock `providers` array sample.
async function fetchLiveProviderSample(
  limit: number
): Promise<Array<{ name: string; businessName?: string; category: string; neighborhoodId: string; description: string }>> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];
  try {
    const city = cityStore.getStore() || "Bertoua";
    let q = admin
      .from("public_provider_cards")
      .select("provider_name, business_name, description_fr, category_slugs, neighborhood_id")
      .limit(limit);
    if (city !== "ALL") q = q.ilike("city", city);
    const { data, error } = await q;
    if (error || !data) return [];
    return data.map((row: any) => ({
      name: row.provider_name,
      businessName: row.business_name || undefined,
      category: (row.category_slugs && row.category_slugs[0]) || "",
      neighborhoodId: row.neighborhood_id,
      description: row.description_fr || "",
    }));
  } catch (err) {
    console.error("Failed to fetch live provider sample for AI grounding, falling back to mock providers:", err);
    return [];
  }
}

// Builds a French-language summary of the category/sub-category list so AI prompts are grounded in
// what actually exists in the app instead of relying on Gemini's own (potentially incomplete or
// hallucinated) idea of what's available. Prefers the live list (see fetchLiveCategories above);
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

// Builds a short summary of a handful of real providers for grounding. Keeps the prompt honest
// about what's actually in the directory rather than letting the model invent plausible-sounding
// but fictional services. Accepts either the live fetchLiveProviderSample() result or the static
// mock `providers` array (both share these 5 fields).
function buildProviderSampleBlock(
  providerList: Array<{ name: string; businessName?: string; category: string; neighborhoodId: string; description: string }>
): string {
  return providerList
    .slice(0, 8)
    .map((p) => `- ${p.name}${p.businessName ? ` (${p.businessName})` : ""} — ${p.category}, ${p.neighborhoodId} : "${p.description.slice(0, 100)}"`)
    .join("\n");
}

// Part 1, Item 3: lightweight AI guide awareness of open job postings. Deliberately simple — a
// handful of real open postings, queried fresh on every request (same live-grounding pattern as
// categories/providers above), with no dedicated "find me a job" task branch. Just enough so the
// assistant can mention a real opening instead of only pointing at service categories.
async function fetchOpenJobSample(limit: number): Promise<Array<{ title: string; employmentType: string; neighborhoodId: string | null; categorySlug: string | null }>> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];
  try {
    const { data, error } = await admin
      .from("job_postings")
      .select("title, employment_type, neighborhood_id, service_categories ( slug )")
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error || !data) return [];
    return data.map((row: any) => {
      const category = Array.isArray(row.service_categories) ? row.service_categories[0] : row.service_categories;
      return {
        title: row.title,
        employmentType: row.employment_type,
        neighborhoodId: row.neighborhood_id,
        categorySlug: category?.slug || null,
      };
    });
  } catch (err) {
    console.error("Failed to fetch live job sample for AI grounding:", err);
    return [];
  }
}

function buildJobContextBlock(jobs: Array<{ title: string; employmentType: string; neighborhoodId: string | null; categorySlug: string | null }>): string {
  if (jobs.length === 0) return "";
  return jobs
    .map((j) => `- ${j.title} (${j.employmentType}${j.categorySlug ? `, ${j.categorySlug}` : ""}${j.neighborhoodId ? `, ${j.neighborhoodId}` : ""})`)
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

app.get("/api/health", (req, res) => {
  // Reports ONLY generic booleans (never provider/model names or secret values), so the
  // underlying AI infrastructure stays fully anonymous to the client.
  const aiConfigured = !!(process.env.GEMINI_API_KEY || process.env.COARENA_API_KEY);
  res.json({
    status: "ok",
    ai: aiConfigured,
    supabase: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
  });
});


// Lightweight AI search box query / category matching
app.post("/api/ai-search", validateBody(schemas.aiSearch), async (req, res) => {
  if (aiLimited(req, "search", 40)) return res.status(429).json({ error: "Trop de recherches. Patientez une minute." });
  const { query } = req.body;
  if (!query) {
    return res.status(400).json({ error: "Search query is required." });
  }

  const queryLower = query.toLowerCase();
  let categoryMatch = "";
  let fallbackExplanation = "Je n'ai pas pu identifier la catégorie exacte, voici tous nos prestataires disponibles.";

  // Rule-based classifier — covers all 8 real top-level categories (previously only 5 were
  // handled, so queries like "mon frigo ne refroidit plus" or anything health/education/home-help
  // related had no fallback match at all when Gemini wasn't available or disagreed).
  if (queryLower.match(/(manioc|champ|terre|agri|labour|plante|cacao|banane|ferme|sol|cultiv|bétail|élevage|volaille)/)) {
    categoryMatch = "AGRICULTURE";
    fallbackExplanation = "C'est parfait ! Notre guide suggère la catégorie Agriculture pour préparer vos sols ou cultiver vos parcelles.";
  } else if (queryLower.match(/(moto|taxi|course|livr|transport|bagage|moto-taxi|camion|déplace|colis|marchandise)/)) {
    categoryMatch = "TRANSPORT";
    fallbackExplanation = `En route ! Notre guide suggère la catégorie Transport & Moto-Taxi pour vos courses rapides à ${cityNow()}.`;
  } else if (queryLower.match(/(ménage|nettoy|lessive|blanchisserie|pressing|cuisine|ordure|poubelle|déchet)/)) {
    categoryMatch = "HOME_HELP";
    fallbackExplanation = "Notre guide suggère la catégorie Aide à domicile & Ménage pour ce type de besoin.";
  } else if (queryLower.match(/(bébé|enfant|garde|nounou|maman|crèche|maternelle|garderie)/)) {
    categoryMatch = "CHILDCARE";
    fallbackExplanation = "Sûr ! Notre guide vous propose la catégorie Garde d'enfants pour trouver des mamans de confiance.";
  } else if (queryLower.match(/(maçon|brique|construct|ciment|maison|rénov|mur|bâtiment|fondation|électric|plomb|menuis|charpente)/)) {
    categoryMatch = "CONSTRUCTION";
    fallbackExplanation = "Solide ! Notre guide vous oriente vers la catégorie Bâtiment & Maçonnerie pour vos travaux d'habitation.";
  } else if (queryLower.match(/(couture|couturi|robe|pagne|habill|mesure|tissu|uniforme|fête|chaussure|cordonn)/)) {
    categoryMatch = "TAILORING";
    fallbackExplanation = "Élégant ! Notre guide vous conseille la catégorie Couture & Mode pour vos besoins vestimentaires.";
  } else if (queryLower.match(/(répétit|cours|école|examen|informatique|ordinateur|réseau|juridique|avocat|droit|contenu|photo|vidéo|communication|gadget)/)) {
    categoryMatch = "EDUCATION";
    fallbackExplanation = "Notre guide suggère la catégorie Soutien Scolaire (elle couvre aussi l'informatique, le contenu numérique et les conseils juridiques) pour ce besoin.";
  } else if (queryLower.match(/(santé|soin|malade|infirmi|tisane|massage|frigo|réfrigérateur|climatisation|congélateur|téléphone|télé|télévision|dépannage|électronique)/)) {
    categoryMatch = "HEALTH";
    fallbackExplanation = "Notre guide suggère la catégorie Santé & Soins (elle couvre aussi la réparation de frigos, téléphones et téléviseurs) pour ce besoin.";
  }

  const ai = getGeminiClient();
  let categoryResult = categoryMatch;
  let explanationResult = fallbackExplanation;

  if (ai) {
    try {
      // Fetched fresh on every request (Item 6: AI guide live grounding) — a category approved
      // moments ago, or a provider who just registered, is immediately visible here with no server
      // restart. Falls back to the static built-in list/mock providers if Supabase isn't reachable.
      // Part A, Item 1: capped at 5 providers (was 8) to keep the prompt lean.
      const liveCategories = await fetchLiveCategories();
      const liveProviderSample = await fetchLiveProviderSample(5);
      const validCategorySlugs = liveCategories.length > 0 ? liveCategories.map((c) => c.slug) : Object.values(ServiceCategory);
      const categoryContext = buildCategoryContextBlock(liveCategories);
      const providerSample = buildProviderSampleBlock(liveProviderSample.length > 0 ? liveProviderSample : cityNow() === "Bertoua" ? providers : []);
      const systemInstruction = `Tu es "Assistant One Village" à ${cityNow()}. Ton rôle est de faire correspondre la requête de l'utilisateur avec l'une des catégories RÉELLES de la plateforme, listées ci-dessous avec leurs métiers spécifiques :
${categoryContext}

Voici un échantillon de prestataires réellement inscrits sur la plateforme, pour t'aider à donner des réponses concrètes plutôt que génériques :
${providerSample}

Retourne STRICTEMENT un objet JSON avec les clés suivantes :
- category: le mot-clé exact en majuscules parmi ${validCategorySlugs.join(", ")} qui correspond le mieux (ou "" si aucun ne correspond vraiment)
- explanation: UNE SEULE phrase courte (pas plus de 20 mots) en français, ton amical et direct, qui dit pourquoi cette catégorie correspond (en citant le métier précis si pertinent). Si aucune catégorie ne correspond vraiment, dis-le simplement en une phrase, sans forcer une suggestion non pertinente. N'utilise aucune expression religieuse, bénédiction, ou terme comme "mon enfant" — reste professionnel et chaleureux, pas paternaliste.
Ne mets pas de texte avant ou après le bloc de code JSON.`;

      // Part A, Items 2-4: hard timeout + one retry for transient failures (not quota errors),
      // logged server-side with status/message. ai-search already falls back gracefully to the
      // regex-based classifier on any failure (see catch below), so this just bounds how long that
      // fallback takes to kick in instead of risking a long hang first.
      const response = await generateContentWithResilience(ai, {
        model: "gemini-3.5-flash",
        contents: `Requête de l'utilisateur : "${query}"`,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          temperature: 0.3,
        },
      }, "ai-search");

      if (response.text) {
        const parsed = JSON.parse(response.text.trim());
        if (parsed.category) {
          categoryResult = parsed.category;
          explanationResult = parsed.explanation;
        }
      }
    } catch (err: any) {
      // Part A, Item 4: log enough to diagnose from server logs (status/code, message, which
      // failure mode) — the user never sees this since the regex-based fallback above already
      // covers it silently.
      console.error(
        `[ai-search] Gemini call failed — ${err?.code === "TIMEOUT" ? "TIMEOUT" : isQuotaError(err) ? "QUOTA/429" : "ERROR"}, status: ${err?.status ?? "n/a"}, message: ${err?.message || err}. Falling back to regex classifier.`
      );
    }
  }

  // Filter matched providers
  let matched = providers;
  if (categoryResult) {
    matched = providers.filter(p => p.category === categoryResult);
  }

  // Apply guest protection
  const userId = req.headers["x-user-id"] || req.query.userId;
  const safeMatched = matched.map(p => {
    if (userId) return p;
    const { phone, whatsappNumber, ...safeProvider } = p;
    return {
      ...safeProvider,
      phone: "[Se connecter pour déverrouiller]",
      whatsappNumber: "[Se connecter pour déverrouiller]",
    };
  });

  res.json({
    category: categoryResult,
    explanation: explanationResult,
    providers: safeMatched,
  });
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

// Multilingual AI Guide Endpoint
app.post("/api/ai-guide", validateBody(schemas.aiGuide), async (req, res) => {
  if (aiLimited(req, "guide", 20)) return res.status(429).json({ error: "Trop de demandes. Patientez une minute." });
  const { prompt, task, targetLang } = req.body;
  if (!prompt) {
    return res.status(400).json({ error: "Prompt is required." });
  }

  const ai = getGeminiClient();
  
  if (!ai) {
    // Elegant fallbacks if API Key is not yet configured or fails
    let fallbackText = "";
    if (task === "translate") {
      fallbackText = `[Mode Simulation - Clé API non configurée]\nTraduction de votre message en ${targetLang || "langue locale"} :\n"${prompt}" s'exprime couramment dans cette langue pour dire que vous demandez de l'aide pour un travail local à ${cityNow()}.`;
    } else if (task === "polish") {
      fallbackText = `[Mode Simulation - Clé API non configurée]\nVoici une description professionnelle générée :\n"Je propose mes services professionnels de qualité supérieure à ${cityNow()}. Sérieux, ponctuel et disponible immédiatement pour répondre à vos besoins. Tarif compétitif à convenir."`;
    } else if (task === "pricing") {
      fallbackText = `[Mode Simulation - Clé API non configurée]\nÀ ${cityNow()} et dans sa région :\n- Les petits trajets en Moto-Taxi coûtent généralement entre 200 FCFA et 500 FCFA.\n- Les services agricoles se négocient entre 3 000 FCFA et 6 000 FCFA par jour de travail.\n- Les travaux de maçonnerie/bâtiment vont de 5 000 FCFA à 8 000 FCFA par jour selon la complexité.`;
    } else {
      fallbackText = `Bonjour, je suis Assistant One Village. Je peux traduire vos demandes en ${regionLanguages()}, ou vous donner une idée des tarifs justes à ${cityNow()}. Que puis-je faire pour vous ?`;
    }
    return res.json({ text: fallbackText });
  }

  try {
    // Fetched fresh on every request (Item 6: AI guide live grounding) — a category approved
    // moments ago is reflected in the assistant's answers immediately, with no server restart.
    // Falls back to the static built-in list if Supabase isn't reachable.
    const liveCategories = await fetchLiveCategories();
    // Part 1, Item 3: same live-grounding treatment as categories — a few real open job postings,
    // fetched fresh every request, so the assistant can point someone looking for work at an
    // actual opening instead of only ever discussing service categories.
    // Part A, Item 1: only fetched (and only added to the prompt) when the message actually looks
    // work/employment-related — was previously fetched and included on every single request
    // regardless of topic, which meant an extra DB round-trip and ~500-700 extra prompt
    // characters on every message, even ones with nothing to do with jobs. Also capped at 5 (was 6).
    const jobSample = isJobRelatedQuery(prompt) ? await fetchOpenJobSample(5) : [];
    let systemInstruction = `Tu es "Assistant One Village", l'assistant IA de la plateforme One Village à ${cityNow()} (${regionLabel("fr")}). Tu aides les habitants à trouver des services locaux fiables et les prestataires à mieux présenter leur activité.

RÈGLES DE TON ET DE STYLE (à respecter strictement) :
- Ton chaleureux, amical et professionnel — comme un assistant local compétent et sympathique. Ce n'est PAS un sage, un prédicateur ou un ancien du village.
- N'utilise JAMAIS de formules religieuses, de bénédictions, ou d'expressions comme "mon enfant", "que la paix soit sur toi", "que Dieu te bénisse", ou tout terme d'affection excessif.
- Réponses COURTES par défaut : 2 à 4 phrases maximum pour une question simple. Ne développe une réponse plus longue que si l'utilisateur demande explicitement plus de détails, plus d'options, ou pose une question de suivi.
- Formatage minimal : évite le gras excessif et les longues listes à puces pour une réponse courte — c'est un chat, pas un document formel.
- Si la catégorie demandée n'existe pas encore sur la plateforme, dis-le clairement et brièvement, puis propose au maximum UNE catégorie alternative pertinente si cela a vraiment du sens. N'ajoute pas plusieurs suggestions sans rapport juste pour paraître complet.

Tu parles couramment français et anglais, et tu connais les langues locales majeures de la région : ${regionLanguages()}.

Voici les catégories et métiers RÉELLEMENT disponibles sur la plateforme One Village — appuie-toi dessus pour donner des réponses concrètes et précises plutôt que des conseils génériques :
${buildCategoryContextBlock(liveCategories)}${jobSample.length > 0 ? `

Voici quelques offres d'emploi RÉELLEMENT ouvertes en ce moment sur la plateforme — si quelqu'un cherche du travail ou un emploi dans un métier précis, mentionne une offre pertinente ci-dessous plutôt que de parler uniquement des catégories de services :
${buildJobContextBlock(jobSample)}` : ""}`;

    // NOTE: task values here must match exactly what the frontend sends (see AIGuide.tsx's
    // activeTab and AddServiceModal.tsx) — this previously checked for "write-description" and
    // "explain-pricing", which nothing ever sent, so the "polish" and "pricing" tabs silently fell
    // through to the generic chat instruction below and never got their specialized prompt.
    if (task === "translate") {
      systemInstruction += `\nTACHE : Traduis le texte de l'utilisateur de manière fidèle en langue : ${targetLang}. Donne la traduction claire, puis explique en une phrase simple comment le prononcer ou tout contexte de politesse locale utile. Pas de markdown complexe.`;
    } else if (task === "polish") {
      systemInstruction += `\nTACHE : Reçois les notes brutes d'un prestataire de service local qui veut lister son service sur One Village. Rédige un titre accrocheur et une description professionnelle claire et engageante (3-5 phrases maximum), rédigée à la première personne ("Je..."), mettant en valeur ses compétences. Reste concis — ce n'est pas un roman.`;
    } else if (task === "pricing") {
      systemInstruction += `\nTACHE : L'utilisateur demande des conseils sur les prix pratiqués à ${cityNow()} pour un type de service. Donne la fourchette de prix moyenne (en FCFA) en 2-4 phrases, avec au besoin un conseil de négociation bref. Pas de longue liste de conseils annexes.`;
    } else {
      systemInstruction += `\nTACHE : Réponds de manière brève et directe aux questions sur les services, la vie de quartier à ${cityNow()}, ou l'utilisation de l'application One Village. Si la question porte sur un besoin précis, indique la catégorie et le métier concernés dans la liste ci-dessus en 2-4 phrases maximum, sans énumérer d'options non demandées.`;
    }

    // Part A, Items 2-4: hard 18s timeout + one retry for transient failures (not quota errors).
    const response = await generateContentWithResilience(ai, {
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        systemInstruction,
        temperature: 0.7,
      },
    }, "ai-guide");

    res.json({ text: response.text });
  } catch (error: any) {
    // Part A, Item 4: always log status/code + message server-side, tagged with which failure mode
    // (quota/timeout/other) so this is diagnosable from server logs alone, not just a generic
    // client-side alert.
    const failureMode = isQuotaError(error) ? "QUOTA/429" : error?.code === "TIMEOUT" ? "TIMEOUT" : "ERROR";
    console.error(`[ai-guide] Gemini call failed — ${failureMode}, status: ${error?.status ?? "n/a"}, message: ${error?.message || error}`);

    if (isQuotaError(error)) {
      return res.status(429).json({ error: "L'assistant reçoit trop de demandes en ce moment. Réessayez dans un instant." });
    }
    if (error?.code === "TIMEOUT") {
      return res.status(504).json({ error: "L'assistant met trop de temps à répondre. Réessayez dans un instant." });
    }
    res.status(500).json({ error: "L'appel à l'IA a échoué. Veuillez réessayer." });
  }
});

// --- Conversational AI chat with memory + continuity ------------------------------------
// A real, stateful chatbot endpoint. Unlike /api/ai-guide (stateless one-shot tools for the
// translate/polish/pricing tabs), /api/chat maintains an ongoing conversation so the assistant
// remembers prior turns ("memory and continuity like a normal chatbot").
//
// Memory model: the CLIENT is the only holder of the transcript (it keeps the message
// array and localStorage), and sends the full history with each request. The server keeps no
// copy (data minimisation: transcripts can hold personal details), which also suits Vercel's stateless
// serverless invocations.
//
// Provider strategy ("working together"): Gemini is the PRIMARY reasoner. If Gemini is
// unavailable (no key / quota / timeout / error), the endpoint transparently FALLS BACK to
// Coarena (OpenAI-compatible), so the assistant stays online even if one provider is down. The
// response includes `provider` so the client can show which engine answered.

interface ChatTurn { role: "user" | "assistant"; content: string }
const CHAT_MAX_TURNS = 30; // cap history sent to the model to bound tokens

const CHAT_MAX_CHARS = 4000; // per message

/** Well-formed user/assistant turns only, each capped, the last N kept. */
function cleanTurns(messages: any[]): ChatTurn[] {
  return messages
    .filter((m: any) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-CHAT_MAX_TURNS)
    .map((m: any) => ({ role: m.role, content: String(m.content).slice(0, CHAT_MAX_CHARS) }));
}


// --- Knowledge integration / real-time app context --------------------------------------
// Builds a live snapshot of the whole app ecosystem (provider directory, professional profiles,
// neighborhoods) so the AI can give accurate, context-aware navigation guidance. The snapshot
// is cached with a short TTL (4 min) so it stays fresh without hammering Supabase on every
// message — new providers/changes appear within minutes. Falls back to the built-in seed
// providers when Supabase isn't reachable, so the assistant always has *something* to work with.

let knowledgeCache: { at: number; byLang: Record<string, string> } = { at: 0, byLang: {} };
const KNOWLEDGE_TTL_MS = 4 * 60 * 1000;

async function fetchProviderDirectory(): Promise<Array<{ id: string; name: string; business: string; category: string; neighborhood: string; rate: number; unit: string; verified: boolean; available: boolean; rating: number }>> {
  const city = cityStore.getStore() || "Bertoua";
  const admin = getSupabaseAdmin();
  if (admin) {
    try {
      // public_provider_cards is the safe (no phone/ID) view used by the public directory.
      let q = admin
        .from("public_provider_cards")
        .select("provider_id, provider_name, business_name, category_slugs, neighborhood_id, city, base_price, has_fixed_pricing, rate_unit, is_verified, average_rating")
        .limit(100);
      if (city !== "ALL") q = q.ilike("city", city);
      const { data, error } = await q;
      if (!error && Array.isArray(data)) {
        return data.map((r: any) => ({
          id: String(r.provider_id || ""),
          name: r.provider_name || "",
          business: r.business_name || "",
          category: (r.category_slugs || [])[0] || "",
          neighborhood: r.neighborhood_id ? `${r.neighborhood_id}${city === "ALL" && r.city ? ` (${r.city})` : ""}` : r.city || "",
          rate: r.has_fixed_pricing ? Number(r.base_price) || 0 : 0,
          unit: r.rate_unit || "",
          verified: !!r.is_verified,
          available: true,
          rating: Number(r.average_rating) || 0,
        }));
      }
    } catch {
      /* fall through */
    }
  }
  // No database: only the Bertoua demo seeds exist, so never present them as another city's providers.
  if (city !== "Bertoua") return [];
  return providers.map((p) => ({
    id: String(p.id || ""),
    name: p.name,
    business: (p as any).businessName || "",
    category: p.category,
    neighborhood: p.neighborhoodId || "",
    rate: p.rateFCFA || 0,
    unit: p.rateUnit || "",
    verified: !!p.verified,
    available: p.available !== false,
    rating: p.rating || 0,
  }));
}

async function getKnowledgeSnapshot(lang: "fr" | "en"): Promise<string> {
  const now = Date.now();
  const cacheKey = `${lang}:${cityStore.getStore() || "Bertoua"}`;
  if (knowledgeCache.at && now - knowledgeCache.at < KNOWLEDGE_TTL_MS && knowledgeCache.byLang[cacheKey]) {
    return knowledgeCache.byLang[cacheKey];
  }

  const [directory, neighborhoods] = await Promise.all([
    fetchProviderDirectory(),
    Promise.resolve(getNeighborhoodsForCity(cityNow()) || []),
  ]);

  const hoodBlock = neighborhoods.length
    ? (lang === "en"
        ? `Neighborhoods of ${cityNow()}: ${neighborhoods.map((n: any) => n.name || n.label || n.id).filter(Boolean).join(", ")}.`
        : `Quartiers de ${cityNow()} : ${neighborhoods.map((n: any) => n.name || n.label || n.id).filter(Boolean).join(", ")}.`)
    : "";

  const dirLines = directory.slice(0, 60).map((p) => {
    const status = p.available ? (lang === "en" ? "available" : "disponible") : (lang === "en" ? "busy" : "occupé");
    const ver = p.verified ? " ✓" : "";
    const price = p.rate ? `${p.rate} FCFA/${p.unit}` : (lang === "en" ? "price on request" : "prix à discuter");
    return `- [id:${p.id}] ${p.name}${p.business ? ` (${p.business})` : ""} — ${p.category}, ${p.neighborhood || cityNow()}, ${price}${p.rating ? `, ${p.rating}★` : ""}, ${status}${ver}`;
  });

  const block = lang === "en"
    ? `\n\nLIVE PROVIDER DIRECTORY (use real names/services/prices when recommending):\n${hoodBlock}\n${dirLines.join("\n") || "(no provider listed in this city yet)"}\n\nWhen you recommend a provider from this directory, write their name as a link in exactly this form: [Name](provider:ID) using the id shown in brackets, so the user can open their profile in one tap. Never invent an id or a provider; never show the raw id otherwise.`
    : `\n\nANNUAIRE DES PRESTATAIRES EN DIRECT (utilise les vrais noms/services/tarifs pour recommander) :\n${hoodBlock}\n${dirLines.join("\n") || "(aucun prestataire inscrit dans cette ville pour l'instant)"}\n\nQuand tu recommandes un prestataire de cet annuaire, écris son nom sous forme de lien exactement ainsi : [Nom](provider:ID) avec l'id indiqué entre crochets, pour que l'utilisateur ouvre son profil d'un geste. N'invente jamais d'id ni de prestataire ; n'affiche jamais l'id brut autrement.`;

  knowledgeCache = { at: now, byLang: { ...knowledgeCache.byLang, [cacheKey]: block } };
  return block;
}

// Builds the shared persona/grounding system instruction for the conversational assistant.
async function buildChatSystemInstruction(lang: "fr" | "en"): Promise<string> {
  const liveCategories = await fetchLiveCategories();
  const intro = lang === "en"
    ? `You are "One Village Assistant", the friendly local AI helper for the One Village platform in ${cityNow()} (${regionLabel("en")}). You help residents find reliable local services and help providers present their work. You are warm, concise and professional — NOT a preacher or elder. Never use religious blessings or terms like "my child". Keep simple answers to 2-4 sentences; go longer only if the user asks for detail. You remember the conversation so far and answer follow-up questions naturally (e.g. "yes, she's available" or "that would cost around 3000 FCFA"). You speak French and English fluently and know the main local languages of the region: ${regionLanguages()}. If no provider in the directory matches, say so honestly and suggest posting a request on the community board. You also have a live directory of ALL providers on the platform — use real names, services, neighborhoods and prices when recommending someone.`
    : `Tu es "Assistant One Village", l'assistant IA local et sympathique de la plateforme One Village à ${cityNow()} (${regionLabel("fr")}). Tu aides les habitants à trouver des services locaux fiables et les prestataires à mieux présenter leur activité. Ton chaleureux, amical et professionnel — ce n'est PAS un sage, un prédicateur ou un ancien du village. N'utilise JAMAIS de formules religieuses, de bénédictions, ou d'expressions comme "mon enfant". Réponses COURTES par défaut : 2 à 4 phrases pour une question simple. Tu te SOUVIENS de la conversation et réponds naturellement aux questions de suivi (ex. "oui, elle est disponible", "ça coûterait environ 3000 FCFA"). Tu parles couramment français et anglais, et tu connais les langues locales majeures de la région : ${regionLanguages()}. Tu disposes aussi d'un annuaire EN DIRECT de TOUS les prestataires de la plateforme — utilise les vrais noms, services, quartiers et tarifs pour recommander quelqu'un de précis.`;

  const knowledge = await getKnowledgeSnapshot(lang);

  return `${intro}\n\nVoici les catégories et métiers RÉELLEMENT disponibles sur One Village — appuie-toi dessus pour des réponses concrètes :\n${buildCategoryContextBlock(liveCategories)}\n${knowledge}`;
}

// Which AI features are configured — a cheap check for the client (no model call).
app.get("/api/ai/status", (_req, res) => {
  const chat = !!getGeminiClient() || !!getCoarenaConfig();
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json({ chat, vision: chat });
});

app.post("/api/chat", validateBody(schemas.chat), async (req, res) => {
  if (aiLimited(req, "chat", 20)) return res.status(429).json({ error: "Vous envoyez beaucoup de messages. Patientez une minute." });
  const { sessionId, messages, lang } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: "messages is required and must be a non-empty array." });
  }
  // Keep only well-formed user/assistant turns, cap to the last N to bound tokens.
  const turns: ChatTurn[] = cleanTurns(messages);

  if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
    return res.status(400).json({ error: "The last message must be from the user." });
  }

  const sid = (sessionId || "").toString().slice(0, 64) || `sess_${Date.now()}`;
  const effectiveLang: "fr" | "en" = lang === "en" ? "en" : "fr";


  const lastUser = turns[turns.length - 1].content;
  const jobSample = isJobRelatedQuery(lastUser) ? await fetchOpenJobSample(5) : [];

  let systemInstruction: string;
  try {
    systemInstruction = await buildChatSystemInstruction(effectiveLang);
  } catch {
    systemInstruction = `Tu es "Assistant One Village", l'assistant IA de ${cityNow()}. Réponds brièvement et avec bienveillance.`;
  }
  if (jobSample.length > 0) {
    systemInstruction += `\n\nVoici quelques offres d'emploi RÉELLEMENT ouvertes en ce moment — si l'utilisateur cherche du travail, mentionne une offre pertinente :\n${buildJobContextBlock(jobSample)}`;
  }

  // --- PRIMARY: Gemini (multi-turn) ---
  const gemini = getGeminiClient();
  let geminiError = "";
  if (gemini) {
    // Try a chain of models so a single overloaded/unavailable model (503 "high demand") doesn't
    // force a fallback to Coarena. Override with GEMINI_MODELS (comma-separated). Each model gets
    // the same resilience wrapper; the first success wins.
    const geminiModels = (process.env.GEMINI_MODELS || "gemini-3.5-flash,gemini-2.5-flash,gemini-2.0-flash")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const contents = turns.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));
    for (const model of geminiModels) {
      try {
        const response = await generateContentWithResilience(gemini, {
          model,
          contents,
          config: { systemInstruction, temperature: 0.7 },
        }, `chat:${model}`);
        if (response.text) {
          return res.json({ reply: response.text, conversationId: sid });
        }
        geminiError = `${model}: empty response`;
      } catch (err: any) {
        const mode = isQuotaError(err) ? "QUOTA/429" : err?.code === "TIMEOUT" ? "TIMEOUT" : "ERROR";
        // Internal-only reason (logged server-side, never sent to the client) so provider/model
        // names stay anonymous to users.
        geminiError = `${model} ${mode}: ${String(err?.status ?? "")} ${String(err?.message || err).slice(0, 160)}`;
        console.warn(`[chat] Primary model ${model} failed — ${geminiError}.`);
        // Only try the next model for transient/capacity errors; a hard auth error (401/403) won't
        // be fixed by switching models, so stop early and fall back.
        if (err?.status === 401 || err?.status === 403) break;
        continue;
      }
    }
  } else {
    geminiError = "primary key not set";
    console.warn("[chat] Primary AI key not set; using fallback directly.");
  }

  // --- FALLBACK (secondary provider, anonymous to the client) ---
  if (getCoarenaConfig()) {
    try {
      const reply = await generateWithCoarena(turns, systemInstruction, "chat");
      return res.json({ reply, conversationId: sid });
    } catch (err: any) {
      console.error(`[chat] Fallback provider failed — ${err?.message || err}`);
      return res.status(502).json({ error: "Le service est momentanément indisponible.", conversationId: sid });
    }
  }

  // --- Both providers unavailable: generic offline message (client keeps its UI usable) ---
  const offline = effectiveLang === "en"
    ? "I'm temporarily offline right now. Please try again in a moment."
    : "Je suis temporairement hors ligne. Réessayez dans un instant.";
  return res.status(503).json({ error: offline, conversationId: sid });
});

// --- Streaming chat (SSE) for real-time, low-latency responses ---------------------------
// Same contract as /api/chat but streams tokens as Server-Sent Events so the UI can render the
// answer progressively instead of waiting for the full reply. Event types:
//   data: {"delta":"..."}                 -> append this text
//   data: {"done":true,"provider":..}     -> stream complete
//   data: {"error":"..."}                 -> unrecoverable error
// Gemini streams natively; if Gemini is unavailable we fall back to Coarena (streamed if
// possible, otherwise sent as a single delta). A non-streaming client can still call /api/chat.

app.post("/api/chat/stream", validateBody(schemas.chat), async (req, res) => {
  if (aiLimited(req, "chat", 20)) return res.status(429).json({ error: "Vous envoyez beaucoup de messages. Patientez une minute." });
  const { sessionId, messages, lang } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: "messages is required and must be a non-empty array." });
  }
  const turns: ChatTurn[] = cleanTurns(messages);
  if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
    return res.status(400).json({ error: "The last message must be from the user." });
  }

  const sid = (sessionId || "").toString().slice(0, 64) || `sess_${Date.now()}`;
  const effectiveLang: "fr" | "en" = lang === "en" ? "en" : "fr";

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  (res as any).flushHeaders?.();

  // Stop generating (and spending quota) as soon as the reader leaves or presses Stop.
  let closed = false;
  res.on("close", () => { closed = true; });
  const send = (obj: any) => { if (!closed) res.write(`data: ${JSON.stringify(obj)}\n\n`); };

  // Build the system instruction (same grounding as /api/chat).
  let systemInstruction: string;
  try {
    systemInstruction = await buildChatSystemInstruction(effectiveLang);
  } catch {
    systemInstruction = `Tu es "Assistant One Village", l'assistant IA de ${cityNow()}. Réponds brièvement.`;
  }
  const lastUser = turns[turns.length - 1].content;
  if (isJobRelatedQuery(lastUser)) {
    const jobSample = await fetchOpenJobSample(5);
    if (jobSample.length > 0) systemInstruction += `\n\nOffres d'emploi ouvertes :\n${buildJobContextBlock(jobSample)}`;
  }

  const contents = turns.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));

  // --- Try Gemini streaming across the model chain ---
  const gemini = getGeminiClient();
  if (gemini) {
    const geminiModels = (process.env.GEMINI_MODELS || "gemini-3.5-flash,gemini-2.5-flash,gemini-2.0-flash")
      .split(",").map((s) => s.trim()).filter(Boolean);
    for (const model of geminiModels) {
      let emitted = false;
      try {
        const streamResp = await gemini.models.generateContentStream({
          model,
          contents,
          config: { systemInstruction, temperature: 0.7 },
        });
        for await (const chunk of streamResp) {
          if (closed) return res.end();
          const t = (chunk as any)?.text;
          if (t) { send({ delta: t }); emitted = true; }
        }
        if (emitted) {
          send({ done: true, conversationId: sid });
          return res.end();
        }
      } catch (err: any) {
        if (emitted) {
          // Already streamed part of this model's answer — finish gracefully rather than
          // restarting mid-message (which would duplicate text).
          send({ done: true, conversationId: sid });
          return res.end();
        }
        console.warn(`[chat/stream] Primary model ${model} failed before first token — ${err?.status ?? ""} ${String(err?.message || err).slice(0, 140)}`);
        if (err?.status === 401 || err?.status === 403) break;
        continue;
      }
    }
  }

  // --- Fallback (secondary provider, streamed if possible, anonymous to the client) ---
  if (getCoarenaConfig()) {
    try {
      const reply = await generateWithCoarena(turns, systemInstruction, "chat/stream");
      send({ delta: reply });
      send({ done: true, conversationId: sid });
      return res.end();
    } catch (err: any) {
      console.error(`[chat/stream] Fallback provider failed — ${err?.message || err}`);
    }
  }

  const offline = effectiveLang === "en" ? "I'm temporarily offline. Try again shortly." : "Je suis temporairement hors ligne. Réessayez sous peu.";
  send({ error: offline });
  res.end();
});

// --- Vision: image recognition via Gemini (multimodal) ------------------------------------
// Accepts a base64 image + prompt and asks Gemini to describe/analyze it in the context of
// One Village (e.g. "identify this object", "what service does this relate to", "read this
// handwritten note"). Used by the AI Guide's new image-attach button. Falls back to a helpful
// text response if Gemini isn't configured.
app.post("/api/ai-vision", validateBody(schemas.aiVision), async (req, res) => {
  if (aiLimited(req, "vision", 8)) return res.status(429).json({ error: "Trop d'images analysées. Patientez une minute." });
  const { imageBase64, mimeType, prompt, lang } = req.body || {};
  if (!imageBase64 || typeof imageBase64 !== "string") {
    return res.status(400).json({ error: "imageBase64 is required." });
  }
  if (!/^image\/(jpeg|png|webp|gif|heic|heif)$/.test(String(mimeType || "image/jpeg"))) {
    return res.status(400).json({ error: "Unsupported image type." });
  }
  // The label is client-supplied: check the bytes really are an image before paying for a model call.
  if (!imageMagicMatches(String(imageBase64).replace(/^data:[^,]*,/, ""))) {
    return res.status(400).json({ error: "Unsupported image type." });
  }
  const ai = getGeminiClient();
  const effectiveLang: "fr" | "en" = lang === "en" ? "en" : "fr";
  const instruction = (prompt && String(prompt).trim())
    ? String(prompt).slice(0, 1000)
    : (effectiveLang === "en"
        ? "Describe this image and, if relevant, suggest which One Village service (plumbing, electrical, tailoring, agriculture, transport, childcare, etc.) it relates to. Be concise."
        : "Décris cette image et, si pertinent, indique à quel service One Village (plomberie, électricité, couture, agriculture, transport, garde d'enfants, etc.) elle se rapporte. Sois concis.");

  // Either provider can read images: only give up when neither is configured.
  if (!ai && !getCoarenaConfig()) {
    return res.status(503).json({ error: effectiveLang === "en" ? "Vision is not configured." : "La reconnaissance d'image n'est pas configurée." });
  }

  const models = ai
    ? (process.env.GEMINI_MODELS || "gemini-3.5-flash,gemini-2.5-flash,gemini-2.0-flash").split(",").map((s) => s.trim()).filter(Boolean)
    : [];

  const contents = [{
    role: "user",
    parts: [
      { inlineData: { mimeType: mimeType || "image/jpeg", data: imageBase64.replace(/^data:[^;]+;base64,/, "") } },
      { text: instruction },
    ],
  }];
  const systemInstruction = effectiveLang === "en"
    ? `You are "One Village Assistant" in ${cityNow()}, Cameroon. Analyze the image helpfully and briefly.`
    : `Tu es "Assistant One Village" à ${cityNow()}. Analyse l'image de façon utile et brève.`;

  for (const model of models) {
    try {
      const response = await generateContentWithResilience(ai!, {
        model,
        contents,
        config: { systemInstruction, temperature: 0.5 },
      }, `vision:${model}`);
      if (response.text) {
        return res.json({ text: response.text });
      }
    } catch (err: any) {
      const mode = isQuotaError(err) ? "QUOTA/429" : err?.code === "TIMEOUT" ? "TIMEOUT" : "ERROR";
      console.warn(`[ai-vision] Primary model ${model} failed — ${mode}: ${String(err?.message || err).slice(0, 140)}`);
      if (err?.status === 401 || err?.status === 403) break;
      continue;
    }
  }

  // Fallback: Coarena vision-capable model (OpenAI-style image_url content).
  const coarena = getCoarenaConfig();
  if (coarena) {
    try {
      const dataUrl = `data:${mimeType || "image/jpeg"};base64,${imageBase64.replace(/^data:[^;]+;base64,/, "")}`;
      const resp = await fetch(`${coarena.url}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${coarena.key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: coarena.model,
          messages: [
            { role: "system", content: systemInstruction },
            { role: "user", content: [
              { type: "text", text: instruction },
              { type: "image_url", image_url: { url: dataUrl } },
            ] },
          ],
          temperature: 0.5,
        }),
      });
      if (resp.ok) {
        const data: any = await resp.json();
        const text = data?.choices?.[0]?.message?.content;
        if (text) return res.json({ text });
      }
    } catch (err: any) {
      console.error(`[ai-vision] Fallback failed — ${err?.message || err}`);
    }
  }

  return res.status(502).json({ error: effectiveLang === "en" ? "Image analysis failed." : "L'analyse de l'image a échoué." });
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
