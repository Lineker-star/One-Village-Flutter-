// Anonymous site analytics: visits, page views, app downloads and installs, plus the admin summary.
//
// Privacy: no cookies, no IP address and no user id is stored. Each event only adds 1 to daily
// counters (public.analytics_daily). A unique visitor is a keyed hash of (day, IP, browser) and a
// unique member a keyed hash of (day, user id). The key changes every day and the hashes are
// deleted after 2 days, so nobody can be followed across days. Browsers that send Do Not Track or
// Global Privacy Control are still counted in the totals, but never hashed.
import { createHash, createHmac } from "node:crypto";
import express from "express";
import type { SupabaseClient } from "@supabase/supabase-js";

type GetDb = () => SupabaseClient;

export const VIEWS = [
  "browse", "ai", "ads", "jobs", "professionals", "dashboard", "messages",
  "provider", "company", "pro", "job", "claim", "download", "other",
] as const;
export const PLATFORMS = ["web", "pwa", "android_app"] as const;

const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|discord|skype|embedly|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|curl|wget|python|httpclient|okhttp|go-http|axios|node-fetch|java\/|libwww|scrapy|vercel/i;

/** True for crawlers, link previews (WhatsApp, Facebook…), monitors and scripts. */
export function isBot(ua: string | undefined): boolean {
  return !ua || ua.length < 20 || BOT_RE.test(ua);
}

export function deviceOf(ua: string): "mobile" | "tablet" | "desktop" {
  if (/ipad|tablet|kindle|silk|(android(?!.*mobile))/i.test(ua)) return "tablet";
  if (/mobi|iphone|ipod|android|opera mini|blackberry|iemobile/i.test(ua)) return "mobile";
  return "desktop";
}

export function osOf(ua: string): string {
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/windows/i.test(ua)) return "windows";
  if (/mac os x|macintosh/i.test(ua)) return "macos";
  if (/cros/i.test(ua)) return "chromeos";
  if (/linux/i.test(ua)) return "linux";
  return "other";
}

const SOURCE_RULES: Array<[RegExp, string]> = [
  [/(^|\.)google\./, "google"],
  [/(^|\.)bing\.com$/, "bing"],
  [/(^|\.)(duckduckgo|yahoo|yandex|ecosia|qwant)\./, "search (other)"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, "facebook"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "whatsapp"],
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)(t\.co|twitter\.com|x\.com)$/, "x / twitter"],
  [/(^|\.)tiktok\.com$/, "tiktok"],
  [/(^|\.)linkedin\.com$|^lnkd\.in$/, "linkedin"],
  [/(^|\.)youtube\.com$|^youtu\.be$/, "youtube"],
  [/(^|\.)(t\.me|telegram\.org)$/, "telegram"],
  [/(^|\.)github\.com$/, "github"],
];

/** Where a visit came from: a campaign tag (?utm_source / ?ref) first, else the referring site. */
export function sourceOf(referrer: string | undefined, tag: string | undefined, ownHost = "onevillage.site"): string {
  const t = (tag || "").toLowerCase().replace(/[^a-z0-9 ._-]/g, "").trim().slice(0, 30);
  if (t) return t;
  if (!referrer) return "direct";
  if (/^android-app:\/\//i.test(referrer)) return "android app";
  let host = "";
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return "direct";
  }
  if (!host || host === ownHost || host.endsWith(`.${ownHost}`) || host === "localhost") return "direct";
  for (const [re, name] of SOURCE_RULES) if (re.test(host)) return name;
  return host.replace(/^www\./, "").slice(0, 60);
}

/** The calendar day in Cameroon (UTC+1, no daylight saving). */
export function cameroonDay(at = Date.now()): string {
  return new Date(at + 3600_000).toISOString().slice(0, 10);
}

/** Keyed hash for counting uniques; the key depends on the day, so hashes can't be linked across days. */
export function dailyHash(secret: string, day: string, ...parts: string[]): string {
  const dayKey = createHmac("sha256", secret).update(`ov-analytics:${day}`).digest();
  return createHmac("sha256", dayKey).update(parts.join("\u0000")).digest("hex").slice(0, 32);
}

function analyticsSecret(): string {
  const base = process.env.ANALYTICS_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  // Derived, never the raw service key, so the same value is not reused for two purposes.
  return base ? createHash("sha256").update(`ov-analytics-secret:${base}`).digest("hex") : "";
}

const clean = (v: unknown, max = 40) =>
  typeof v === "string" ? v.normalize("NFC").replace(/[^\p{L}\p{N} ._'’-]/gu, "").trim().slice(0, max) : "";

function geo(req: express.Request) {
  const country = String(req.headers["x-vercel-ip-country"] || "").toUpperCase();
  let city = "";
  try {
    city = decodeURIComponent(String(req.headers["x-vercel-ip-city"] || ""));
  } catch {
    city = "";
  }
  return { country: /^[A-Z]{2}$/.test(country) ? country : "??", city: clean(city, 40) };
}

const noTrack = (req: express.Request) => req.headers["dnt"] === "1" || req.headers["sec-gpc"] === "1";

type Item = { m: string; d?: string };
type Unique = { k: "visitors" | "members"; h: string };

export type TrackBody = {
  // "seen": a signed-in member is using the app today (sent once a day, after sign-in is known).
  e: "visit" | "view" | "pwa_install" | "install_prompt" | "seen";
  v?: string; // view name
  p?: string; // platform
  r?: string; // document.referrer
  s?: string; // utm_source / ref tag
  l?: string; // language
  c?: string; // city chosen in the app
  n?: boolean; // first visit on this device
  o?: string; // install prompt outcome
};

/** Counters one event adds. Exported for tests. */
export function itemsFor(body: TrackBody, ua: string, g: { country: string; city: string }): Item[] {
  const platform = (PLATFORMS as readonly string[]).includes(body.p || "") ? body.p! : "web";
  switch (body.e) {
    case "visit": {
      const items: Item[] = [
        { m: "sessions" },
        { m: "src", d: sourceOf(body.r, body.s) },
        { m: "device", d: deviceOf(ua) },
        { m: "os", d: osOf(ua) },
        { m: "platform", d: platform },
        { m: "country", d: g.country },
        { m: "lang", d: body.l === "en" ? "en" : "fr" },
        { m: "visitor_type", d: body.n ? "new" : "returning" },
      ];
      if (g.city) items.push({ m: "geo_city", d: g.city });
      const appCity = clean(body.c, 40);
      if (appCity) items.push({ m: "app_city", d: appCity });
      return items;
    }
    case "view":
      return [{ m: "views" }, { m: "view", d: (VIEWS as readonly string[]).includes(body.v || "") ? body.v! : "other" }];
    case "pwa_install":
      return [{ m: "pwa_installs" }, { m: "pwa_install_os", d: osOf(ua) }];
    case "install_prompt":
      return [{ m: "install_prompt", d: ["accepted", "dismissed"].includes(body.o || "") ? body.o! : "shown" }];
    default:
      return [];
  }
}

/** onMemberVisit: called for a visit or daily "seen" event of a signed-in member (not for Do Not Track). */
export function createAnalytics(getDb: GetDb, onMemberVisit?: (uid: string) => Promise<void>) {
  async function record(items: Item[], uniques: Unique[] = []) {
    if (!items.length && !uniques.length) return;
    const { error } = await getDb().rpc("analytics_record", { p_day: cameroonDay(), p_items: items, p_uniques: uniques });
    if (error) console.warn("analytics_record:", error.message);
  }

  async function memberId(req: express.Request): Promise<string | null> {
    const auth = String(req.headers.authorization || "");
    if (!auth.startsWith("Bearer ")) return null;
    try {
      const { data } = await getDb().auth.getUser(auth.slice(7));
      return data?.user?.id || null;
    } catch {
      return null;
    }
  }

  // Vercel may pause a function once it has answered, so the counter is written first, with a short
  // time limit: a slow database never holds up the page for long.
  const settle = (p: Promise<unknown>) =>
    Promise.race([p.catch((e) => console.warn("analytics:", e?.message || e)), new Promise((ok) => setTimeout(ok, 1500))]);

  /** POST /api/ov-event — one event from the app. Always answers 204 so it never disturbs the page. */
  async function track(req: express.Request, res: express.Response) {
    const ua = String(req.headers["user-agent"] || "");
    if (isBot(ua) || req.headers["sec-purpose"] === "prefetch") return res.status(204).end();
    const body = req.body as TrackBody;
    const items = itemsFor(body, ua, geo(req));
    const uniques: Unique[] = [];
    const secret = analyticsSecret();
    const work: Promise<unknown>[] = [];
    if ((body.e === "visit" || body.e === "seen") && !noTrack(req)) {
      const day = cameroonDay();
      // A visit is sent at app start, usually before the session is restored, so it rarely
      // carries the member; "seen" is sent once the member is known. The daily hash keeps a
      // member counted once whichever arrives.
      const uid = await memberId(req);
      if (secret) {
        if (body.e === "visit") uniques.push({ k: "visitors", h: dailyHash(secret, day, "v", req.ip || "", ua) });
        if (uid) uniques.push({ k: "members", h: dailyHash(secret, day, "m", uid) });
      }
      if (uid && onMemberVisit) work.push(onMemberVisit(uid));
    }
    work.push(record(items, uniques));
    await settle(Promise.all(work));
    res.status(204).end();
  }

  /** GET /download/android: counts the download, then sends the browser to the APK. */
  function download(apkUrl: string) {
    return async (req: express.Request, res: express.Response) => {
      const ua = String(req.headers["user-agent"] || "");
      if (req.method === "GET" && !isBot(ua)) {
        // "site": the download button on onevillage.site; "link": a shared link opened directly.
        const ref = String(req.headers.referer || "");
        const src = ref ? sourceOf(ref, undefined) : "link";
        await settle(record([
          { m: "apk_downloads" },
          { m: "apk_src", d: src === "direct" ? "site" : src },
          { m: "apk_country", d: geo(req).country },
        ]));
      }
      res.setHeader("Cache-Control", "no-store");
      res.redirect(302, apkUrl);
    };
  }

  return { track, download, record };
}

// --- Admin summary ------------------------------------------------------------------------------

const SERIES = [
  "visitors", "members", "sessions", "views", "new_visitors", "apk_downloads", "pwa_installs",
  "signups", "provider_signups", "messages", "chats", "bookings", "reviews", "requests", "jobs",
  "applications", "push_subscriptions", "ai_answers", "provider_views", "provider_contacts",
] as const;
const BREAKDOWNS = ["src", "country", "geo_city", "app_city", "device", "os", "platform", "lang", "view", "visitor_type", "apk_src", "apk_country", "install_prompt", "provider_contacts"] as const;

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

type Row = { day: string; metric: string; dim?: string; n: number | string };

/** Turns raw daily rows into the series, totals and top lists the console shows. Exported for tests. */
export function summarise(rows: Row[], activity: Row[], from: string, to: string, prevFrom: string) {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const byDay = new Map(days.map((d) => [d, Object.fromEntries(SERIES.map((s) => [s, 0])) as Record<string, number>]));
  const totals = Object.fromEntries(SERIES.map((s) => [s, 0])) as Record<string, number>;
  const previous = Object.fromEntries(SERIES.map((s) => [s, 0])) as Record<string, number>;
  const breakdowns: Record<string, Map<string, number>> = Object.fromEntries(BREAKDOWNS.map((b) => [b, new Map()]));
  const providerViews = new Map<string, number>();

  const add = (day: string, metric: string, n: number) => {
    if (!(SERIES as readonly string[]).includes(metric)) return;
    if (day >= from && day <= to) {
      byDay.get(day)![metric] += n;
      totals[metric] += n;
    } else if (day >= prevFrom && day < from) previous[metric] += n;
  };
  for (const r of rows) {
    const n = Number(r.n) || 0;
    const day = String(r.day).slice(0, 10);
    if (!r.dim) add(day, r.metric, n);
    if (r.metric === "visitor_type" && r.dim === "new") add(day, "new_visitors", n);
    if (r.metric === "provider_contacts" && r.dim) add(day, "provider_contacts", n);
    if (r.metric === "provider_view" && r.dim && day >= from && day <= to) providerViews.set(r.dim, (providerViews.get(r.dim) || 0) + n);
    if (day >= from && day <= to && r.dim && breakdowns[r.metric]) {
      const m = breakdowns[r.metric];
      m.set(r.dim, (m.get(r.dim) || 0) + n);
    }
  }
  for (const r of activity) add(String(r.day).slice(0, 10), r.metric, Number(r.n) || 0);

  const top = Object.fromEntries(
    Object.entries(breakdowns).map(([k, m]) => [k, [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([key, n]) => ({ key, n }))]),
  );
  const topProviders = [...providerViews.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, n]) => ({ id, n }));
  return { topProviders, days: days.map((d) => ({ day: d, ...byDay.get(d)! }) as { day: string } & Record<string, number>), totals, previous, top };
}

let releaseCache: { at: number; data: any } | null = null;

/** Download counts of the APK files on GitHub Releases (public API, cached 10 minutes). */
async function githubApkDownloads(repo: string) {
  if (releaseCache && Date.now() - releaseCache.at < 600_000) return releaseCache.data;
  let data: any = null;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=50`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "one-village-admin" },
      signal: AbortSignal.timeout(5000),
    });
    if (r.ok) {
      const releases = (await r.json()) as any[];
      const assets = releases.flatMap((rel) =>
        (rel.assets || []).filter((a: any) => /\.apk$/i.test(a.name)).map((a: any) => ({
          release: String(rel.tag_name || rel.name || ""), name: String(a.name), downloads: Number(a.download_count) || 0, updatedAt: a.updated_at,
        })));
      data = { total: assets.reduce((n, a) => n + a.downloads, 0), assets: assets.slice(0, 10) };
    }
  } catch {
    data = null;
  }
  releaseCache = { at: Date.now(), data };
  return data;
}

/** /api/admin/analytics (behind requireAdmin). */
export function createAnalyticsAdminRouter(getDb: GetDb, repo: string) {
  const r = express.Router();
  r.get("/", async (req, res) => {
    try {
      const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
      const to = cameroonDay();
      const from = addDays(to, -(days - 1));
      const prevFrom = addDays(from, -days);
      const db = getDb();
      const [counters, activity, github] = await Promise.all([
        db.from("analytics_daily").select("day, metric, dim, n").gte("day", prevFrom).lte("day", to).limit(50000),
        db.rpc("analytics_activity", { p_from: prevFrom, p_to: to }),
        githubApkDownloads(repo),
      ]);
      if (counters.error) throw counters.error;
      if (activity.error) throw activity.error;
      const s = summarise(counters.data as Row[], activity.data as Row[], from, to, prevFrom);
      // Names for the most viewed provider pages (public listing data only).
      const ids = s.topProviders.map((p) => p.id);
      const names = new Map<string, string>();
      if (ids.length) {
        const { data } = await db.from("public_provider_cards").select("provider_id, provider_name, business_name").in("provider_id", ids);
        for (const r of data || []) names.set(String(r.provider_id), String(r.business_name || r.provider_name || ""));
      }
      const topProviders = s.topProviders.map((p) => ({ key: names.get(p.id) || "Prestataire retiré", n: p.n }));
      res.json({ range: { from, to, days }, ...s, top: { ...s.top, providers: topProviders }, github, privacy: { uniquesHashed: !!analyticsSecret() } });
    } catch (e: any) {
      console.error("admin analytics:", e?.message || e);
      res.status(500).json({ error: "Statistiques indisponibles." });
    }
  });
  return r;
}
