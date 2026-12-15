/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Cities and towns of Cameroon, grouped by region, with approximate centre coordinates (used for
 * map centring and "near me" detection) and well-known neighbourhoods for the larger cities.
 *
 * Neighbourhood ids for Bertoua are kept exactly as they were (stored in existing DB rows). All
 * other cities use `<city-slug>-<neighbourhood-slug>` ids so they never collide.
 */

import type { Neighborhood } from "../types.ts";
import { BERTOUA_NEIGHBORHOODS } from "./bertouaData.ts";

export interface CameroonRegion {
  id: string;
  nameFR: string;
  nameEN: string;
  /** Major local languages, used by the assistant's translation helper. */
  languages: string[];
}

export interface CameroonCity {
  name: string;
  region: string; // CameroonRegion.id
  lat: number;
  lng: number;
  /** Rough size tier: 1 = metropolis, 2 = regional capital / large town, 3 = town. */
  tier: 1 | 2 | 3;
}

export const CAMEROON_REGIONS: CameroonRegion[] = [
  { id: "centre", nameFR: "Centre", nameEN: "Centre", languages: ["Ewondo", "Eton", "Bassa"] },
  { id: "littoral", nameFR: "Littoral", nameEN: "Littoral", languages: ["Duala", "Bassa", "Pidgin"] },
  { id: "est", nameFR: "Est", nameEN: "East", languages: ["Gbaya", "Makaa", "Fulfulde"] },
  { id: "ouest", nameFR: "Ouest", nameEN: "West", languages: ["Ghomálá'", "Bamoun", "Yemba"] },
  { id: "nord-ouest", nameFR: "Nord-Ouest", nameEN: "North-West", languages: ["Pidgin", "Ngemba", "Lamnso'"] },
  { id: "sud-ouest", nameFR: "Sud-Ouest", nameEN: "South-West", languages: ["Pidgin", "Bakweri", "Kenyang"] },
  { id: "sud", nameFR: "Sud", nameEN: "South", languages: ["Bulu", "Fang", "Ntumu"] },
  { id: "adamaoua", nameFR: "Adamaoua", nameEN: "Adamawa", languages: ["Fulfulde", "Mbum", "Gbaya"] },
  { id: "nord", nameFR: "Nord", nameEN: "North", languages: ["Fulfulde", "Dii", "Mundang"] },
  { id: "extreme-nord", nameFR: "Extrême-Nord", nameEN: "Far North", languages: ["Fulfulde", "Arabe Choa", "Mafa"] },
];

export const CAMEROON_CITIES: CameroonCity[] = [
  // Centre
  { name: "Yaoundé", region: "centre", lat: 3.848, lng: 11.502, tier: 1 },
  { name: "Mbalmayo", region: "centre", lat: 3.517, lng: 11.5, tier: 3 },
  { name: "Obala", region: "centre", lat: 4.167, lng: 11.533, tier: 3 },
  { name: "Mfou", region: "centre", lat: 3.717, lng: 11.633, tier: 3 },
  { name: "Soa", region: "centre", lat: 3.983, lng: 11.6, tier: 3 },
  { name: "Bafia", region: "centre", lat: 4.75, lng: 11.233, tier: 3 },
  { name: "Eséka", region: "centre", lat: 3.65, lng: 10.767, tier: 3 },
  { name: "Akonolinga", region: "centre", lat: 3.767, lng: 12.25, tier: 3 },
  { name: "Nanga-Eboko", region: "centre", lat: 4.683, lng: 12.367, tier: 3 },
  { name: "Mbandjock", region: "centre", lat: 4.45, lng: 11.9, tier: 3 },
  { name: "Monatélé", region: "centre", lat: 4.267, lng: 11.2, tier: 3 },
  { name: "Ntui", region: "centre", lat: 4.45, lng: 11.633, tier: 3 },
  // Littoral
  { name: "Douala", region: "littoral", lat: 4.051, lng: 9.768, tier: 1 },
  { name: "Edéa", region: "littoral", lat: 3.8, lng: 10.133, tier: 2 },
  { name: "Nkongsamba", region: "littoral", lat: 4.95, lng: 9.933, tier: 2 },
  { name: "Loum", region: "littoral", lat: 4.717, lng: 9.733, tier: 3 },
  { name: "Mbanga", region: "littoral", lat: 4.5, lng: 9.567, tier: 3 },
  { name: "Manjo", region: "littoral", lat: 4.85, lng: 9.817, tier: 3 },
  { name: "Yabassi", region: "littoral", lat: 4.45, lng: 9.967, tier: 3 },
  { name: "Dibombari", region: "littoral", lat: 4.183, lng: 9.65, tier: 3 },
  // Est
  { name: "Bertoua", region: "est", lat: 4.577, lng: 13.684, tier: 2 },
  { name: "Batouri", region: "est", lat: 4.433, lng: 14.367, tier: 3 },
  { name: "Abong-Mbang", region: "est", lat: 3.983, lng: 13.183, tier: 3 },
  { name: "Yokadouma", region: "est", lat: 3.517, lng: 15.05, tier: 3 },
  { name: "Garoua-Boulaï", region: "est", lat: 5.883, lng: 14.55, tier: 3 },
  { name: "Bélabo", region: "est", lat: 4.933, lng: 13.3, tier: 3 },
  { name: "Doumé", region: "est", lat: 4.233, lng: 13.45, tier: 3 },
  { name: "Lomié", region: "est", lat: 3.15, lng: 13.617, tier: 3 },
  { name: "Kenzou", region: "est", lat: 4.2, lng: 15.017, tier: 3 },
  // Ouest
  { name: "Bafoussam", region: "ouest", lat: 5.478, lng: 10.418, tier: 2 },
  { name: "Dschang", region: "ouest", lat: 5.45, lng: 10.067, tier: 2 },
  { name: "Foumban", region: "ouest", lat: 5.733, lng: 10.9, tier: 2 },
  { name: "Mbouda", region: "ouest", lat: 5.633, lng: 10.25, tier: 3 },
  { name: "Bangangté", region: "ouest", lat: 5.15, lng: 10.517, tier: 3 },
  { name: "Bafang", region: "ouest", lat: 5.15, lng: 10.183, tier: 3 },
  { name: "Bandjoun", region: "ouest", lat: 5.367, lng: 10.417, tier: 3 },
  { name: "Foumbot", region: "ouest", lat: 5.5, lng: 10.633, tier: 3 },
  { name: "Baham", region: "ouest", lat: 5.333, lng: 10.383, tier: 3 },
  // Nord-Ouest
  { name: "Bamenda", region: "nord-ouest", lat: 5.96, lng: 10.146, tier: 2 },
  { name: "Kumbo", region: "nord-ouest", lat: 6.2, lng: 10.667, tier: 3 },
  { name: "Ndop", region: "nord-ouest", lat: 6.0, lng: 10.433, tier: 3 },
  { name: "Wum", region: "nord-ouest", lat: 6.383, lng: 10.067, tier: 3 },
  { name: "Nkambé", region: "nord-ouest", lat: 6.583, lng: 10.667, tier: 3 },
  { name: "Mbengwi", region: "nord-ouest", lat: 6.017, lng: 10.0, tier: 3 },
  { name: "Fundong", region: "nord-ouest", lat: 6.283, lng: 10.267, tier: 3 },
  // Sud-Ouest
  { name: "Buea", region: "sud-ouest", lat: 4.155, lng: 9.231, tier: 2 },
  { name: "Limbe", region: "sud-ouest", lat: 4.022, lng: 9.206, tier: 2 },
  { name: "Kumba", region: "sud-ouest", lat: 4.636, lng: 9.446, tier: 2 },
  { name: "Tiko", region: "sud-ouest", lat: 4.075, lng: 9.36, tier: 3 },
  { name: "Mamfe", region: "sud-ouest", lat: 5.767, lng: 9.317, tier: 3 },
  { name: "Mutengene", region: "sud-ouest", lat: 4.1, lng: 9.317, tier: 3 },
  { name: "Mundemba", region: "sud-ouest", lat: 4.95, lng: 8.867, tier: 3 },
  // Sud
  { name: "Ebolowa", region: "sud", lat: 2.9, lng: 11.15, tier: 2 },
  { name: "Kribi", region: "sud", lat: 2.94, lng: 9.91, tier: 2 },
  { name: "Sangmélima", region: "sud", lat: 2.933, lng: 11.983, tier: 3 },
  { name: "Ambam", region: "sud", lat: 2.383, lng: 11.283, tier: 3 },
  { name: "Campo", region: "sud", lat: 2.367, lng: 9.817, tier: 3 },
  { name: "Lolodorf", region: "sud", lat: 3.233, lng: 10.733, tier: 3 },
  // Adamaoua
  { name: "Ngaoundéré", region: "adamaoua", lat: 7.322, lng: 13.584, tier: 2 },
  { name: "Meiganga", region: "adamaoua", lat: 6.517, lng: 14.3, tier: 3 },
  { name: "Tibati", region: "adamaoua", lat: 6.467, lng: 12.633, tier: 3 },
  { name: "Banyo", region: "adamaoua", lat: 6.75, lng: 11.817, tier: 3 },
  { name: "Tignère", region: "adamaoua", lat: 7.367, lng: 12.65, tier: 3 },
  // Nord
  { name: "Garoua", region: "nord", lat: 9.301, lng: 13.398, tier: 2 },
  { name: "Guider", region: "nord", lat: 9.933, lng: 13.95, tier: 3 },
  { name: "Figuil", region: "nord", lat: 9.75, lng: 13.967, tier: 3 },
  { name: "Pitoa", region: "nord", lat: 9.383, lng: 13.533, tier: 3 },
  { name: "Tcholliré", region: "nord", lat: 8.4, lng: 14.167, tier: 3 },
  { name: "Poli", region: "nord", lat: 8.483, lng: 13.25, tier: 3 },
  { name: "Touboro", region: "nord", lat: 7.767, lng: 15.367, tier: 3 },
  // Extrême-Nord
  { name: "Maroua", region: "extreme-nord", lat: 10.591, lng: 14.316, tier: 2 },
  { name: "Kousséri", region: "extreme-nord", lat: 12.077, lng: 15.031, tier: 2 },
  { name: "Mokolo", region: "extreme-nord", lat: 10.733, lng: 13.8, tier: 3 },
  { name: "Mora", region: "extreme-nord", lat: 11.05, lng: 14.15, tier: 3 },
  { name: "Yagoua", region: "extreme-nord", lat: 10.333, lng: 15.233, tier: 3 },
  { name: "Kaélé", region: "extreme-nord", lat: 10.1, lng: 14.45, tier: 3 },
];

export const DEFAULT_CITY = "Bertoua";
/** Sentinel meaning "every city in Cameroon". */
export const ALL_CITIES = "ALL";

function slug(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/** Well-known neighbourhoods for the larger cities. Free-text entry is always allowed too. */
const RAW_NEIGHBORHOODS: Record<string, string[]> = {
  "Yaoundé": [
    "Bastos", "Mvog-Mbi", "Mokolo", "Biyem-Assi", "Mendong", "Nkolbisson", "Essos", "Mimboman",
    "Ngousso", "Omnisport", "Emana", "Etoudi", "Nlongkak", "Elig-Essono", "Mvan", "Nsimeyong",
    "Ekounou", "Odza", "Simbock", "Obili", "Melen", "Ngoa-Ekelle", "Tsinga", "Madagascar", "Briqueterie",
    "Santa Barbara", "Damas", "Efoulan", "Nkolmesseng", "Olembe",
  ],
  "Douala": [
    "Akwa", "Bonanjo", "Bonapriso", "Deïdo", "Bali", "Bonabéri", "Bépanda", "New-Bell", "Ndokoti",
    "Makepe", "Kotto", "Logpom", "Bonamoussadi", "PK8", "PK12", "Logbessou", "Japoma", "Yassa",
    "Ndogbong", "Cité des Palmiers", "Village", "Nyalla", "Mboppi", "Bassa", "Ange Raphaël", "Denver",
  ],
  "Bafoussam": ["Tamdja", "Djeleng", "Famla", "Banengo", "Kouogouo", "Tougang", "Ndiangdam", "Houkaha", "Kamkop", "Toket"],
  "Bamenda": ["Commercial Avenue", "Up Station", "Nkwen", "Mankon", "Ntarinkon", "Old Town", "Mile 4", "Bambili", "Bambui", "Mulang", "Cow Street"],
  "Garoua": ["Roumdé Adjia", "Poumpoumré", "Yelwa", "Marouaré", "Lopéré", "Djamboutou", "Foulbéré", "Bibémiré", "Plateau", "Kollere"],
  "Maroua": ["Domayo", "Kakataré", "Pitoaré", "Dougoï", "Djarengol", "Palar", "Kongola", "Founangué", "Hardé", "Meskine"],
  "Ngaoundéré": ["Dang", "Joli Soir", "Baladji", "Burkina", "Sabongari", "Bamyanga", "Tongo", "Mbideng", "Onaref", "Gada-Mabanga"],
  "Buea": ["Molyko", "Great Soppo", "Small Soppo", "Bonduma", "Mile 17", "Muea", "Bokwaongo", "Clerks Quarters", "Buea Town", "Bomaka"],
  "Limbe": ["Down Beach", "Bota", "Mile 4", "Mabeta", "New Town", "Gardens", "Middle Farms", "Batoke", "Mile 2", "Church Street"],
  "Kumba": ["Fiango", "Kumba Town", "Mbonge Road", "Buea Road", "Hausa Quarter", "Kosala", "Three Corners", "Mbalangi"],
  "Kribi": ["Mpangou", "Dombé", "Ngoyè", "Talla", "Afan Mabé", "Bwambé", "Lobé", "Mokolo"],
  "Ebolowa": ["Angalé", "Nko'ovos", "Mekalat", "Abang", "New-Bell", "Ebolowa Si", "Mvog-Betsi"],
  "Edéa": ["Pongo", "Écho", "Mosquée", "Ekité", "Bilalang", "Ngoa", "Log-Ndôm"],
  "Dschang": ["Foto", "Foréké", "Ngui", "Tsinkop", "Keleng", "Haoussa", "Paid Ground"],
  "Kousséri": ["Madagascar", "Dougoumachi", "Hilé-Alifa", "Ngueli", "Tchika"],
  "Nkongsamba": ["Quartier 1", "Quartier 2", "Baressoumtou", "Ekangté", "Mbaressoumtou", "Ngalmoa"],
  "Foumban": ["Njinka", "Koupa", "Mantoum", "Njindare", "Fontain"],
  "Sangmélima": ["Akon", "Nkolfong", "Biaba", "Mbele", "Bissono"],
};

const NEIGHBORHOOD_CACHE = new Map<string, Neighborhood[]>();

/** Neighbourhoods for a city — Bertoua uses its original curated list (with descriptions). */
export function getNeighborhoodsForCity(city: string | null | undefined): Neighborhood[] {
  const name = resolveCityName(city);
  if (!name) return [];
  if (name === "Bertoua") return BERTOUA_NEIGHBORHOODS;
  const cached = NEIGHBORHOOD_CACHE.get(name);
  if (cached) return cached;
  const list = (RAW_NEIGHBORHOODS[name] || []).map((n) => ({
    id: `${slug(name)}-${slug(n)}`,
    name: n,
    description: `${n}, ${name}`,
  }));
  NEIGHBORHOOD_CACHE.set(name, list);
  return list;
}

/** Every curated neighbourhood across all cities — for id → name lookups regardless of city. */
export const ALL_NEIGHBORHOODS: Neighborhood[] = [
  ...BERTOUA_NEIGHBORHOODS,
  ...Object.keys(RAW_NEIGHBORHOODS).flatMap((c) => getNeighborhoodsForCity(c)),
];

/** Display name for a stored neighbourhood id (curated id or free-text value). */
export function neighborhoodName(id: string | null | undefined): string {
  if (!id) return "";
  const hit = ALL_NEIGHBORHOODS.find((n) => n.id === id);
  if (hit) return hit.name;
  return id
    .replace(/[-_]+/g, " ")
    .replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

/** Case/accent-insensitive match to a canonical city name (e.g. "yaounde" → "Yaoundé"). */
export function resolveCityName(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = slug(input);
  const hit = CAMEROON_CITIES.find((c) => slug(c.name) === s);
  return hit ? hit.name : input.trim() || null;
}

export function getCity(name: string | null | undefined): CameroonCity | undefined {
  const resolved = resolveCityName(name);
  return CAMEROON_CITIES.find((c) => c.name === resolved);
}

export function getRegionForCity(name: string | null | undefined): CameroonRegion | undefined {
  const c = getCity(name);
  return c ? CAMEROON_REGIONS.find((r) => r.id === c.region) : undefined;
}

export function sameCity(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return slug(a) === slug(b);
}

/** Cities grouped by region, larger cities first, for pickers. */
export function citiesByRegion(): Array<{ region: CameroonRegion; cities: CameroonCity[] }> {
  return CAMEROON_REGIONS.map((region) => ({
    region,
    cities: CAMEROON_CITIES.filter((c) => c.region === region.id).sort(
      (a, b) => a.tier - b.tier || a.name.localeCompare(b.name, "fr")
    ),
  }));
}

/** Great-circle distance in km. */
export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function nearestCity(lat: number, lng: number): { city: CameroonCity; km: number } | null {
  let best: { city: CameroonCity; km: number } | null = null;
  for (const c of CAMEROON_CITIES) {
    const km = distanceKm(lat, lng, c.lat, c.lng);
    if (!best || km < best.km) best = { city: c, km };
  }
  return best;
}

export function searchCities(query: string): CameroonCity[] {
  const q = slug(query);
  if (!q) return CAMEROON_CITIES;
  return CAMEROON_CITIES.filter((c) => {
    const region = CAMEROON_REGIONS.find((r) => r.id === c.region);
    return slug(c.name).includes(q) || (region && (slug(region.nameFR).includes(q) || slug(region.nameEN).includes(q)));
  });
}
