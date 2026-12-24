// Provider dashboard → "Complétez votre fiche": what the provider can still add (photo, banner,
// description, price, WhatsApp, work photos, languages), each with a button to where it is fixed.
// Hidden once everything is done.
import React from "react";
import { Check, ChevronRight, Sparkles } from "lucide-react";
import type { ServiceProvider } from "../types.ts";
import { profileStrength } from "../lib/profileStrength.ts";

export default function ProfileStrengthCard({ lang, provider, photoCount, onEditProfile }: {
  lang: "fr" | "en";
  provider: ServiceProvider;
  photoCount: number | null;
  onEditProfile?: () => void;
}) {
  if (photoCount == null) return null; // wait for the photo count, so the card doesn't jump
  const fr = lang === "fr";
  const s = profileStrength({
    avatarUrl: provider.avatarUrl, bannerUrl: provider.bannerUrl, description: provider.description,
    rateFCFA: provider.rateFCFA, whatsappNumber: provider.whatsappNumber, phone: provider.phone,
    languages: provider.languages, photoCount,
  });
  if (s.done === s.total) return null;
  const todo = s.items.filter((i) => !i.done);
  const goShowcase = () => document.getElementById("ma-vitrine")?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <section className="bg-white border border-amber-100 rounded-3xl p-5 sm:p-6 shadow-sm space-y-4" aria-labelledby="profile-strength-title">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 id="profile-strength-title" className="font-black text-amber-950 text-sm uppercase tracking-wider flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-600" aria-hidden />
            {fr ? "Complétez votre fiche" : "Complete your profile"}
          </h3>
          <p className="text-[12px] text-amber-800/80 mt-0.5">
            {fr
              ? `${s.done} sur ${s.total} faits. Une fiche complète inspire confiance et reçoit plus de contacts.`
              : `${s.done} of ${s.total} done. A complete profile builds trust and gets more contacts.`}
          </p>
        </div>
        <span className="font-serif font-bold text-2xl tabular-nums text-amber-950 shrink-0">{s.percent} %</span>
      </div>

      <div className="h-2 rounded-full bg-amber-100 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.percent}
        aria-label={fr ? "Fiche complétée" : "Profile completed"}>
        <div className="h-full rounded-full bg-emerald-600 transition-all" style={{ width: `${s.percent}%` }} />
      </div>

      <ul className="divide-y divide-amber-50">
        {todo.map((i) => {
          const action = i.where === "showcase" ? goShowcase : onEditProfile;
          return (
            <li key={i.key} className="py-2.5 flex items-center gap-3">
              <span className="w-5 h-5 rounded-full border-2 border-amber-300 shrink-0" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold text-amber-950">{i.label[lang]}</p>
                <p className="text-[11px] text-amber-800/80">{i.why[lang]}</p>
              </div>
              {action && (
                <button type="button" onClick={action}
                  className="inline-flex items-center gap-0.5 text-[12px] font-bold text-emerald-800 hover:text-emerald-900 rounded-lg px-2 py-1.5 cursor-pointer shrink-0">
                  {i.where === "showcase" ? (fr ? "Ajouter" : "Add") : (fr ? "Modifier" : "Edit")}
                  <ChevronRight className="w-4 h-4" aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {s.done > 0 && (
        <p className="text-[11px] text-amber-800/70 flex flex-wrap gap-x-3 gap-y-1">
          {s.items.filter((i) => i.done).map((i) => (
            <span key={i.key} className="inline-flex items-center gap-1"><Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden />{i.label[lang]}</span>
          ))}
        </p>
      )}
    </section>
  );
}
