/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The user's active city. One tiny external store (no context provider needed) so any component —
 * including deeply nested ones and non-React modules — can read and react to it.
 *
 * - Persisted in localStorage so a guest's choice survives reloads.
 * - Overwritten from the signed-in user's profile city on login (see App.tsx).
 * - Sent to our own /api/* routes as the `x-ov-city` header so the assistant answers for the
 *   right town instead of assuming Bertoua.
 */

import { useSyncExternalStore } from "react";
import { DEFAULT_CITY, ALL_CITIES, resolveCityName, getNeighborhoodsForCity } from "../data/cameroonCities.ts";

const STORAGE_KEY = "ov_city";
const listeners = new Set<() => void>();

function readInitial(): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return stored === ALL_CITIES ? ALL_CITIES : resolveCityName(stored) || DEFAULT_CITY;
  } catch {
    /* storage unavailable */
  }
  return DEFAULT_CITY;
}

let current = readInitial();

export function getActiveCity(): string {
  return current;
}

/** A concrete city name for copy/AI prompts — "All Cameroon" falls back to a neutral phrase. */
export function getActiveCityLabel(lang: "fr" | "en" = "fr"): string {
  if (current === ALL_CITIES) return lang === "fr" ? "tout le Cameroun" : "all of Cameroon";
  return current;
}

export function setActiveCity(city: string): void {
  const next = city === ALL_CITIES ? ALL_CITIES : resolveCityName(city) || DEFAULT_CITY;
  if (next === current) return;
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function hasChosenCity(): boolean {
  try {
    return !!localStorage.getItem(STORAGE_KEY);
  } catch {
    return false;
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Raw value: a city name or the ALL_CITIES sentinel. */
export function useActiveCity(): string {
  return useSyncExternalStore(subscribe, getActiveCity, getActiveCity);
}

/** Human label for UI copy: the city name, or "tout le Cameroun" / "all of Cameroon". */
export function useCityLabel(lang: "fr" | "en"): string {
  const c = useActiveCity();
  if (c === ALL_CITIES) return lang === "fr" ? "tout le Cameroun" : "all of Cameroon";
  return c;
}

/**
 * Attach the active city to same-origin /api/ requests. Installed once from main.tsx. Header values
 * must be ISO-8859-1, so the city is URI-encoded (server decodes it).
 */
export function installCityHeaderOnFetch(): void {
  if (typeof window === "undefined" || (window as any).__ovCityFetchPatched) return;
  (window as any).__ovCityFetchPatched = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const isApi = url.startsWith("/api/") || url.startsWith(`${window.location.origin}/api/`);
      if (isApi) {
        const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
        if (!headers.has("x-ov-city")) headers.set("x-ov-city", encodeURIComponent(current));
        return original(input, { ...init, headers });
      }
    } catch {
      /* fall through to the untouched request */
    }
    return original(input, init);
  };
}

// --- Home city (the signed-in user's profile city) -----------------------------------------
let homeCity: string | null = null;

export function setHomeCity(city: string | null | undefined): void {
  homeCity = city ? resolveCityName(city) : null;
}

/** A concrete city to stamp on new listings: active city, else home city, else the default. */
export function getWritableCity(): string {
  if (current !== ALL_CITIES) return current;
  return homeCity || DEFAULT_CITY;
}

/**
 * City name for running copy ("habitants de …", "à …"). In "All Cameroon" mode it falls back to
 * the user's home city, then to "Cameroun"/"Cameroon".
 */
export function cityText(lang: "fr" | "en" = "fr"): string {
  if (current !== ALL_CITIES) return current;
  return homeCity || (lang === "fr" ? "Cameroun" : "Cameroon");
}

/** Curated neighbourhoods for the city new listings will belong to. */
export function writableCityNeighborhoods() {
  return getNeighborhoodsForCity(getWritableCity());
}
