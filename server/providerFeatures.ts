// Provider profile features that need the service role:
//
//   GET /api/providers/:id/location            map position (exact or ~1 km square, see below)
//   GET /api/providers/:id/rating-eligibility  may the signed-in member review this provider?
//   GET /api/providers/activity                ids with the "active this week" / "replies fast" badges
//   (helpers) activityFor(id)                  the provider's own badge numbers, for their dashboard
//   (helper)  markSeen(uid)                    "opened the app today", from the daily visit ping
// Work photo moderation for admins lives in adminRoutes.ts (/api/admin/portfolio, audited).
//
// Exact coordinates and street addresses are not readable through the API (migration
// 20261222110000). This server decides what the map may show.
import express from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, cameroonDay } from "./analytics.ts";

type GetDb = () => SupabaseClient;
type UserId = (req: express.Request) => Promise<string | null>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Centre of the 0.01° grid square (about 1.1 km) a point is in. Fixed, so repeat calls reveal nothing more. */
export function approximate(lat: number, lng: number): { lat: number; lng: number } {
  const snap = (v: number) => Math.round((Math.floor(v * 100) + 0.5) * 1e6 / 100) / 1e6;
  return { lat: snap(lat), lng: snap(lng) };
}

export type LocationRow = {
  user_id: string;
  latitude: number | string | null;
  longitude: number | string | null;
  address_text: string | null;
  show_exact_location: boolean | null;
  verification_status: string;
};

/** What the profile map may show to this viewer (null: nothing). Exported for tests. */
export function locationFor(row: LocationRow | null, viewer: string | null) {
  if (!row || row.latitude == null || row.longitude == null) return null;
  const lat = Number(row.latitude);
  const lng = Number(row.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const own = !!viewer && viewer === row.user_id;
  if (!own && row.verification_status !== "approved") return null;
  if (own || (viewer && row.show_exact_location)) {
    return { lat, lng, exact: true, address: row.address_text || null, own };
  }
  return { ...approximate(lat, lng), exact: false, address: null, own: false, radiusM: 700 };
}

export type ActivityRow = {
  provider_id: string;
  last_active_on: string | null;
  replies_30d: number | null;
  median_reply_minutes: number | string | null;
};

export const FAST_REPLY_MINUTES = 60;
export const FAST_REPLY_MIN_COUNT = 3;

/** Badge flags from the activity summary. `today` is a Cameroon day (YYYY-MM-DD). Exported for tests. */
export function badgesFor(row: ActivityRow | undefined, today: string) {
  const weekStart = addDays(today, -6);
  const replies = Number(row?.replies_30d || 0);
  const median = row?.median_reply_minutes == null ? null : Number(row.median_reply_minutes);
  return {
    activeThisWeek: !!row?.last_active_on && String(row.last_active_on).slice(0, 10) >= weekStart,
    fastResponder: replies >= FAST_REPLY_MIN_COUNT && median != null && median <= FAST_REPLY_MINUTES,
    replies30d: replies,
    medianReplyMinutes: median,
  };
}

export function createProviderFeatures(getDb: GetDb, userIdFromRequest: UserId) {
  // --- Location -----------------------------------------------------------------------------------
  async function location(req: express.Request, res: express.Response) {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) return res.status(400).json({ error: "Invalid provider id." });
    try {
      const [viewer, row] = await Promise.all([
        userIdFromRequest(req),
        getDb().from("service_providers")
          .select("user_id, latitude, longitude, address_text, show_exact_location, verification_status")
          .eq("user_id", id).maybeSingle()
          .then((r) => { if (r.error) throw r.error; return r.data as LocationRow | null; }),
      ]);
      const out = locationFor(row, viewer);
      // Answers depend on who asks: never shared between visitors by a cache.
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Vary", "Authorization");
      if (!out) return res.status(404).json({ error: "No location." });
      res.json(out);
    } catch (e: any) {
      console.error("provider location:", e?.message || e);
      res.status(500).json({ error: "Could not load the location." });
    }
  }

  // --- Review eligibility -------------------------------------------------------------------------
  async function ratingEligibility(req: express.Request, res: express.Response) {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) return res.status(400).json({ error: "Invalid provider id." });
    const uid = await userIdFromRequest(req);
    if (!uid) return res.status(401).json({ error: "Sign in required." });
    const { data, error } = await getDb().rpc("rating_eligibility", { p_client: uid, p_provider: id });
    if (error) {
      console.error("rating eligibility:", error.message);
      return res.status(500).json({ error: "Could not check." });
    }
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ status: String(data) });
  }

  // --- Activity badges ----------------------------------------------------------------------------
  let cache: { at: number; rows: Map<string, ActivityRow> } | null = null;
  async function summary(): Promise<Map<string, ActivityRow>> {
    if (cache && Date.now() - cache.at < 10 * 60_000) return cache.rows;
    const { data, error } = await getDb().rpc("provider_activity_summary");
    if (error) throw error;
    const rows = new Map<string, ActivityRow>(((data || []) as ActivityRow[]).map((r) => [String(r.provider_id), r]));
    cache = { at: Date.now(), rows };
    return rows;
  }

  async function activity(_req: express.Request, res: express.Response) {
    try {
      const rows = await summary();
      const today = cameroonDay();
      const active: string[] = [];
      const fast: string[] = [];
      for (const [id, row] of rows) {
        const b = badgesFor(row, today);
        if (b.activeThisWeek) active.push(id);
        if (b.fastResponder) fast.push(id);
      }
      // Ids only: no dates, no reply times.
      res.setHeader("Cache-Control", "public, max-age=300");
      res.json({ active, fast });
    } catch (e: any) {
      console.error("provider activity:", e?.message || e);
      res.json({ active: [], fast: [] });
    }
  }

  /** The provider's own badge numbers (for their dashboard). */
  async function activityFor(providerId: string) {
    const rows = await summary().catch(() => new Map<string, ActivityRow>());
    return badgesFor(rows.get(providerId), cameroonDay());
  }

  /** Called on the daily visit ping of a signed-in member. */
  async function markSeen(uid: string) {
    const { error } = await getDb().rpc("mark_member_seen", { p_user: uid, p_day: cameroonDay() });
    if (error) console.warn("mark seen:", error.message);
  }

  return { location, ratingEligibility, activity, activityFor, markSeen };
}
