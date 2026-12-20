// Chat photos live in the private "chat-images" bucket (migration 20261221020000): a message's
// media_url holds the object path ("<chatId>/<file>.jpg"), and the viewer gets a short-lived signed
// URL, which Storage only issues to participants of that chat. Messages sent before the bucket
// became private hold the old public URL; it is mapped back to the object path and signed too.
import { useEffect, useState } from "react";
import { supabaseService } from "./supabase.ts";

const TTL_SECONDS = 60 * 60;
const PUBLIC_MARKER = `/storage/v1/object/public/chat-images/`;

// Object path for a stored chat image reference, or null when the value is not one (a local blob:
// preview, a data: URL or an unrelated https URL, which are shown as they are).
export function chatImagePath(ref: string): string | null {
  if (!ref || ref.startsWith("blob:") || ref.startsWith("data:")) return null;
  const at = ref.indexOf(PUBLIC_MARKER);
  if (at >= 0) return decodeURIComponent(ref.slice(at + PUBLIC_MARKER.length).split("?")[0]);
  if (/^https?:\/\//i.test(ref)) return null;
  return ref.replace(/^\/+/, "");
}

const cache = new Map<string, { url: string; expires: number }>();
const pending = new Map<string, Promise<string | null>>();

export async function signChatImage(ref: string): Promise<string | null> {
  const path = chatImagePath(ref);
  if (!path) return ref || null;
  const hit = cache.get(path);
  if (hit && hit.expires > Date.now()) return hit.url;
  const inFlight = pending.get(path);
  if (inFlight) return inFlight;
  const job = (async () => {
    const url = await supabaseService.signChatImagePath(path, TTL_SECONDS);
    if (!url) return null;
    // Refresh a few minutes before Storage stops honouring the URL.
    cache.set(path, { url, expires: Date.now() + (TTL_SECONDS - 300) * 1000 });
    return url;
  })().finally(() => pending.delete(path));
  pending.set(path, job);
  return job;
}

// Displayable URL for a chat image reference: undefined while signing, null if it cannot be shown.
export function useChatImageUrl(ref: string | undefined): string | null | undefined {
  const immediate = ref && !chatImagePath(ref) ? ref : undefined;
  const [url, setUrl] = useState<string | null | undefined>(immediate);
  useEffect(() => {
    if (!ref) return setUrl(null);
    if (!chatImagePath(ref)) return setUrl(ref);
    let live = true;
    setUrl(undefined);
    signChatImage(ref).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [ref]);
  return url;
}
