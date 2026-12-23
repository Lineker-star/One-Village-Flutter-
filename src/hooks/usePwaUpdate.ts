/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { isCapacitorApp } from "../lib/platform.ts";
import { shouldAutoApplyUpdate } from "../lib/pwaUpdatePolicy.ts";

/**
 * Registers the service worker and tells the page when a new version has taken over.
 *
 * A new service worker activates as soon as it is installed (skipWaiting in vite.config.ts):
 * waiting for a tap on the banner, or for every tab to close, left Android phones on an old copy
 * for days. The open page keeps its loaded code; what changes is when it reloads:
 * - website: the "new version available" banner, so a half-filled form is never lost;
 * - Android app: on its own at a safe moment, right after launch or when the app comes back after
 *   a long time in the background (pwaUpdatePolicy.ts). Never while the page is hidden: a photo
 *   picker or the camera hides the page too, and reloading then would lose the upload.
 */
export function usePwaUpdate() {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const startedAt = useRef(Date.now());
  const hiddenSince = useRef<number | null>(null);
  const lastCheck = useRef(0);
  const native = isCapacitorApp();
  const [updateReady, setUpdateReady] = useState(false);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      // Poll for a new deployment periodically — nothing pushes to the client, so without this an
      // already-open tab would only notice a new version on its next full reload.
      if (!registration) return;
      registrationRef.current = registration;
      setInterval(() => {
        registration.update().catch(() => {});
      }, 60 * 60 * 1000);
    },
  });

  // A new version took over this page (it already had a worker, so this is an update, not the
  // very first install).
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const hadController = !!navigator.serviceWorker.controller;
    const onChange = () => {
      if (hadController) setUpdateReady(true);
    };
    navigator.serviceWorker.addEventListener("controllerchange", onChange);
    return () => navigator.serviceWorker.removeEventListener("controllerchange", onChange);
  }, []);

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

  // A worker still waiting (one installed by an older build without skipWaiting) is told to take
  // over; the controllerchange above then reports it.
  useEffect(() => {
    if (needRefresh) registrationRef.current?.waiting?.postMessage({ type: "SKIP_WAITING" });
  }, [needRefresh]);

  // Android app: reload into the new version at a safe moment.
  useEffect(() => {
    if (!native || !updateReady) return;
    // msInBackground counts only the stretch the app is just coming back from: a version found
    // while the app is in use waits for the next long pause (or the banner).
    const tryApply = (msInBackground: number) => {
      const ok = shouldAutoApplyUpdate({
        native,
        visible: document.visibilityState === "visible",
        msSinceStart: Date.now() - startedAt.current,
        msInBackground,
      });
      if (ok) window.location.reload();
      return ok;
    };
    if (tryApply(0)) return;
    const onVisibility = () => {
      if (document.visibilityState !== "visible" || hiddenSince.current === null) return;
      tryApply(Date.now() - hiddenSince.current);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [native, updateReady]);

  return {
    needRefresh: updateReady,
    offlineReady,
    dismiss: () => {
      setUpdateReady(false);
      setNeedRefresh(false);
      setOfflineReady(false);
    },
    applyUpdate: () => window.location.reload(),
  };
}
