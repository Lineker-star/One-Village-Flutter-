// Anonymous usage counts for the admin console (server/analytics.ts). No cookie and no identifier
// is sent or stored: one "visit" per browser session, the screen names opened, and app installs.
// The server turns each event into daily counters only. Never sent from the admin console.
import { aiHeaders } from "./supabase.ts";
import { isCapacitorApp, isInstalledApp, isMedianApp } from "./platform.ts";

type Event = { e: "visit" | "view" | "pwa_install" | "install_prompt"; v?: string; o?: string };

let enabled = true;
/** Called by the admin console so its own use never counts as a visit. */
export function disableAnalytics() {
  enabled = false;
}

function platform(): "web" | "pwa" | "android_app" {
  if (isCapacitorApp() || isMedianApp()) return "android_app";
  return isInstalledApp() ? "pwa" : "web";
}

async function send(ev: Event & Record<string, unknown>, withAuth = false) {
  if (!enabled || typeof window === "undefined" || navigator.webdriver) return;
  try {
    const headers = withAuth ? await aiHeaders() : { "Content-Type": "application/json" };
    await fetch("/api/ov-event", { method: "POST", headers, body: JSON.stringify(ev), keepalive: true, credentials: "omit" });
  } catch {
    /* counting must never disturb the app */
  }
}

const once = (key: string) => {
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, "1");
  } catch {
    /* private mode: count anyway */
  }
  return true;
};

/** One visit per browser session (tab), with where it came from. */
export function trackVisit(lang: string, city: string) {
  if (!once("ov_visit_sent")) return;
  let first = false;
  try {
    first = !localStorage.getItem("ov_seen");
    localStorage.setItem("ov_seen", "1");
  } catch {
    /* ignore */
  }
  const q = new URLSearchParams(window.location.search);
  void send({
    e: "visit",
    p: platform(),
    r: document.referrer.slice(0, 500),
    s: (q.get("utm_source") || q.get("ref") || "").slice(0, 60),
    l: lang,
    c: city.slice(0, 60),
    n: first,
  }, true);
}

let lastView = "";
/** A screen was opened (main tabs, or a shared provider / company / profile page). */
export function trackView(view: string) {
  if (!view || view === lastView) return;
  lastView = view;
  void send({ e: "view", v: view });
}

export function trackPwaInstall() {
  void send({ e: "pwa_install" });
}

export function trackInstallPrompt(outcome: "shown" | "accepted" | "dismissed") {
  void send({ e: "install_prompt", o: outcome });
}
