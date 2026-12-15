import React, { useMemo } from "react";
import { MapContainer, TileLayer, Marker, Popup, useMapEvents, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

interface BertouaMapProps {
  lat: number;
  lng: number;
  onChange: (lat: number, lng: number) => void;
  lang: "fr" | "en";
}

// Custom pin icons built from inline SVG so we never depend on Leaflet's default marker image
// paths, which routinely 404 under Vite/webpack bundlers unless manually re-pointed.
function pinIcon(color: string) {
  return L.divIcon({
    className: "",
    html: `<svg width="30" height="42" viewBox="0 0 30 42" xmlns="http://www.w3.org/2000/svg">
      <path d="M15 0C6.7 0 0 6.7 0 15c0 10.5 15 27 15 27s15-16.5 15-27C30 6.7 23.3 0 15 0z" fill="${color}" stroke="white" stroke-width="1.5"/>
      <circle cx="15" cy="15" r="5.5" fill="white"/>
    </svg>`,
    iconSize: [30, 42],
    iconAnchor: [15, 42],
    popupAnchor: [0, -38],
  });
}

const providerPin = pinIcon("#B2482A"); // clay
const landmarkPin = pinIcon("#1E5B40"); // forest

const LANDMARKS = [
  { name: "Marché Mokolo", lat: 4.5798, lng: 13.6804 },
  { name: "Gare de Tigaza", lat: 4.5751, lng: 13.686 },
  { name: "Carrefour Kano", lat: 4.5772, lng: 13.6862 },
  { name: "Champs de Ndouan", lat: 4.574, lng: 13.679 },
];

// The map is used for every city now; when the pin jumps far (e.g. a different city was chosen),
// pan the view to follow it. Small drags/clicks don't move the viewport.
function FollowPin({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  React.useEffect(() => {
    const c = map.getCenter();
    if (Math.abs(c.lat - lat) > 0.05 || Math.abs(c.lng - lng) > 0.05) map.setView([lat, lng], 14);
  }, [lat, lng, map]);
  return null;
}

function ClickToMove({ onChange }: { onChange: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      onChange(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

export default function BertouaMap({ lat, lng, onChange, lang }: BertouaMapProps) {
  const center = useMemo<[number, number]>(() => [lat, lng], [lat, lng]);

  return (
    <div className="w-full h-64 sm:h-72 rounded-2xl overflow-hidden border border-amber-200 shadow-inner relative z-0">
      <MapContainer center={center} zoom={15} scrollWheelZoom={false} className="w-full h-full">
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <ClickToMove onChange={onChange} />
        <FollowPin lat={lat} lng={lng} />

        {Math.abs(lat - 4.577) < 0.2 && Math.abs(lng - 13.684) < 0.2 && LANDMARKS.map((lm) => (
          <Marker key={lm.name} position={[lm.lat, lm.lng]} icon={landmarkPin}>
            <Popup>{lm.name}</Popup>
          </Marker>
        ))}

        <Marker
          position={[lat, lng]}
          icon={providerPin}
          draggable
          eventHandlers={{
            dragend: (e) => {
              const marker = e.target;
              const pos = marker.getLatLng();
              onChange(pos.lat, pos.lng);
            },
          }}
        >
          <Popup>{lang === "fr" ? "Votre emplacement" : "Your location"}</Popup>
        </Marker>
      </MapContainer>
    </div>
  );
}
