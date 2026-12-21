// Per-person data the app keeps in this browser. On a shared phone, signing out must leave nothing
// readable by the next person: the AI assistant transcript (may hold names, addresses, photos),
// the offline outbox (queued messages / bookings) and the chat read markers.
export const SIGNED_OUT_EVENT = "ov:signed-out";

const EXACT_KEYS = ["ov_chat_history", "ov_chat_session", "ov_outbox", "ov_ref"];
const KEY_PREFIXES = ["ov_chat_read:", "ov_chat_read_base:", "onevillage_onboarded_"];

export function clearLocalUserData(): void {
  try {
    for (const key of EXACT_KEYS) localStorage.removeItem(key);
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && KEY_PREFIXES.some((p) => key.startsWith(p))) localStorage.removeItem(key);
    }
  } catch {
    /* storage unavailable (private mode) — nothing to clear */
  }
  purgePrivateCaches();
  // Components holding the same data in memory (the assistant) reset themselves on this event.
  window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
}

// Service-worker caches that older builds filled with signed-in responses (vite.config.ts now
// caches public data only). Deleted at startup and at sign-out.
const PRIVATE_CACHES = ["supabase-rest-cache", "api-get-cache"];

export function purgePrivateCaches(): void {
  if (typeof caches === "undefined") return;
  for (const name of PRIVATE_CACHES) caches.delete(name).catch(() => {});
}

// Unguessable random id (session ids, temporary names): crypto, not Math.random.
export function randomId(prefix = ""): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
