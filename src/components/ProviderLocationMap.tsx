import React, { useEffect, useState } from "react";
import { MapContainer, TileLayer, Marker, Circle } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { ExternalLink, Lock, MapPin, RefreshCw } from "lucide-react";
import { getProviderLocation, ProviderLocation } from "../lib/providerFeatures.ts";

// The real map on a provider's profile. The server decides the precision (exact pin, or only the
// ~1 km square the provider is in): see server/providerFeatures.ts.

const pin = L.divIcon({
  className: "",
  html: `<svg width="30" height="42" viewBox="0 0 30 42" xmlns="http://www.w3.org/2000/svg">
    <path d="M15 0C6.7 0 0 6.7 0 15c0 10.5 15 27 15 27s15-16.5 15-27C30 6.7 23.3 0 15 0z" fill="#B2482A" stroke="white" stroke-width="1.5"/>
    <circle cx="15" cy="15" r="5.5" fill="white"/></svg>`,
  iconSize: [30, 42],
  iconAnchor: [15, 42],
});

interface Props {
  providerId: string;
  lang: "fr" | "en";
  /** Neighbourhood and city, for the fallback search link. */
  placeLabel: string;
  isLoggedIn: boolean;
}

export default function ProviderLocationMap({ providerId, lang, placeLabel, isLoggedIn }: Props) {
  const fr = lang === "fr";
  const [loc, setLoc] = useState<ProviderLocation | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getProviderLocation(providerId).then((l) => {
      if (!alive) return;
      setLoc(l);
      setLoading(false);
    });
    return () => { alive = false; };
  }, [providerId, isLoggedIn]);

  const mapsUrl = loc?.exact
    ? `https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}` // opens directions from where you are
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placeLabel)}`;

  return (
    <div className="space-y-2.5">
      <div className="relative z-0 w-full h-52 rounded-2xl overflow-hidden border border-amber-200/75 bg-[#F7F4EC]">
        {loading ? (
          <div className="h-full flex items-center justify-center text-xs text-amber-800 gap-1.5">
            <RefreshCw className="w-4 h-4 animate-spin" /> {fr ? "Chargement de la carte…" : "Loading map…"}
          </div>
        ) : loc ? (
          <MapContainer
            center={[loc.lat, loc.lng]}
            zoom={loc.exact ? 16 : 14}
            scrollWheelZoom={false}
            dragging={!L.Browser.mobile}
            className="w-full h-full"
            attributionControl
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {loc.exact ? (
              <Marker position={[loc.lat, loc.lng]} icon={pin} />
            ) : (
              <Circle center={[loc.lat, loc.lng]} radius={loc.radiusM || 700} pathOptions={{ color: "#B2482A", weight: 2, fillOpacity: 0.15 }} />
            )}
          </MapContainer>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 text-xs text-amber-800 gap-1.5">
            <MapPin className="w-5 h-5 text-amber-700" />
            {fr ? "Ce prestataire n'a pas encore placé son emplacement sur la carte." : "This provider hasn't placed their location on the map yet."}
          </div>
        )}
      </div>

      {loc && (
        <p className="text-[10.5px] text-amber-800 leading-snug flex items-start gap-1.5">
          {loc.exact ? <MapPin className="w-3.5 h-3.5 shrink-0 mt-px text-amber-700" /> : <Lock className="w-3.5 h-3.5 shrink-0 mt-px text-amber-700" />}
          <span>
            {loc.exact
              ? (loc.own && !loc.address
                  ? (fr ? "Votre position exacte (vous seul la voyez si vous ne la partagez pas)." : "Your exact position (only you see it unless you share it).")
                  : loc.address || (fr ? "Emplacement indiqué par le prestataire." : "Location set by the provider."))
              : isLoggedIn
                ? (fr ? "Zone approximative (environ 1 km). Le prestataire n'affiche pas son adresse exacte : demandez-la lui par message." : "Approximate area (about 1 km). The provider doesn't show their exact address: ask them by message.")
                : (fr ? "Zone approximative (environ 1 km), pour protéger la vie privée du prestataire." : "Approximate area (about 1 km), to protect the provider's privacy.")}
          </span>
        </p>
      )}

      <button
        onClick={() => window.open(mapsUrl, "_blank", "noopener")}
        className="w-full py-2 bg-amber-50 hover:bg-amber-100/70 border border-amber-200/50 text-amber-950 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
      >
        <ExternalLink className="w-3.5 h-3.5" />
        {loc?.exact ? (fr ? "Itinéraire dans Google Maps" : "Directions in Google Maps") : (fr ? "Voir le quartier dans Google Maps" : "See the area in Google Maps")}
      </button>
    </div>
  );
}
