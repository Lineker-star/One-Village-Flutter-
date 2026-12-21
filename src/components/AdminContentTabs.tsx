import React, { useEffect, useState } from "react";
import { Bell, Building2, History, Loader2, Megaphone, Trash2 } from "lucide-react";
import { adminAuth } from "../lib/supabase.ts";
import { downloadCsv, ui } from "./adminUi.tsx";

const card = "bg-white border border-amber-100 rounded-3xl p-5 sm:p-6 shadow-sm space-y-4";
const heading = "font-black text-amber-950 text-sm uppercase flex items-center gap-2";
const small = "px-2.5 py-1.5 text-[11px] font-bold rounded-lg border cursor-pointer transition-colors";
const day = (d: string) => new Date(d).toLocaleDateString("fr-FR");

// Community requests and company pages: the user-generated content without a tab of its own.
export function AdminContentTab({ search }: { search: string }) {
  const [data, setData] = useState<{ ads: any[]; companies: any[] } | null>(null);
  const [error, setError] = useState("");

  const load = () => adminAuth.api("/content").then(setData).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const act = async (path: string, init: RequestInit, confirmText?: string) => {
    if (confirmText && !(await ui.confirm(confirmText, { danger: true }))) return;
    setError("");
    try {
      await adminAuth.api(path, init);
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const q = search.trim().toLowerCase();
  const match = (...v: (string | null)[]) => !q || v.some((x) => x?.toLowerCase().includes(q));
  if (!data && !error) return <Loader2 className="w-5 h-5 animate-spin mx-auto my-12 text-amber-800" />;
  const ads = (data?.ads || []).filter((a) => match(a.title, a.author, a.city));
  const companies = (data?.companies || []).filter((c) => match(c.name, c.owner, c.city));

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">{error}</p>}
      <section className={card}>
        <h3 className={heading}><Megaphone className="w-4 h-4" /> Annonces ({ads.length})</h3>
        {!ads.length && <p className="text-sm text-amber-800/70">Aucune annonce.</p>}
        <ul className="divide-y divide-amber-100">
          {ads.map((a) => (
            <li key={a.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-amber-950">{a.title} {a.status !== "open" && <span className="text-xs font-normal text-amber-800/60">(fermée)</span>}</p>
                <p className="text-xs text-amber-800/80 line-clamp-2">{a.description}</p>
                <p className="text-[11px] text-amber-800/60 mt-0.5">{a.author} · {a.city} · {day(a.createdAt)}</p>
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  className={`${small} border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100`}
                  onClick={() => act(`/community-ads/${a.id}/status`, { method: "POST", body: JSON.stringify({ status: a.status === "open" ? "closed" : "open" }) })}
                >
                  {a.status === "open" ? "Fermer" : "Rouvrir"}
                </button>
                <button className={`${small} border-red-200 bg-red-50 text-red-900 hover:bg-red-100`} onClick={() => act(`/community-ads/${a.id}`, { method: "DELETE" }, `Supprimer définitivement « ${a.title} » ?`)} aria-label="Supprimer">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className={card}>
        <h3 className={heading}><Building2 className="w-4 h-4" /> Entreprises ({companies.length})</h3>
        {!companies.length && <p className="text-sm text-amber-800/70">Aucune entreprise.</p>}
        <ul className="divide-y divide-amber-100">
          {companies.map((c) => (
            <li key={c.id} className="py-3 flex items-center gap-4">
              <div className="min-w-0 flex-1">
                <a href={`/company/${c.id}`} target="_blank" rel="noreferrer" className="text-sm font-semibold text-amber-950 hover:underline">{c.name}</a>
                <p className="text-[11px] text-amber-800/60 mt-0.5">{[c.industry, c.owner, c.city, day(c.createdAt)].filter(Boolean).join(" · ")}</p>
              </div>
              <button className={`${small} border-red-200 bg-red-50 text-red-900 hover:bg-red-100`} onClick={() => act(`/companies/${c.id}`, { method: "DELETE" }, `Supprimer définitivement l'entreprise « ${c.name} » ?`)} aria-label="Supprimer">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function AdminBroadcastTab() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [city, setCity] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!(await ui.confirm(`Envoyer cette notification à ${city.trim() ? `tous les abonnés de ${city.trim()}` : "TOUS les abonnés"} ?`, { confirmLabel: "Envoyer" }))) return;
    setBusy(true);
    setResult("");
    try {
      const r = await adminAuth.api("/push/broadcast", { method: "POST", body: JSON.stringify({ title, body, city: city.trim() || undefined }) });
      setResult(`Envoyée à ${r.sent ?? 0} appareil(s).`);
      setTitle("");
      setBody("");
    } catch (err: any) {
      setResult(`Échec : ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const field = "w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-2.5 text-sm text-amber-950 outline-none focus:ring-2 focus:ring-[#E8A317]/60";
  return (
    <form onSubmit={send} className={`${card} max-w-xl`}>
      <h3 className={heading}><Bell className="w-4 h-4" /> Envoyer une notification</h3>
      <input required maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Titre" aria-label="Titre" className={field} />
      <textarea required maxLength={240} rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Message" aria-label="Message" className={field} />
      <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Ville (vide = tout le Cameroun)" aria-label="Ville" className={field} />
      <button disabled={busy} className="rounded-xl bg-[#E8A317] hover:bg-[#F2B840] text-amber-950 text-sm font-semibold px-5 py-3 cursor-pointer disabled:opacity-50">{busy ? "Envoi…" : "Envoyer"}</button>
      {result && <p role="status" className="text-sm text-amber-950">{result}</p>}
    </form>
  );
}

// Readable names for the audit log's "METHOD /path" actions.
const ACTION_LABELS: Array<[RegExp, string]> = [
  [/^POST \/providers$/, "Prestataire hors ligne créé"],
  [/^POST \/providers\/[^/]+\/media$/, "Photos du prestataire ajoutées"],
  [/^POST \/providers\/[^/]+\/edit$/, "Fiche prestataire modifiée"],
  [/^POST \/uploads$/, "Envoi de fichier"],
  [/^POST \/accounts\/[^/]+\/claim-link$/, "Lien d'activation créé"],
  [/^DELETE \/accounts\/[^/]+\/claim-link$/, "Lien d'activation désactivé"],
  [/^CLAIM$/, "Compte activé par le prestataire (e-mail confirmé)"],
  [/^POST \/accounts\/[^/]+\/suspend$/, "Suspension / réactivation"],
  [/^POST \/accounts\/[^/]+\/role$/, "Changement de rôle"],
  [/^DELETE \/accounts\/[^/]+$/, "Compte supprimé"],
  [/^POST \/categories\/merge$/, "Fusion de métiers"],
  [/^POST \/categories$/, "Métier créé"],
  [/^POST \/bookings\//, "Réservation forcée"],
  [/^DELETE \/reviews\//, "Avis supprimé"],
  [/^POST \/community-ads\//, "Statut d'annonce modifié"],
  [/^DELETE \/community-ads\//, "Annonce supprimée"],
  [/^DELETE \/companies\//, "Entreprise supprimée"],
  [/^POST \/promoted-ads\//, "Publicité modérée"],
  [/^SECURITY role_change/, "Rôle modifié"],
  [/^SECURITY id_verification_decision/, "Décision de vérification d'identité"],
  [/^SECURITY booking_status_change/, "Statut de réservation modifié"],
  [/^SECURITY account_deletion/, "Compte supprimé"],
  [/^AI key added$/, "Clé IA ajoutée"],
  [/^AI key updated$/, "Clé IA modifiée"],
  [/^AI key deleted$/, "Clé IA supprimée"],
  [/^KYC reminders sent$/, "Rappels de vérification envoyés"],
  [/^AI settings updated$/, "Réglages de l'assistant IA modifiés"],
];
const actionLabel = (a: string) => ACTION_LABELS.find(([re]) => re.test(a))?.[1] || a;

// Who did what, newest first. Reads admin_audit_log (see 20261218000000_admin_audit_log.sql).
export function AdminAuditTab({ search }: { search: string }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    adminAuth.api("/audit").then(setRows).catch((e) => setError(e.message));
  }, []);
  const q = search.trim().toLowerCase();
  const shown = (rows || []).filter((r) => !q || `${r.adminName} ${r.action} ${actionLabel(r.action)} ${r.target || ""} ${JSON.stringify(r.details)}`.toLowerCase().includes(q));
  const time = (d: string) => new Date(d).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

  return (
    <div className={card}>
      <div className="flex items-center justify-between gap-3">
        <h3 className={heading}><History className="w-4 h-4" /> Journal des actions</h3>
        {rows && rows.length > 0 && (
          <button
            className={`${small} border-amber-200 text-amber-900 hover:bg-amber-50`}
            onClick={() => downloadCsv("journal-admin", shown.map((r) => ({ date: r.created_at, admin: r.adminName, action: actionLabel(r.action), cible: r.target || "", details: JSON.stringify(r.details) })))}
          >
            Exporter CSV
          </button>
        )}
      </div>
      <p className="text-[11px] text-amber-800/70">Chaque modification faite depuis cette console est enregistrée, ainsi que les changements de rôle, les décisions de vérification d'identité, les changements de statut des réservations et les suppressions de compte (300 dernières).</p>
      {error && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-2xl px-4 py-3">{error}</p>}
      {!rows && !error && <div className="py-10 flex justify-center text-amber-800"><Loader2 className="w-5 h-5 animate-spin" /></div>}
      {rows && shown.length === 0 && <p className="text-sm text-amber-800/70 py-6 text-center">Aucune action enregistrée.</p>}
      <ol className="divide-y divide-amber-50">
        {shown.map((r) => (
          <li key={r.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
            <span className="text-[11px] font-mono text-amber-800/70 sm:w-32 shrink-0">{time(r.created_at)}</span>
            <span className="text-sm font-bold text-amber-950 flex-1 min-w-0">
              {actionLabel(r.action)}
              {r.target && <span className="ml-2 text-[10px] font-mono font-normal text-amber-800/60 break-all">{r.target}</span>}
            </span>
            <span className="text-xs text-amber-800 shrink-0">{r.adminName}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
