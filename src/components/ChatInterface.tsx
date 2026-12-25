/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// One conversation between the signed-in user and another member (provider, client or ad poster).
// Messages are sent optimistically (shown at once, marked pending, retryable if they fail), photos
// are downscaled before upload, history is paged, and new messages arrive over Supabase Realtime.
// The thread row itself is only created with the first message, so opening a profile's chat never
// leaves an empty conversation behind.

import { createPortal } from "react-dom";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Loader2, Image as ImageIcon, X, Phone, MessageCircle, AlertTriangle, Send, Check, RotateCcw, Trash2, ChevronUp, Star } from "lucide-react";
import { getRatingEligibility } from "../lib/providerFeatures.ts";
import type { ChatMessage, UserProfile } from "../types.ts";
import { supabaseService, type ChatPeer } from "../lib/supabase.ts";
import { compressImage } from "../lib/image.ts";
import { markChatRead, setActiveChat } from "../lib/chatInbox.ts";
import { useChatImageUrl } from "../lib/chatMedia.ts";

const PAGE = 40;

type LocalMessage = ChatMessage & { pending?: boolean; failed?: boolean; blob?: Blob };

interface ChatInterfaceProps {
  peer: ChatPeer;
  chatId?: string | null;
  currentUser: UserProfile;
  lang: "fr" | "en";
  onBack?: () => void;
  /** Hide the back arrow from lg up (the conversation list is already beside the thread). */
  backOnMobileOnly?: boolean;
  /** Pre-filled composer text (e.g. "about your ad: …"). */
  draft?: string;
  /** Called after the first message creates the thread, and whenever a message is sent or received. */
  onActivity?: (chatId: string) => void;
  /** Opens the peer's provider profile at its reviews (shown when the member may review them). */
  onReview?: (providerId: string) => void;
  className?: string;
}

const T = {
  fr: {
    placeholder: "Écrire un message…",
    loading: "Chargement de la discussion…",
    emptyTitle: "Démarrez la conversation",
    emptyBody: "Présentez votre besoin : ce qu'il faut faire, où et quand.",
    suggestions: ["Bonjour, êtes-vous disponible cette semaine ?", "Quel est votre tarif pour ce travail ?", "Pouvez-vous passer voir le travail sur place ?"],
    // Provider answering a client: one tap fills the box; they can edit before sending.
    quickReplies: ["Bonjour, oui je suis disponible.", "Dans quel quartier êtes-vous ?", "Pouvez-vous m'envoyer une photo du travail ?", "Je peux passer voir le travail avant de donner un prix.", "Je vous rappelle dans un instant."],
    quickRepliesLabel: "Réponses rapides",
    openError: "Impossible d'ouvrir la discussion. Vérifiez votre connexion.",
    refused: "Envoi refusé par la sécurité du compte. Reconnectez-vous puis réessayez.",
    adminBlocked: "Compte administrateur : validez votre code 2FA (rechargez la page Messages) pour envoyer des messages.",
    imageType: "Choisissez une image (JPG, PNG, WebP).",
    imageBig: "Image trop lourde (15 Mo maximum).",
    failed: "Échec de l'envoi",
    retry: "Réessayer",
    remove: "Retirer",
    sending: "Envoi…",
    sent: "Envoyé",
    earlier: "Messages précédents",
    today: "Aujourd'hui",
    yesterday: "Hier",
    call: "Appeler",
    send: "Envoyer",
    sendPhoto: "Envoyer la photo",
    attach: "Joindre une photo",
    cancel: "Annuler",
    photo: "Photo",
    close: "Fermer",
    whatsappHello: (n: string) => `Bonjour ${n}, je vous contacte depuis One Village.`,
  },
  en: {
    placeholder: "Write a message…",
    loading: "Loading the conversation…",
    emptyTitle: "Start the conversation",
    emptyBody: "Describe what you need: the job, where and when.",
    suggestions: ["Hello, are you available this week?", "What is your rate for this job?", "Could you come and see the job on site?"],
    quickReplies: ["Hello, yes I am available.", "Which neighbourhood are you in?", "Could you send me a photo of the job?", "I can come and see the job before giving a price.", "I will call you back shortly."],
    quickRepliesLabel: "Quick replies",
    openError: "Couldn't open the conversation. Check your connection.",
    refused: "Sending was refused by account security. Sign in again and retry.",
    adminBlocked: "Admin account: verify your 2FA code (reload Messages) to send messages.",
    imageType: "Choose an image (JPG, PNG, WebP).",
    imageBig: "Image too large (15 MB max).",
    failed: "Not sent",
    retry: "Retry",
    remove: "Remove",
    sending: "Sending…",
    sent: "Sent",
    earlier: "Earlier messages",
    today: "Today",
    yesterday: "Yesterday",
    call: "Call",
    send: "Send",
    sendPhoto: "Send the photo",
    attach: "Attach a photo",
    cancel: "Cancel",
    photo: "Photo",
    close: "Close",
    whatsappHello: (n: string) => `Hello ${n}, I'm contacting you from One Village.`,
  },
};

function initialsOf(name = "") {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "O") + (parts[1]?.[0] || "")).toUpperCase();
}

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function mergeById(a: LocalMessage[], b: LocalMessage[]): LocalMessage[] {
  const map = new Map<string, LocalMessage>();
  for (const m of a) map.set(m.id, m);
  for (const m of b) map.set(m.id, m);
  return [...map.values()].sort((x, y) => (x.createdAt < y.createdAt ? -1 : x.createdAt > y.createdAt ? 1 : 0));
}

export function PeerAvatar({ peer, size = 40 }: { peer: Pick<ChatPeer, "name" | "avatarUrl">; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (peer.avatarUrl && !broken) {
    return <img src={peer.avatarUrl} alt="" onError={() => setBroken(true)} className="rounded-full object-cover shrink-0 bg-amber-100" style={{ width: size, height: size }} referrerPolicy="no-referrer" />;
  }
  return (
    <span className="rounded-full shrink-0 bg-amber-950 text-[#F2B840] font-semibold grid place-items-center" style={{ width: size, height: size, fontSize: size * 0.36 }}>
      {initialsOf(peer.name)}
    </span>
  );
}

export default function ChatInterface({ peer: peerProp, chatId: chatIdProp, currentUser, lang, onBack, backOnMobileOnly, draft, onActivity, onReview, className = "" }: ChatInterfaceProps) {
  const t = T[lang];
  const me = currentUser.id;
  const [peer, setPeer] = useState<ChatPeer>(peerProp);
  const [chatId, setChatId] = useState<string | null>(chatIdProp || null);
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [text, setText] = useState(draft || "");
  const [picked, setPicked] = useState<{ file: File; url: string } | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setLightbox(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const stickToBottom = useRef(true);
  const restoreFrom = useRef<number | null>(null);
  const chatIdRef = useRef<string | null>(chatId);
  chatIdRef.current = chatId;

  // Fill in the avatar / numbers the caller didn't have.
  useEffect(() => {
    setPeer(peerProp);
    let live = true;
    if (!peerProp.avatarUrl || (!peerProp.phone && !peerProp.whatsapp) || !peerProp.name) {
      supabaseService.getChatPeer(peerProp.id).then((p) => {
        if (!live) return;
        setPeer((cur) => ({
          id: cur.id,
          name: cur.name || p.name,
          avatarUrl: cur.avatarUrl || p.avatarUrl,
          phone: cur.phone || p.phone,
          whatsapp: cur.whatsapp || p.whatsapp,
        }));
      }).catch(() => {});
    }
    return () => { live = false; };
  }, [peerProp.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (draft) setText(draft); }, [draft]);

  // Open: find the existing thread (never create it here) and load its latest page.
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    setMessages([]);
    (async () => {
      try {
        const id = chatIdProp || (await supabaseService.findChat(me, peerProp.id));
        if (!live) return;
        setChatId(id);
        if (id) {
          const page = await supabaseService.getChatMessages(id, me, { limit: PAGE });
          if (!live) return;
          setMessages(page);
          setHasMore(page.length === PAGE);
        } else {
          setHasMore(false);
        }
      } catch {
        if (live) setError(t.openError);
      } finally {
        if (live) setLoading(false);
        stickToBottom.current = true;
      }
    })();
    return () => { live = false; };
  }, [peerProp.id, chatIdProp, me]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live updates for this thread + "this conversation is on screen" for the unread store.
  useEffect(() => {
    if (!chatId) return;
    setActiveChat(chatId);
    const off = supabaseService.subscribeToChatMessages(chatId, me, (msg) => {
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        // Our own message echoing back before the insert call returned: the pending copy stands in.
        if (msg.sender === "customer" && prev.some((m) => m.pending && (msg.imageUrl ? !!m.imageUrl : m.text === msg.text))) return prev;
        return mergeById(prev, [msg]);
      });
      if (msg.sender !== "customer") onActivity?.(chatId);
    });
    return () => {
      off();
      setActiveChat(null);
    };
  }, [chatId, me]); // eslint-disable-line react-hooks/exhaustive-deps

  // Catch up after the tab was in the background or the connection dropped (Realtime can miss rows).
  useEffect(() => {
    const catchUp = () => {
      const id = chatIdRef.current;
      if (!id || document.visibilityState !== "visible") return;
      supabaseService.getChatMessages(id, me, { limit: PAGE }).then((page) => {
        setMessages((prev) => mergeById(prev, page));
      }).catch(() => {});
    };
    document.addEventListener("visibilitychange", catchUp);
    window.addEventListener("online", catchUp);
    return () => {
      document.removeEventListener("visibilitychange", catchUp);
      window.removeEventListener("online", catchUp);
    };
  }, [me]);

  // Mark read whenever the newest message changes while the thread is visible.
  const newestAt = messages.length ? messages[messages.length - 1].createdAt : null;
  useEffect(() => {
    if (!chatId || document.visibilityState !== "visible") return;
    markChatRead(me, chatId, newestAt && newestAt > new Date().toISOString() ? newestAt : new Date().toISOString());
  }, [chatId, newestAt, me]);

  // Scrolling: stay pinned to the bottom unless the reader scrolled up; keep position when paging back.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (restoreFrom.current !== null) {
      el.scrollTop = el.scrollHeight - restoreFrom.current;
      restoreFrom.current = null;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, loading]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const loadEarlier = async () => {
    if (!chatId || loadingMore || !messages.length) return;
    setLoadingMore(true);
    try {
      const oldest = messages.find((m) => !m.pending)?.createdAt;
      const page = await supabaseService.getChatMessages(chatId, me, { limit: PAGE, before: oldest });
      restoreFrom.current = (scrollRef.current?.scrollHeight || 0) - (scrollRef.current?.scrollTop || 0);
      setMessages((prev) => mergeById(page, prev));
      setHasMore(page.length === PAGE);
    } finally {
      setLoadingMore(false);
    }
  };

  // Grow the composer with its content (up to ~5 lines).
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [text]);

  const ensureChat = async (): Promise<string> => {
    if (chatIdRef.current) return chatIdRef.current;
    const id = await supabaseService.getOrCreateChat(me, peer.id);
    chatIdRef.current = id;
    setChatId(id);
    return id;
  };

  const deliver = useCallback(async (local: LocalMessage) => {
    try {
      const id = await ensureChat();
      let saved: ChatMessage;
      if (local.blob) {
        const url = await supabaseService.uploadChatImage(id, me, local.blob);
        saved = await supabaseService.sendChatMessage(id, me, "", url, "image");
      } else {
        saved = await supabaseService.sendChatMessage(id, me, local.text);
      }
      setMessages((prev) => {
        const without = prev.filter((m) => m.id !== local.id);
        return without.some((m) => m.id === saved.id) ? without : mergeById(without, [{ ...saved, imageUrl: saved.imageUrl }]);
      });
      if (local.imageUrl?.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(local.imageUrl!), 4000);
      onActivity?.(id);
    } catch (err: any) {
      console.error("Chat send failed:", err);
      // Refused by row-level security: say why instead of a bare "not sent".
      if (err?.code === "42501" || /row-level security/i.test(err?.message || "")) setError(currentUser.role === "admin" ? t.adminBlocked : t.refused);
      setMessages((prev) => prev.map((m) => (m.id === local.id ? { ...m, pending: false, failed: true } : m)));
    }
  }, [me, peer.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const queue = (partial: Pick<LocalMessage, "text" | "imageUrl" | "blob">) => {
    const local: LocalMessage = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      sender: "customer",
      createdAt: new Date().toISOString(),
      pending: true,
      ...partial,
    };
    stickToBottom.current = true;
    setMessages((prev) => [...prev, local]);
    deliver(local);
  };

  const sendText = (value = text) => {
    const body = value.trim();
    if (!body || loading) return;
    setText("");
    queue({ text: body });
    inputRef.current?.focus();
  };

  const retry = (m: LocalMessage) => {
    setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, failed: false, pending: true } : x)));
    deliver({ ...m, failed: false, pending: true });
  };
  const discard = (m: LocalMessage) => setMessages((prev) => prev.filter((x) => x.id !== m.id));

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError(t.imageType);
    if (file.size > 15 * 1024 * 1024) return setError(t.imageBig);
    setError("");
    setPicked({ file, url: URL.createObjectURL(file) });
  };

  const sendPicked = async () => {
    if (!picked) return;
    const { file, url } = picked;
    setPicked(null);
    let blob: Blob = file;
    try { blob = (await compressImage(file, 1600, 0.82)).blob; } catch { /* send the original */ }
    queue({ text: "", imageUrl: url, blob });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends on devices with a keyboard; on touch screens Enter is a new line and the button sends.
    const coarse = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
    if (e.key === "Enter" && !e.shiftKey && !coarse && !e.nativeEvent.isComposing) {
      e.preventDefault();
      sendText();
    }
  };

  const dayLabel = (d: Date) => {
    const now = new Date();
    const y = new Date(now);
    y.setDate(now.getDate() - 1);
    if (sameDay(d, now)) return t.today;
    if (sameDay(d, y)) return t.yesterday;
    return d.toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
  };

  const rows = useMemo(() => {
    const out: Array<{ type: "day"; key: string; label: string } | { type: "msg"; key: string; m: LocalMessage; first: boolean; last: boolean }> = [];
    messages.forEach((m, i) => {
      const d = new Date(m.createdAt);
      const prev = messages[i - 1];
      const next = messages[i + 1];
      if (!prev || !sameDay(new Date(prev.createdAt), d)) out.push({ type: "day", key: `d-${m.createdAt}`, label: dayLabel(d) });
      const near = (a?: LocalMessage) => !!a && a.sender === m.sender && Math.abs(new Date(a.createdAt).getTime() - d.getTime()) < 5 * 60_000 && sameDay(new Date(a.createdAt), d);
      out.push({ type: "msg", key: m.id, m, first: !near(prev), last: !near(next) });
    });
    return out;
  }, [messages, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Laissez un avis": once both sides have written, ask the server whether this member may review
  // the peer (a provider, after a real two-way exchange, not yet reviewed). Can be dismissed.
  const bothWrote = messages.some((m) => m.sender === "customer" && !m.pending) && messages.some((m) => m.sender !== "customer");
  const reviewOffKey = `ov_review_prompt_off:${peer.id}`;
  const [canReview, setCanReview] = useState(false);
  useEffect(() => {
    if (!onReview || !bothWrote || currentUser.role === "admin") return;
    try { if (localStorage.getItem(reviewOffKey)) return; } catch { /* ignore */ }
    let alive = true;
    getRatingEligibility(peer.id).then((e) => { if (alive) setCanReview(e === "eligible"); });
    return () => { alive = false; };
  }, [peer.id, bothWrote]); // eslint-disable-line react-hooks/exhaustive-deps
  const hideReview = () => {
    setCanReview(false);
    try { localStorage.setItem(reviewOffKey, "1"); } catch { /* ignore */ }
  };

  const waNumber = (peer.whatsapp || peer.phone || "").replace(/[^\d]/g, "");
  const waUrl = waNumber ? `https://wa.me/${waNumber}?text=${encodeURIComponent(t.whatsappHello(peer.name))}` : null;
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === "fr" ? "fr-FR" : "en-GB", { hour: "2-digit", minute: "2-digit" });

  return (
    <div id="chat-interface-container" className={`bg-white border border-amber-900/10 rounded-3xl shadow-sm flex flex-col overflow-hidden ${className || "h-[70vh] max-h-[640px] min-h-[420px]"}`}>
      {/* Header */}
      <div className="px-3 sm:px-4 py-3 border-b border-amber-900/10 flex items-center gap-3 shrink-0 bg-[#FBF9F3]">
        {onBack && (
          <button onClick={onBack} aria-label={lang === "fr" ? "Retour" : "Back"} className={`p-2 -ml-1 rounded-full hover:bg-amber-900/[0.06] text-amber-950 cursor-pointer ${backOnMobileOnly ? "lg:hidden" : ""}`}>
            <ArrowLeft className="w-5 h-5" />
          </button>
        )}
        <PeerAvatar peer={peer} size={38} />
        <div className="min-w-0 flex-1">
          <h4 className="font-semibold text-amber-950 text-[15px] truncate">{peer.name || "…"}</h4>
          <p className="text-[11px] text-amber-800/60 truncate">{lang === "fr" ? "Membre One Village" : "One Village member"}</p>
        </div>
        {peer.phone && (
          <a href={`tel:${peer.phone.replace(/[^\d+]/g, "")}`} title={t.call} aria-label={t.call} className="p-2.5 rounded-full hover:bg-amber-900/[0.06] text-amber-950">
            <Phone className="w-[18px] h-[18px]" />
          </a>
        )}
        {waUrl && (
          <a href={waUrl} target="_blank" rel="noreferrer" title="WhatsApp" className="px-3 py-2 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold flex items-center gap-1.5 border border-emerald-200/60">
            <MessageCircle className="w-4 h-4" />
            <span className="hidden sm:inline">WhatsApp</span>
          </a>
        )}
      </div>

      {canReview && onReview && (
        <div className="bg-amber-50 border-b border-amber-200/60 px-4 py-2 flex items-center gap-2 text-xs text-amber-950 shrink-0">
          <Star className="w-4 h-4 shrink-0 fill-amber-400 text-amber-500" aria-hidden />
          <span className="flex-1">{lang === "fr" ? `Comment s'est passé votre échange avec ${peer.name} ?` : `How did it go with ${peer.name}?`}</span>
          <button type="button" onClick={() => { hideReview(); onReview(peer.id); }} className="font-semibold text-emerald-800 hover:text-emerald-900 px-2 py-1 rounded-full cursor-pointer whitespace-nowrap">
            {lang === "fr" ? "Laisser un avis" : "Leave a review"}
          </button>
          <button type="button" onClick={hideReview} aria-label={t.close} className="p-1 cursor-pointer text-amber-800/70"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border-b border-red-100 px-4 py-2 flex items-center gap-2 text-xs text-red-800 shrink-0">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError("")} aria-label={t.close} className="p-1 cursor-pointer"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 bg-[#F7F4EC]/60" aria-live="polite">
        {loading ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-amber-800/70 text-xs">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>{t.loading}</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 gap-3">
            <PeerAvatar peer={peer} size={56} />
            <div>
              <p className="font-semibold text-amber-950">{t.emptyTitle}</p>
              <p className="text-xs text-amber-800/70 mt-1 max-w-xs">{t.emptyBody}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 mt-1 max-w-md">
              {t.suggestions.map((s) => (
                <button key={s} onClick={() => { setText(s); inputRef.current?.focus(); }} className="px-3 py-2 rounded-full bg-white border border-amber-900/10 text-xs text-amber-950 hover:border-amber-900/30 cursor-pointer text-left">
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {hasMore && (
              <div className="flex justify-center mb-3">
                <button onClick={loadEarlier} disabled={loadingMore} className="px-3 py-1.5 rounded-full bg-white border border-amber-900/10 text-[11px] font-semibold text-amber-900 flex items-center gap-1.5 cursor-pointer disabled:opacity-60">
                  {loadingMore ? <Loader2 className="w-3 h-3 animate-spin" /> : <ChevronUp className="w-3 h-3" />}
                  {t.earlier}
                </button>
              </div>
            )}
            {rows.map((r) => {
              if (r.type === "day") {
                return (
                  <div key={r.key} className="flex justify-center my-3">
                    <span className="px-3 py-1 rounded-full bg-white/80 border border-amber-900/[0.07] text-[11px] font-medium text-amber-800/70 first-letter:uppercase">{r.label}</span>
                  </div>
                );
              }
              const { m, first, last } = r;
              const mine = m.sender === "customer";
              const radius = mine ? `rounded-2xl rounded-br-md ${first ? "" : "rounded-tr-md"}` : `rounded-2xl rounded-bl-md ${first ? "" : "rounded-tl-md"}`;
              return (
                <div key={r.key} className={`flex flex-col ${mine ? "items-end" : "items-start"} ${first ? "mt-2.5" : "mt-0.5"}`}>
                  <div
                    className={`max-w-[82%] sm:max-w-[70%] ${radius} ${m.imageUrl ? "p-1" : "px-3.5 py-2"} ${
                      mine ? "bg-amber-950 text-white" : "bg-white text-amber-950 border border-amber-900/[0.08]"
                    } ${m.pending ? "opacity-75" : ""} ${m.failed ? "ring-2 ring-red-300" : ""}`}
                  >
                    {m.imageUrl ? (
                      <button type="button" onClick={() => setLightbox(m.imageUrl!)} className="block cursor-zoom-in" aria-label={t.photo}>
                        <ChatImage src={m.imageUrl} alt={t.photo} className="max-w-[240px] max-h-[300px] rounded-xl object-cover bg-amber-100" />
                      </button>
                    ) : (
                      <p className="text-[14px] leading-snug whitespace-pre-wrap break-words">{m.text}</p>
                    )}
                  </div>
                  {m.failed ? (
                    <div className="flex items-center gap-2 mt-1 text-[11px]">
                      <span className="text-red-700 font-medium">{t.failed}</span>
                      <button onClick={() => retry(m)} className="flex items-center gap-1 text-amber-950 font-semibold cursor-pointer"><RotateCcw className="w-3 h-3" />{t.retry}</button>
                      <button onClick={() => discard(m)} className="flex items-center gap-1 text-amber-800/70 cursor-pointer"><Trash2 className="w-3 h-3" />{t.remove}</button>
                    </div>
                  ) : last ? (
                    <div className="flex items-center gap-1 mt-1 px-1 text-[10px] text-amber-800/55">
                      <span>{m.pending ? t.sending : time(m.createdAt)}</span>
                      {mine && !m.pending && <Check className="w-3 h-3" aria-label={t.sent} />}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </>
        )}
      </div>

      {/* Quick replies: a provider whose client wrote last, with an empty message box */}
      {currentUser.role === "provider" && !picked && !text && messages.length > 0 && messages[messages.length - 1].sender !== "customer" && (
        <div className="px-2.5 sm:px-3 pt-2 bg-white border-t border-amber-900/10 shrink-0" role="group" aria-label={t.quickRepliesLabel}>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5 -mx-0.5 px-0.5">
            {t.quickReplies.map((s) => (
              <button key={s} type="button" onClick={() => { setText(s); inputRef.current?.focus(); }}
                className="shrink-0 px-3 py-1.5 rounded-full bg-[#F5F1E6] text-[12px] text-amber-950 hover:bg-amber-100 cursor-pointer whitespace-nowrap">
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Photo about to be sent */}
      {picked && (
        <div className="px-3 py-2.5 border-t border-amber-900/10 bg-white flex items-center gap-3 shrink-0">
          <img src={picked.url} alt="" className="w-14 h-14 rounded-xl object-cover border border-amber-900/10" />
          <span className="flex-1 text-xs text-amber-800 truncate">{picked.file.name}</span>
          <button type="button" onClick={() => { URL.revokeObjectURL(picked.url); setPicked(null); }} className="px-3 py-2 text-xs font-semibold text-amber-900 rounded-full hover:bg-amber-900/[0.06] cursor-pointer">{t.cancel}</button>
          <button type="button" onClick={sendPicked} aria-label={t.sendPhoto} className="px-4 py-2 text-xs font-semibold text-white bg-amber-950 rounded-full flex items-center gap-1.5 cursor-pointer">
            <Send className="w-3.5 h-3.5" />{t.send}
          </button>
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => { e.preventDefault(); sendText(); }}
        className="px-2.5 sm:px-3 py-2.5 border-t border-amber-900/10 flex items-end gap-2 bg-white shrink-0"
        style={{ paddingBottom: "max(10px, env(safe-area-inset-bottom, 0px))" }}
      >
        <input type="file" accept="image/*" ref={fileRef} onChange={onPick} className="hidden" />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={loading}
          title={t.attach}
          aria-label={t.attach}
          className="p-2.5 rounded-full text-amber-900/70 hover:text-amber-950 hover:bg-amber-900/[0.06] disabled:opacity-40 cursor-pointer shrink-0"
        >
          <ImageIcon className="w-5 h-5" />
        </button>
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t.placeholder}
          disabled={loading}
          maxLength={4000}
          aria-label={t.placeholder}
          className="flex-1 resize-none bg-[#F5F1E6] rounded-2xl px-4 py-2.5 text-[14px] leading-snug text-amber-950 placeholder-amber-900/40 focus:outline-none focus:ring-2 focus:ring-amber-900/20 disabled:opacity-50 max-h-[132px]"
        />
        <button
          type="submit"
          disabled={loading || !text.trim()}
          id="btn-send-msg"
          aria-label={t.send}
          className="p-2.5 rounded-full bg-amber-950 text-white disabled:opacity-30 cursor-pointer shrink-0"
        >
          <Send className="w-5 h-5" />
        </button>
      </form>

      {lightbox && createPortal(
        <div className="fixed inset-0 z-[90] bg-black/85 flex items-center justify-center p-4" onClick={() => setLightbox(null)} role="dialog" aria-modal="true">
          <button onClick={() => setLightbox(null)} aria-label={t.close} className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white cursor-pointer" style={{ marginTop: "env(safe-area-inset-top, 0px)" }}>
            <X className="w-6 h-6" />
          </button>
          <ChatImage src={lightbox} alt={t.photo} className="max-w-full max-h-full object-contain rounded-lg" onClick={(e) => e.stopPropagation()} />
        </div>,
        document.body
      )}
    </div>
  );
}

// Chat photos are private: the stored path (or a pre-hardening public URL) is turned into a signed
// URL for this viewer before display. Local blob: previews show immediately.
function ChatImage({ src, alt, className, onClick }: { src: string; alt: string; className: string; onClick?: (e: React.MouseEvent) => void }) {
  const url = useChatImageUrl(src);
  if (url === undefined) {
    return <div className="w-[200px] h-[150px] rounded-xl bg-amber-100 animate-pulse" role="img" aria-label={alt} />;
  }
  if (url === null) {
    return (
      <div className="w-[200px] h-[110px] rounded-xl bg-amber-100 flex items-center justify-center text-amber-800/60" role="img" aria-label={alt}>
        <ImageIcon className="w-6 h-6" />
      </div>
    );
  }
  return <img src={url} alt={alt} loading="lazy" className={className} onClick={onClick} />;
}
