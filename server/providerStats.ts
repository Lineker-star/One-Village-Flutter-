// Real provider popularity: profile views and contact taps (stored as anonymous daily counters in
// public.analytics_daily), real bookings and conversations. Replaces the old in-memory demo
// numbers, which were invented and lost on every server restart.
//
//   POST /api/providers/:id/view           a profile was opened (bots and repeat views ignored)
//   POST /api/providers/:id/contact        WhatsApp / call / message tapped
//   GET  /api/providers/trending?window=   provider ids ranked for "Tendances" (ranks only, no counts)
//   GET  /api/me/provider-stats            the signed-in provider's own numbers
import express from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, cameroonDay, isBot } from "./analytics.ts";

type GetDb = () => SupabaseClient;
type Window = "today" | "week" | "month";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CONTACT_KINDS = ["whatsapp", "call", "message"] as const;
const WINDOW_DAYS: Record<Window, number> = { today: 1, week: 7, month: 30 };

/** Weights for the trending score: a booking says more than a chat, a chat more than a view. */
export function trendingScore(s: { bookings: number; chats: number; contacts: number; views: number }): number {
  return s.bookings * 10 + s.chats * 5 + s.contacts * 3 + s.views;
}

type Counts = { views: number; contacts: number; bookings: number; chats: number };

/** Ranks providers (only those with some activity) by trendingScore, best first. Exported for tests. */
export function rankProviders(counts: Map<string, Counts>): string[] {
  return [...counts.entries()]
    .map(([id, c]) => ({ id, score: trendingScore(c) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .map((x) => x.id);
}

/** At most one counted event per visitor (IP + browser) and provider in the given window. */
function createDedupe(windowMs: number, max = 20_000) {
  const seen = new Map<string, number>();
  return (key: string) => {
    const now = Date.now();
    const at = seen.get(key);
    if (at && now - at < windowMs) return false;
    if (seen.size >= max) for (const [k, t] of seen) if (now - t > windowMs) seen.delete(k);
    seen.set(key, now);
    return true;
  };
}

export function createProviderStats(
  getDb: GetDb,
  userIdFromRequest: (req: express.Request) => Promise<string | null>,
  activityFor?: (providerId: string) => Promise<unknown>,
) {
  // Approved provider ids, so counters are never created for made-up ids.
  let approved: { at: number; ids: Set<string> } | null = null;
  async function approvedIds(): Promise<Set<string>> {
    if (approved && Date.now() - approved.at < 300_000) return approved.ids;
    const { data, error } = await getDb().from("public_provider_cards").select("provider_id").limit(20000);
    if (error) throw error;
    approved = { at: Date.now(), ids: new Set((data || []).map((r: any) => String(r.provider_id))) };
    return approved.ids;
  }

  const viewOnce = createDedupe(30 * 60_000);
  const contactOnce = createDedupe(10 * 60_000);

  async function bump(items: Array<{ m: string; d: string }>) {
    const { error } = await getDb().rpc("analytics_record", { p_day: cameroonDay(), p_items: items, p_uniques: [] });
    if (error) console.warn("provider stats:", error.message);
  }

  const settle = (p: Promise<unknown>) =>
    Promise.race([p.catch((e) => console.warn("provider stats:", e?.message || e)), new Promise((ok) => setTimeout(ok, 1500))]);

  async function counted(req: express.Request, id: string, once: (k: string) => boolean, key: string) {
    const ua = String(req.headers["user-agent"] || "");
    if (isBot(ua) || !UUID_RE.test(id)) return false;
    if (!(await approvedIds()).has(id)) return false;
    // A provider looking at their own profile is not a visitor.
    const me = req.headers.authorization ? await userIdFromRequest(req) : null;
    if (me === id) return false;
    return once(`${key}|${id}|${req.ip}|${ua}`);
  }

  async function view(req: express.Request, res: express.Response) {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) return res.status(400).json({ error: "Invalid provider id." });
    await settle((async () => {
      if (await counted(req, id, viewOnce, "v")) await bump([{ m: "provider_view", d: id }, { m: "provider_views" , d: "" }]);
    })());
    res.status(204).end();
  }

  async function contact(req: express.Request, res: express.Response) {
    const id = String(req.params.id);
    const kind = String(req.body?.kind || "");
    if (!UUID_RE.test(id) || !(CONTACT_KINDS as readonly string[]).includes(kind)) return res.status(400).json({ error: "Invalid request." });
    await settle((async () => {
      if (await counted(req, id, contactOnce, `c:${kind}`)) {
        await bump([{ m: "provider_contact", d: `${id}:${kind}` }, { m: "provider_contacts", d: kind }]);
      }
    })());
    res.status(204).end();
  }

  /** Views, contacts, bookings and chats per provider since `fromDay` (Cameroon time). */
  async function countsSince(fromDay: string, toDay = cameroonDay()): Promise<Map<string, Counts>> {
    const db = getDb();
    const ids = await approvedIds();
    const fromTs = new Date(`${fromDay}T00:00:00+01:00`).toISOString();
    const [counters, bookings, chats] = await Promise.all([
      db.from("analytics_daily").select("metric, dim, n").in("metric", ["provider_view", "provider_contact"]).gte("day", fromDay).lte("day", toDay).limit(50000),
      db.from("bookings").select("provider_id").gte("created_at", fromTs).limit(20000),
      db.from("chats").select("participant_one_id, participant_two_id").gte("created_at", fromTs).limit(20000),
    ]);
    for (const r of [counters, bookings, chats]) if (r.error) throw r.error;
    const out = new Map<string, Counts>();
    const get = (id: string) => {
      let c = out.get(id);
      if (!c) out.set(id, (c = { views: 0, contacts: 0, bookings: 0, chats: 0 }));
      return c;
    };
    for (const r of counters.data || []) {
      const id = String(r.dim).slice(0, 36);
      if (!ids.has(id)) continue;
      if (r.metric === "provider_view") get(id).views += Number(r.n) || 0;
      else get(id).contacts += Number(r.n) || 0;
    }
    for (const b of bookings.data || []) if (ids.has(b.provider_id)) get(b.provider_id).bookings += 1;
    for (const c of chats.data || []) {
      for (const id of [c.participant_one_id, c.participant_two_id]) if (ids.has(id)) get(id).chats += 1;
    }
    return out;
  }

  const trendingCache = new Map<Window, { at: number; ids: string[] }>();
  async function trendingIds(window: Window): Promise<string[]> {
    const hit = trendingCache.get(window);
    if (hit && Date.now() - hit.at < 300_000) return hit.ids;
    const ids = rankProviders(await countsSince(addDays(cameroonDay(), -(WINDOW_DAYS[window] - 1)))).slice(0, 200);
    trendingCache.set(window, { at: Date.now(), ids });
    return ids;
  }

  async function trending(req: express.Request, res: express.Response) {
    const window = (["today", "week", "month"].includes(String(req.query.window)) ? req.query.window : "week") as Window;
    try {
      res.setHeader("Cache-Control", "public, max-age=120");
      res.json({ window, ids: await trendingIds(window) });
    } catch (e: any) {
      console.error("trending:", e?.message || e);
      res.json({ window, ids: [] });
    }
  }

  /** The signed-in provider's own numbers for the last 30 days (with the 30 days before, to compare). */
  async function mine(req: express.Request, res: express.Response) {
    const uid = await userIdFromRequest(req);
    if (!uid) return res.status(401).json({ error: "Sign in required." });
    try {
      const db = getDb();
      const today = cameroonDay();
      const from = addDays(today, -29);
      const prevFrom = addDays(from, -30);
      const [rows, cur, prev, week, activity] = await Promise.all([
        db.from("analytics_daily").select("day, metric, dim, n").in("metric", ["provider_view", "provider_contact"])
          .gte("day", prevFrom).lte("day", today).like("dim", `${uid}%`).limit(5000),
        countsSince(from),
        countsSince(prevFrom, addDays(from, -1)),
        trendingIds("week"),
        activityFor ? activityFor(uid) : Promise.resolve(null),
      ]);
      if (rows.error) throw rows.error;
      const days: Array<{ day: string; views: number; contacts: number }> = [];
      for (let d = from; d <= today; d = addDays(d, 1)) days.push({ day: d, views: 0, contacts: 0 });
      const byDay = new Map(days.map((d) => [d.day, d]));
      const contactsByKind: Record<string, number> = { whatsapp: 0, call: 0, message: 0 };
      for (const r of rows.data || []) {
        const day = String(r.day).slice(0, 10);
        const n = Number(r.n) || 0;
        const slot = byDay.get(day);
        if (r.metric === "provider_view" && r.dim === uid) {
          if (slot) slot.views += n;
        } else if (r.metric === "provider_contact" && String(r.dim).startsWith(`${uid}:`)) {
          if (slot) {
            slot.contacts += n;
            const kind = String(r.dim).slice(uid.length + 1);
            if (kind in contactsByKind) contactsByKind[kind] += n;
          }
        }
      }
      const empty: Counts = { views: 0, contacts: 0, bookings: 0, chats: 0 };
      const rank = week.indexOf(uid);
      res.json({
        days,
        last30: cur.get(uid) || empty,
        previous30: prev.get(uid) || empty,
        last7Views: days.slice(-7).reduce((s, d) => s + d.views, 0),
        contactsByKind,
        weekRank: rank >= 0 ? rank + 1 : null,
        rankedThisWeek: week.length,
        activity,
      });
    } catch (e: any) {
      console.error("provider stats:", e?.message || e);
      res.status(500).json({ error: "Statistics unavailable." });
    }
  }

  return { view, contact, trending, mine };
}
