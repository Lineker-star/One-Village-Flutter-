// Admin console → "Assistant IA": the AI provider keys (several, tried in priority order with
// automatic failover), the assistant's settings and knowledge base, usage and user ratings.
// Keys are sent once to the server, encrypted there, and never shown again — only their last 4
// characters.
import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowDown, ArrowUp, BookOpen, Bot, CheckCircle2, KeyRound, Loader2, Pencil, Plus, Power, Settings2,
  ThumbsDown, ThumbsUp, Trash2, TrendingUp, Wifi, XCircle,
} from "lucide-react";
import { adminAuth } from "../lib/supabase.ts";
import { adminField, ui } from "./adminUi.tsx";

type Provider = "gemini" | "openai" | "anthropic" | "openai_compatible";
interface AiKey {
  id: string; provider: Provider; label: string; baseUrl: string | null; model: string; visionModel: string | null;
  keyHint: string; priority: number; enabled: boolean; supportsVision: boolean; successCount: number; failureCount: number;
  lastUsedAt: string | null; lastError: string | null; lastErrorAt: string | null; cooldownUntil: string | null; readable: boolean;
}
interface Settings {
  enabled: boolean; assistantName: string; temperature: number; maxOutputTokens: number; extraInstructions: string;
  knowledgeBase: string; welcomeFr: string; welcomeEn: string; suggestionsFr: string[]; suggestionsEn: string[]; includeLiveData: boolean;
  updatedAt?: string | null;
}

// Starting points only: the admin can type any model the provider offers.
const PRESETS: Array<{ id: string; name: string; provider: Provider; baseUrl?: string; model: string; vision: boolean; keyUrl: string }> = [
  { id: "gemini", name: "Google Gemini", provider: "gemini", model: "gemini-2.5-flash, gemini-2.0-flash", vision: true, keyUrl: "aistudio.google.com/apikey" },
  { id: "openai", name: "OpenAI", provider: "openai", model: "gpt-4.1-mini", vision: true, keyUrl: "platform.openai.com/api-keys" },
  { id: "anthropic", name: "Anthropic Claude", provider: "anthropic", model: "claude-haiku-5-5", vision: true, keyUrl: "console.anthropic.com" },
  { id: "groq", name: "Groq", provider: "openai_compatible", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", vision: false, keyUrl: "console.groq.com/keys" },
  { id: "openrouter", name: "OpenRouter", provider: "openai_compatible", baseUrl: "https://openrouter.ai/api/v1", model: "openrouter/auto", vision: true, keyUrl: "openrouter.ai/keys" },
  { id: "deepseek", name: "DeepSeek", provider: "openai_compatible", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", vision: false, keyUrl: "platform.deepseek.com" },
  { id: "mistral", name: "Mistral", provider: "openai_compatible", baseUrl: "https://api.mistral.ai/v1", model: "mistral-small-latest", vision: false, keyUrl: "console.mistral.ai" },
  { id: "together", name: "Together AI", provider: "openai_compatible", baseUrl: "https://api.together.xyz/v1", model: "meta-llama/Llama-3.3-70B-Instruct-Turbo", vision: false, keyUrl: "api.together.ai" },
  { id: "coarena", name: "Coarena", provider: "openai_compatible", baseUrl: "https://coarena.ai/api/v1", model: "gpt-6-luna", vision: true, keyUrl: "coarena.ai" },
  { id: "custom", name: "Autre API compatible OpenAI", provider: "openai_compatible", baseUrl: "https://", model: "", vision: false, keyUrl: "" },
];
const PROVIDER_LABEL: Record<Provider, string> = { gemini: "Gemini", openai: "OpenAI", anthropic: "Anthropic", openai_compatible: "Compatible OpenAI" };

const card = "bg-white border border-amber-100 rounded-3xl p-5 sm:p-6 shadow-sm space-y-4";
const heading = "font-black text-amber-950 text-sm uppercase flex items-center gap-2";
const small = "px-2.5 py-1.5 text-[11px] font-bold rounded-lg border cursor-pointer transition-colors disabled:opacity-50";
const label = "block text-[11px] font-bold text-amber-900 mb-1";
const when = (d: string | null) => (d ? new Date(d).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "—");

function KeyForm({ initial, onDone, onCancel }: { initial?: AiKey; onDone: () => void; onCancel: () => void }) {
  const editing = !!initial;
  const [preset, setPreset] = useState(editing ? "" : "gemini");
  const [f, setF] = useState({
    provider: (initial?.provider || "gemini") as Provider,
    label: initial?.label || "Gemini principal",
    baseUrl: initial?.baseUrl || "",
    model: initial?.model || PRESETS[0].model,
    visionModel: initial?.visionModel || "",
    apiKey: "",
    priority: initial?.priority ?? 100,
    supportsVision: initial?.supportsVision ?? true,
  });
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const p = PRESETS.find((x) => x.id === preset);

  const pick = (id: string) => {
    setPreset(id);
    const q = PRESETS.find((x) => x.id === id)!;
    set({ provider: q.provider, baseUrl: q.baseUrl || "", model: q.model, supportsVision: q.vision, label: `${q.name}` });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body: any = {
        provider: f.provider, label: f.label.trim(), model: f.model.trim(), visionModel: f.visionModel.trim() || null,
        baseUrl: f.provider === "openai_compatible" ? f.baseUrl.trim() : null, priority: Number(f.priority) || 0, supportsVision: f.supportsVision,
      };
      if (f.apiKey.trim()) body.apiKey = f.apiKey.trim();
      if (editing) await adminAuth.api(`/ai/keys/${initial!.id}`, { method: "PATCH", body: JSON.stringify(body) });
      else await adminAuth.api("/ai/keys", { method: "POST", body: JSON.stringify(body) });
      setF((x) => ({ ...x, apiKey: "" }));
      ui.toast(editing ? "Clé mise à jour." : "Clé ajoutée. Lancez un test pour la vérifier.");
      onDone();
    } catch (err) {
      ui.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="rounded-2xl border border-amber-200 bg-[#FBF8F0] p-4 space-y-3" autoComplete="off">
      {!editing && (
        <div>
          <span className={label}>Fournisseur</span>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((q) => (
              <button type="button" key={q.id} onClick={() => pick(q.id)}
                className={`${small} ${preset === q.id ? "bg-[#11211A] text-white border-[#11211A]" : "bg-white border-amber-200 text-amber-900 hover:bg-amber-50"}`}>
                {q.name}
              </button>
            ))}
          </div>
          {p?.keyUrl && <p className="text-[11px] text-amber-800/70 mt-1.5">Créez la clé sur <span className="font-mono">{p.keyUrl}</span>, puis collez-la ci-dessous.</p>}
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-3">
        <label><span className={label}>Nom (pour vous repérer)</span>
          <input required maxLength={80} value={f.label} onChange={(e) => set({ label: e.target.value })} className={adminField} /></label>
        <label><span className={label}>Clé API {editing && <span className="font-normal text-amber-800/60">(laisser vide pour garder {initial!.keyHint})</span>}</span>
          <input type="password" required={!editing} minLength={8} maxLength={500} value={f.apiKey} onChange={(e) => set({ apiKey: e.target.value })}
            className={`${adminField} font-mono`} autoComplete="new-password" spellCheck={false} placeholder={editing ? "••••••••" : "Collez la clé ici"} /></label>
        {f.provider === "openai_compatible" && (
          <label className="sm:col-span-2"><span className={label}>URL de l'API (https)</span>
            <input required value={f.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} className={`${adminField} font-mono`} placeholder="https://api.exemple.com/v1" /></label>
        )}
        <label><span className={label}>Modèle(s) — plusieurs séparés par des virgules, essayés dans l'ordre</span>
          <input required maxLength={120} value={f.model} onChange={(e) => set({ model: e.target.value })} className={`${adminField} font-mono`} /></label>
        <label><span className={label}>Modèle pour les photos (optionnel)</span>
          <input maxLength={120} value={f.visionModel} onChange={(e) => set({ visionModel: e.target.value })} className={`${adminField} font-mono`} placeholder="même que ci-contre" /></label>
        <label><span className={label}>Priorité (plus petit = essayé en premier)</span>
          <input type="number" min={0} max={10000} value={f.priority} onChange={(e) => set({ priority: Number(e.target.value) })} className={adminField} /></label>
        <label className="flex items-center gap-2 text-sm text-amber-950 mt-5">
          <input type="checkbox" checked={f.supportsVision} onChange={(e) => set({ supportsVision: e.target.checked })} className="w-4 h-4 accent-[#E8A317]" />
          Utiliser aussi pour analyser les photos
        </label>
      </div>
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onCancel} className={`${small} border-amber-200 bg-white text-amber-900`}>Annuler</button>
        <button disabled={busy} className={`${small} border-[#E8A317] bg-[#E8A317] text-amber-950 hover:bg-[#F2B840]`}>
          {busy ? "Enregistrement…" : editing ? "Enregistrer" : "Ajouter la clé"}
        </button>
      </div>
      <p className="text-[11px] text-amber-800/70">La clé est chiffrée sur le serveur et ne sera plus jamais affichée (seuls ses 4 derniers caractères le sont). Elle n'apparaît dans aucun journal.</p>
    </form>
  );
}

function KeysSection({ status, reloadStatus }: { status: any; reloadStatus: () => void }) {
  const [keys, setKeys] = useState<AiKey[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});

  const load = () => adminAuth.api("/ai/keys").then(setKeys).catch(ui.error);
  useEffect(() => { load(); }, []);
  const refresh = () => { load(); reloadStatus(); };

  const patch = async (k: AiKey, body: any) => {
    try { await adminAuth.api(`/ai/keys/${k.id}`, { method: "PATCH", body: JSON.stringify(body) }); refresh(); } catch (e) { ui.error(e); }
  };
  const remove = async (k: AiKey) => {
    if (!(await ui.confirm(`Supprimer la clé « ${k.label} » ?`, { body: "L'assistant ne l'utilisera plus. Pensez aussi à la révoquer chez le fournisseur si elle n'est plus utile.", danger: true, confirmLabel: "Supprimer" }))) return;
    try { await adminAuth.api(`/ai/keys/${k.id}`, { method: "DELETE" }); ui.toast("Clé supprimée.", "info"); refresh(); } catch (e) { ui.error(e); }
  };
  const test = async (k: AiKey) => {
    setTesting(k.id);
    try {
      const r = await adminAuth.api(`/ai/keys/${k.id}/test`, { method: "POST" });
      setResults((x) => ({ ...x, [k.id]: r.ok ? { ok: true, text: `Fonctionne — ${r.model}, ${r.latencyMs} ms` } : { ok: false, text: r.error } }));
      load();
    } catch (e: any) {
      setResults((x) => ({ ...x, [k.id]: { ok: false, text: e.message } }));
    } finally {
      setTesting(null);
    }
  };
  // Swap priorities with the neighbour, keeping the list order stable.
  const move = async (i: number, dir: -1 | 1) => {
    if (!keys) return;
    const a = keys[i], b = keys[i + dir];
    if (!b) return;
    // Equal priorities: put this key just before (or after) its neighbour.
    const pa = a.priority !== b.priority ? b.priority : dir === -1 ? b.priority - 1 : b.priority + 1;
    await Promise.all([
      adminAuth.api(`/ai/keys/${a.id}`, { method: "PATCH", body: JSON.stringify({ priority: Math.max(0, pa) }) }),
      adminAuth.api(`/ai/keys/${b.id}`, { method: "PATCH", body: JSON.stringify({ priority: a.priority }) }),
    ]).catch(ui.error);
    refresh();
  };

  const now = Date.now();
  return (
    <section className={card}>
      <div className="flex items-center justify-between gap-3">
        <h3 className={heading}><KeyRound className="w-4 h-4" /> Clés API ({keys?.length ?? "…"})</h3>
        {!adding && <button onClick={() => setAdding(true)} className={`${small} border-[#E8A317] bg-[#E8A317] text-amber-950 hover:bg-[#F2B840] flex items-center gap-1`}><Plus className="w-3.5 h-3.5" /> Ajouter une clé</button>}
      </div>
      <p className="text-[12px] text-amber-800/80">
        Ajoutez plusieurs clés, chez un ou plusieurs fournisseurs. L'assistant essaie la première clé active ; si elle échoue (clé refusée, quota atteint, panne), il passe aussitôt à la suivante et met la clé défaillante en pause quelques minutes.
        {status?.env && (status.env.gemini || status.env.coarena) && <> Les clés définies dans Vercel ({[status.env.gemini && "GEMINI_API_KEY", status.env.coarena && "COARENA_API_KEY"].filter(Boolean).join(", ")}) servent de secours après celles-ci.</>}
      </p>
      {status && !status.encryptionAvailable && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">Le serveur n'a pas de secret de chiffrement : impossible d'enregistrer des clés. Ajoutez AI_KEYS_SECRET dans Vercel.</p>}
      {status?.undecryptable > 0 && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">{status.undecryptable} clé(s) illisible(s) : le secret de chiffrement du serveur a changé. Modifiez-les pour saisir la clé à nouveau.</p>}
      {adding && <KeyForm onDone={() => { setAdding(false); refresh(); }} onCancel={() => setAdding(false)} />}
      {!keys && <Loader2 className="w-5 h-5 animate-spin mx-auto my-6 text-amber-800" />}
      {keys && keys.length === 0 && !adding && <p className="text-sm text-amber-800/70 py-4 text-center">Aucune clé enregistrée{status?.chat ? " — l'assistant utilise pour l'instant les clés de secours de Vercel." : " — l'assistant est hors ligne tant qu'aucune clé ne fonctionne."}</p>}
      <ol className="space-y-2.5">
        {keys?.map((k, i) => {
          const cooling = k.cooldownUntil && Date.parse(k.cooldownUntil) > now;
          const res = results[k.id];
          return (
            <li key={k.id} className={`rounded-2xl border p-3.5 ${k.enabled ? "border-amber-200 bg-white" : "border-amber-100 bg-amber-50/40 opacity-75"}`}>
              {editing === k.id ? (
                <KeyForm initial={k} onDone={() => { setEditing(null); refresh(); }} onCancel={() => setEditing(null)} />
              ) : (
                <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                  <div className="flex lg:flex-col gap-1 shrink-0">
                    <button aria-label="Monter" disabled={i === 0} onClick={() => move(i, -1)} className="p-1 rounded-lg hover:bg-amber-100 disabled:opacity-30 cursor-pointer"><ArrowUp className="w-4 h-4" /></button>
                    <button aria-label="Descendre" disabled={i === keys.length - 1} onClick={() => move(i, 1)} className="p-1 rounded-lg hover:bg-amber-100 disabled:opacity-30 cursor-pointer"><ArrowDown className="w-4 h-4" /></button>
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-bold text-amber-950 flex flex-wrap items-center gap-2">
                      <span className="text-[10px] font-mono bg-amber-100 text-amber-900 rounded px-1.5 py-0.5">#{i + 1}</span>
                      {k.label}
                      <span className="text-[10px] font-bold uppercase bg-[#11211A] text-[#F2B840] rounded px-1.5 py-0.5">{PROVIDER_LABEL[k.provider]}</span>
                      {!k.enabled && <span className="text-[10px] font-bold uppercase bg-amber-200 text-amber-900 rounded px-1.5 py-0.5">désactivée</span>}
                      {cooling && <span className="text-[10px] font-bold uppercase bg-orange-100 text-orange-900 rounded px-1.5 py-0.5">en pause jusqu'à {new Date(k.cooldownUntil!).toLocaleTimeString("fr-FR", { timeStyle: "short" })}</span>}
                      {!k.readable && <span className="text-[10px] font-bold uppercase bg-red-100 text-red-900 rounded px-1.5 py-0.5">illisible</span>}
                    </p>
                    <p className="text-[11px] text-amber-800/80 font-mono break-all">{k.model}{k.visionModel ? ` · photos : ${k.visionModel}` : ""}{k.baseUrl ? ` · ${k.baseUrl}` : ""} · clé {k.keyHint}{k.supportsVision ? " · 📷" : ""}</p>
                    <p className="text-[11px] text-amber-800/70">{k.successCount} réponse(s) · {k.failureCount} échec(s) · dernière utilisation {when(k.lastUsedAt)}</p>
                    {k.lastError && <p className="text-[11px] text-red-800/90 break-words">Dernière erreur ({when(k.lastErrorAt)}) : {k.lastError}</p>}
                    {res && <p role="status" className={`text-[12px] font-semibold flex items-center gap-1 ${res.ok ? "text-emerald-800" : "text-red-800"}`}>{res.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}{res.text}</p>}
                  </div>
                  <div className="flex flex-wrap gap-1.5 shrink-0">
                    <button onClick={() => test(k)} disabled={testing === k.id} className={`${small} border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 flex items-center gap-1`}>
                      {testing === k.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />} Tester
                    </button>
                    {cooling && <button onClick={() => patch(k, { resetCooldown: true })} className={`${small} border-orange-200 bg-orange-50 text-orange-900`}>Reprendre</button>}
                    <button onClick={() => patch(k, { enabled: !k.enabled })} className={`${small} border-amber-200 bg-white text-amber-900 hover:bg-amber-50 flex items-center gap-1`}><Power className="w-3.5 h-3.5" />{k.enabled ? "Désactiver" : "Activer"}</button>
                    <button onClick={() => setEditing(k.id)} className={`${small} border-amber-200 bg-white text-amber-900 hover:bg-amber-50`} aria-label="Modifier"><Pencil className="w-3.5 h-3.5" /></button>
                    <button onClick={() => remove(k)} className={`${small} border-red-200 bg-red-50 text-red-900 hover:bg-red-100`} aria-label="Supprimer"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function SettingsSection({ onSaved }: { onSaved: () => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [sugFr, setSugFr] = useState("");
  const [sugEn, setSugEn] = useState("");
  useEffect(() => {
    adminAuth.api("/ai/settings").then((d: Settings) => { setS(d); setSugFr(d.suggestionsFr.join("\n")); setSugEn(d.suggestionsEn.join("\n")); }).catch(ui.error);
  }, []);
  if (!s) return <section className={card}><Loader2 className="w-5 h-5 animate-spin mx-auto my-6 text-amber-800" /></section>;
  const set = (patch: Partial<Settings>) => setS((x) => ({ ...x!, ...patch }));
  const lines = (t: string) => t.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 8);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { updatedAt: _u, ...rest } = s;
      const saved = await adminAuth.api("/ai/settings", { method: "PUT", body: JSON.stringify({ ...rest, suggestionsFr: lines(sugFr), suggestionsEn: lines(sugEn) }) });
      setS(saved);
      ui.toast("Réglages de l'assistant enregistrés (actifs sous une minute).");
      onSaved();
    } catch (err) {
      ui.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className={card}>
      <h3 className={heading}><Settings2 className="w-4 h-4" /> Réglages de l'assistant</h3>
      <label className="flex items-center gap-2 text-sm font-semibold text-amber-950">
        <input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="w-4 h-4 accent-[#E8A317]" />
        Assistant activé pour les utilisateurs
      </label>
      <div className="grid sm:grid-cols-3 gap-3">
        <label><span className={label}>Nom affiché</span>
          <input required maxLength={60} value={s.assistantName} onChange={(e) => set({ assistantName: e.target.value })} className={adminField} /></label>
        <label><span className={label}>Créativité : {s.temperature.toFixed(1)} <span className="font-normal text-amber-800/60">(0 = factuel, 1 = créatif)</span></span>
          <input type="range" min={0} max={1.2} step={0.1} value={s.temperature} onChange={(e) => set({ temperature: Number(e.target.value) })} className="w-full accent-[#E8A317]" /></label>
        <label><span className={label}>Longueur max. d'une réponse (tokens)</span>
          <input type="number" min={128} max={8192} step={64} value={s.maxOutputTokens} onChange={(e) => set({ maxOutputTokens: Number(e.target.value) })} className={adminField} /></label>
      </div>
      <label className="flex items-center gap-2 text-sm text-amber-950">
        <input type="checkbox" checked={s.includeLiveData} onChange={(e) => set({ includeLiveData: e.target.checked })} className="w-4 h-4 accent-[#E8A317]" />
        Donner à l'assistant les données en direct (prestataires, emplois, annonces, entreprises, chiffres)
      </label>
      <div className="grid sm:grid-cols-2 gap-3">
        <label><span className={label}>Message d'accueil (français)</span>
          <textarea rows={2} maxLength={600} value={s.welcomeFr} onChange={(e) => set({ welcomeFr: e.target.value })} className={adminField} placeholder="Laisser vide pour le message par défaut" /></label>
        <label><span className={label}>Welcome message (English)</span>
          <textarea rows={2} maxLength={600} value={s.welcomeEn} onChange={(e) => set({ welcomeEn: e.target.value })} className={adminField} placeholder="Leave empty for the default" /></label>
        <label><span className={label}>Questions suggérées (FR) — une par ligne, 8 max.</span>
          <textarea rows={4} value={sugFr} onChange={(e) => setSugFr(e.target.value)} className={adminField} placeholder={"Comment devenir prestataire ?\nTrouve-moi un plombier vérifié"} /></label>
        <label><span className={label}>Suggested questions (EN) — one per line, 8 max.</span>
          <textarea rows={4} value={sugEn} onChange={(e) => setSugEn(e.target.value)} className={adminField} placeholder={"How do I become a provider?\nFind me a verified plumber"} /></label>
      </div>
      <label className="block"><span className={label}>Consignes supplémentaires (ton, sujets à éviter, promotions du moment…)</span>
        <textarea rows={4} maxLength={4000} value={s.extraInstructions} onChange={(e) => set({ extraInstructions: e.target.value })} className={adminField} />
        <span className="text-[10px] text-amber-800/60">{s.extraInstructions.length} / 4000</span></label>
      <label className="block"><span className={`${label} flex items-center gap-1`}><BookOpen className="w-3.5 h-3.5" /> Base de connaissances (FAQ, règles, tarifs officiels, contacts du support, nouveautés…)</span>
        <textarea rows={12} maxLength={40000} value={s.knowledgeBase} onChange={(e) => set({ knowledgeBase: e.target.value })} className={`${adminField} font-mono text-[12px]`}
          placeholder={"Q : Comment contacter le support ?\nR : Par WhatsApp au … ou par e-mail à …\n\nQ : Combien coûte une publicité ?\nR : …"} />
        <span className="text-[10px] text-amber-800/60">{s.knowledgeBase.length} / 40 000 — l'assistant connaît déjà toutes les fonctions de l'application ; ajoutez ici ce qui est propre à votre équipe. Ces informations priment sur le guide intégré.</span></label>
      <div className="flex justify-end">
        <button disabled={busy} className="rounded-xl bg-[#E8A317] hover:bg-[#F2B840] text-amber-950 text-sm font-semibold px-5 py-2.5 cursor-pointer disabled:opacity-50">{busy ? "Enregistrement…" : "Enregistrer les réglages"}</button>
      </div>
    </form>
  );
}

function UsageSection() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [fb, setFb] = useState<any | null>(null);
  const [keys, setKeys] = useState<Record<string, string>>({});
  useEffect(() => {
    adminAuth.api("/ai/usage?days=14").then(setRows).catch(ui.error);
    adminAuth.api("/ai/feedback").then(setFb).catch(ui.error);
    adminAuth.api("/ai/keys").then((ks: AiKey[]) => setKeys(Object.fromEntries(ks.map((k) => [k.id, k.label])))).catch(() => {});
  }, []);
  const byDay = useMemo(() => {
    const m = new Map<string, { requests: number; failures: number; latency: number }>();
    for (const r of rows || []) {
      if (r.feature === "test") continue;
      const d = m.get(r.day) || { requests: 0, failures: 0, latency: 0 };
      d.requests += r.requests; d.failures += r.failures; d.latency += Number(r.total_latency_ms) || 0;
      m.set(r.day, d);
    }
    return [...m].sort((a, b) => b[0].localeCompare(a[0]));
  }, [rows]);
  const byKey = useMemo(() => {
    const m = new Map<string, { requests: number; failures: number }>();
    for (const r of rows || []) {
      const d = m.get(r.key_ref) || { requests: 0, failures: 0 };
      d.requests += r.requests; d.failures += r.failures;
      m.set(r.key_ref, d);
    }
    return [...m].sort((a, b) => b[1].requests - a[1].requests);
  }, [rows]);
  const max = Math.max(1, ...byDay.map(([, d]) => d.requests));
  const keyName = (ref: string) => keys[ref] || (ref === "env:gemini" ? "GEMINI_API_KEY (Vercel)" : ref === "env:coarena" ? "COARENA_API_KEY (Vercel)" : "Clé supprimée");

  return (
    <div className="grid lg:grid-cols-2 gap-6">
      <section className={card}>
        <h3 className={heading}><TrendingUp className="w-4 h-4" /> Utilisation (14 jours)</h3>
        {!rows && <Loader2 className="w-5 h-5 animate-spin mx-auto my-6 text-amber-800" />}
        {rows && byDay.length === 0 && <p className="text-sm text-amber-800/70">Aucun appel enregistré.</p>}
        <ul className="space-y-1.5">
          {byDay.map(([day, d]) => (
            <li key={day} className="flex items-center gap-3 text-[12px]">
              <span className="w-20 font-mono text-amber-800/80 shrink-0">{new Date(day).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })}</span>
              <span className="flex-1 h-2.5 rounded-full bg-amber-50 overflow-hidden"><span className="block h-full bg-[#E8A317]" style={{ width: `${(d.requests / max) * 100}%` }} /></span>
              <span className="w-40 text-right text-amber-950 shrink-0">{d.requests} appels{d.failures ? <span className="text-red-800"> · {d.failures} échecs</span> : ""} · {Math.round(d.latency / Math.max(1, d.requests))} ms</span>
            </li>
          ))}
        </ul>
        {byKey.length > 0 && (
          <div className="pt-2 border-t border-amber-100">
            <p className={label}>Par clé</p>
            <ul className="text-[12px] space-y-1">
              {byKey.map(([ref, d]) => <li key={ref} className="flex justify-between gap-3"><span className="truncate">{keyName(ref)}</span><span className="shrink-0">{d.requests} · <span className={d.failures ? "text-red-800" : ""}>{d.failures} échecs</span></span></li>)}
            </ul>
          </div>
        )}
      </section>
      <section className={card}>
        <h3 className={heading}><ThumbsUp className="w-4 h-4" /> Avis des utilisateurs (30 jours)</h3>
        {!fb && <Loader2 className="w-5 h-5 animate-spin mx-auto my-6 text-amber-800" />}
        {fb && (
          <>
            <div className="flex gap-3">
              <span className="flex items-center gap-1.5 text-sm font-bold text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2"><ThumbsUp className="w-4 h-4" /> {fb.up30}</span>
              <span className="flex items-center gap-1.5 text-sm font-bold text-red-800 bg-red-50 rounded-xl px-3 py-2"><ThumbsDown className="w-4 h-4" /> {fb.down30}</span>
            </div>
            <ul className="divide-y divide-amber-50 max-h-80 overflow-y-auto">
              {fb.recent.filter((r: any) => r.comment).map((r: any) => (
                <li key={r.id} className="py-2 text-[12px] flex gap-2">
                  {r.rating > 0 ? <ThumbsUp className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" /> : <ThumbsDown className="w-3.5 h-3.5 text-red-700 shrink-0 mt-0.5" />}
                  <span className="flex-1 text-amber-950">{r.comment}</span>
                  <span className="text-amber-800/60 shrink-0">{when(r.created_at)}</span>
                </li>
              ))}
              {fb.recent.every((r: any) => !r.comment) && <li className="py-3 text-[12px] text-amber-800/70">Aucun commentaire pour l'instant.</li>}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

export default function AdminAiTab() {
  const [status, setStatus] = useState<any>(null);
  const loadStatus = () => adminAuth.api("/ai/status").then(setStatus).catch(() => {});
  useEffect(() => { loadStatus(); }, []);

  return (
    <div className="space-y-6">
      <section className={`${card} !space-y-2`}>
        <h3 className={heading}><Bot className="w-4 h-4" /> État de l'assistant</h3>
        {!status ? <Loader2 className="w-5 h-5 animate-spin text-amber-800" /> : (
          <div className="flex flex-wrap gap-2 text-[12px] font-semibold">
            <span className={`rounded-xl px-3 py-1.5 ${status.chat ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-900"}`}>{status.chat ? "En ligne" : status.enabled ? "Hors ligne : aucune clé disponible" : "Désactivé"}</span>
            <span className="rounded-xl px-3 py-1.5 bg-amber-50 text-amber-950">{status.keys} clé(s) active(s), secours inclus</span>
            <span className={`rounded-xl px-3 py-1.5 ${status.vision ? "bg-amber-50 text-amber-950" : "bg-orange-50 text-orange-900"}`}>Analyse de photos : {status.vision ? "oui" : "aucune clé compatible"}</span>
            <span className="rounded-xl px-3 py-1.5 bg-amber-50 text-amber-950">Chiffrement : {status.encryption === "AI_KEYS_SECRET" ? "secret dédié" : status.encryption ? "dérivé de la clé de service" : "absent"}</span>
          </div>
        )}
      </section>
      <KeysSection status={status} reloadStatus={loadStatus} />
      <SettingsSection onSaved={loadStatus} />
      <UsageSection />
    </div>
  );
}
