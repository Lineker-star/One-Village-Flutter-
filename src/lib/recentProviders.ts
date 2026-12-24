// "Vus récemment": the last providers whose profile this device opened, newest first. Kept on the
// device only (like favourites), never sent anywhere.
import { useSyncExternalStore } from "react";

const KEY = "ov_recent_providers";
export const MAX_RECENT = 8;
const listeners = new Set<() => void>();

function read(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

let recent: string[] = typeof localStorage === "undefined" ? [] : read();

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(recent)); } catch { /* private mode / quota */ }
  listeners.forEach((l) => l());
}

/** Pure: the list after viewing `id` (moved to the front, no duplicates, capped). */
export function withViewed(list: string[], id: string, max = MAX_RECENT): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, max);
}

export function recordProviderView(id: string) {
  if (!id || recent[0] === id) return;
  recent = withViewed(recent, id);
  save();
}

export function clearRecentProviders() {
  recent = [];
  save();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) { recent = read(); cb(); } };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage); };
}

const snapshot = () => recent;
export function useRecentProviders(): string[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
