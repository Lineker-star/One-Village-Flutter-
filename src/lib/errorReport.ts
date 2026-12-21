// Client error reporting without a third-party service. Uncaught errors, rejected promises and
// React render errors are scrubbed of personal data and sent to /api/client-error, which writes
// them to the server logs (Vercel → Logs, filter "[client-error]").
//
// What is never sent: the full URL (the admin console and claim links carry secrets in the path,
// and query strings can carry codes), e-mail addresses, phone numbers, tokens, keys, ids or long
// numbers. Only a coarse route name ("pro", "company", "app", ...) goes with the error.

import { routeName, scrubText } from "./scrub.ts";

const MAX_PER_PAGE = 5;

let sent = 0;
const seen = new Set<string>();

export function reportError(error: unknown, kind: "error" | "rejection" | "render" = "error"): void {
  try {
    if (typeof window === "undefined" || sent >= MAX_PER_PAGE) return;
    const err = error as { message?: string; stack?: string; name?: string } | undefined;
    const message = scrubText(err?.message ?? error);
    const key = `${kind}:${message}`;
    if (!message || seen.has(key)) return;
    seen.add(key);
    sent += 1;
    const body = JSON.stringify({
      kind,
      name: scrubText(err?.name || "Error", 60),
      message,
      stack: scrubText((err?.stack || "").split("\n").slice(0, 15).join("\n"), 3000),
      route: routeName(window.location.pathname),
    });
    const blob = new Blob([body], { type: "application/json" });
    if (!navigator.sendBeacon?.("/api/client-error", blob)) {
      fetch("/api/client-error", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
    }
  } catch {
    // Reporting must never break the page.
  }
}

export function installErrorReporting(): void {
  if (typeof window === "undefined" || import.meta.env?.DEV) return;
  window.addEventListener("error", (e) => reportError(e.error ?? e.message, "error"));
  window.addEventListener("unhandledrejection", (e) => reportError(e.reason, "rejection"));
}
