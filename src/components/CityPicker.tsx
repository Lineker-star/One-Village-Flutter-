/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, Crosshair, Loader2, MapPin, Search, X } from "lucide-react";
import {
  ALL_CITIES,
  CAMEROON_CITIES,
  CAMEROON_REGIONS,
  citiesByRegion,
  nearestCity,
  searchCities,
} from "../data/cameroonCities.ts";
import { setActiveCity, useActiveCity } from "../lib/city.ts";

interface CityPickerSheetProps {
  open: boolean;
  onClose: () => void;
  lang: "fr" | "en";
  /** Selected value; defaults to the global active city. */
  value?: string;
  /** Called with the chosen city. Defaults to updating the global active city. */
  onSelect?: (city: string) => void;
  /** Offer "All of Cameroon" as an option (browse filter) — off for registration. */
  allowAll?: boolean;
  title?: string;
}

/** Full-screen sheet on phones, centred dialog on larger screens. */
export function CityPickerSheet({ open, onClose, lang, value, onSelect, allowAll = true, title }: CityPickerSheetProps) {
  const active = useActiveCity();
  const selected = value ?? active;
  const [query, setQuery] = useState("");
  const [locating, setLocating] = useState(false);
  const [locateMsg, setLocateMsg] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const fr = lang === "fr";

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setLocateMsg("");
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const t = setTimeout(() => inputRef.current?.focus(), 250);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const choose = (city: string) => {
    if (onSelect) onSelect(city);
    else setActiveCity(city);
    onClose();
  };

  const locate = () => {
    if (!("geolocation" in navigator)) {
      setLocateMsg(fr ? "La géolocalisation n'est pas disponible sur cet appareil." : "Location isn't available on this device.");
      return;
    }
    setLocating(true);
    setLocateMsg("");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const hit = nearestCity(pos.coords.latitude, pos.coords.longitude);
        if (hit && hit.km < 150) {
          choose(hit.city.name);
        } else {
          setLocateMsg(
            fr
              ? "Vous semblez être hors du Cameroun — choisissez une ville dans la liste."
              : "You seem to be outside Cameroon — pick a city from the list."
          );
        }
      },
      () => {
        setLocating(false);
        setLocateMsg(fr ? "Position refusée ou introuvable. Choisissez dans la liste." : "Location denied or unavailable. Pick from the list.");
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
    );
  };

  const popular = useMemo(() => CAMEROON_CITIES.filter((c) => c.tier <= 2).slice(0, 12), []);
  const filtered = useMemo(() => (query.trim() ? searchCities(query) : null), [query]);
  const groups = useMemo(() => citiesByRegion(), []);

  const regionName = (id: string) => {
    const r = CAMEROON_REGIONS.find((x) => x.id === id);
    return r ? (fr ? r.nameFR : r.nameEN) : "";
  };

  const CityRow = ({ name, region }: { name: string; region: string }) => {
    const isSel = selected === name;
    return (
      <button
        type="button"
        onClick={() => choose(name)}
        className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl text-left transition-colors cursor-pointer ${
          isSel ? "bg-amber-900 text-white" : "hover:bg-amber-50 text-amber-950"
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <MapPin className={`w-4 h-4 shrink-0 ${isSel ? "text-yellow-300" : "text-amber-500"}`} />
          <span className="font-semibold text-sm truncate">{name}</span>
        </span>
        <span className={`text-[11px] shrink-0 ${isSel ? "text-amber-100" : "text-amber-700/70"}`}>
          {isSel ? <Check className="w-4 h-4" /> : regionName(region)}
        </span>
      </button>
    );
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0 bg-amber-950/50 backdrop-blur-sm" onClick={onClose} />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title || (fr ? "Choisir votre ville" : "Choose your city")}
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 34 }}
            className="relative w-full sm:max-w-lg bg-[#F7F4EC] sm:rounded-3xl rounded-t-3xl shadow-2xl flex flex-col max-h-[88vh] sm:max-h-[80vh] overflow-hidden"
          >
            <div className="tricolor-rule" />
            <div className="px-5 pt-5 pb-3 space-y-4 border-b border-amber-100 bg-white">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-2xl text-amber-950 leading-tight">
                    {title || (fr ? "Où êtes-vous ?" : "Where are you?")}
                  </h2>
                  <p className="text-xs text-amber-800/70 mt-1">
                    {fr
                      ? "Nous vous montrons les prestataires, annonces et emplois de votre ville."
                      : "We'll show you providers, ads and jobs in your city."}
                  </p>
                </div>
                <button
                  onClick={onClose}
                  aria-label={fr ? "Fermer" : "Close"}
                  className="p-2 -mr-2 rounded-full text-amber-800 hover:bg-amber-50 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="relative">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-amber-600" />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={fr ? "Rechercher une ville ou une région…" : "Search a city or region…"}
                  className="w-full bg-[#F7F4EC] border border-amber-200 rounded-2xl py-3 pl-10 pr-4 text-sm text-amber-950 placeholder:text-amber-700/50 focus:outline-none focus:ring-2 focus:ring-amber-700/30"
                />
              </div>
              <button
                type="button"
                onClick={locate}
                disabled={locating}
                className="flex items-center gap-2 text-sm font-semibold text-amber-800 hover:text-amber-950 cursor-pointer disabled:opacity-60"
              >
                {locating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Crosshair className="w-4 h-4" />}
                {fr ? "Utiliser ma position" : "Use my location"}
              </button>
              {locateMsg && <p className="text-xs text-orange-700">{locateMsg}</p>}
            </div>

            <div className="overflow-y-auto px-3 py-3 space-y-5 overscroll-contain">
              {filtered ? (
                filtered.length === 0 ? (
                  <div className="text-center py-10 px-6 space-y-3">
                    <p className="text-sm text-amber-800">
                      {fr ? "Aucune ville trouvée pour" : "No city found for"} « {query} »
                    </p>
                    {query.trim().length >= 2 && (
                      <button
                        onClick={() => choose(query.trim())}
                        className="text-sm font-semibold text-amber-950 underline underline-offset-4 cursor-pointer"
                      >
                        {fr ? `Utiliser « ${query.trim()} » quand même` : `Use “${query.trim()}” anyway`}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    {filtered.map((c) => (
                      <CityRow key={c.name} name={c.name} region={c.region} />
                    ))}
                  </div>
                )
              ) : (
                <>
                  {allowAll && (
                    <button
                      type="button"
                      onClick={() => choose(ALL_CITIES)}
                      className={`w-full flex items-center justify-between px-4 py-3.5 rounded-2xl border transition-colors cursor-pointer ${
                        selected === ALL_CITIES
                          ? "bg-amber-900 border-amber-900 text-white"
                          : "bg-white border-amber-200 text-amber-950 hover:border-amber-400"
                      }`}
                    >
                      <span className="text-sm font-bold">{fr ? "Tout le Cameroun" : "All of Cameroon"}</span>
                      <span className="text-xs opacity-75">{fr ? "10 régions" : "10 regions"}</span>
                    </button>
                  )}

                  <div>
                    <p className="px-2 pb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-amber-700/70">
                      {fr ? "Villes principales" : "Major cities"}
                    </p>
                    <div className="flex flex-wrap gap-2 px-1">
                      {popular.map((c) => (
                        <button
                          key={c.name}
                          onClick={() => choose(c.name)}
                          className={`px-3.5 py-2 rounded-full text-sm font-semibold border transition-colors cursor-pointer ${
                            selected === c.name
                              ? "bg-amber-900 border-amber-900 text-white"
                              : "bg-white border-amber-200 text-amber-900 hover:border-amber-500"
                          }`}
                        >
                          {c.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  {groups.map(({ region, cities }) => (
                    <div key={region.id}>
                      <p className="px-2 pb-1 text-[11px] font-bold uppercase tracking-[0.14em] text-amber-700/70">
                        {fr ? region.nameFR : region.nameEN}
                      </p>
                      <div className="space-y-0.5">
                        {cities.map((c) => (
                          <CityRow key={c.name} name={c.name} region={c.region} />
                        ))}
                      </div>
                    </div>
                  ))}
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

interface CityChipProps {
  lang: "fr" | "en";
  variant?: "header" | "inline" | "dark";
  className?: string;
}

/** The compact "📍 Yaoundé ▾" control used in the header and page titles. */
export default function CityChip({ lang, variant = "header", className = "" }: CityChipProps) {
  const [open, setOpen] = useState(false);
  const city = useActiveCity();
  const fr = lang === "fr";
  const label = city === ALL_CITIES ? (fr ? "Tout le Cameroun" : "All Cameroon") : city;

  const styles = {
    header:
      "bg-amber-50 hover:bg-amber-100 border border-amber-200/70 text-amber-950 px-3 py-2 rounded-full text-xs sm:text-sm",
    inline: "text-amber-950 underline decoration-yellow-500 decoration-2 underline-offset-[6px] hover:decoration-amber-700",
    dark: "bg-white/10 hover:bg-white/20 border border-white/20 text-white px-3.5 py-2 rounded-full text-sm backdrop-blur",
  }[variant];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={fr ? `Ville : ${label}. Changer de ville` : `City: ${label}. Change city`}
        className={`inline-flex items-center gap-1.5 font-semibold transition-colors cursor-pointer max-w-[60vw] ${styles} ${className}`}
      >
        {variant !== "inline" && <MapPin className={`w-3.5 h-3.5 shrink-0 ${variant === "dark" ? "text-yellow-300" : "text-orange-600"}`} />}
        <span className="truncate">{label}</span>
        <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
      </button>
      <CityPickerSheet open={open} onClose={() => setOpen(false)} lang={lang} />
    </>
  );
}

interface CitySelectFieldProps {
  lang: "fr" | "en";
  value: string;
  onChange: (city: string) => void;
  required?: boolean;
  label?: string;
}

/** Form field version (registration, provider wizard). Opens the same sheet. */
export function CitySelectField({ lang, value, onChange, required, label }: CitySelectFieldProps) {
  const [open, setOpen] = useState(false);
  const fr = lang === "fr";
  return (
    <div>
      <label className="block text-xs font-bold text-amber-900 mb-1.5">
        {label || (fr ? "Votre ville" : "Your city")}
        {required && <span className="text-orange-600"> *</span>}
      </label>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full flex items-center justify-between gap-2 bg-[#F7F4EC] border border-amber-200 rounded-xl py-3 px-3.5 text-sm text-left text-amber-950 hover:border-amber-400 transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-2 min-w-0">
          <MapPin className="w-4 h-4 text-orange-600 shrink-0" />
          <span className={`truncate ${value ? "font-semibold" : "text-amber-700/50"}`}>
            {value || (fr ? "Choisir une ville" : "Choose a city")}
          </span>
        </span>
        <ChevronDown className="w-4 h-4 text-amber-700 shrink-0" />
      </button>
      <CityPickerSheet
        open={open}
        onClose={() => setOpen(false)}
        lang={lang}
        value={value}
        onSelect={onChange}
        allowAll={false}
        title={fr ? "Votre ville de résidence" : "Your city of residence"}
      />
    </div>
  );
}
