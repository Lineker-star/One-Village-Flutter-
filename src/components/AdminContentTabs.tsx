import React, { useEffect, useState } from "react";
import { Bell, Building2, Loader2, Megaphone, Trash2 } from "lucide-react";
import { adminAuth } from "../lib/supabase.ts";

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
    if (confirmText && !window.confirm(confirmText)) return;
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
    if (!window.confirm(`Envoyer cette notification à ${city.trim() ? `tous les abonnés de ${city.trim()}` : "TOUS les abonnés"} ?`)) return;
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
