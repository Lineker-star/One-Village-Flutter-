// Admin console → Statistiques: visits, downloads, installs and member engagement.
// Visits and downloads come from the anonymous counters (server/analytics.ts); engagement comes from
// the app's own tables (sign-ups, messages, bookings…). Everything is counted per day, Cameroon time.
import React, { useEffect, useMemo, useState } from "react";
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from "recharts";
import { ArrowDownRight, ArrowRight, ArrowUpRight, BarChart3, Download, Loader2, RefreshCw, Table2, Users } from "lucide-react";
import { adminAuth } from "../lib/supabase.ts";

// Validated categorical slots 1–3 (blue, orange, aqua) on a white surface. Aqua and orange sit
// below 3:1 contrast, so every chart also has a legend, a tooltip and the table view.
const C1 = "#257de0";
const C2 = "#f47230";
const C3 = "#00b894";
const GRID = "#f1e6d4";
const AXIS = "#8a6d4b";

type Day = Record<string, number> & { day: string };
type Summary = {
  range: { from: string; to: string; days: number };
  days: Day[];
  totals: Record<string, number>;
  previous: Record<string, number>;
  top: Record<string, Array<{ key: string; n: number }>>;
  github: { total: number; assets: Array<{ release: string; name: string; downloads: number; updatedAt: string }> } | null;
  privacy: { uniquesHashed: boolean };
};

const fmt = (n: number | undefined) => (n ?? 0).toLocaleString("fr-FR");
const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "long" });

let regionNames: Intl.DisplayNames | null = null;
try { regionNames = new Intl.DisplayNames(["fr"], { type: "region" }); } catch { regionNames = null; }

const DIM_LABELS: Record<string, Record<string, string>> = {
  platform: { web: "Navigateur", pwa: "App installée (écran d'accueil)", android_app: "App Android" },
  device: { mobile: "Téléphone", tablet: "Tablette", desktop: "Ordinateur" },
  os: { android: "Android", ios: "iPhone / iPad", windows: "Windows", macos: "Mac", linux: "Linux", chromeos: "ChromeOS", other: "Autre" },
  lang: { fr: "Français", en: "English" },
  visitor_type: { new: "Nouveaux visiteurs", returning: "Visiteurs déjà venus" },
  src: { direct: "Accès direct / favori", "android app": "Application Android" },
  apk_src: { site: "Bouton du site", link: "Lien partagé (ouvert directement)" },
  provider_contacts: { whatsapp: "WhatsApp", call: "Appel", message: "Message dans l'app" },
  install_prompt: { accepted: "Installation acceptée", dismissed: "Installation refusée", shown: "Proposée" },
  view: {
    browse: "Accueil / prestataires", ai: "Assistant IA", ads: "Demandes", jobs: "Emplois", professionals: "Talents",
    dashboard: "Espace membre", messages: "Messages", provider: "Fiche prestataire", company: "Page entreprise",
    pro: "Profil professionnel", job: "Offre d'emploi", claim: "Activation de compte", download: "Page de téléchargement", other: "Autre",
  },
};
function dimLabel(kind: string, key: string) {
  if (kind === "country" || kind === "apk_country") {
    if (key === "??") return "Inconnu";
    try { return regionNames?.of(key) || key; } catch { return key; }
  }
  return DIM_LABELS[kind]?.[key] || DIM_LABELS.src[key] || key;
}

function Delta({ cur, prev }: { cur: number; prev: number }) {
  if (!prev) return <span className="text-[11px] text-amber-800/60">{cur ? "nouveau sur la période" : "—"}</span>;
  const pct = Math.round(((cur - prev) / prev) * 100);
  const Icon = pct > 0 ? ArrowUpRight : pct < 0 ? ArrowDownRight : ArrowRight;
  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] text-amber-900/80">
      <Icon className="w-3.5 h-3.5" aria-hidden />{pct > 0 ? "+" : ""}{pct} % vs période précédente
    </span>
  );
}

/** Small single-series bar sparkline for a tile (one hue, no legend needed). */
function Spark({ data, k }: { data: Day[]; k: string }) {
  const max = Math.max(1, ...data.map((d) => d[k] || 0));
  return (
    <div className="flex items-end gap-px h-8 mt-2" aria-hidden>
      {data.map((d) => (
        <div key={d.day} title={`${longDay(d.day)} : ${fmt(d[k])}`} className="flex-1 rounded-t-[2px]"
          style={{ height: `${Math.max(d[k] ? 8 : 2, ((d[k] || 0) / max) * 100)}%`, background: d[k] ? C1 : "#eadcc6" }} />
      ))}
    </div>
  );
}

function Tile({ label, value, prev, sub, spark, k }: { label: string; value: number; prev?: number; sub?: string; spark?: Day[]; k?: string }) {
  return (
    <div className="bg-white border border-amber-100 rounded-2xl p-4 shadow-sm">
      <p className="text-[10px] font-black uppercase tracking-wider text-amber-900/70">{label}</p>
      <p className="font-serif font-bold text-3xl mt-1 tabular-nums text-amber-950">{fmt(value)}</p>
      {prev !== undefined ? <Delta cur={value} prev={prev} /> : null}
      {sub && <p className="text-[11px] text-amber-800/70 mt-0.5">{sub}</p>}
      {spark && k && <Spark data={spark} k={k} />}
    </div>
  );
}

function TopList({ title, kind, rows, note }: { title: string; kind: string; rows: Array<{ key: string; n: number }> | undefined; note?: string }) {
  const list = rows || [];
  const total = list.reduce((s, r) => s + r.n, 0);
  const max = Math.max(1, ...list.map((r) => r.n));
  return (
    <div className="bg-white border border-amber-100 rounded-2xl p-4 shadow-sm">
      <h4 className="text-[11px] font-black uppercase tracking-wider text-amber-950">{title}</h4>
      {note && <p className="text-[11px] text-amber-800/60 mt-0.5">{note}</p>}
      {list.length === 0 ? (
        <p className="text-[12px] text-amber-800/60 mt-3">Pas encore de données.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {list.map((r) => (
            <li key={r.key} className="text-[12px]">
              <div className="flex justify-between gap-2">
                <span className="truncate text-amber-950">{dimLabel(kind, r.key)}</span>
                <span className="tabular-nums text-amber-900/80 shrink-0">{fmt(r.n)} · {Math.round((r.n / total) * 100)} %</span>
              </div>
              <div className="h-1.5 bg-amber-50 rounded-full mt-1">
                <div className="h-1.5 rounded-full" style={{ width: `${(r.n / max) * 100}%`, background: C1 }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const tooltipStyle = { borderRadius: 12, border: "1px solid #f3e3c7", fontSize: 12 };
// Legend names in the text colour; the coloured mark next to each name carries the identity.
const legendText = (value: string) => <span style={{ color: "#3b2a17" }}>{value}</span>;
const axisProps = { tick: { fontSize: 11, fill: AXIS }, tickLine: false, axisLine: false } as const;

function Section({ icon: Icon, title, children, hint }: { icon: any; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-black text-amber-950 text-sm uppercase flex items-center gap-2"><Icon className="w-4 h-4" /> {title}</h3>
        {hint && <p className="text-[12px] text-amber-800/70 mt-0.5">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

export default function AdminAnalyticsTab() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showTable, setShowTable] = useState(false);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);

  const load = (d = days) => {
    setLoading(true);
    setError("");
    adminAuth.api(`/analytics?days=${d}`)
      .then((s: Summary) => { setData(s); setLoadedAt(new Date()); })
      .catch((e) => setError(e.message || "Statistiques indisponibles."))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(days); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [days]);

  const chartDays = useMemo(() => (data?.days || []).map((d) => ({ ...d, label: shortDay(d.day) })), [data]);
  const t = data?.totals || {};
  const p = data?.previous || {};
  const prompts = data?.top.install_prompt || [];
  const accepted = prompts.find((x) => x.key === "accepted")?.n || 0;
  const answered = accepted + (prompts.find((x) => x.key === "dismissed")?.n || 0);
  const noTraffic = data && !t.sessions && !p.sessions;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-serif font-bold text-2xl text-amber-950">Statistiques</h2>
          <p className="text-[12px] text-amber-800/70">
            {data ? `Du ${longDay(data.range.from)} au ${longDay(data.range.to)} (heure du Cameroun)` : "Chargement…"}
            {loadedAt && ` · actualisé à ${loadedAt.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="Période" className="inline-flex bg-white border border-amber-200 rounded-xl p-0.5">
            {[7, 30, 90].map((d) => (
              <button key={d} onClick={() => setDays(d)} aria-pressed={days === d}
                className={`px-3 py-1.5 text-[12px] font-bold rounded-lg cursor-pointer ${days === d ? "bg-[#11211A] text-white" : "text-amber-900 hover:bg-amber-50"}`}>
                {d} jours
              </button>
            ))}
          </div>
          <button onClick={() => load()} disabled={loading} aria-label="Actualiser"
            className="p-2 rounded-xl border border-amber-200 bg-white text-amber-900 hover:bg-amber-50 cursor-pointer disabled:opacity-50">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-2xl px-4 py-3">{error}</p>}
      {!data && !error && <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-amber-700" /></div>}

      {data && (
        <>
          {noTraffic && (
            <p className="text-[12px] text-amber-900 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3">
              Le comptage des visites, des téléchargements et des installations a commencé avec cette version : ces chiffres se
              rempliront au fil des jours. Les inscriptions, messages, réservations et autres activités ci-dessous sont déjà
              complets, car ils viennent directement de la base de données.
            </p>
          )}

          <Section icon={Users} title="Audience" hint="Visiteurs uniques comptés par jour, sans cookie ; une visite = une session de navigation.">
            <div className="grid grid-cols-2 xl:grid-cols-5 gap-3">
              <Tile label="Visiteurs uniques" value={t.visitors} prev={p.visitors} sub="somme des visiteurs par jour" />
              <Tile label="Visites" value={t.sessions} prev={p.sessions} />
              <Tile label="Pages vues" value={t.views} prev={p.views} sub={t.sessions ? `${(t.views / t.sessions).toFixed(1)} par visite` : undefined} />
              <Tile label="Membres connectés" value={t.members} prev={p.members} sub="membres actifs, comptés par jour" />
              <Tile label="Nouveaux visiteurs" value={t.new_visitors} prev={p.new_visitors}
                sub={t.sessions ? `${Math.round((t.new_visitors / t.sessions) * 100)} % des visites` : undefined} />
            </div>
            <div className="bg-white border border-amber-100 rounded-2xl p-4 shadow-sm">
              <h4 className="text-[11px] font-black uppercase tracking-wider text-amber-950 mb-2">Trafic par jour</h4>
              <ResponsiveContainer width="100%" height={260}>
                <LineChart data={chartDays} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="label" {...axisProps} minTickGap={16} />
                  <YAxis {...axisProps} allowDecimals={false} />
                  <Tooltip contentStyle={tooltipStyle} labelFormatter={(_, pl) => (pl?.[0] ? longDay((pl[0].payload as Day).day) : "")} />
                  <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} formatter={legendText} />
                  <Line isAnimationActive={false} type="monotone" dataKey="visitors" name="Visiteurs uniques" stroke={C1} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                  <Line isAnimationActive={false} type="monotone" dataKey="sessions" name="Visites" stroke={C2} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                  <Line isAnimationActive={false} type="monotone" dataKey="views" name="Pages vues" stroke={C3} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Section>

          <Section icon={Download} title="Téléchargements & installations">
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
              <Tile label="App Android téléchargée" value={t.apk_downloads} prev={p.apk_downloads} sub="via onevillage.site/download/android" />
              <Tile label="Fichier APK sur GitHub" value={data.github?.total ?? 0}
                sub={data.github ? "téléchargements de la version actuelle (repart de 0 à chaque nouvelle version)" : "GitHub indisponible pour le moment"} />
              <Tile label="Installations sur l'écran d'accueil" value={t.pwa_installs} prev={p.pwa_installs} sub="téléphones et ordinateurs (PWA)" />
              <Tile label="Invitation à installer acceptée" value={accepted}
                sub={answered ? `${Math.round((accepted / answered) * 100)} % des personnes qui ont répondu` : "pas encore de réponse"} />
            </div>
            <div className="bg-white border border-amber-100 rounded-2xl p-4 shadow-sm">
              <h4 className="text-[11px] font-black uppercase tracking-wider text-amber-950 mb-2">Par jour</h4>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={chartDays} margin={{ top: 8, right: 12, left: -12, bottom: 0 }} barGap={2}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="label" {...axisProps} minTickGap={16} />
                  <YAxis {...axisProps} allowDecimals={false} />
                  <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "#fbf4e8" }} labelFormatter={(_, pl) => (pl?.[0] ? longDay((pl[0].payload as Day).day) : "")} />
                  <Legend wrapperStyle={{ fontSize: 12 }} formatter={legendText} />
                  <Bar isAnimationActive={false} dataKey="apk_downloads" name="App Android" fill={C1} radius={[4, 4, 0, 0]} maxBarSize={18} />
                  <Bar isAnimationActive={false} dataKey="pwa_installs" name="Installations écran d'accueil" fill={C2} radius={[4, 4, 0, 0]} maxBarSize={18} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Section>

          <Section icon={BarChart3} title="Engagement des membres" hint="Directement depuis la base de données (comptes administrateurs exclus des inscriptions).">
            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
              <Tile label="Inscriptions" value={t.signups} prev={p.signups} sub={`dont ${fmt(t.provider_signups)} prestataire(s)`} spark={data.days} k="signups" />
              <Tile label="Messages envoyés" value={t.messages} prev={p.messages} spark={data.days} k="messages" />
              <Tile label="Nouvelles conversations" value={t.chats} prev={p.chats} spark={data.days} k="chats" />
              <Tile label="Réservations" value={t.bookings} prev={p.bookings} spark={data.days} k="bookings" />
              <Tile label="Avis laissés" value={t.reviews} prev={p.reviews} spark={data.days} k="reviews" />
              <Tile label="Demandes publiées" value={t.requests} prev={p.requests} spark={data.days} k="requests" />
              <Tile label="Offres d'emploi" value={t.jobs} prev={p.jobs} spark={data.days} k="jobs" />
              <Tile label="Candidatures" value={t.applications} prev={p.applications} spark={data.days} k="applications" />
              <Tile label="Réponses de l'assistant IA" value={t.ai_answers} prev={p.ai_answers} spark={data.days} k="ai_answers" />
              <Tile label="Notifications activées" value={t.push_subscriptions} prev={p.push_subscriptions} spark={data.days} k="push_subscriptions" />
              <Tile label="Fiches prestataires vues" value={t.provider_views} prev={p.provider_views} spark={data.days} k="provider_views" />
              <Tile label="Prestataires contactés" value={t.provider_contacts} prev={p.provider_contacts} sub="WhatsApp, appel ou message" spark={data.days} k="provider_contacts" />
            </div>
          </Section>

          <Section icon={Users} title="Qui sont les visiteurs ?" hint="Répartition des visites sur la période.">
            <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
              <TopList title="D'où ils viennent" kind="src" rows={data.top.src} note="site d'origine, ou ?utm_source= / ?ref= dans le lien" />
              <TopList title="Écrans les plus ouverts" kind="view" rows={data.top.view} />
              <TopList title="Ville choisie dans l'app" kind="app_city" rows={data.top.app_city} />
              <TopList title="Pays" kind="country" rows={data.top.country} />
              <TopList title="Ville (réseau)" kind="geo_city" rows={data.top.geo_city} note="approximative, d'après le réseau" />
              <TopList title="Comment ils utilisent One Village" kind="platform" rows={data.top.platform} />
              <TopList title="Appareils" kind="device" rows={data.top.device} />
              <TopList title="Systèmes" kind="os" rows={data.top.os} />
              <TopList title="Langue" kind="lang" rows={data.top.lang} />
              <TopList title="Nouveaux ou habitués" kind="visitor_type" rows={data.top.visitor_type} />
              <TopList title="Fiches prestataires les plus vues" kind="providers" rows={data.top.providers} />
              <TopList title="Comment les prestataires sont contactés" kind="provider_contacts" rows={data.top.provider_contacts} />
              <TopList title="Téléchargements Android : origine" kind="apk_src" rows={data.top.apk_src} />
              <TopList title="Téléchargements Android : pays" kind="apk_country" rows={data.top.apk_country} />
            </div>
          </Section>

          <section className="space-y-3">
            <button onClick={() => setShowTable((v) => !v)} aria-expanded={showTable}
              className="inline-flex items-center gap-2 text-[12px] font-bold text-amber-950 bg-white border border-amber-200 rounded-xl px-3 py-2 hover:bg-amber-50 cursor-pointer">
              <Table2 className="w-4 h-4" /> {showTable ? "Masquer les chiffres par jour" : "Voir les chiffres par jour"}
            </button>
            {showTable && (
              <div className="overflow-x-auto bg-white border border-amber-100 rounded-2xl">
                <table className="min-w-full text-[12px] tabular-nums">
                  <thead className="bg-amber-50 text-amber-950">
                    <tr>
                      {["Jour", "Visiteurs", "Visites", "Pages vues", "Membres", "Android", "PWA", "Inscriptions", "Messages", "Réservations", "Candidatures", "IA"].map((h) => (
                        <th key={h} className="px-3 py-2 text-left font-black whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-50">
                    {[...data.days].reverse().map((d) => (
                      <tr key={d.day}>
                        <td className="px-3 py-1.5 whitespace-nowrap text-amber-950">{longDay(d.day)}</td>
                        {["visitors", "sessions", "views", "members", "apk_downloads", "pwa_installs", "signups", "messages", "bookings", "applications", "ai_answers"].map((k) => (
                          <td key={k} className="px-3 py-1.5 text-amber-900">{fmt(d[k])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <p className="text-[11px] text-amber-800/70 leading-relaxed">
            Confidentialité : aucune adresse IP, aucun cookie et aucun identifiant de membre n'est enregistré. Un visiteur unique
            est reconnu le jour même par une empreinte chiffrée qui change chaque jour et qui est effacée après 2 jours ; les
            navigateurs qui demandent à ne pas être suivis (Do Not Track / GPC) comptent dans les visites, mais pas dans les
            visiteurs uniques. Les robots et aperçus de liens (WhatsApp, Facebook…) ne sont pas comptés, ni l'utilisation de la console.
            {!data.privacy.uniquesHashed && " Les visiteurs uniques ne sont pas encore comptés : la clé du serveur manque."}
          </p>
        </>
      )}
    </div>
  );
}

/** Overview card: the last 7 days at a glance, with a link to the full statistics. */
export function AnalyticsSnapshot({ onOpen }: { onOpen: () => void }) {
  const [s, setS] = useState<Summary | null>(null);
  useEffect(() => { adminAuth.api("/analytics?days=7").then(setS).catch(() => {}); }, []);
  if (!s) return null;
  const today = s.days[s.days.length - 1] || ({} as Day);
  const items = [
    { label: "Visiteurs aujourd'hui", n: today.visitors },
    { label: "Visiteurs (7 jours)", n: s.totals.visitors },
    { label: "Téléchargements Android (7 j)", n: s.totals.apk_downloads },
    { label: "Installations (7 j)", n: s.totals.pwa_installs },
    { label: "Inscriptions (7 j)", n: s.totals.signups },
    { label: "Messages (7 j)", n: s.totals.messages },
  ];
  return (
    <button onClick={onOpen} className="w-full text-left bg-white border border-amber-100 rounded-3xl p-5 shadow-sm hover:-translate-y-0.5 transition-transform cursor-pointer">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-black text-amber-950 text-sm uppercase flex items-center gap-2"><BarChart3 className="w-4 h-4" /> Fréquentation</h3>
        <span className="text-[12px] font-bold text-amber-900 inline-flex items-center gap-1">Toutes les statistiques <ArrowRight className="w-3.5 h-3.5" /></span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        {items.map((i) => (
          <div key={i.label}>
            <p className="font-serif font-bold text-2xl tabular-nums text-amber-950">{fmt(i.n)}</p>
            <p className="text-[11px] text-amber-800/70">{i.label}</p>
          </div>
        ))}
      </div>
    </button>
  );
}
