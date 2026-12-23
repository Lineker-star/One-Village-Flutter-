// Provider profile features: work photos, the profile map, reviews after a real exchange, and the
// "active this week" / "replies fast" badges. See migrations 20261222100000-20261222130000 and
// server/providerFeatures.ts.
import { useEffect, useState } from "react";
import { aiHeaders, getSupabaseClient, notifyPushEvent } from "./supabase.ts";
import { checkUpload } from "./uploadCheck.ts";
import { compressImage } from "./image.ts";

const PORTFOLIO_BUCKET = "provider-portfolio";
export const MAX_PORTFOLIO_PHOTOS = 12;

// --- Map ------------------------------------------------------------------------------------------
export type ProviderLocation = {
  lat: number;
  lng: number;
  /** false: the centre of the ~1 km square only. */
  exact: boolean;
  address: string | null;
  /** The viewer is the provider. */
  own: boolean;
  radiusM?: number;
};

export async function getProviderLocation(providerId: string): Promise<ProviderLocation | null> {
  try {
    const r = await fetch(`/api/providers/${encodeURIComponent(providerId)}/location`, { headers: await aiHeaders() });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

export async function getMyShowExactLocation(providerId: string): Promise<boolean> {
  const db = getSupabaseClient();
  if (!db) return false;
  const { data } = await db.from("service_providers").select("show_exact_location").eq("user_id", providerId).maybeSingle();
  return !!data?.show_exact_location;
}

export async function setMyShowExactLocation(providerId: string, value: boolean): Promise<void> {
  const db = getSupabaseClient();
  if (!db) throw new Error("Supabase n'est pas configuré.");
  const { error } = await db.from("service_providers").update({ show_exact_location: value }).eq("user_id", providerId);
  if (error) throw error;
}

// --- Reviews --------------------------------------------------------------------------------------
export type RatingEligibility = "eligible" | "existing" | "no_exchange" | "self" | "not_approved" | "signin" | "error";

export async function getRatingEligibility(providerId: string): Promise<RatingEligibility> {
  try {
    const r = await fetch(`/api/providers/${encodeURIComponent(providerId)}/rating-eligibility`, { headers: await aiHeaders() });
    if (r.status === 401) return "signin";
    if (!r.ok) return "error";
    return ((await r.json()).status as RatingEligibility) || "error";
  } catch {
    return "error";
  }
}

export type MyReview = { id: string; stars: number; comment: string };

export async function getMyReview(providerId: string, clientId: string): Promise<MyReview | null> {
  const db = getSupabaseClient();
  if (!db) return null;
  const { data } = await db.from("ratings").select("id, stars, comment")
    .eq("provider_id", providerId).eq("client_id", clientId).maybeSingle();
  return data ? { id: data.id, stars: data.stars, comment: data.comment || "" } : null;
}

/** Creates the member's review, or updates it when they already have one. */
export async function saveReview(input: { providerId: string; clientId: string; stars: number; comment: string; existingId?: string }) {
  const db = getSupabaseClient();
  if (!db) throw new Error("Supabase n'est pas configuré.");
  const comment = input.comment.trim().slice(0, 2000) || null;
  const stars = Math.min(5, Math.max(1, Math.round(input.stars)));
  // A new review notifies the provider (server re-checks the author); an edit does not.
  const { data, error } = input.existingId
    ? await db.from("ratings").update({ stars, comment }).eq("id", input.existingId).select("id").maybeSingle()
    : await db.from("ratings").insert({ provider_id: input.providerId, client_id: input.clientId, stars, comment }).select("id").single();
  if (error) {
    if (error.code === "23505") throw new Error("Vous avez déjà donné votre avis sur ce prestataire : modifiez-le.");
    if (error.code === "42501") throw new Error("Vous pourrez noter ce prestataire après un échange avec lui (une conversation où il vous a répondu, ou une prestation terminée).");
    throw new Error(error.message || "Impossible d'enregistrer votre avis.");
  }
  if (!input.existingId) void notifyPushEvent("review", data?.id);
}

// --- Activity badges ------------------------------------------------------------------------------
export type ActivityBadges = { active: Set<string>; fast: Set<string> };
let badgeCache: { at: number; value: ActivityBadges } | null = null;
let badgeLoad: Promise<ActivityBadges> | null = null;

export async function getActivityBadges(): Promise<ActivityBadges> {
  if (badgeCache && Date.now() - badgeCache.at < 300_000) return badgeCache.value;
  if (badgeLoad) return badgeLoad;
  badgeLoad = (async () => {
    try {
      const r = await fetch("/api/providers/activity");
      const j = r.ok ? await r.json() : { active: [], fast: [] };
      const value = { active: new Set<string>(j.active || []), fast: new Set<string>(j.fast || []) };
      badgeCache = { at: Date.now(), value };
      return value;
    } catch {
      return badgeCache?.value || { active: new Set<string>(), fast: new Set<string>() };
    } finally {
      badgeLoad = null;
    }
  })();
  return badgeLoad;
}

/** Badge sets, loaded once and shared by every card on the page. */
export function useActivityBadges(): ActivityBadges {
  const [value, setValue] = useState<ActivityBadges>(() => badgeCache?.value || { active: new Set(), fast: new Set() });
  useEffect(() => {
    let alive = true;
    getActivityBadges().then((v) => alive && setValue(v));
    return () => { alive = false; };
  }, []);
  return value;
}

// --- Work photos ----------------------------------------------------------------------------------
export type PortfolioItem = { id: string; providerId: string; path: string; url: string; caption: string; createdAt: string };

function publicUrl(path: string): string {
  const db = getSupabaseClient();
  return db ? db.storage.from(PORTFOLIO_BUCKET).getPublicUrl(path).data.publicUrl : "";
}

export async function listPortfolio(providerId: string): Promise<PortfolioItem[]> {
  const db = getSupabaseClient();
  if (!db) return [];
  const { data, error } = await db.from("provider_portfolio_items")
    .select("id, provider_id, storage_path, caption, created_at")
    .eq("provider_id", providerId).order("created_at", { ascending: false }).limit(MAX_PORTFOLIO_PHOTOS);
  if (error) {
    console.error("Failed to load work photos:", error.message);
    return [];
  }
  return (data || []).map((r: any) => ({
    id: r.id, providerId: r.provider_id, path: r.storage_path, url: publicUrl(r.storage_path), caption: r.caption || "", createdAt: r.created_at,
  }));
}

/** Checks, shrinks (max 1600 px JPEG) and uploads one photo, then lists it on the profile. */
export async function addPortfolioPhoto(providerId: string, file: File, caption: string): Promise<PortfolioItem> {
  const db = getSupabaseClient();
  if (!db) throw new Error("Supabase n'est pas configuré.");
  const { type } = await checkUpload(file, "image");
  if (!["image/jpeg", "image/png", "image/webp"].includes(type)) {
    throw new Error("Formats acceptés : JPEG, PNG ou WebP.");
  }
  const { blob } = await compressImage(file, 1600, 0.82);
  const path = `${providerId}/${crypto.randomUUID()}.jpg`;
  const up = await db.storage.from(PORTFOLIO_BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false, cacheControl: "31536000" });
  if (up.error) throw new Error(up.error.message || "Envoi de la photo impossible.");
  const { data, error } = await db.from("provider_portfolio_items")
    .insert({ provider_id: providerId, storage_path: path, caption: caption.trim().slice(0, 140) || null })
    .select("id, created_at").single();
  if (error) {
    await db.storage.from(PORTFOLIO_BUCKET).remove([path]);
    throw new Error(error.message || "Enregistrement de la photo impossible.");
  }
  return { id: data.id, providerId, path, url: publicUrl(path), caption: caption.trim().slice(0, 140), createdAt: data.created_at };
}

export async function updatePortfolioCaption(id: string, caption: string): Promise<void> {
  const db = getSupabaseClient();
  if (!db) throw new Error("Supabase n'est pas configuré.");
  const { error } = await db.from("provider_portfolio_items").update({ caption: caption.trim().slice(0, 140) || null }).eq("id", id);
  if (error) throw error;
}

/** Removes the listing first (so the profile never shows a broken image), then the file. */
export async function deletePortfolioPhoto(item: PortfolioItem): Promise<void> {
  const db = getSupabaseClient();
  if (!db) throw new Error("Supabase n'est pas configuré.");
  const { error } = await db.from("provider_portfolio_items").delete().eq("id", item.id);
  if (error) throw error;
  const rm = await db.storage.from(PORTFOLIO_BUCKET).remove([item.path]);
  if (rm.error) console.warn("Work photo file left in storage:", rm.error.message);
}
