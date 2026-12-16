/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Messages: every conversation the signed-in user has, newest first, with unread counts. On wide
// screens the list sits beside the open conversation; on phones one is shown at a time.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, MessageCircle, Search, Image as ImageIcon, RefreshCw } from "lucide-react";
import type { UserProfile } from "../types.ts";
import type { ChatPeer, ChatSummary } from "../lib/supabase.ts";
import { refreshChatUnread, subscribeUnread, subscribeChatActivity, getUnreadFor } from "../lib/chatInbox.ts";
import ChatInterface, { PeerAvatar } from "./ChatInterface.tsx";

export interface MessageTarget {
  peer?: ChatPeer;
  chatId?: string;
  draft?: string;
  /** Changes on every request so re-opening the same conversation still applies. */
  nonce: number;
}

interface Props {
  lang: "fr" | "en";
  currentUser: UserProfile;
  target: MessageTarget | null;
  onBrowse: () => void;
}

export default function MessagesView({ lang, currentUser, target, onBrowse }: Props) {
  const fr = lang === "fr";
  const [list, setList] = useState<ChatSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<{ peer: ChatPeer; chatId?: string; draft?: string } | null>(null);
  const [, bump] = useState(0);

  // Re-render rows when unread counts change (badge per conversation).
  useEffect(() => subscribeUnread(() => bump((n) => n + 1)), []);

  const load = useCallback(async () => {
    try {
      const l = await refreshChatUnread(currentUser.id);
      setList(l);
      setFailed(false);
    } catch {
      setFailed(true);
      setList((cur) => cur ?? []);
    }
  }, [currentUser.id]);

  useEffect(() => { load(); }, [load]);

  // Refresh the list when a message arrives in any conversation, or when the app comes back to the front.
  useEffect(() => {
    let timer: number | undefined;
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(load, 400); };
    const offUnread = subscribeChatActivity(soon);
    const onVis = () => { if (document.visibilityState === "visible") soon(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { offUnread(); document.removeEventListener("visibilitychange", onVis); window.clearTimeout(timer); };
  }, [load]);

  // Open what the app asked for (a profile's "Contact" button, a notification tap…).
  useEffect(() => {
    if (!target) return;
    if (target.peer) {
      setOpen({ peer: target.peer, chatId: target.chatId, draft: target.draft });
    } else if (target.chatId) {
      const hit = list?.find((c) => c.id === target.chatId);
      if (hit) setOpen({ peer: hit.peer, chatId: hit.id });
      else if (list) load(); // the effect below opens it once the refreshed list has it
    }
  }, [target?.nonce, list === null]); // eslint-disable-line react-hooks/exhaustive-deps

  // A notification for a conversation not yet in the list: open it once the refreshed list has it.
  useEffect(() => {
    if (!target?.chatId || target.peer || open) return;
    const hit = list?.find((c) => c.id === target.chatId);
    if (hit) setOpen({ peer: hit.peer, chatId: hit.id });
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!list) return [];
    return q ? list.filter((c) => c.peer.name.toLowerCase().includes(q) || c.lastMessage.text.toLowerCase().includes(q)) : list;
  }, [list, query]);

  const when = (iso: string) => {
    const d = new Date(iso);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(fr ? "fr-FR" : "en-GB", { hour: "2-digit", minute: "2-digit" });
    const diff = (now.getTime() - d.getTime()) / 86_400_000;
    if (diff < 6) return d.toLocaleDateString(fr ? "fr-FR" : "en-GB", { weekday: "short" });
    return d.toLocaleDateString(fr ? "fr-FR" : "en-GB", { day: "numeric", month: "short" });
  };

  const openChatId = open?.chatId || list?.find((c) => c.peer.id === open?.peer.id)?.id;
  // Full-height panels: viewport minus the app bar and bottom tab bar on phones, minus the top bar on desktop.
  const panelHeight = "h-[calc(100dvh-56px-76px-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-16px)] lg:h-[calc(100dvh-140px)] min-h-[420px]";

  const listPanel = (
    <section className={`bg-white border border-amber-900/10 rounded-3xl overflow-hidden flex flex-col ${panelHeight} ${open ? "hidden lg:flex" : "flex"}`} aria-label={fr ? "Conversations" : "Conversations"}>
      <div className="px-4 pt-4 pb-3 border-b border-amber-900/10 shrink-0">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-2xl text-amber-950">{fr ? "Messages" : "Messages"}</h2>
          <button onClick={load} aria-label={fr ? "Actualiser" : "Refresh"} className="p-2 rounded-full hover:bg-amber-900/[0.06] text-amber-800/70 cursor-pointer">
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
        {list && list.length > 3 && (
          <label className="mt-3 flex items-center gap-2 bg-[#F5F1E6] rounded-full px-3.5 py-2">
            <Search className="w-4 h-4 text-amber-800/50" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={fr ? "Rechercher" : "Search"} className="bg-transparent flex-1 text-sm text-amber-950 placeholder-amber-900/40 focus:outline-none" />
          </label>
        )}
      </div>
      <div className="flex-1 overflow-y-auto">
        {list === null ? (
          <div className="h-full grid place-items-center text-amber-800/70"><Loader2 className="w-5 h-5 animate-spin" /></div>
        ) : filtered.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-8 gap-3">
            <span className="w-14 h-14 rounded-2xl bg-[#F5F1E6] grid place-items-center"><MessageCircle className="w-6 h-6 text-amber-900/60" /></span>
            {failed ? (
              <p className="text-sm text-amber-900">{fr ? "Impossible de charger vos messages." : "Couldn't load your messages."}</p>
            ) : query ? (
              <p className="text-sm text-amber-900">{fr ? "Aucune conversation trouvée." : "No conversation found."}</p>
            ) : (
              <>
                <p className="font-semibold text-amber-950">{fr ? "Aucune conversation" : "No conversations yet"}</p>
                <p className="text-xs text-amber-800/70 max-w-xs">{fr ? "Contactez un prestataire depuis son profil : vos échanges apparaîtront ici." : "Contact a provider from their profile: your conversations will show up here."}</p>
                <button onClick={onBrowse} className="mt-1 px-4 py-2 rounded-full bg-amber-950 text-white text-xs font-semibold cursor-pointer">{fr ? "Trouver un prestataire" : "Find a provider"}</button>
              </>
            )}
          </div>
        ) : (
          <ul>
            {filtered.map((c) => {
              const n = getUnreadFor(c.id);
              const active = openChatId === c.id;
              return (
                <li key={c.id}>
                  <button
                    onClick={() => setOpen({ peer: c.peer, chatId: c.id })}
                    aria-current={active ? "true" : undefined}
                    className={`w-full flex items-center gap-3 px-4 py-3 text-left cursor-pointer transition-colors ${active ? "bg-amber-900/[0.07]" : "hover:bg-amber-900/[0.04]"}`}
                  >
                    <PeerAvatar peer={c.peer} size={46} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className={`truncate text-[15px] ${n ? "font-bold text-amber-950" : "font-semibold text-amber-950"}`}>{c.peer.name}</span>
                        <span className={`ml-auto shrink-0 text-[11px] ${n ? "text-[#B2482A] font-semibold" : "text-amber-800/55"}`}>{when(c.lastMessage.at)}</span>
                      </span>
                      <span className="flex items-center gap-2 mt-0.5">
                        <span className={`truncate text-[13px] flex items-center gap-1 ${n ? "text-amber-950 font-medium" : "text-amber-800/65"}`}>
                          {c.lastMessage.mine && <span className="shrink-0">{fr ? "Vous :" : "You:"}</span>}
                          {c.lastMessage.kind === "image" ? <><ImageIcon className="w-3.5 h-3.5 shrink-0" />{fr ? "Photo" : "Photo"}</> : <span className="truncate">{c.lastMessage.text}</span>}
                        </span>
                        {n > 0 && <span className="ml-auto shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-[#B2482A] text-white text-[11px] font-bold grid place-items-center">{n > 99 ? "99+" : n}</span>}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-4 lg:gap-5">
      {listPanel}
      {open ? (
        <ChatInterface
          key={open.peer.id}
          peer={open.peer}
          chatId={open.chatId}
          draft={open.draft}
          currentUser={currentUser}
          lang={lang}
          onBack={() => { setOpen(null); load(); }}
          backOnMobileOnly
          onActivity={() => load()}
          className={panelHeight}
        />
      ) : (
        <div className={`hidden lg:flex ${panelHeight} rounded-3xl border border-dashed border-amber-900/15 flex-col items-center justify-center text-center gap-2 text-amber-800/70`}>
          <MessageCircle className="w-8 h-8 text-amber-900/40" />
          <p className="text-sm">{fr ? "Choisissez une conversation" : "Pick a conversation"}</p>
        </div>
      )}
    </div>
  );
}
