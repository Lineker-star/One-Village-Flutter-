/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// In-app notification centre + OS notifications, one module for every runtime:
//   • Browser / installed PWA → Web Push (server-sent, works with the app closed) via the service
//     worker in public/push-sw.js, plus Notification API for live in-app alerts.
//   • Android app (Capacitor shell) → @capacitor/local-notifications for live alerts while the app
//     is running or in the background (Android WebViews cannot receive Web Push).
// Everything lands in a small inbox persisted in localStorage, shown by <NotificationCenter/>.

import { useSyncExternalStore } from "react";
import { LocalNotifications } from "@capacitor/local-notifications";
import { isCapacitorApp } from "./platform.ts";

export interface InboxItem {
  id: string;
  title: string;
  body: string;
  at: number;
  read: boolean;
  kind: "chat" | "booking" | "job" | "system";
  url?: string;
  view?: string;
  groupKey?: string;
}

const KEY = "ov_inbox";
const MAX = 40;
let items: InboxItem[] = load();
const listeners = new Set<() => void>();

function load(): InboxItem[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, MAX) : [];
  } catch {
    return [];
  }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* quota */ }
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) { items = load(); l(); } };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(l); window.removeEventListener("storage", onStorage); };
}

export function useInbox(): InboxItem[] {
  return useSyncExternalStore(subscribe, () => items, () => items);
}
export function unreadCount(list: InboxItem[]): number {
  return list.reduce((n, i) => n + (i.read ? 0 : 1), 0);
}

/** Adds an item; a newer item with the same groupKey within 10 minutes replaces the older one. */
export function addInboxItem(input: Omit<InboxItem, "id" | "at" | "read"> & { id?: string }): InboxItem {
  const item: InboxItem = { id: input.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: Date.now(), read: false, ...input };
  if (items.some((i) => i.id === item.id)) return item;
  const cutoff = Date.now() - 10 * 60 * 1000;
  items = [item, ...items.filter((i) => !(item.groupKey && i.groupKey === item.groupKey && i.at > cutoff))].slice(0, MAX);
  save();
  toastListeners.forEach((l) => l(item));
  return item;
}
export function markAllRead() {
  if (!items.some((i) => !i.read)) return;
  items = items.map((i) => ({ ...i, read: true }));
  save();
}
export function markRead(id: string) {
  items = items.map((i) => (i.id === id ? { ...i, read: true } : i));
  save();
}
export function clearInbox() {
  items = [];
  save();
}

// Toast bus — <LiveToast/> shows the latest alert briefly at the top of the screen.
const toastListeners = new Set<(i: InboxItem) => void>();
export function onToast(l: (i: InboxItem) => void) {
  toastListeners.add(l);
  return () => { toastListeners.delete(l); };
}

// ---------------------------------------------------------------- OS-level notifications ----

export type PushState = "unsupported" | "default" | "granted" | "denied";

export function pushSupported(): boolean {
  if (isCapacitorApp()) return true;
  return typeof window !== "undefined" && "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
}

export async function getPushState(): Promise<PushState> {
  if (isCapacitorApp()) {
    try {
      const p = await LocalNotifications.checkPermissions();
      return p.display === "granted" ? "granted" : p.display === "denied" ? "denied" : "default";
    } catch { return "unsupported"; }
  }
  if (!pushSupported()) return "unsupported";
  return Notification.permission as PushState;
}

function b64ToBytes(base64: string): Uint8Array {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

let cachedKey: string | null = null;
async function vapidKey(): Promise<string | null> {
  const fromBuild = (import.meta as any).env?.VITE_VAPID_PUBLIC_KEY as string | undefined;
  if (fromBuild) return fromBuild;
  if (cachedKey) return cachedKey;
  try {
    const r = await fetch("/api/push/config");
    const j = await r.json();
    cachedKey = j.publicKey || null;
  } catch { /* offline */ }
  return cachedKey;
}

/**
 * Asks for permission (must be called from a tap) and registers this device for Web Push, bound
 * to the signed-in user via their access token. Returns the resulting state.
 */
export async function enablePush(accessToken?: string | null): Promise<PushState> {
  if (isCapacitorApp()) {
    try {
      const p = await LocalNotifications.requestPermissions();
      return p.display === "granted" ? "granted" : "denied";
    } catch { return "unsupported"; }
  }
  if (!pushSupported()) return "unsupported";
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return perm as PushState;
  await syncPushSubscription(accessToken);
  return "granted";
}

/** Re-binds an existing subscription (e.g. after sign-in). Never prompts. */
export async function syncPushSubscription(accessToken?: string | null): Promise<boolean> {
  if (isCapacitorApp() || !pushSupported() || Notification.permission !== "granted") return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const key = await vapidKey();
      if (!key) return false;
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) as BufferSource });
    }
    const json = sub.toJSON();
    await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
      body: JSON.stringify({ endpoint: sub.endpoint, keys: json.keys, userAgent: navigator.userAgent }),
    });
    return true;
  } catch (err) {
    console.warn("[push] subscription sync failed:", err);
    return false;
  }
}

/** Unsubscribes this device (used on sign-out so a shared phone stops getting someone's alerts). */
export async function disablePushForDevice(): Promise<void> {
  if (isCapacitorApp() || !pushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await fetch("/api/push/unsubscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // keys.auth proves this device owns the subscription (the server refuses the endpoint alone).
      body: JSON.stringify({ endpoint: sub.endpoint, keys: { auth: sub.toJSON().keys?.auth } }),
    }).catch(() => {});
    await sub.unsubscribe();
  } catch { /* ignore */ }
}

let localId = 1;
/**
 * Shows an OS notification for a live alert when the user isn't looking at the app. In the
 * Android app this is the only notification path; in the browser it covers tabs without a push
 * subscription (Web Push itself is shown by the service worker).
 */
export async function showSystemNotification(title: string, body: string, data: Record<string, any> = {}) {
  const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
  if (isCapacitorApp()) {
    if (!hidden) return;
    try {
      await LocalNotifications.schedule({
        notifications: [{ id: localId++, title, body, extra: data, schedule: { at: new Date(Date.now() + 250) } }],
      });
    } catch { /* permission not granted */ }
    return;
  }
  if (!hidden || !pushSupported() || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    if (reg) await reg.showNotification(title, { body, icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", tag: data.groupKey, data });
  } catch { /* ignore */ }
}

/** Wires service-worker push messages and Capacitor notification taps into the inbox/router. */
export function installNotificationBridges(onOpen: (data: Record<string, any>) => void) {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (event) => {
      const d = event.data || {};
      if (d.type === "push" && d.notification) {
        addInboxItem({
          title: d.notification.title || "One Village",
          body: d.notification.body || "",
          kind: (d.data?.kind as InboxItem["kind"]) || "system",
          url: d.data?.url,
          view: d.data?.activeView,
          groupKey: d.notification.tag,
        });
      } else if (d.type === "push-open") {
        onOpen(d.data || {});
      }
    });
  }
  if (isCapacitorApp()) {
    LocalNotifications.addListener("localNotificationActionPerformed", (a) => onOpen(a.notification.extra || {})).catch(() => {});
  }
}
