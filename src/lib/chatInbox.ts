/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Unread state for direct messages. The chats schema has no read receipts, so "read" is tracked
// per device: the time each conversation was last opened here. The first time a user signs in on a
// device the baseline is "now", so years of history don't suddenly show up as unread.

import { useSyncExternalStore } from "react";
import { supabaseService, type ChatSummary } from "./supabase.ts";

const mapKey = (uid: string) => `ov_chat_read:${uid}`;
const baseKey = (uid: string) => `ov_chat_read_base:${uid}`;

function readMap(uid: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(mapKey(uid));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function baseline(uid: string): string {
  try {
    let b = localStorage.getItem(baseKey(uid));
    if (!b) {
      b = new Date().toISOString();
      localStorage.setItem(baseKey(uid), b);
    }
    return b;
  } catch {
    return new Date(0).toISOString();
  }
}

/** When this device last saw the conversation (ISO). */
export function lastReadAt(uid: string, chatId: string): string {
  return readMap(uid)[chatId] || baseline(uid);
}

export function markChatRead(uid: string, chatId: string, at: string = new Date().toISOString()) {
  const map = readMap(uid);
  if (map[chatId] && map[chatId] >= at) return;
  map[chatId] = at;
  // Bound the map: keep the 300 most recent conversations.
  const entries = Object.entries(map).sort((a, b) => (a[1] < b[1] ? 1 : -1)).slice(0, 300);
  try { localStorage.setItem(mapKey(uid), JSON.stringify(Object.fromEntries(entries))); } catch { /* ignore */ }
  if (unread[chatId]) {
    const { [chatId]: _, ...rest } = unread;
    setUnread(rest);
  }
}

// ---- live unread counts, shared by the shell badges and the conversation list ----

let unread: Record<string, number> = {};
let activeChatId: string | null = null;
const listeners = new Set<() => void>();
let totalSnapshot = 0;

function setUnread(next: Record<string, number>) {
  unread = next;
  totalSnapshot = Object.values(unread).reduce((s, n) => s + n, 0);
  listeners.forEach((l) => l());
}

export function subscribeUnread(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function useChatUnreadTotal(): number {
  return useSyncExternalStore(subscribeUnread, () => totalSnapshot, () => 0);
}

export function getUnreadFor(chatId: string): number {
  return unread[chatId] || 0;
}

export function applyChatSummaries(list: ChatSummary[]) {
  const next: Record<string, number> = {};
  for (const c of list) if (c.unread > 0 && c.id !== activeChatId) next[c.id] = c.unread;
  setUnread(next);
}

const activity = new Set<(chatId: string) => void>();
/** Fires for every incoming message, on screen or not (the conversation list refreshes on it). */
export function subscribeChatActivity(l: (chatId: string) => void) {
  activity.add(l);
  return () => { activity.delete(l); };
}

/** A message from someone else arrived. Returns false when that conversation is on screen. */
export function noteIncoming(chatId: string): boolean {
  activity.forEach((l) => l(chatId));
  const onScreen = chatId === activeChatId && typeof document !== "undefined" && document.visibilityState === "visible";
  if (onScreen) return false;
  setUnread({ ...unread, [chatId]: (unread[chatId] || 0) + 1 });
  return true;
}

export function setActiveChat(chatId: string | null) {
  activeChatId = chatId;
}
export function getActiveChat() {
  return activeChatId;
}

export async function refreshChatUnread(uid: string): Promise<ChatSummary[]> {
  const list = await supabaseService.getMyChats(uid, (chatId) => lastReadAt(uid, chatId));
  applyChatSummaries(list);
  return list;
}

export function resetChatUnread() {
  activeChatId = null;
  setUnread({});
}
