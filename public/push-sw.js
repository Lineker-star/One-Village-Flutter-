/* One Village — Web Push handlers, imported into the Workbox-generated service worker
   (see vite.config.ts → workbox.importScripts). Payload shape comes from server.ts sendWebPush:
   { title, body, url, tag, data }. */
/* eslint-disable no-restricted-globals */

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (e) {
    payload = { title: "One Village", body: event.data ? event.data.text() : "" };
  }
  const title = payload.title || "One Village";
  const options = {
    body: payload.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: payload.tag || undefined,
    renotify: !!payload.tag,
    vibrate: [80, 40, 80],
    timestamp: Date.now(),
    data: { url: payload.url || "/", ...(payload.data || {}) },
  };

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      // Let any open tab add it to the in-app notification centre.
      const clientsList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      clientsList.forEach((c) =>
        c.postMessage({ type: "push", notification: { title, body: options.body, tag: options.tag }, data: options.data })
      );
    })()
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = new URL(data.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const clientsList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of clientsList) {
        if (c.url.startsWith(self.location.origin)) {
          await c.focus();
          c.postMessage({ type: "push-open", data });
          return;
        }
      }
      await self.clients.openWindow(target);
    })()
  );
});

// Browser rotated the subscription: re-register it (unbound; the app re-binds it on next open).
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const res = await fetch("/api/push/config");
        const { publicKey } = await res.json();
        if (!publicKey) return;
        const pad = "=".repeat((4 - (publicKey.length % 4)) % 4);
        const raw = atob((publicKey + pad).replace(/-/g, "+").replace(/_/g, "/"));
        const key = Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
        const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        const json = sub.toJSON();
        await fetch("/api/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint, keys: json.keys }),
        });
      } catch (e) {
        /* ignore */
      }
    })()
  );
});
