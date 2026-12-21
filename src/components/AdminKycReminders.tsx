// Admin console → Vérifications: remind providers whose identity verification is incomplete.
// Shows how many providers are concerned and the exact message, then sends it to their account
// inbox, as a push notification and by e-mail (when the e-mail service is configured).
import React, { useEffect, useState } from "react";
import { BellRing, Loader2, Mail, Send } from "lucide-react";
import { adminAuth } from "../lib/supabase.ts";
import { ui } from "./adminUi.tsx";

const ITEM_LABEL: Record<string, string> = {
  id_number: "N° de pièce", id_front: "Recto", id_back: "Verso", selfie: "Selfie", gps: "GPS",
};

export default function AdminKycReminders({ onSent }: { onSent?: () => void }) {
  const [p, setP] = useState<any | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [groups, setGroups] = useState({ unapproved: true, approved: false });
  const [push, setPush] = useState(true);
  const [email, setEmail] = useState(true);
  const [showEn, setShowEn] = useState(false);

  const load = () => adminAuth.api("/kyc-reminders/preview").then(setP).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  if (error) return <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">{error}</p>;
  if (!p) return <div className="py-4 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-amber-800" /></div>;

  const count = (groups.unapproved ? p.unapproved : 0) + (groups.approved ? p.approved : 0);
  const total = p.unapproved + p.approved;

  const send = async () => {
    const chosen = (Object.keys(groups) as Array<keyof typeof groups>).filter((g) => groups[g]);
    const channels = ["la boîte de réception du compte", push && "une notification push", email && p.emailConfigured && "un e-mail"].filter(Boolean).join(", ");
    if (!(await ui.confirm(`Envoyer le rappel à ${count} prestataire(s) ?`, {
      body: `Par ${channels}. Ceux déjà relancés ces 3 derniers jours seront ignorés.`,
      confirmLabel: "Envoyer",
    }))) return;
    setBusy(true);
    try {
      const r = await adminAuth.api("/kyc-reminders/send", { method: "POST", body: JSON.stringify({ groups: chosen, channels: { inbox: true, push, email }, minDaysSinceLast: 3 }) });
      ui.toast(`Rappel envoyé à ${r.inbox} prestataire(s) · ${r.push} push · ${r.email} e-mail(s)${r.skippedRecent ? ` · ${r.skippedRecent} ignoré(s) (déjà relancés)` : ""}${r.failed ? ` · ${r.failed} échec(s)` : ""}.`, r.failed ? "error" : "success");
      load();
      onSent?.();
    } catch (e) {
      ui.error(e);
    } finally {
      setBusy(false);
    }
  };

  const msg = p.sample?.[showEn ? "en" : "fr"];
  return (
    <section className="rounded-2xl border border-amber-200 bg-[#FBF8F0] p-4 sm:p-5 space-y-3">
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-xl bg-[#E8A317] text-amber-950 flex items-center justify-center shrink-0"><BellRing className="w-5 h-5" /></span>
        <div className="min-w-0">
          <h4 className="font-black text-amber-950 text-sm">Relancer les prestataires au dossier incomplet</h4>
          <p className="text-[12px] text-amber-800/80">
            {total === 0
              ? "Tous les prestataires ont fourni leur pièce d'identité, leur selfie et leur position GPS."
              : `${p.unapproved} en attente ou refusé(s) et ${p.approved} déjà approuvé(s) n'ont pas tout fourni. Chacun reçoit la liste exacte de ce qui lui manque, dans sa langue.`}
          </p>
          {total > 0 && (
            <p className="text-[11px] text-amber-800/70 mt-1">
              Manquants : {Object.entries(p.byItem).map(([k, v]) => `${ITEM_LABEL[k] || k} ${v}`).join(" · ")}
              {p.lastSentAt && ` · dernier rappel le ${new Date(p.lastSentAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}`}
            </p>
          )}
        </div>
      </div>

      {total > 0 && (
        <>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-amber-950">
            <label className="flex items-center gap-2"><input type="checkbox" checked={groups.unapproved} onChange={(e) => setGroups((g) => ({ ...g, unapproved: e.target.checked }))} className="w-4 h-4 accent-[#E8A317]" />Non approuvés ({p.unapproved})</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={groups.approved} onChange={(e) => setGroups((g) => ({ ...g, approved: e.target.checked }))} className="w-4 h-4 accent-[#E8A317]" />Déjà approuvés mais incomplets ({p.approved})</label>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-amber-950">
            <label className="flex items-center gap-2 opacity-80"><input type="checkbox" checked disabled className="w-4 h-4 accent-[#E8A317]" />Boîte de réception du compte</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} className="w-4 h-4 accent-[#E8A317]" />Notification push</label>
            <label className={`flex items-center gap-2 ${p.emailConfigured ? "" : "opacity-60"}`}>
              <input type="checkbox" checked={email && p.emailConfigured} disabled={!p.emailConfigured} onChange={(e) => setEmail(e.target.checked)} className="w-4 h-4 accent-[#E8A317]" />
              <Mail className="w-3.5 h-3.5" /> E-mail
            </label>
          </div>
          {!p.emailConfigured && (
            <p className="text-[11px] text-orange-900 bg-orange-50 border border-orange-200 rounded-lg px-2.5 py-1.5">
              L'envoi d'e-mails n'est pas encore configuré (RESEND_API_KEY et EMAIL_FROM dans Vercel). Les rappels partiront dans l'application et en push.
            </p>
          )}
          {msg && (
            <div className="bg-white border border-amber-100 rounded-xl p-3 space-y-1">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold text-amber-900">Aperçu du message (exemple)</p>
                <button type="button" onClick={() => setShowEn((v) => !v)} className="text-[11px] font-semibold text-amber-800 underline cursor-pointer">{showEn ? "Français" : "English"}</button>
              </div>
              <p className="text-[13px] font-bold text-amber-950">{msg.title}</p>
              <p className="text-[12px] text-amber-950 leading-relaxed">{msg.body}</p>
            </div>
          )}
          <div className="flex justify-end">
            <button type="button" onClick={send} disabled={busy || count === 0} className="inline-flex items-center gap-2 rounded-xl bg-[#11211A] text-white text-sm font-semibold px-4 py-2.5 cursor-pointer disabled:opacity-50">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Envoyer à {count} prestataire(s)
            </button>
          </div>
        </>
      )}
    </section>
  );
}
