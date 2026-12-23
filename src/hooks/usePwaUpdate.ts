/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { isCapacitorApp } from "../lib/platform.ts";
import { shouldAutoApplyUpdate } from "../lib/pwaUpdatePolicy.ts";

/**
 * Registers the service worker and exposes the "a new version is live" state. registerType is
 * 'prompt' (see vite.config.ts) — a newly-deployed version is detected in the background but
 * stays inactive until the user confirms via updateServiceWorker(), so an in-progress
 * booking/chat/job-post form is never yanked out from under someone by a silent reload.
 *
 * The Android app is the exception: people rarely notice the banner there, so it kept running an
 * old version for days (a new feature was simply missing). In the app the new version is applied
 * on its own, but only at moments where nothing can be lost: right after launch, or when the app
 * comes back after a long time in the background (see pwaUpdatePolicy.ts). Never while the page is
 * hidden: a photo picker or the camera hides the page too, and reloading then would lose the upload.
 */
export function usePwaUpdate() {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const startedAt = useRef(Date.now());
  const hiddenSince = useRef<number | null>(null);
  const lastCheck = useRef(0);
  const native = isCapacitorApp();

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      // Poll for a new deployment periodically — nothing pushes to the client, so without this an
      // already-open tab would only notice a new version on its next full reload.
      if (!registration) return;
      registrationRef.current = registration;
      setInterval(() => {
        registration.update();
      }, 60 * 60 * 1000); // hourly is plenty; this is a slow-moving marketplace app, not a live feed.
    },
  });

  // Coming back to the page: look for a new version (at most every 5 minutes), and remember how
  // long the page was in the background.
  useEffect(() => {
    const onVisibility = () => {
      const now = Date.now();
      if (document.visibilityState === "hidden") {
        hiddenSince.current = now;
        return;
      }
      if (now - lastCheck.current > 5 * 60 * 1000) {
        lastCheck.current = now;
        registrationRef.current?.update().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Android app: apply a waiting version at a safe moment.
  useEffect(() => {
    if (!native || !needRefresh) return;
    // msInBackground counts only the stretch the app is just coming back from: a version found
    // while the app is in use waits for the next launch or long pause (or the banner).
    const tryApply = (msInBackground: number) => {
      const ok = shouldAutoApplyUpdate({
        native,
        visible: document.visibilityState === "visible",
        msSinceStart: Date.now() - startedAt.current,
        msInBackground,
      });
      if (ok) updateServiceWorker(true);
      return ok;
    };
    if (tryApply(0)) return;
    const onVisibility = () => {
      if (document.visibilityState !== "visible" || hiddenSince.current === null) return;
      tryApply(Date.now() - hiddenSince.current);
    };
    // The listener above records hiddenSince on "hidden"; this one runs on the way back.
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [native, needRefresh, updateServiceWorker]);

  return {
    needRefresh,
    offlineReady,
    dismiss: () => {
      setNeedRefresh(false);
      setOfflineReady(false);
    },
    applyUpdate: () => updateServiceWorker(true),
  };
}
