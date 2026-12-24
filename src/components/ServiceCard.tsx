import React, { useState } from "react";
import { ServiceProvider } from "../types.ts";
import { CATEGORY_DETAILS } from "../data/bertouaData.ts";
import { ALL_NEIGHBORHOODS } from "../data/cameroonCities.ts";
import { toTitleCase } from "../lib/textFormat.ts";
import { toggleFavorite, useFavorites } from "../lib/favorites.ts";
import ActivityBadges from "./ActivityBadges.tsx";
import { BadgeCheck, Calendar, Heart, Lock, MapPin, MessageSquare, Share2, Star, TrendingUp } from "lucide-react";

interface ServiceCardProps {
  key?: string;
  provider: ServiceProvider;
  lang: "fr" | "en";
  onBook: () => void;
  onChat: () => void;
  onGetService: () => void;
  onViewProfile: () => void;
  isLoggedIn: boolean;
}

// Deterministic, palette-consistent avatar colours (forest / clay / saffron family).
const AVATAR_TONES = [
  "bg-amber-800 text-amber-50",
  "bg-orange-700 text-orange-50",
  "bg-yellow-600 text-amber-950",
  "bg-amber-600 text-white",
  "bg-orange-900 text-orange-50",
  "bg-amber-950 text-yellow-300",
];

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export default function ServiceCard({ provider, lang, onBook, onChat, onGetService, onViewProfile, isLoggedIn }: ServiceCardProps) {
  const fr = lang === "fr";
  const cat = CATEGORY_DETAILS[provider.category as keyof typeof CATEGORY_DETAILS];
  const neighborhood = ALL_NEIGHBORHOODS.find((n) => n.id === provider.neighborhoodId);
  const place = [neighborhood ? neighborhood.name : toTitleCase(provider.neighborhoodId), provider.city].filter(Boolean).join(", ");
  const favorites = useFavorites();
  const saved = favorites.includes(provider.id);
  const [shared, setShared] = useState(false);

  const tone = AVATAR_TONES[(provider.name.charCodeAt(0) + (provider.name.charCodeAt(1) || 0)) % AVATAR_TONES.length];
  const isTrending = (provider.bookingsCount || 0) > 30;
  const hasPrice = (provider.rateFCFA || 0) > 0;
  // Guests may browse profiles freely ("explore first"); booking and chat stay behind sign-in.
  const openProfile = onViewProfile;
  void onGetService;

  const share = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const url = `${window.location.origin}/?providerId=${provider.id}`;
    const text = fr
      ? `${provider.businessName || provider.name} — ${cat?.nameFR || "prestataire"} à ${provider.city || ""} sur One Village`
      : `${provider.businessName || provider.name} — ${cat?.nameEN || "provider"} in ${provider.city || ""} on One Village`;
    try {
      if ((navigator as any).share) {
        await (navigator as any).share({ title: "One Village", text, url });
      } else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        setShared(true);
        setTimeout(() => setShared(false), 1800);
      }
    } catch {
      /* user cancelled */
    }
  };

  const avatar = (size: string) =>
    provider.avatarUrl ? (
      <img src={provider.avatarUrl} alt="" loading="lazy" className={`${size} rounded-2xl object-cover bg-amber-50 shrink-0`} />
    ) : (
      <span className={`${size} rounded-2xl flex items-center justify-center font-display text-lg shrink-0 ${tone}`}>{initials(provider.name)}</span>
    );

  return (
    <div id={`provider-card-${provider.id}`} className="h-full">
    {/* Phones: one dense, tappable row per provider (like a native list) — five fit on one screen. */}
    <article
      onClick={openProfile}
      className="sm:hidden flex items-center gap-3 bg-white rounded-[22px] ring-1 ring-amber-900/[0.07] p-3 pr-2 active:scale-[0.99] active:bg-amber-50/60 transition cursor-pointer"
    >
      {avatar("w-[60px] h-[60px]")}
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold text-amber-950 text-[15px] leading-tight flex items-center gap-1">
          <span className="truncate">{provider.businessName || provider.name}</span>
          {provider.verified && <BadgeCheck className="w-4 h-4 text-amber-600 shrink-0" />}
        </h3>
        <p className="text-[12px] text-amber-800/70 truncate mt-0.5">
          {cat ? (fr ? cat.nameFR : cat.nameEN) : ""}{cat && place ? " · " : ""}{place}
        </p>
        <div className="mt-1.5 flex items-center gap-2 text-[12px]">
          {/* No reviews yet: "Nouveau", never a made-up 5 stars. */}
          {provider.reviewCount > 0 ? (
            <span className="inline-flex items-center gap-0.5 font-semibold text-amber-950">
              <Star className="w-3.5 h-3.5 fill-yellow-400 text-yellow-400" />
              {provider.rating.toFixed(1)}
              <span className="font-normal text-amber-800/50">({provider.reviewCount})</span>
            </span>
          ) : (
            <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 rounded-full px-2 py-0.5">{fr ? "Nouveau" : "New"}</span>
          )}
          {hasPrice && (
            <span className="text-amber-950 font-semibold truncate">
              {provider.rateFCFA.toLocaleString("fr-FR")} F<span className="font-normal text-amber-800/55">/{provider.rateUnit}</span>
            </span>
          )}
          {isTrending && <TrendingUp className="w-3.5 h-3.5 text-[#B2482A] shrink-0" />}
        </div>
        <div className="mt-1 empty:hidden">
          <ActivityBadges providerId={provider.id} lang={lang} />
        </div>
      </div>
      <button
        onClick={(e) => {
          e.stopPropagation();
          toggleFavorite(provider.id);
        }}
        aria-pressed={saved}
        aria-label={saved ? (fr ? "Retirer des favoris" : "Remove from saved") : fr ? "Ajouter aux favoris" : "Save"}
        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition active:scale-90 ${saved ? "text-orange-600" : "text-amber-800/40"}`}
      >
        <Heart className={`w-5 h-5 ${saved ? "fill-current" : ""}`} />
      </button>
    </article>

    <article
      className="hidden sm:flex group bg-white rounded-3xl ring-1 ring-amber-900/8 shadow-[var(--shadow-soft)] card-lift flex-col overflow-hidden h-full"
    >
      {/* Cover */}
      <div className="relative h-28 shrink-0 cursor-pointer overflow-hidden" onClick={openProfile}>
        {provider.bannerUrl ? (
          <img src={provider.bannerUrl} alt="" loading="lazy" className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.04]" />
        ) : (
          <div className="w-full h-full bg-amber-900 weave" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/25 to-transparent" />
        <div className="absolute top-3 left-3 flex gap-1.5">
          {cat && (
            <span className="text-[10px] font-semibold bg-white/90 backdrop-blur text-amber-950 px-2.5 py-1 rounded-full">
              {fr ? cat.nameFR : cat.nameEN}
            </span>
          )}
          {isTrending && (
            <span className="text-[10px] font-semibold bg-yellow-400 text-amber-950 px-2.5 py-1 rounded-full inline-flex items-center gap-1">
              <TrendingUp className="w-3 h-3" /> {fr ? "Populaire" : "Popular"}
            </span>
          )}
        </div>
        <div className="absolute top-2.5 right-2.5 flex gap-1.5">
          <button
            onClick={share}
            aria-label={fr ? "Partager" : "Share"}
            className="w-8 h-8 rounded-full bg-white/90 backdrop-blur text-amber-900 hover:bg-white flex items-center justify-center cursor-pointer transition-colors"
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(provider.id);
            }}
            aria-pressed={saved}
            aria-label={saved ? (fr ? "Retirer des favoris" : "Remove from saved") : fr ? "Ajouter aux favoris" : "Save"}
            className={`w-8 h-8 rounded-full backdrop-blur flex items-center justify-center cursor-pointer transition-all active:scale-90 ${
              saved ? "bg-orange-600 text-white" : "bg-white/90 text-amber-900 hover:bg-white"
            }`}
          >
            <Heart className={`w-3.5 h-3.5 ${saved ? "fill-current" : ""}`} />
          </button>
        </div>
        {shared && (
          <span className="absolute bottom-2 right-3 text-[10px] font-semibold bg-amber-950 text-white px-2 py-1 rounded-full">
            {fr ? "Lien copié" : "Link copied"}
          </span>
        )}
      </div>

      <div className="px-5 pb-5 -mt-7 relative flex flex-col flex-1">
        {/* Identity */}
        <div className="flex items-end justify-between gap-3">
          {provider.avatarUrl ? (
            <img src={provider.avatarUrl} alt="" className="w-14 h-14 rounded-2xl object-cover ring-4 ring-white bg-white" />
          ) : (
            <span className={`w-14 h-14 rounded-2xl ring-4 ring-white flex items-center justify-center font-display text-xl ${tone}`}>
              {initials(provider.name)}
            </span>
          )}
          <div className="text-right pb-0.5 whitespace-nowrap">
            {hasPrice ? (
              <span className="inline-flex items-baseline gap-1">
                <span className="font-display text-lg text-amber-950 leading-none">
                  {provider.rateFCFA.toLocaleString("fr-FR")} <span className="text-xs font-sans">F</span>
                </span>
                <span className="text-[11px] text-amber-800/60">/ {provider.rateUnit}</span>
              </span>
            ) : (
              <span className="text-xs text-amber-800/70">{fr ? "Prix à discuter" : "Price on request"}</span>
            )}
          </div>
        </div>

        <button onClick={openProfile} className="mt-3 text-left cursor-pointer">
          <h3 className="font-bold text-amber-950 text-[15px] leading-snug flex items-center gap-1.5">
            <span className="truncate">{provider.businessName || provider.name}</span>
            {provider.verified && <BadgeCheck className="w-4 h-4 text-amber-600 shrink-0" aria-label={fr ? "Vérifié" : "Verified"} />}
          </h3>
          {provider.businessName && <p className="text-xs text-amber-800/70 truncate">{provider.name}</p>}
        </button>

        <div className="mt-2 flex items-center gap-3 text-xs text-amber-800/80">
          <span className="inline-flex items-center gap-1 min-w-0">
            <MapPin className="w-3.5 h-3.5 text-orange-600 shrink-0" />
            <span className="truncate">{place || "—"}</span>
          </span>
          {provider.reviewCount > 0 ? (
            <span className="inline-flex items-center gap-1 shrink-0 font-semibold text-amber-950">
              <Star className="w-3.5 h-3.5 fill-yellow-400 text-yellow-400" />
              {provider.rating.toFixed(1)}
              <span className="font-normal text-amber-800/55">({provider.reviewCount})</span>
            </span>
          ) : (
            <span className="shrink-0 text-[11px] font-semibold text-emerald-800 bg-emerald-50 rounded-full px-2 py-0.5">{fr ? "Nouveau" : "New"}</span>
          )}
        </div>
        <div className="mt-2 empty:hidden">
          <ActivityBadges providerId={provider.id} lang={lang} />
        </div>

        {provider.description && (
          <p className="mt-3 text-[13px] text-amber-900/80 leading-relaxed line-clamp-2">{provider.description}</p>
        )}

        {provider.languages?.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {provider.languages.slice(0, 4).map((l) => (
              <span key={l} className="text-[10px] font-medium text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full">
                {l}
              </span>
            ))}
          </div>
        )}

        <div className="mt-auto pt-5">
          {!isLoggedIn ? (
            <button
              onClick={onGetService}
              className="w-full py-3 bg-amber-950 hover:bg-amber-900 text-white font-semibold rounded-2xl text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Lock className="w-4 h-4 shrink-0 text-yellow-400" />
              {fr ? "Se connecter pour contacter" : "Sign in to contact"}
            </button>
          ) : (
            <div className="flex gap-2">
              <button
                onClick={onChat}
                className="flex-1 py-2.5 ring-1 ring-amber-900/15 text-amber-950 hover:bg-amber-50 font-semibold rounded-2xl text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <MessageSquare className="w-4 h-4" />
                {fr ? "Écrire" : "Message"}
              </button>
              <button
                onClick={onBook}
                className="flex-1 py-2.5 bg-[#E8A317] hover:bg-[#F2B840] text-amber-950 font-semibold rounded-2xl text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Calendar className="w-4 h-4" />
                {fr ? "Réserver" : "Book"}
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
    </div>
  );
}
