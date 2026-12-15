/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Median.co injects a `window.median` object (and a UA string containing "median"/"gonative")
// into the webview at runtime, on top of whatever real browser engine is rendering the page.
// Nothing here runs at build/SSR time — this is a plain Vite SPA, but `typeof window` guards are
// kept anyway since these functions are imported from modules that could in principle be evaluated
// outside a browser context (tests, etc.).

declare global {
  interface Window {
    median?: {
      onesignal?: {
        register: () => void;
        login: (externalId: string) => void;
        logout: () => void;
        userPrivacyConsent?: {
          grant: () => void;
          revoke: () => void;
        };
      };
      [key: string]: any;
    };
  }
}

/** True only inside the Median.co-wrapped Android build — never true for the regular web/PWA. */
export function isMedianApp(): boolean {
  if (typeof window === "undefined") return false;
  if (window.median) return true;
  const ua = window.navigator?.userAgent?.toLowerCase() || "";
  return ua.includes("median") || ua.includes("gonative");
}

/** True inside the Capacitor-built native Android/iOS app (see capacitor.config.json). */
export function isCapacitorApp(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as any).Capacitor;
  return !!(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
}

/** Running as an installed app of any kind (native shell or home-screen PWA). */
export function isInstalledApp(): boolean {
  if (typeof window === "undefined") return false;
  return (
    isCapacitorApp() ||
    isMedianApp() ||
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as any).standalone === true
  );
}

export type MobileOS = "android" | "ios" | "other";
export function detectMobileOS(): MobileOS {
  if (typeof window === "undefined") return "other";
  const ua = window.navigator.userAgent || "";
  if (/android/i.test(ua)) return "android";
  if (/iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1)) return "ios";
  return "other";
}
