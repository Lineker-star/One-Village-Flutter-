/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Saved providers ("favoris"). Stored on the device so it works for guests and offline, and
 * shared across every component through one small external store.
 */

import { useSyncExternalStore } from "react";

const KEY = "ov_favorites";
const listeners = new Set<() => void>();

function read(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

let favorites: string[] = read();

function emit() {
  try {
    localStorage.setItem(KEY, JSON.stringify(favorites));
  } catch {
    /* ignore quota / private mode */
  }
  listeners.forEach((l) => l());
}

export function isFavorite(id: string): boolean {
  return favorites.includes(id);
}

export function toggleFavorite(id: string): boolean {
  const on = !favorites.includes(id);
  favorites = on ? [id, ...favorites] : favorites.filter((x) => x !== id);
  emit();
  return on;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  // Keep tabs in sync.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      favorites = read();
      cb();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

const getSnapshot = () => favorites;

export function useFavorites(): string[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
