/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Application chrome. Two personalities from one component set:
//   • lg and up  → a web application: fixed sidebar, sticky top bar with global search,
//                  notifications and account menu.
//   • below lg   → a native-feeling mobile app: compact app bar, bottom tab bar (BottomNav),
//                  full-height sheets for the menu and notifications, live toasts.

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  Bell, BellRing, Briefcase, CalendarCheck, ChevronRight, Download, Globe, Heart, LayoutDashboard,
  LogIn, LogOut, Megaphone, MessageCircle, Plus, Search, Settings, ShieldCheck, Sparkles, Store,
  User as UserIcon, Users, X, CheckCheck, BellOff, Home,
} from "lucide-react";
import CityChip from "./CityPicker.tsx";
import AppDownloadButtons from "./AppDownload.tsx";
import { isInstalledApp, detectMobileOS } from "../lib/platform.ts";
import {
  useInbox, unreadCount, markAllRead, markRead, clearInbox, onToast, enablePush, getPushState,
  pushSupported, type InboxItem, type PushState,
} from "../lib/notifications.ts";
import type { UserProfile } from "../types.ts";

export type AppView = "browse" | "ai" | "ads" | "jobs" | "professionals" | "dashboard" | "messages";
type Lang = "fr" | "en";

export const VIEW_META: Record<AppView, { fr: string; en: string; subFr: string; subEn: string; icon: React.ComponentType<any> }> = {
  browse: { fr: "Accueil", en: "Home", subFr: "Services de confiance près de chez vous", subEn: "Trusted services near you", icon: Store },
  ads: { fr: "Annonces", en: "Requests", subFr: "Demandes et entraide du quartier", subEn: "Neighbourhood requests & mutual aid", icon: Megaphone },
  jobs: { fr: "Emplois", en: "Jobs", subFr: "Offres d'emploi locales", subEn: "Local job openings", icon: Briefcase },
  professionals: { fr: "Talents", en: "Talent", subFr: "Profils professionnels", subEn: "Professional profiles", icon: Users },
  ai: { fr: "Assistant", en: "Assistant", subFr: "Prix justes, traductions, conseils", subEn: "Fair prices, translations, advice", icon: Sparkles },
  messages: { fr: "Messages", en: "Messages", subFr: "Vos conversations", subEn: "Your conversations", icon: MessageCircle },
  dashboard: { fr: "Mon espace", en: "My space", subFr: "Réservations et profil", subEn: "Bookings and profile", icon: LayoutDashboard },
};

export function initials(name?: string | null) {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "OV";
  return (parts[0][0] + (parts[1]?.[0] || "")).toUpperCase();
}

function Avatar({ user, size = 36 }: { user: UserProfile | null; size?: number }) {
  const s = { width: size, height: size };
  if (user?.avatarUrl) return <img src={user.avatarUrl} alt="" style={s} className="rounded-full object-cover ring-2 ring-white" referrerPolicy="no-referrer" />;
  return (
    <span style={s} className="rounded-full bg-gradient-to-br from-[#E8A317] to-[#B2482A] text-white font-semibold text-[13px] flex items-center justify-center ring-2 ring-white">
      {user ? initials(user.fullName) : <UserIcon className="w-4 h-4" />}
    </span>
  );
}

function timeAgo(ts: number, lang: Lang) {
  const s = Math.max(1, Math.round((Date.now() - ts) / 1000));
  const fr = lang === "fr";
  if (s < 60) return fr ? "à l'instant" : "just now";
  const m = Math.round(s / 60);
  if (m < 60) return fr ? `il y a ${m} min` : `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return fr ? `il y a ${h} h` : `${h} h ago`;
  const d = Math.round(h / 24);
  return fr ? `il y a ${d} j` : `${d} d ago`;
}

const KIND_ICON: Record<InboxItem["kind"], React.ComponentType<any>> = {
  chat: MessageCircle,
  booking: CalendarCheck,
  job: Briefcase,
  system: Bell,
};

// ------------------------------------------------------------------ Notification centre ----

interface NotificationCenterProps {
  lang: Lang;
  currentUser: UserProfile | null;
  getAccessToken: () => Promise<string | null>;
  onOpenItem: (item: InboxItem) => void;
  tone?: "light" | "plain";
}

export function NotificationCenter({ lang, currentUser, getAccessToken, onOpenItem }: NotificationCenterProps) {
  const fr = lang === "fr";
  const inbox = useInbox();
  const unread = unreadCount(inbox);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<PushState>("default");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => { getPushState().then(setState); }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (window.innerWidth >= 1024 && ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => { window.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  }, [open]);

  const iosNeedsInstall = detectMobileOS() === "ios" && !isInstalledApp();

  const turnOn = async () => {
    setBusy(true);
    try { setState(await enablePush(await getAccessToken())); } finally { setBusy(false); }
  };

  const panel = (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-5 pt-5 pb-3" style={{ paddingTop: "max(1.25rem, env(safe-area-inset-top))" }}>
        <div>
          <h2 className="font-display text-[22px] text-amber-950 leading-none">Notifications</h2>
          <p className="text-xs text-amber-800/60 mt-1">{unread > 0 ? (fr ? `${unread} non lue${unread > 1 ? "s" : ""}` : `${unread} unread`) : (fr ? "Vous êtes à jour" : "You're all caught up")}</p>
        </div>
        <div className="flex items-center gap-1">
          {inbox.length > 0 && (
            <button onClick={markAllRead} className="p-2 rounded-full text-amber-800 hover:bg-amber-100/70 cursor-pointer" title={fr ? "Tout marquer comme lu" : "Mark all read"}>
              <CheckCheck className="w-[18px] h-[18px]" />
            </button>
          )}
          <button onClick={() => setOpen(false)} className="p-2 rounded-full text-amber-800 hover:bg-amber-100/70 cursor-pointer" aria-label={fr ? "Fermer" : "Close"}>
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>
      </div>

      {currentUser && state !== "granted" && (
        <div className="mx-4 mb-3 rounded-2xl bg-amber-950 text-white p-4 relative overflow-hidden">
          <div className="absolute inset-0 weave opacity-50 pointer-events-none" />
          <div className="relative flex gap-3">
            <span className="w-10 h-10 rounded-xl bg-[#E8A317] text-amber-950 flex items-center justify-center shrink-0">
              {state === "denied" ? <BellOff className="w-5 h-5" /> : <BellRing className="w-5 h-5" />}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                {state === "denied"
                  ? (fr ? "Notifications bloquées" : "Notifications are blocked")
                  : (fr ? "Ne ratez aucun message" : "Never miss a message")}
              </p>
              <p className="text-xs text-amber-100/75 mt-0.5 leading-relaxed">
                {state === "denied"
                  ? (fr ? "Autorisez-les dans les réglages du navigateur ou du téléphone pour One Village." : "Allow them for One Village in your browser or phone settings.")
                  : iosNeedsInstall || (!pushSupported() && state === "unsupported")
                  ? (fr ? "Sur iPhone, ajoutez d'abord One Village à l'écran d'accueil, puis activez les notifications ici." : "On iPhone, add One Village to your Home Screen first, then turn notifications on here.")
                  : (fr ? "Réservations, messages et candidatures — directement sur votre téléphone." : "Bookings, messages and applications — straight to your phone.")}
              </p>
              {state === "default" && !iosNeedsInstall && (
                <button onClick={turnOn} disabled={busy} className="mt-3 bg-[#E8A317] hover:bg-[#F2B840] text-amber-950 text-xs font-semibold px-4 py-2 rounded-full cursor-pointer disabled:opacity-60">
                  {busy ? (fr ? "Activation…" : "Turning on…") : (fr ? "Activer les notifications" : "Turn on notifications")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-2 pb-6 no-scrollbar">
        {inbox.length === 0 ? (
          <div className="text-center px-8 py-14">
            <span className="mx-auto w-14 h-14 rounded-full bg-amber-100/70 text-amber-800 flex items-center justify-center">
              <Bell className="w-6 h-6" />
            </span>
            <p className="font-display text-lg text-amber-950 mt-4">{fr ? "Rien de neuf pour l'instant" : "Nothing new yet"}</p>
            <p className="text-xs text-amber-800/65 mt-1.5 leading-relaxed">
              {currentUser
                ? (fr ? "Les messages, réservations et candidatures apparaîtront ici." : "Messages, bookings and applications will show up here.")
                : (fr ? "Connectez-vous pour recevoir vos messages et réservations." : "Sign in to receive your messages and bookings.")}
            </p>
          </div>
        ) : (
          <ul className="space-y-0.5">
            {inbox.map((n) => {
              const Icon = KIND_ICON[n.kind] || Bell;
              return (
                <li key={n.id}>
                  <button
                    onClick={() => { markRead(n.id); setOpen(false); onOpenItem(n); }}
                    className={`w-full text-left flex gap-3 px-3 py-3 rounded-2xl transition-colors cursor-pointer ${n.read ? "hover:bg-amber-50" : "bg-[#E8A317]/10 hover:bg-[#E8A317]/15"}`}
                  >
                    <span className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${n.kind === "chat" ? "bg-amber-950 text-[#F2B840]" : n.kind === "booking" ? "bg-[#B2482A] text-white" : "bg-amber-100 text-amber-900"}`}>
                      <Icon className="w-[18px] h-[18px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="text-sm font-semibold text-amber-950 truncate">{n.title}</span>
                        <span className="text-[11px] text-amber-800/55 shrink-0">{timeAgo(n.at, lang)}</span>
                      </span>
                      <span className="block text-[13px] text-amber-900/75 line-clamp-2 mt-0.5">{n.body}</span>
                    </span>
                    {!n.read && <span className="w-2 h-2 rounded-full bg-[#B2482A] mt-2 shrink-0" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {inbox.length > 0 && (
          <button onClick={clearInbox} className="mt-3 mx-auto block text-xs text-amber-800/60 hover:text-amber-950 cursor-pointer">
            {fr ? "Effacer l'historique" : "Clear history"}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative w-10 h-10 rounded-full flex items-center justify-center text-amber-950 hover:bg-amber-900/[0.06] active:scale-95 transition cursor-pointer"
        aria-label={fr ? "Notifications" : "Notifications"}
      >
        <Bell className="w-[21px] h-[21px]" strokeWidth={2} />
        {unread > 0 && (
          <span className="absolute top-1.5 right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#B2482A] text-white text-[10px] font-bold leading-[17px] text-center ring-2 ring-[#F5F1E6]">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {/* Desktop dropdown */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            className="hidden lg:block absolute right-0 top-full mt-2 w-[380px] h-[520px] bg-[#FBF9F3] border border-amber-900/10 rounded-3xl shadow-[0_24px_60px_-20px_rgba(17,33,26,0.35)] z-50 overflow-hidden"
          >
            {panel}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile full-screen sheet */}
      {typeof document !== "undefined" && createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", stiffness: 380, damping: 38 }}
              className="lg:hidden fixed inset-0 z-[70] bg-[#FBF9F3]"
            >
              {panel}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}

// ------------------------------------------------------------------------- Live toast ----

export function LiveToast({ lang, onOpenItem }: { lang: Lang; onOpenItem: (item: InboxItem) => void }) {
  const [item, setItem] = useState<InboxItem | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    const off = onToast((i) => {
      setItem(i);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setItem(null), 4800);
    });
    return () => { off(); window.clearTimeout(timer); };
  }, []);
  const Icon = item ? KIND_ICON[item.kind] || Bell : Bell;
  return createPortal(
    <AnimatePresence>
      {item && (
        <motion.button
          key={item.id}
          initial={{ y: -90, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -90, opacity: 0 }}
          transition={{ type: "spring", stiffness: 420, damping: 34 }}
          onClick={() => { markRead(item.id); setItem(null); onOpenItem(item); }}
          className="fixed z-[80] left-3 right-3 lg:left-auto lg:right-6 lg:w-[360px] flex items-center gap-3 text-left bg-amber-950 text-white rounded-2xl px-4 py-3 shadow-2xl cursor-pointer"
          style={{ top: "calc(env(safe-area-inset-top, 0px) + 10px)" }}
          aria-live="polite"
        >
          <span className="w-9 h-9 rounded-full bg-[#E8A317] text-amber-950 flex items-center justify-center shrink-0"><Icon className="w-[18px] h-[18px]" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold truncate">{item.title}</span>
            <span className="block text-xs text-amber-100/80 truncate">{item.body}</span>
          </span>
          <span className="text-[11px] text-[#F2B840] shrink-0">{lang === "fr" ? "Voir" : "View"}</span>
        </motion.button>
      )}
    </AnimatePresence>,
    document.body
  );
}

// ------------------------------------------------------------------------ Desktop chrome ----

interface ShellNavProps {
  lang: Lang;
  setLang: (l: Lang) => void;
  activeView: AppView;
  onNavigate: (v: AppView) => void;
  currentUser: UserProfile | null;
  showSavedOnly: boolean;
  savedCount: number;
  onToggleSaved: () => void;
  onOffer: () => void;
  onSignIn: () => void;
  onSignUp: () => void;
  onLogout: () => void;
  onSettings: () => void;
  onShowWelcome: () => void;
  /** Unread direct messages, shown on the Messages entry. */
  messagesBadge?: number;
}

export function DesktopSidebar(p: ShellNavProps & { brandLogo: string }) {
  const fr = p.lang === "fr";
  const discover: AppView[] = ["browse", "ads", "jobs", "professionals", "ai"];
  const mine: AppView[] = p.currentUser
    ? ["messages", "dashboard"]
    : [];

  const item = (v: AppView) => {
    const meta = VIEW_META[v];
    const Icon = meta.icon;
    const active = p.activeView === v && !(v === "browse" && p.showSavedOnly);
    return (
      <button
        key={v}
        onClick={() => p.onNavigate(v)}
        aria-current={active ? "page" : undefined}
        className={`group w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[14px] transition-colors cursor-pointer ${
          active ? "bg-amber-950 text-white" : "text-amber-900/80 hover:bg-amber-900/[0.06] hover:text-amber-950"
        }`}
      >
        <Icon className={`w-[18px] h-[18px] ${active ? "text-[#F2B840]" : "text-amber-800/60 group-hover:text-amber-950"}`} strokeWidth={2} />
        <span className="font-medium">{fr ? meta.fr : meta.en}</span>
        {v === "ai" && <span className="ml-auto text-[10px] font-semibold uppercase tracking-wide text-[#B2482A]">IA</span>}
        {v === "messages" && !!p.messagesBadge && (
          <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-[#B2482A] text-white text-[11px] font-bold grid place-items-center" aria-label={fr ? `${p.messagesBadge} non lus` : `${p.messagesBadge} unread`}>
            {p.messagesBadge > 99 ? "99+" : p.messagesBadge}
          </span>
        )}
      </button>
    );
  };

  return (
    <aside className="hidden lg:flex fixed inset-y-0 left-0 z-40 w-[260px] flex-col bg-[#FBF9F3] border-r border-amber-900/10">
      <div className="px-5 pt-5 pb-4">
        <button onClick={() => p.onNavigate("browse")} className="flex items-center gap-2.5 cursor-pointer" aria-label="One Village">
          <img src={p.brandLogo} alt="" className="w-9 h-9 rounded-xl object-contain bg-white ring-1 ring-amber-900/10" referrerPolicy="no-referrer" />
          <span className="text-left">
            <span className="block font-display text-[21px] leading-none text-amber-950">One Village</span>
            <span className="block text-[11px] text-amber-800/60 mt-1">{fr ? "Le village, dans la poche" : "Your village, in your pocket"}</span>
          </span>
        </button>
        <div className="mt-4">
          <CityChip lang={p.lang} variant="header" className="w-full justify-between" />
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto no-scrollbar px-3 space-y-6">
        <div className="space-y-0.5">
          <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-800/45">{fr ? "Découvrir" : "Discover"}</p>
          {discover.map(item)}
        </div>
        <div className="space-y-0.5">
          <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-800/45">{fr ? "Mon espace" : "My space"}</p>
          {mine.map(item)}
          <button
            onClick={p.onToggleSaved}
            className={`group w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[14px] transition-colors cursor-pointer ${
              p.showSavedOnly && p.activeView === "browse" ? "bg-amber-950 text-white" : "text-amber-900/80 hover:bg-amber-900/[0.06] hover:text-amber-950"
            }`}
          >
            <Heart className={`w-[18px] h-[18px] ${p.showSavedOnly && p.activeView === "browse" ? "text-[#F2B840] fill-current" : "text-amber-800/60"}`} />
            <span className="font-medium">{fr ? "Favoris" : "Saved"}</span>
            {p.savedCount > 0 && <span className="ml-auto text-[11px] font-semibold text-amber-800/60">{p.savedCount}</span>}
          </button>
          {p.currentUser && (
            <button onClick={p.onSettings} className="group w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[14px] text-amber-900/80 hover:bg-amber-900/[0.06] hover:text-amber-950 transition-colors cursor-pointer">
              <Settings className="w-[18px] h-[18px] text-amber-800/60" />
              <span className="font-medium">{fr ? "Paramètres" : "Settings"}</span>
            </button>
          )}
        </div>

        <div className="mx-1 rounded-2xl bg-amber-950 text-white p-4 relative overflow-hidden">
          <div className="absolute inset-0 weave opacity-50 pointer-events-none" />
          <div className="relative">
            <p className="font-display text-lg leading-snug">{fr ? "Vous avez un savoir-faire ?" : "Got a skill?"}</p>
            <p className="text-xs text-amber-100/70 mt-1 leading-relaxed">{fr ? "Créez votre vitrine et recevez des clients de votre ville." : "Build your listing and get clients from your city."}</p>
            <button onClick={p.onOffer} className="mt-3 w-full inline-flex items-center justify-center gap-1.5 bg-[#E8A317] hover:bg-[#F2B840] text-amber-950 text-[13px] font-semibold py-2 rounded-full cursor-pointer transition-colors">
              <Plus className="w-4 h-4" strokeWidth={2.5} />
              {p.currentUser?.role === "provider" ? (fr ? "Gérer mon activité" : "Manage my business") : (fr ? "Proposer un service" : "Offer a service")}
            </button>
          </div>
        </div>
      </nav>

      <div className="p-3 border-t border-amber-900/10">
        {p.currentUser ? (
          <div className="flex items-center gap-2.5 px-2 py-1.5">
            <Avatar user={p.currentUser} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-amber-950 truncate">{p.currentUser.fullName || p.currentUser.phone}</p>
              <p className="text-[11px] text-amber-800/60 truncate">{p.currentUser.city || "Cameroun"}</p>
            </div>
            <button onClick={p.onLogout} className="p-2 rounded-lg text-amber-800/60 hover:text-[#B2482A] hover:bg-amber-900/[0.06] cursor-pointer" title={fr ? "Se déconnecter" : "Sign out"}>
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button onClick={p.onSignIn} className="text-[13px] font-semibold text-amber-950 py-2.5 rounded-full ring-1 ring-amber-900/15 hover:bg-amber-900/[0.04] cursor-pointer">{fr ? "Connexion" : "Sign in"}</button>
            <button onClick={p.onSignUp} className="text-[13px] font-semibold text-white bg-amber-950 hover:bg-amber-900 py-2.5 rounded-full cursor-pointer">{fr ? "S'inscrire" : "Sign up"}</button>
          </div>
        )}
        <div className="flex items-center justify-between px-2 pt-2 text-[11px] text-amber-800/50">
          <button onClick={() => p.setLang(fr ? "en" : "fr")} className="inline-flex items-center gap-1 hover:text-amber-950 cursor-pointer"><Globe className="w-3.5 h-3.5" />{fr ? "English" : "Français"}</button>
          <button onClick={p.onShowWelcome} className="hover:text-amber-950 cursor-pointer">{fr ? "À propos" : "About"}</button>
        </div>
      </div>
    </aside>
  );
}

interface TopBarProps {
  lang: Lang;
  setLang: (l: Lang) => void;
  activeView: AppView;
  title?: string;
  subtitle?: string;
  searchValue: string;
  onSearchChange: (v: string) => void;
  currentUser: UserProfile | null;
  notificationSlot: React.ReactNode;
  onSignIn: () => void;
  onProfile: () => void;
}

export function DesktopTopBar(p: TopBarProps) {
  const fr = p.lang === "fr";
  const meta = VIEW_META[p.activeView];
  return (
    <header className="hidden lg:block sticky top-0 z-30 bg-[#F5F1E6]/85 backdrop-blur-xl border-b border-amber-900/10">
      <div className="h-[68px] px-8 flex items-center gap-6">
        <div className="min-w-0 w-[260px] shrink-0">
          <h1 className="font-display text-[24px] leading-none text-amber-950 truncate">{p.title || (fr ? meta.fr : meta.en)}</h1>
          <p className="text-xs text-amber-800/60 mt-1 truncate">{p.subtitle || (fr ? meta.subFr : meta.subEn)}</p>
        </div>
        <label className="flex-1 max-w-xl relative">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-amber-800/50" />
          <input
            value={p.searchValue}
            onChange={(e) => p.onSearchChange(e.target.value)}
            placeholder={fr ? "Rechercher un service, un métier, un quartier…" : "Search a service, trade, neighbourhood…"}
            className="w-full bg-white/80 ring-1 ring-amber-900/10 focus:ring-2 focus:ring-[#E8A317]/60 rounded-full py-2.5 pl-11 pr-4 text-sm text-amber-950 placeholder:text-amber-800/45 outline-none transition"
          />
        </label>
        <div className="ml-auto flex items-center gap-1.5">
          <button onClick={() => p.setLang(fr ? "en" : "fr")} className="h-10 px-3 rounded-full text-xs font-semibold text-amber-900 hover:bg-amber-900/[0.06] inline-flex items-center gap-1.5 cursor-pointer">
            <Globe className="w-4 h-4" /> {fr ? "EN" : "FR"}
          </button>
          {p.notificationSlot}
          {p.currentUser ? (
            <button onClick={p.onProfile} className="ml-1 rounded-full cursor-pointer" title={fr ? "Mon espace" : "My space"}>
              <Avatar user={p.currentUser} size={38} />
            </button>
          ) : (
            <button onClick={p.onSignIn} className="ml-1 inline-flex items-center gap-1.5 text-[13px] font-semibold text-white bg-amber-950 hover:bg-amber-900 px-4 py-2.5 rounded-full cursor-pointer">
              <LogIn className="w-4 h-4" /> {fr ? "Connexion" : "Sign in"}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

// ------------------------------------------------------------------------- Mobile chrome ----

export function MobileAppBar({
  lang, activeView, brandLogo, notificationSlot, currentUser, onOpenMenu, onHome,
}: {
  lang: Lang;
  activeView: AppView;
  brandLogo: string;
  notificationSlot: React.ReactNode;
  currentUser: UserProfile | null;
  onOpenMenu: () => void;
  onHome: () => void;
}) {
  const fr = lang === "fr";
  const meta = VIEW_META[activeView];
  const isHome = activeView === "browse";
  return (
    <header
      className="lg:hidden sticky top-0 z-30 bg-[#F5F1E6]/90 backdrop-blur-xl border-b border-amber-900/[0.07]"
      style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
    >
      <div className="h-14 px-3 flex items-center gap-2">
        <button onClick={onHome} className="flex items-center gap-2 min-w-0 cursor-pointer" aria-label="One Village">
          <img src={brandLogo} alt="" className="w-8 h-8 rounded-[10px] object-contain bg-white ring-1 ring-amber-900/10 shrink-0" referrerPolicy="no-referrer" />
          <span className="font-display text-[20px] leading-none text-amber-950 truncate">{isHome ? "One Village" : fr ? meta.fr : meta.en}</span>
        </button>
        <div className="ml-auto flex items-center gap-0.5">
          {isHome && <CityChip lang={lang} variant="header" className="!py-1.5 !text-xs max-w-[132px]" />}
          {notificationSlot}
          <button onClick={onOpenMenu} className="ml-0.5 rounded-full active:scale-95 transition cursor-pointer" aria-label={fr ? "Menu" : "Menu"}>
            <Avatar user={currentUser} size={34} />
          </button>
        </div>
      </div>
    </header>
  );
}

export function MobileMenuSheet(p: ShellNavProps & { open: boolean; onClose: () => void }) {
  const fr = p.lang === "fr";
  const go = (v: AppView) => { p.onClose(); p.onNavigate(v); };
  const tiles: Array<{ key: string; label: string; icon: React.ComponentType<any>; onClick: () => void; tone: string; show?: boolean; badge?: number }> = [
    { key: "messages", label: fr ? "Messages" : "Messages", icon: MessageCircle, onClick: () => go("messages"), tone: "bg-white text-amber-950 ring-1 ring-amber-900/10", show: !!p.currentUser, badge: p.messagesBadge },
    { key: "dashboard", label: fr ? "Mon espace" : "My space", icon: LayoutDashboard, onClick: () => go("dashboard"), tone: "bg-amber-950 text-[#F2B840]", show: !!p.currentUser },
    { key: "ai", label: fr ? "Assistant IA" : "AI assistant", icon: Sparkles, onClick: () => go("ai"), tone: "bg-[#B2482A] text-white" },
    { key: "pros", label: fr ? "Talents" : "Talent", icon: Users, onClick: () => go("professionals"), tone: "bg-[#E8A317] text-amber-950" },
    { key: "saved", label: fr ? "Favoris" : "Saved", icon: Heart, onClick: () => { p.onClose(); p.onToggleSaved(); }, tone: "bg-white text-[#B2482A] ring-1 ring-amber-900/10" },
  ];
  const row = (icon: React.ComponentType<any>, label: string, onClick: () => void, danger = false) => {
    const Icon = icon;
    return (
      <button onClick={onClick} className={`w-full flex items-center gap-3 px-4 py-3.5 text-left text-[15px] active:bg-amber-900/[0.05] cursor-pointer ${danger ? "text-[#B2482A]" : "text-amber-950"}`}>
        <Icon className={`w-5 h-5 ${danger ? "" : "text-amber-800/60"}`} />
        <span className="flex-1">{label}</span>
        {!danger && <ChevronRight className="w-4 h-4 text-amber-800/35" />}
      </button>
    );
  };

  return createPortal(
    <AnimatePresence>
      {p.open && (
        <>
          <motion.div className="lg:hidden fixed inset-0 z-[60] bg-[#0C1F16]/45" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={p.onClose} />
          <motion.div
            className="lg:hidden fixed inset-x-0 bottom-0 z-[61] max-h-[88vh] overflow-y-auto no-scrollbar rounded-t-[28px] bg-[#F5F1E6]"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 380, damping: 38 }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, info) => { if (info.offset.y > 120) p.onClose(); }}
            style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)" }}
          >
            <div className="pt-2.5 pb-1 flex justify-center"><span className="w-10 h-1.5 rounded-full bg-amber-900/15" /></div>

            <div className="px-5 pt-3 pb-4 flex items-center gap-3">
              <Avatar user={p.currentUser} size={52} />
              <div className="min-w-0 flex-1">
                {p.currentUser ? (
                  <>
                    <p className="font-display text-xl text-amber-950 truncate">{p.currentUser.fullName || p.currentUser.phone}</p>
                    <p className="text-xs text-amber-800/60 truncate">{p.currentUser.role === "provider" ? (fr ? "Prestataire" : "Provider") : (fr ? "Membre" : "Member")} · {p.currentUser.city || "Cameroun"}</p>
                  </>
                ) : (
                  <>
                    <p className="font-display text-xl text-amber-950">{fr ? "Bienvenue au village" : "Welcome to the village"}</p>
                    <p className="text-xs text-amber-800/60">{fr ? "Connectez-vous pour réserver et discuter." : "Sign in to book and chat."}</p>
                  </>
                )}
              </div>
            </div>

            {!p.currentUser && (
              <div className="px-5 pb-4 grid grid-cols-2 gap-2">
                <button onClick={() => { p.onClose(); p.onSignIn(); }} className="py-3 rounded-full text-sm font-semibold text-amber-950 ring-1 ring-amber-900/15 bg-white cursor-pointer">{fr ? "Connexion" : "Sign in"}</button>
                <button onClick={() => { p.onClose(); p.onSignUp(); }} className="py-3 rounded-full text-sm font-semibold text-white bg-amber-950 cursor-pointer">{fr ? "Créer un compte" : "Create account"}</button>
              </div>
            )}

            <div className={`px-5 grid ${tiles.filter((t) => t.show !== false).length > 4 ? "grid-cols-5 gap-2" : "grid-cols-4 gap-2.5"}`}>
              {tiles.filter((t) => t.show !== false).map((t) => {
                const Icon = t.icon;
                return (
                  <button key={t.key} onClick={t.onClick} aria-label={t.badge ? `${t.label}, ${t.badge} ${fr ? (t.badge > 1 ? "non lus" : "non lu") : "unread"}` : undefined} className="flex flex-col items-center gap-1.5 active:scale-95 transition cursor-pointer">
                    <span className={`relative w-[52px] h-[52px] rounded-2xl flex items-center justify-center ${t.tone}`}>
                      <Icon className="w-6 h-6" />
                      {!!t.badge && (
                        <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-[#B2482A] text-white text-[10px] font-bold grid place-items-center ring-2 ring-[#F5F1E6]">{t.badge > 99 ? "99+" : t.badge}</span>
                      )}
                    </span>
                    <span className="text-[11px] font-medium text-amber-950 text-center leading-tight">{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="mx-4 mt-5 rounded-2xl bg-white ring-1 ring-amber-900/[0.07] divide-y divide-amber-900/[0.06] overflow-hidden">
              <div className="flex items-center gap-3 px-4 py-3">
                <Home className="w-5 h-5 text-amber-800/60" />
                <span className="flex-1 text-[15px] text-amber-950">{fr ? "Ma ville" : "My city"}</span>
                <CityChip lang={p.lang} variant="header" className="!py-1.5 !text-xs" />
              </div>
              {row(Globe, fr ? "Passer en anglais" : "Switch to French", () => p.setLang(fr ? "en" : "fr"))}
              {p.currentUser && row(Settings, fr ? "Paramètres du profil" : "Profile settings", () => { p.onClose(); p.onSettings(); })}
              {row(Plus, p.currentUser?.role === "provider" ? (fr ? "Gérer mon activité" : "Manage my business") : (fr ? "Proposer un service" : "Offer a service"), () => { p.onClose(); p.onOffer(); })}
              {row(Store, fr ? "À propos de One Village" : "About One Village", () => { p.onClose(); p.onShowWelcome(); })}
              {p.currentUser && row(LogOut, fr ? "Se déconnecter" : "Sign out", () => { p.onClose(); p.onLogout(); }, true)}
            </div>

            {!isInstalledApp() && (
              <div className="mx-4 mt-4 rounded-2xl bg-amber-950 p-4">
                <p className="text-sm font-semibold text-white flex items-center gap-2"><Download className="w-4 h-4 text-[#F2B840]" />{fr ? "Installer l'application" : "Install the app"}</p>
                <AppDownloadButtons lang={p.lang} tone="dark" className="mt-3" />
              </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body
  );
}
