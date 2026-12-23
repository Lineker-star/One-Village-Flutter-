import React from "react";
import { Zap } from "lucide-react";
import { useActivityBadges } from "../lib/providerFeatures.ts";

// "Actif cette semaine" and "Répond vite" badges (server/providerFeatures.ts decides who gets them).
export default function ActivityBadges({ providerId, lang, size = "sm" }: { providerId: string; lang: "fr" | "en"; size?: "sm" | "md" }) {
  const { active, fast } = useActivityBadges();
  const fr = lang === "fr";
  const isActive = active.has(providerId);
  const isFast = fast.has(providerId);
  if (!isActive && !isFast) return null;
  const pill = size === "md" ? "text-[11px] px-2.5 py-1" : "text-[9.5px] px-2 py-0.5";
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {isActive && (
        <span
          className={`inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold ${pill}`}
          title={fr ? "A utilisé One Village ces 7 derniers jours" : "Used One Village in the last 7 days"}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" aria-hidden="true" />
          {fr ? "Actif cette semaine" : "Active this week"}
        </span>
      )}
      {isFast && (
        <span
          className={`inline-flex items-center gap-1 rounded-full bg-amber-50 text-amber-900 border border-amber-200 font-bold ${pill}`}
          title={fr ? "Répond en général en moins d'une heure" : "Usually replies within an hour"}
        >
          <Zap className="w-3 h-3" aria-hidden="true" />
          {fr ? "Répond vite" : "Replies fast"}
        </span>
      )}
    </span>
  );
}
