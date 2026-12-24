// Home → "Vus récemment": the providers this device opened lately, one tap to go back to them.
// The list lives on the device only (src/lib/recentProviders.ts).
import React from "react";
import { History, User, X } from "lucide-react";
import type { ServiceProvider } from "../types.ts";
import { clearRecentProviders, useRecentProviders } from "../lib/recentProviders.ts";

export default function RecentlyViewedStrip({ lang, providers, excludeId, onOpen }: {
  lang: "fr" | "en";
  providers: ServiceProvider[];
  excludeId?: string;
  onOpen: (p: ServiceProvider) => void;
}) {
  const ids = useRecentProviders();
  const fr = lang === "fr";
  const byId = new Map(providers.map((p) => [p.id, p]));
  const list = ids.map((id) => byId.get(id)).filter((p): p is ServiceProvider => !!p && p.id !== excludeId);
  if (!list.length) return null;

  return (
    <section aria-labelledby="recent-title" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="recent-title" className="text-[13px] font-semibold text-amber-950 inline-flex items-center gap-1.5">
          <History className="w-4 h-4 text-amber-700" aria-hidden />
          {fr ? "Vus récemment" : "Recently viewed"}
        </h3>
        <button type="button" onClick={clearRecentProviders}
          className="text-[11px] font-medium text-amber-800/70 hover:text-amber-950 inline-flex items-center gap-0.5 cursor-pointer px-1.5 py-1">
          <X className="w-3.5 h-3.5" aria-hidden />{fr ? "Effacer" : "Clear"}
        </button>
      </div>
      <ul className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 snap-x">
        {list.map((p) => (
          <li key={p.id} className="snap-start shrink-0">
            <button type="button" onClick={() => onOpen(p)}
              className="flex items-center gap-2 bg-white ring-1 ring-amber-900/10 hover:ring-amber-900/25 rounded-full pl-1 pr-3.5 py-1 max-w-[220px] cursor-pointer transition-shadow">
              <span className="w-8 h-8 rounded-full bg-amber-50 overflow-hidden flex items-center justify-center shrink-0">
                {p.avatarUrl
                  ? <img src={p.avatarUrl} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" loading="lazy" />
                  : <User className="w-4 h-4 text-amber-700/70" aria-hidden />}
              </span>
              <span className="text-[13px] font-medium text-amber-950 truncate">{p.businessName || p.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
