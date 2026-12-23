import React, { useEffect, useState } from "react";
import { Camera, ChevronLeft, ChevronRight, X } from "lucide-react";
import { listPortfolio, PortfolioItem } from "../lib/providerFeatures.ts";

// "Réalisations": photos the provider uploaded of their own work (never stock photos).
export default function PortfolioGallery({ providerId, lang, isOwn }: { providerId: string; lang: "fr" | "en"; isOwn: boolean }) {
  const fr = lang === "fr";
  const [items, setItems] = useState<PortfolioItem[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    listPortfolio(providerId).then((x) => alive && setItems(x));
    return () => { alive = false; };
  }, [providerId]);

  useEffect(() => {
    if (open === null || !items) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      if (e.key === "ArrowRight") setOpen((i) => (i === null ? i : (i + 1) % items.length));
      if (e.key === "ArrowLeft") setOpen((i) => (i === null ? i : (i - 1 + items.length) % items.length));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, items]);

  if (!items) return null;
  if (items.length === 0 && !isOwn) return null;

  const current = open !== null ? items[open] : null;

  return (
    <div className="bg-white border border-amber-100 rounded-3xl p-6 sm:p-8 shadow-sm space-y-4">
      <div className="flex justify-between items-center border-b border-amber-50 pb-3">
        <h3 className="font-black text-amber-950 text-sm uppercase tracking-wider flex items-center gap-2">
          <Camera className="w-4 h-4 text-amber-700" />
          {fr ? "Réalisations" : "Past work"}
        </h3>
        {items.length > 0 && (
          <span className="text-[10px] text-amber-800 font-bold">{items.length} {fr ? "photo(s)" : "photo(s)"}</span>
        )}
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-amber-800 text-center py-4">
          {fr
            ? "Vous n'avez pas encore de photos de vos travaux. Ajoutez-en depuis Mon espace → Prestataire → Ma vitrine : les clients font davantage confiance à un profil illustré."
            : "You have no photos of your work yet. Add some from My space → Provider → My showcase: clients trust a profile with photos more."}
        </p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {items.map((it, i) => (
            <button
              key={it.id}
              onClick={() => setOpen(i)}
              className="group relative aspect-square rounded-2xl overflow-hidden border border-amber-100 bg-amber-50 cursor-pointer"
              aria-label={it.caption || (fr ? `Photo ${i + 1}` : `Photo ${i + 1}`)}
            >
              <img src={it.url} alt={it.caption || ""} loading="lazy" className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
              {it.caption && (
                <span className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/70 to-transparent text-white text-[10px] font-semibold px-2 py-1.5 text-left line-clamp-2">
                  {it.caption}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {current && (
        <div className="fixed inset-0 z-[9999] bg-black/85 flex items-center justify-center p-4" onClick={() => setOpen(null)} role="dialog" aria-modal="true">
          <button className="absolute top-4 right-4 text-white bg-white/10 hover:bg-white/20 rounded-full p-2 cursor-pointer" aria-label={fr ? "Fermer" : "Close"}>
            <X className="w-5 h-5" />
          </button>
          {items.length > 1 && (
            <>
              <button
                onClick={(e) => { e.stopPropagation(); setOpen((open! - 1 + items.length) % items.length); }}
                className="absolute left-3 text-white bg-white/10 hover:bg-white/20 rounded-full p-2 cursor-pointer" aria-label={fr ? "Précédente" : "Previous"}
              ><ChevronLeft className="w-6 h-6" /></button>
              <button
                onClick={(e) => { e.stopPropagation(); setOpen((open! + 1) % items.length); }}
                className="absolute right-3 text-white bg-white/10 hover:bg-white/20 rounded-full p-2 cursor-pointer" aria-label={fr ? "Suivante" : "Next"}
              ><ChevronRight className="w-6 h-6" /></button>
            </>
          )}
          <figure className="max-w-3xl w-full space-y-2" onClick={(e) => e.stopPropagation()}>
            <img src={current.url} alt={current.caption || ""} className="max-h-[78vh] w-auto mx-auto rounded-xl object-contain" />
            {current.caption && <figcaption className="text-center text-white text-sm">{current.caption}</figcaption>}
          </figure>
        </div>
      )}
    </div>
  );
}
