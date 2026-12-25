// Admin console → Vue d'ensemble: providers waiting for approval and the latest sign-ups, so the
// team sees who has registered without opening each tab.
import React from "react";
import { AlertCircle, ArrowRight, CheckCircle2, Clock, MessageCircle, UserPlus, Users } from "lucide-react";
import { KYC_LABELS } from "./IdentityCapture.tsx";
import { type AdminAccountRow, providerQueue, recentRegistrations, registrationCounts, sinceText, whatsappLink } from "../lib/adminRegistrations.ts";

const ROLE_LABEL: Record<string, string> = { provider: "Prestataire", client: "Client", admin: "Admin" };
const missingText = (items: string[] = []) => items.map((m) => KYC_LABELS[m]?.fr || m).join(", ");
const displayName = (a: AdminAccountRow) => a.provider?.businessName || a.fullName || "Sans nom";

export function unfinishedMessage(name?: string | null) {
  const first = (name || "").trim().split(/\s+/)[0];
  return `Bonjour${first ? ` ${first}` : ""}, c'est l'équipe One Village. Vous avez créé un compte prestataire mais votre fiche n'est pas terminée. Ouvrez One Village → Mon espace pour la compléter : vos clients pourront alors vous trouver.`;
}

function Row({ a, right, sub }: { a: AdminAccountRow; right: React.ReactNode; sub: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <span className="flex-1 min-w-0">
        <span className="block text-[13px] font-bold text-amber-950 truncate">{displayName(a)}</span>
        <span className="block text-[11px] text-amber-800/75 truncate">{sub}</span>
      </span>
      <span className="shrink-0 flex items-center gap-1.5">{right}</span>
    </li>
  );
}

function WhatsAppButton({ a, text }: { a: AdminAccountRow; text: string }) {
  const href = whatsappLink(a.phone, text);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer" title="Écrire sur WhatsApp" aria-label={`Écrire à ${displayName(a)} sur WhatsApp`}
      className="w-8 h-8 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 flex items-center justify-center">
      <MessageCircle className="w-4 h-4" />
    </a>
  );
}

export function RegistrationsOverview({ accounts, error, onApprove, onOpenApprovals, onOpenAccounts }: {
  accounts: AdminAccountRow[] | null;
  error?: string;
  onApprove: (a: AdminAccountRow) => void;
  onOpenApprovals: () => void;
  onOpenAccounts: () => void;
}) {
  if (error) {
    return <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-2xl px-4 py-3">Inscriptions : chargement impossible ({error}).</p>;
  }
  if (!accounts) {
    return <div className="bg-white border border-amber-100 rounded-3xl p-5 text-xs text-amber-800/70 font-serif">Chargement des inscriptions…</div>;
  }
  const q = providerQueue(accounts);
  const counts = registrationCounts(accounts);
  const recent = recentRegistrations(accounts, 8);
  const waiting = q.ready.length + q.incomplete.length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section className="bg-white border border-amber-100 rounded-3xl p-5 shadow-sm" aria-labelledby="pending-providers-title">
        <div className="flex items-center justify-between gap-2 mb-1">
          <h3 id="pending-providers-title" className="font-black text-amber-950 text-sm uppercase flex items-center gap-2"><Clock className="w-4 h-4" /> Prestataires en attente</h3>
          <button onClick={onOpenApprovals} className="text-[11px] font-bold text-[#1E5B40] hover:underline flex items-center gap-1 cursor-pointer">Vérifications <ArrowRight className="w-3.5 h-3.5" /></button>
        </div>
        <p className="text-[11px] text-amber-800/80 mb-3">
          {waiting === 0 && q.unfinished.length === 0
            ? "Aucun prestataire en attente."
            : `${q.ready.length} prêt${q.ready.length > 1 ? "s" : ""} à approuver · ${q.incomplete.length} dossier${q.incomplete.length > 1 ? "s" : ""} incomplet${q.incomplete.length > 1 ? "s" : ""} · ${q.unfinished.length} fiche${q.unfinished.length > 1 ? "s" : ""} non créée${q.unfinished.length > 1 ? "s" : ""}`}
        </p>
        <ul className="divide-y divide-amber-100 border border-amber-100 rounded-2xl">
          {q.ready.map((a) => (
            <Row key={a.id} a={a} sub={<>Inscrit {sinceText(a.provider?.createdAt || a.createdAt)} · dossier complet</>} right={
              <button onClick={() => onApprove(a)} className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-black flex items-center gap-1 cursor-pointer">
                <CheckCircle2 className="w-3.5 h-3.5" /> Approuver
              </button>
            } />
          ))}
          {q.incomplete.map((a) => (
            <Row key={a.id} a={a} sub={<>Inscrit {sinceText(a.provider?.createdAt || a.createdAt)} · <span className="text-red-800">manque : {missingText(a.provider?.missing)}</span></>} right={
              <>
                <span className="hidden sm:inline text-[10px] font-black uppercase text-orange-800 bg-orange-50 border border-orange-200 rounded px-1.5 py-0.5">Incomplet</span>
                <WhatsAppButton a={a} text={`Bonjour${a.fullName ? ` ${a.fullName.split(" ")[0]}` : ""}, c'est l'équipe One Village. Pour publier votre fiche il manque : ${missingText(a.provider?.missing)}. Ouvrez One Village → Mon espace pour l'ajouter.`} />
              </>
            } />
          ))}
          {q.unfinished.map((a) => (
            <Row key={a.id} a={a} sub={<>Inscrit {sinceText(a.createdAt)} · formulaire prestataire non terminé</>} right={
              <>
                <span className="hidden sm:inline text-[10px] font-black uppercase text-amber-900 bg-amber-100 border border-amber-200 rounded px-1.5 py-0.5">Fiche non créée</span>
                <WhatsAppButton a={a} text={unfinishedMessage(a.fullName)} />
              </>
            } />
          ))}
          {waiting === 0 && q.unfinished.length === 0 && (
            <li className="px-3 py-6 text-center text-xs text-amber-800/70 font-serif">Tout est à jour.</li>
          )}
        </ul>
      </section>

      <section className="bg-white border border-amber-100 rounded-3xl p-5 shadow-sm" aria-labelledby="recent-signups-title">
        <div className="flex items-center justify-between gap-2 mb-1">
          <h3 id="recent-signups-title" className="font-black text-amber-950 text-sm uppercase flex items-center gap-2"><UserPlus className="w-4 h-4" /> Dernières inscriptions</h3>
          <button onClick={onOpenAccounts} className="text-[11px] font-bold text-[#1E5B40] hover:underline flex items-center gap-1 cursor-pointer">Tous les comptes <ArrowRight className="w-3.5 h-3.5" /></button>
        </div>
        <p className="text-[11px] text-amber-800/80 mb-3 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5" /> {accounts.length} membres · {counts.day} aujourd'hui · {counts.week} en 7 jours · {counts.month} en 30 jours
        </p>
        <ul className="divide-y divide-amber-100 border border-amber-100 rounded-2xl">
          {recent.map((a) => {
            const st = a.provider?.status;
            return (
              <Row key={a.id} a={a} sub={<>{ROLE_LABEL[a.role] || a.role} · inscrit {sinceText(a.createdAt)}</>} right={
                a.role === "provider" ? (
                  <span className={`text-[10px] font-black uppercase rounded px-1.5 py-0.5 border ${
                    !a.provider ? "text-amber-900 bg-amber-100 border-amber-200"
                    : st === "approved" ? "text-emerald-800 bg-emerald-50 border-emerald-200"
                    : st === "rejected" ? "text-rose-800 bg-rose-50 border-rose-200"
                    : "text-orange-800 bg-orange-50 border-orange-200"}`}>
                    {!a.provider ? "Fiche non créée" : st === "approved" ? "Publié" : st === "rejected" ? "Rejeté" : "En attente"}
                  </span>
                ) : a.isSuspended ? (
                  <span className="text-[10px] font-black uppercase rounded px-1.5 py-0.5 border text-rose-800 bg-rose-50 border-rose-200">Suspendu</span>
                ) : null
              } />
            );
          })}
          {recent.length === 0 && <li className="px-3 py-6 text-center text-xs text-amber-800/70 font-serif">Aucune inscription pour l'instant.</li>}
        </ul>
      </section>
    </div>
  );
}

/** Vérifications tab: people who chose "provider" but never finished the provider form. */
export function UnfinishedProviders({ accounts }: { accounts: AdminAccountRow[] }) {
  const list = providerQueue(accounts).unfinished;
  if (list.length === 0) return null;
  return (
    <section className="border border-amber-200 bg-amber-50/50 rounded-2xl p-4 space-y-2" aria-labelledby="unfinished-title">
      <h4 id="unfinished-title" className="text-xs font-black uppercase text-amber-950 flex items-center gap-1.5">
        <AlertCircle className="w-4 h-4" /> Inscriptions prestataires non terminées ({list.length})
      </h4>
      <p className="text-[11px] text-amber-900">
        Ces membres ont choisi « prestataire » mais n'ont pas terminé le formulaire : ils n'ont pas encore de fiche à vérifier. Vous pouvez les relancer sur WhatsApp.
      </p>
      <ul className="divide-y divide-amber-100 bg-white border border-amber-100 rounded-xl">
        {list.map((a) => (
          <Row key={a.id} a={a} sub={<>Inscrit {sinceText(a.createdAt)}{a.phone ? ` · ${a.phone}` : ""}</>} right={<WhatsAppButton a={a} text={unfinishedMessage(a.fullName)} />} />
        ))}
      </ul>
    </section>
  );
}
