import React, { useEffect, useRef, useState } from "react";
import { Camera, Check, ImagePlus, Lock, MapPin, RefreshCw, Trash2 } from "lucide-react";
import {
  addPortfolioPhoto, deletePortfolioPhoto, getMyShowExactLocation, listPortfolio, MAX_PORTFOLIO_PHOTOS,
  PortfolioItem, setMyShowExactLocation, updatePortfolioCaption,
} from "../lib/providerFeatures.ts";

// "Ma vitrine" in the provider dashboard: work photos and how precisely the map shows the provider.
export default function ProviderShowcaseManager({ providerId, lang, onCount }: { providerId: string; lang: "fr" | "en"; onCount?: (n: number) => void }) {
  const fr = lang === "fr";
  const [items, setItems] = useState<PortfolioItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [caption, setCaption] = useState("");
  const [captions, setCaptions] = useState<Record<string, string>>({});
  const [savedId, setSavedId] = useState<string | null>(null);
  const [exact, setExact] = useState<boolean | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([listPortfolio(providerId), getMyShowExactLocation(providerId)]).then(([list, ex]) => {
      if (!alive) return;
      setItems(list);
      setCaptions(Object.fromEntries(list.map((i) => [i.id, i.caption])));
      setExact(ex);
      setLoading(false);
    });
    return () => { alive = false; };
  }, [providerId]);

  // Tells the dashboard how many work photos there are (for "Complétez votre fiche").
  useEffect(() => { if (!loading) onCount?.(items.length); }, [loading, items.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError("");
    setBusy(true);
    try {
      const room = MAX_PORTFOLIO_PHOTOS - items.length;
      const list = Array.from(files).slice(0, Math.max(0, room));
      if (!list.length) throw new Error(fr ? `Limite de ${MAX_PORTFOLIO_PHOTOS} photos atteinte.` : `Limit of ${MAX_PORTFOLIO_PHOTOS} photos reached.`);
      const added: PortfolioItem[] = [];
      for (const f of list) added.push(await addPortfolioPhoto(providerId, f, list.length === 1 ? caption : ""));
      setItems((prev) => [...added.reverse(), ...prev]);
      setCaptions((prev) => ({ ...prev, ...Object.fromEntries(added.map((i) => [i.id, i.caption])) }));
      setCaption("");
    } catch (e: any) {
      setError(e?.message || (fr ? "Envoi impossible." : "Upload failed."));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const remove = async (it: PortfolioItem) => {
    if (!window.confirm(fr ? "Retirer cette photo de votre profil ?" : "Remove this photo from your profile?")) return;
    setError("");
    try {
      await deletePortfolioPhoto(it);
      setItems((prev) => prev.filter((x) => x.id !== it.id));
    } catch (e: any) {
      setError(e?.message || (fr ? "Suppression impossible." : "Could not delete."));
    }
  };

  const saveCaption = async (it: PortfolioItem) => {
    const next = (captions[it.id] || "").trim();
    if (next === it.caption) return;
    try {
      await updatePortfolioCaption(it.id, next);
      setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, caption: next } : x)));
      setSavedId(it.id);
      setTimeout(() => setSavedId(null), 1500);
    } catch (e: any) {
      setError(e?.message || "");
    }
  };

  const toggleExact = async () => {
    if (exact === null) return;
    const next = !exact;
    setExact(next);
    try {
      await setMyShowExactLocation(providerId, next);
    } catch (e: any) {
      setExact(!next);
      setError(e?.message || (fr ? "Réglage impossible." : "Could not save."));
    }
  };

  return (
    <div id="ma-vitrine" className="bg-white border border-amber-100 rounded-3xl p-5 sm:p-6 shadow-sm space-y-5 scroll-mt-24">
      <div>
        <h4 className="font-black text-amber-950 text-sm flex items-center gap-2"><Camera className="w-4 h-4 text-amber-700" />{fr ? "Ma vitrine" : "My showcase"}</h4>
        <p className="text-xs text-amber-800 mt-1">
          {fr
            ? "Montrez vos vraies réalisations : elles apparaissent sur votre profil public. Photos de votre propre travail uniquement, sans visage ni information privée de vos clients."
            : "Show your real work: photos appear on your public profile. Only photos of your own work, without clients' faces or private details."}
        </p>
      </div>

      {error && <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl p-3 text-xs font-bold">{error}</div>}

      {loading ? (
        <div className="text-xs text-amber-800 flex items-center gap-1.5"><RefreshCw className="w-4 h-4 animate-spin" />{fr ? "Chargement…" : "Loading…"}</div>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={caption}
              onChange={(e) => setCaption(e.target.value.slice(0, 140))}
              placeholder={fr ? "Légende (facultatif) : ex. Carrelage d'une douche" : "Caption (optional): e.g. Shower tiling"}
              className="flex-1 bg-[#F7F4EC] border border-amber-200 rounded-xl px-3 py-2.5 text-xs text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-600"
              maxLength={140}
            />
            <button
              onClick={() => fileRef.current?.click()}
              disabled={busy || items.length >= MAX_PORTFOLIO_PHOTOS}
              className="inline-flex items-center justify-center gap-2 bg-amber-800 hover:bg-amber-900 disabled:opacity-50 text-white font-bold text-xs px-4 py-2.5 rounded-xl cursor-pointer"
            >
              {busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4" />}
              {busy ? (fr ? "Envoi…" : "Uploading…") : (fr ? "Ajouter des photos" : "Add photos")}
            </button>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => onFiles(e.target.files)} />
          </div>
          <p className="text-[10px] text-amber-800/80">
            {items.length} / {MAX_PORTFOLIO_PHOTOS} {fr ? "photos · JPEG, PNG ou WebP · réduites automatiquement avant l'envoi" : "photos · JPEG, PNG or WebP · resized automatically before upload"}
          </p>

          {items.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {items.map((it) => (
                <div key={it.id} className="border border-amber-100 rounded-2xl overflow-hidden bg-[#F7F4EC]/40">
                  <div className="relative aspect-square">
                    <img src={it.url} alt={it.caption || ""} loading="lazy" className="w-full h-full object-cover" />
                    <button
                      onClick={() => remove(it)}
                      className="absolute top-1.5 right-1.5 bg-white/90 hover:bg-white text-red-700 rounded-full p-1.5 shadow cursor-pointer"
                      aria-label={fr ? "Supprimer la photo" : "Delete photo"}
                    ><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                  <div className="p-1.5 flex items-center gap-1">
                    <input
                      value={captions[it.id] ?? ""}
                      onChange={(e) => setCaptions((p) => ({ ...p, [it.id]: e.target.value.slice(0, 140) }))}
                      onBlur={() => saveCaption(it)}
                      placeholder={fr ? "Légende" : "Caption"}
                      aria-label={fr ? "Légende de la photo" : "Photo caption"}
                      className="flex-1 min-w-0 bg-transparent text-[10.5px] text-amber-950 px-1.5 py-1 rounded focus:outline-none focus:bg-white"
                    />
                    {savedId === it.id && <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="border-t border-amber-50 pt-4 flex items-start justify-between gap-4">
            <div className="text-xs text-amber-900">
              <p className="font-bold flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-amber-700" />{fr ? "Position sur la carte" : "Position on the map"}</p>
              <p className="text-amber-800 mt-1 flex items-start gap-1">
                {!exact && <Lock className="w-3 h-3 mt-0.5 shrink-0" />}
                {exact
                  ? (fr ? "Les membres connectés voient votre emplacement exact et votre adresse. Les visiteurs non connectés voient seulement la zone (environ 1 km)." : "Signed-in members see your exact location and address. Signed-out visitors only see the area (about 1 km).")
                  : (fr ? "Tout le monde voit seulement la zone où vous êtes (environ 1 km). Activez si vous recevez des clients à une adresse fixe (atelier, boutique)." : "Everyone only sees your area (about 1 km). Turn on if clients come to a fixed address (workshop, shop).")}
              </p>
            </div>
            <button
              role="switch"
              aria-checked={!!exact}
              aria-label={fr ? "Afficher ma position exacte aux membres" : "Show my exact location to members"}
              onClick={toggleExact}
              disabled={exact === null}
              className={`relative shrink-0 w-11 h-6 rounded-full transition-colors cursor-pointer ${exact ? "bg-emerald-600" : "bg-amber-200"}`}
            >
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${exact ? "translate-x-5" : ""}`} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
