import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, cameroonDay, dailyHash, deviceOf, isBot, itemsFor, osOf, sourceOf, summarise } from "../../server/analytics.ts";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

test("bots, link previews and scripts are not counted", () => {
  assert.equal(isBot(ANDROID), false);
  assert.equal(isBot(WIN), false);
  for (const ua of ["WhatsApp/2.23.20.0 A", "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "curl/8.5.0", "", undefined,
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0 Safari/537.36"]) {
    assert.equal(isBot(ua as any), true, String(ua));
  }
});

test("device and system come from the browser string", () => {
  assert.equal(deviceOf(ANDROID), "mobile");
  assert.equal(deviceOf(IPAD), "tablet");
  assert.equal(deviceOf(WIN), "desktop");
  assert.equal(osOf(ANDROID), "android");
  assert.equal(osOf(IPAD), "ios");
  assert.equal(osOf(WIN), "windows");
});

test("traffic sources", () => {
  assert.equal(sourceOf("", ""), "direct");
  assert.equal(sourceOf("https://www.onevillage.site/pro/x", ""), "direct");
  assert.equal(sourceOf("https://www.google.cm/", ""), "google");
  assert.equal(sourceOf("https://l.facebook.com/l.php?u=x", ""), "facebook");
  assert.equal(sourceOf("https://wa.me/", ""), "whatsapp");
  assert.equal(sourceOf("android-app://com.google.android.gm/", ""), "android app");
  assert.equal(sourceOf("https://www.example.org/page", ""), "example.org");
  assert.equal(sourceOf("https://www.google.com/", "Flyer_Bertoua<script>"), "flyer_bertouascript");
  assert.equal(sourceOf("not a url", ""), "direct");
});

test("unique-visitor hashes change every day and reveal nothing", () => {
  const a = dailyHash("k", "2026-12-22", "v", "203.0.113.7", ANDROID);
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(a, dailyHash("k", "2026-12-22", "v", "203.0.113.7", ANDROID));
  assert.notEqual(a, dailyHash("k", "2026-12-23", "v", "203.0.113.7", ANDROID));
  assert.notEqual(a, dailyHash("other-key", "2026-12-22", "v", "203.0.113.7", ANDROID));
  assert.ok(!a.includes("203"));
});

test("an event becomes daily counters with safe dimension values", () => {
  const visit = itemsFor({ e: "visit", p: "pwa", r: "https://wa.me/", l: "en", c: "Bertoua", n: true }, ANDROID, { country: "CM", city: "Yaoundé" });
  assert.deepEqual(visit.map((i) => `${i.m}=${i.d ?? ""}`), [
    "sessions=", "src=whatsapp", "device=mobile", "os=android", "platform=pwa", "country=CM", "lang=en",
    "visitor_type=new", "geo_city=Yaoundé", "app_city=Bertoua",
  ]);
  assert.deepEqual(itemsFor({ e: "view", v: "../../etc" }, WIN, { country: "??", city: "" }), [{ m: "views" }, { m: "view", d: "other" }]);
  assert.equal(itemsFor({ e: "visit", p: "hacker" }, WIN, { country: "??", city: "" }).find((i) => i.m === "platform")?.d, "web");
});

test("days are counted in Cameroon time", () => {
  assert.equal(cameroonDay(Date.parse("2026-12-22T23:30:00Z")), "2026-12-23");
  assert.equal(cameroonDay(Date.parse("2026-12-22T22:59:00Z")), "2026-12-22");
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
});

test("the summary splits current and previous periods and fills empty days", () => {
  const s = summarise(
    [
      { day: "2026-12-20", metric: "sessions", dim: "", n: 4 },
      { day: "2026-12-22", metric: "sessions", dim: "", n: "6" },
      { day: "2026-12-18", metric: "sessions", dim: "", n: 5 },
      { day: "2026-12-22", metric: "src", dim: "google", n: 2 },
      { day: "2026-12-21", metric: "src", dim: "whatsapp", n: 3 },
      { day: "2026-12-22", metric: "visitor_type", dim: "new", n: 2 },
    ],
    [{ day: "2026-12-21", metric: "signups", n: 1 }],
    "2026-12-20", "2026-12-22", "2026-12-17",
  );
  assert.equal(s.days.length, 3);
  assert.equal(s.days[1].sessions, 0);
  assert.equal(s.totals.sessions, 10);
  assert.equal(s.previous.sessions, 5);
  assert.equal(s.totals.signups, 1);
  assert.equal(s.totals.new_visitors, 2);
  assert.deepEqual(s.top.src, [{ key: "whatsapp", n: 3 }, { key: "google", n: 2 }]);
});

test('"seen" marks a signed-in member and counts them once, without a visit or a view', async () => {
  const { createAnalytics } = await import("../../server/analytics.ts");
  process.env.ANALYTICS_SECRET = "unit-test-only";
  const rpcs: any[] = [];
  const seen: string[] = [];
  const db: any = {
    auth: { getUser: async (t: string) => ({ data: { user: t === "good" ? { id: "member-1" } : null } }) },
    rpc: async (name: string, args: any) => { rpcs.push({ name, args }); return { error: null }; },
  };
  const a = createAnalytics(() => db, async (uid) => { seen.push(uid); });
  const call = async (headers: Record<string, string>) => {
    let status = 0;
    const res: any = { status: (s: number) => { status = s; return res; }, end: () => res };
    await a.track({ headers: { "user-agent": "Mozilla/5.0 (Linux; Android 14)", ...headers }, body: { e: "seen" }, ip: "1.2.3.4" } as any, res);
    return status;
  };
  assert.equal(await call({ authorization: "Bearer good" }), 204);
  assert.deepEqual(seen, ["member-1"]);
  assert.equal(rpcs.length, 1);
  assert.deepEqual(rpcs[0].args.p_items, []);
  assert.deepEqual(rpcs[0].args.p_uniques.map((u: any) => u.k), ["members"]);
  // signed out, or Do Not Track: nothing recorded
  await call({});
  await call({ authorization: "Bearer good", dnt: "1" });
  assert.deepEqual(seen, ["member-1"]);
  assert.equal(rpcs.length, 1);
  delete process.env.ANALYTICS_SECRET;
});
