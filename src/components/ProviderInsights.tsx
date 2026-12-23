// Provider dashboard → "Votre visibilité": the provider's own real numbers for the last 30 days
// (profile views, contact taps, conversations, bookings, this week's rank). Data from
// /api/me/provider-stats (server/providerStats.ts); visitors are never identified.
import React, { useEffect, useState } from "react";
import { providerShareUrl } from "../lib/share.ts";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Check, Eye, MessageCircle, Phone, Share2, TrendingUp, Zap } from "lucide-react";
import { getMyProviderStats, type MyProviderStats } from "../lib/providerStats.ts";

const BAR = "#257de0";

function Change({ cur, prev, lang }: { cur: number; prev: number; lang: "fr" | "en" }) {
  if (!prev) return <span className="text-[11px] text-amber-800/60">{cur ? (lang === "fr" ? "nouveau" : "new") : "—"}</span>;
  const pct = Math.round(((cur - prev) / prev) * 100);
  const Icon = pct > 0 ? ArrowUpRight : pct < 0 ? ArrowDownRight : ArrowRight;
  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] text-amber-900/80">
      <Icon className="w-3.5 h-3.5" aria-hidden />{pct > 0 ? "+" : ""}{pct} % {lang === "fr" ? "vs 30 jours avant" : "vs previous 30 days"}
    </span>
  );
}

export default function ProviderInsights({ lang, providerId }: { lang: "fr" | "en"; providerId: string }) {
  const [s, setS] = useState<MyProviderStats | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    getMyProviderStats().then((r) => (r ? setS(r) : setFailed(true)));
  }, []);
  const fr = lang === "fr";
  if (failed) return null;
  if (!s) return <div className="h-40 bg-white border border-amber-100 rounded-3xl animate-pulse" aria-hidden />;

  const max = Math.max(1, ...s.days.map((d) => d.views));
  const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(fr ? "fr-FR" : "en-GB", { day: "numeric", month: "short" });
  // /p/<id>: a link with a preview (name, trade, photo) in WhatsApp and Facebook.
  const shareUrl = providerShareUrl(providerId);
  const share = async () => {
    const text = fr ? "Retrouvez mes services sur One Village :" : "Find my services on One Village:";
    try {
      if (navigator.share) await navigator.share({ title: "One Village", text, url: shareUrl });
      else window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${shareUrl}`)}`, "_blank", "noopener");
    } catch { /* cancelled */ }
  };

  const replyDelay = (min: number, isFr: boolean) =>
    min < 60 ? `${Math.max(1, Math.round(min))} min` : min < 1440 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} ${isFr ? "j" : "d"}`;

  const tiles = [
    { icon: Eye, label: fr ? "Vues de votre fiche" : "Profile views", cur: s.last30.views, prev: s.previous30.views },
    { icon: Phone, label: fr ? "Contacts" : "Contacts", cur: s.last30.contacts, prev: s.previous30.contacts,
      sub: `WhatsApp ${s.contactsByKind.whatsapp} · ${fr ? "appel" : "call"} ${s.contactsByKind.call} · message ${s.contactsByKind.message}` },
    { icon: MessageCircle, label: fr ? "Conversations" : "Conversations", cur: s.last30.chats, prev: s.previous30.chats },
    { icon: TrendingUp, label: fr ? "Réservations" : "Bookings", cur: s.last30.bookings, prev: s.previous30.bookings },
  ];

  return (
    <section className="bg-white border border-amber-100 rounded-3xl p-5 sm:p-6 shadow-sm space-y-4" aria-labelledby="provider-insights-title">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
        <div>
          <h3 id="provider-insights-title" className="font-black text-amber-950 text-sm uppercase tracking-wider">
            {fr ? "Votre visibilité — 30 derniers jours" : "Your visibility — last 30 days"}
          </h3>
          <p className="text-[12px] text-amber-800/70 mt-0.5">
            {s.weekRank
              ? fr ? `Cette semaine, vous êtes n° ${s.weekRank} sur ${s.rankedThisWeek} dans les Tendances.` : `This week you are #${s.weekRank} of ${s.rankedThisWeek} in Trending.`
              : fr ? "Pas encore classé dans les Tendances cette semaine." : "Not in Trending yet this week."}
            {" "}{fr ? "Vos propres visites ne comptent pas." : "Your own visits don't count."}
          </p>
        </div>
        <button onClick={share} className="inline-flex items-center gap-2 text-[12px] font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl px-3 py-2 cursor-pointer shrink-0">
          <Share2 className="w-4 h-4" /> {fr ? "Partager ma fiche" : "Share my profile"}
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {tiles.map((t) => {
          const Icon = t.icon;
          return (
            <div key={t.label} className="border border-amber-100 rounded-2xl p-3">
              <p className="text-[10px] font-black uppercase tracking-wider text-amber-900/70 flex items-center gap-1.5"><Icon className="w-3.5 h-3.5" />{t.label}</p>
              <p className="font-serif font-bold text-2xl tabular-nums text-amber-950 mt-1">{t.cur.toLocaleString(fr ? "fr-FR" : "en-GB")}</p>
              <Change cur={t.cur} prev={t.prev} lang={lang} />
              {t.sub && <p className="text-[10px] text-amber-800/70 mt-0.5">{t.sub}</p>}
            </div>
          );
        })}
      </div>

      {s.activity && (
        <div className="grid sm:grid-cols-2 gap-3" aria-label={fr ? "Vos badges" : "Your badges"}>
          <div className={`rounded-2xl p-3 border ${s.activity.activeThisWeek ? "border-emerald-200 bg-emerald-50/60" : "border-amber-100"}`}>
            <p className="text-[12px] font-bold text-amber-950 flex items-center gap-1.5">
              {s.activity.activeThisWeek ? <Check className="w-4 h-4 text-emerald-700" /> : <span className="w-2 h-2 rounded-full bg-amber-300" />}
              {fr ? "Badge « Actif cette semaine »" : "\"Active this week\" badge"}
            </p>
            <p className="text-[11px] text-amber-800 mt-0.5">
              {s.activity.activeThisWeek
                ? (fr ? "Vous l'avez : vous apparaissez avant les profils inactifs." : "You have it: you appear before inactive profiles.")
                : (fr ? "Ouvrez l'application, répondez à un message ou ajoutez une photo pour l'obtenir." : "Open the app, answer a message or add a photo to get it.")}
            </p>
          </div>
          <div className={`rounded-2xl p-3 border ${s.activity.fastResponder ? "border-emerald-200 bg-emerald-50/60" : "border-amber-100"}`}>
            <p className="text-[12px] font-bold text-amber-950 flex items-center gap-1.5">
              {s.activity.fastResponder ? <Check className="w-4 h-4 text-emerald-700" /> : <Zap className="w-4 h-4 text-amber-500" />}
              {fr ? "Badge « Répond vite »" : "\"Replies fast\" badge"}
            </p>
            <p className="text-[11px] text-amber-800 mt-0.5">
              {s.activity.replies30d > 0 && s.activity.medianReplyMinutes != null
                ? (fr
                    ? `${s.activity.replies30d} réponse(s) en 30 jours, en ${replyDelay(s.activity.medianReplyMinutes, fr)} en général. `
                    : `${s.activity.replies30d} reply(ies) in 30 days, usually within ${replyDelay(s.activity.medianReplyMinutes, fr)}. `)
                : ""}
              {s.activity.fastResponder
                ? (fr ? "Bravo, les clients le voient sur votre fiche." : "Well done, clients see it on your profile.")
                : (fr ? "Répondez en moins d'une heure (au moins 3 réponses en 30 jours) pour l'obtenir." : "Reply within an hour (at least 3 replies in 30 days) to get it.")}
            </p>
          </div>
        </div>
      )}

      <div>
        <p className="text-[11px] font-bold text-amber-950 mb-1">
          {fr ? `Vues par jour (${s.last7Views} ces 7 derniers jours)` : `Views per day (${s.last7Views} in the last 7 days)`}
        </p>
        <div className="flex items-end gap-px h-20" role="img"
          aria-label={fr ? `Vues par jour sur 30 jours, maximum ${max}` : `Views per day over 30 days, maximum ${max}`}>
          {s.days.map((d) => (
            <div key={d.day} title={`${fmtDay(d.day)} : ${d.views}`} className="flex-1 rounded-t-[3px]"
              style={{ height: `${Math.max(d.views ? 6 : 2, (d.views / max) * 100)}%`, background: d.views ? BAR : "#eadcc6" }} />
          ))}
        </div>
        <div className="flex justify-between text-[10px] text-amber-800/60 mt-1">
          <span>{fmtDay(s.days[0].day)}</span><span>{fr ? "aujourd'hui" : "today"}</span>
        </div>
      </div>

      {s.last30.views < 10 && (
        <p className="text-[12px] text-amber-900 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2">
          {fr
            ? "Astuce : une photo de bannière, une description claire et un tarif indiqué attirent plus de visites. Partagez aussi votre fiche sur WhatsApp."
            : "Tip: a banner photo, a clear description and a stated price attract more visits. Share your profile on WhatsApp too."}
        </p>
      )}
    </section>
  );
}
