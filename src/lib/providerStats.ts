// Real provider popularity (server/providerStats.ts): profile views and contact taps are counted
// anonymously; "Tendances" ranks come from real views, contacts, conversations and bookings.
import { aiHeaders } from "./supabase.ts";

export type ContactKind = "whatsapp" | "call" | "message";
export type TrendWindow = "today" | "week" | "month";

/** A provider profile was opened. Sent signed in when possible, so a provider viewing their own page isn't counted. */
export async function trackProviderView(providerId: string) {
  try {
    await fetch(`/api/providers/${encodeURIComponent(providerId)}/view`, { method: "POST", headers: await aiHeaders(), keepalive: true });
  } catch { /* never disturbs the page */ }
}

/** WhatsApp, call or in-app message tapped on a provider's profile. */
export async function trackProviderContact(providerId: string, kind: ContactKind) {
  try {
    await fetch(`/api/providers/${encodeURIComponent(providerId)}/contact`, {
      method: "POST", headers: await aiHeaders(), body: JSON.stringify({ kind }), keepalive: true,
    });
  } catch { /* ignore */ }
}

const trendCache = new Map<TrendWindow, { at: number; ids: string[] }>();
/** Provider ids, most popular first, for the chosen period (ranks only). */
export async function getTrendingIds(window: TrendWindow): Promise<string[]> {
  const hit = trendCache.get(window);
  if (hit && Date.now() - hit.at < 120_000) return hit.ids;
  try {
    const r = await fetch(`/api/providers/trending?window=${window}`);
    const ids = r.ok ? ((await r.json()).ids as string[]) || [] : [];
    trendCache.set(window, { at: Date.now(), ids });
    return ids;
  } catch {
    return hit?.ids || [];
  }
}

export type MyProviderStats = {
  days: Array<{ day: string; views: number; contacts: number }>;
  last30: { views: number; contacts: number; bookings: number; chats: number };
  previous30: { views: number; contacts: number; bookings: number; chats: number };
  last7Views: number;
  contactsByKind: Record<ContactKind, number>;
  weekRank: number | null;
  rankedThisWeek: number;
  /** The provider's own badge status (server/providerFeatures.ts badgesFor). */
  activity?: { activeThisWeek: boolean; fastResponder: boolean; replies30d: number; medianReplyMinutes: number | null } | null;
};

export async function getMyProviderStats(): Promise<MyProviderStats | null> {
  try {
    const r = await fetch("/api/me/provider-stats", { headers: await aiHeaders() });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
