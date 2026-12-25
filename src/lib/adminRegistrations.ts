// Admin console: who has registered, and which providers are waiting for approval. Works on the
// rows returned by GET /api/admin/accounts.

export interface AdminAccountRow {
  id: string;
  role: string;
  fullName?: string | null;
  phone?: string;
  createdAt: string;
  isSuspended?: boolean;
  provider: null | {
    businessName?: string | null;
    status?: string;
    verified?: boolean;
    createdAt?: string | null;
    missing?: string[];
  };
}

const time = (d?: string | null) => (d ? Date.parse(d) || 0 : 0);
const DAY = 86400_000;

/** Sign-ups in the last day, 7 days and 30 days. */
export function registrationCounts(accounts: AdminAccountRow[], now = Date.now()) {
  const since = (days: number) => accounts.filter((a) => now - time(a.createdAt) < days * DAY).length;
  return { day: since(1), week: since(7), month: since(30) };
}

/** Newest sign-ups first. */
export function recentRegistrations(accounts: AdminAccountRow[], max = 8): AdminAccountRow[] {
  return [...accounts].sort((a, b) => time(b.createdAt) - time(a.createdAt)).slice(0, max);
}

/**
 * Provider applications waiting for the team:
 *  - ready: pending, identity verification complete — can be approved now;
 *  - incomplete: pending, items still missing — the database refuses approval until they are added;
 *  - unfinished: registered as a provider but never finished the provider form (no listing yet).
 * Oldest first within each group, so nobody waits longest unseen. Suspended accounts are left out.
 */
export function providerQueue(accounts: AdminAccountRow[]) {
  const live = accounts.filter((a) => !a.isSuspended);
  const pending = live
    .filter((a) => a.provider && a.provider.status === "pending")
    .sort((a, b) => time(a.provider!.createdAt || a.createdAt) - time(b.provider!.createdAt || b.createdAt));
  return {
    ready: pending.filter((a) => (a.provider!.missing || []).length === 0),
    incomplete: pending.filter((a) => (a.provider!.missing || []).length > 0),
    unfinished: live
      .filter((a) => a.role === "provider" && !a.provider)
      .sort((a, b) => time(a.createdAt) - time(b.createdAt)),
  };
}

/** "aujourd'hui", "hier", "il y a 5 j", then the date. */
export function sinceText(d: string | null | undefined, now = Date.now()): string {
  const t = time(d);
  if (!t) return "—";
  const days = Math.floor((now - t) / DAY);
  if (days <= 0) return "aujourd'hui";
  if (days === 1) return "hier";
  if (days < 30) return `il y a ${days} j`;
  return new Date(t).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
}

/** WhatsApp link to contact a member, or null without a usable number. */
export function whatsappLink(phone: string | undefined, text: string): string | null {
  let digits = (phone || "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length < 8) return null;
  // A Cameroonian number saved without its country code (6XX XX XX XX) needs 237 for WhatsApp.
  if (digits.length === 9 && digits.startsWith("6")) digits = `237${digits}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
