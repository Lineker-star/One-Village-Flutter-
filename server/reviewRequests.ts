// A provider's file is ready for the team: POST /api/provider/review-request (signed-in provider).
//  - pending and identity verification complete → "ready to approve";
//  - rejected, now complete → "new review requested" (the provider fixed their file).
// Every admin gets a message in their account inbox and a push notification. The provider only
// learns whether the request went through: nothing about who the admins are or how many there are.
import type express from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { missingItems } from "./kycReminders.ts";

const SUSPENDED_PREFIX = "Compte suspendu";
const DAY = 86400_000;

export type AlertKind = "ready" | "review";

/** What admins are told. The provider's name is in the title, which also de-duplicates requests. */
export function adminAlertText(kind: AlertKind, name: string, business: string | null, previousReason: string | null, reopened = false) {
  const who = (business && business !== name ? `${name} (${business})` : name || business || "Un prestataire").slice(0, 80);
  if (kind === "ready") {
    return {
      title: `Dossier prêt à approuver : ${who}`.slice(0, 120),
      body: `${who} a terminé sa vérification d'identité (pièce, selfie et position). Le dossier attend votre décision dans Vérifications.`,
    };
  }
  return {
    title: `Nouvelle vérification demandée : ${who}`.slice(0, 120),
    body: `${who} dit avoir corrigé son dossier, rejeté${previousReason ? ` pour : « ${previousReason.slice(0, 300)} »` : ""}. ${reopened
      ? "Le dossier est de nouveau en attente dans Vérifications."
      : "Retrouvez-le dans Comptes → Rejetés pour l'approuver ou le rejeter à nouveau."}`,
  };
}

/** Which message the request leads to, or why it is refused. */
export function reviewRequestOutcome(row: any): { kind: AlertKind } | { refused: "approved" | "suspended" | "incomplete"; missing?: string[] } {
  if (row.verification_status === "approved") return { refused: "approved" };
  if (String(row.rejection_reason || "").startsWith(SUSPENDED_PREFIX)) return { refused: "suspended" };
  const missing = missingItems(row);
  if (missing.length) return { refused: "incomplete", missing };
  return { kind: row.verification_status === "rejected" ? "review" : "ready" };
}

/** PostgREST's answer when a function is not in the schema (migration not applied yet). */
export function isMissingFunction(err: { code?: string; message?: string }): boolean {
  return err.code === "PGRST202" || err.code === "42883" || /Could not find the function|does not exist/i.test(err.message || "");
}

type Push = (userId: string, payload: { title: string; body: string; url?: string; tag?: string }) => Promise<unknown>;

export function createReviewRequest(
  getDb: () => SupabaseClient | null,
  userIdFromRequest: (req: express.Request) => Promise<string | null>,
  sendPush: Push,
  /** A database client acting with the caller's own session (their JWT), for request_provider_review(). */
  asUser?: (req: express.Request) => SupabaseClient,
) {
  return async (req: express.Request, res: express.Response) => {
    const uid = await userIdFromRequest(req);
    if (!uid) return res.status(401).json({ error: "Connectez-vous." });
    const db = getDb();
    if (!db) return res.status(503).json({ error: "Service indisponible." });
    try {
      const { data: row, error } = await db.from("service_providers")
        .select("user_id, business_name, verification_status, rejection_reason, id_card_number, id_card_front_url, id_card_back_url, selfie_url, kyc_latitude, kyc_longitude")
        .eq("user_id", uid).maybeSingle();
      if (error) throw error;
      if (!row) return res.status(404).json({ error: "Aucune fiche prestataire." });

      const outcome = reviewRequestOutcome(row);
      if ("refused" in outcome) return res.json({ sent: false, reason: outcome.refused, missing: outcome.missing || [] });

      // A fixed file goes back to "pending" in the database (20261225090000). Before that migration
      // is applied the function does not exist: the team is still told, the status stays "rejected".
      let reopened = false;
      if (outcome.kind === "review" && asUser) {
        const { data: status, error: rpcError } = await asUser(req).rpc("request_provider_review");
        if (rpcError && !isMissingFunction(rpcError)) throw rpcError;
        reopened = status === "pending";
      }

      const [{ data: me }, { data: admins, error: adminsError }] = await Promise.all([
        db.from("profiles").select("full_name").eq("id", uid).maybeSingle(),
        db.from("profiles").select("id").eq("role", "admin"),
      ]);
      if (adminsError) throw adminsError;
      const adminIds = (admins || []).map((a: any) => a.id).filter((id: string) => id !== uid);
      const text = adminAlertText(outcome.kind, (me as any)?.full_name || "", row.business_name, row.rejection_reason, reopened);

      // One alert per provider and day: repeated taps or reloads do not flood the team.
      const { data: recent } = await db.from("member_notices").select("id")
        .eq("title", text.title).gte("created_at", new Date(Date.now() - DAY).toISOString()).limit(1);
      if (recent && recent.length) return res.json({ sent: true, already: true, reopened });

      if (adminIds.length) {
        const { error: insertError } = await db.from("member_notices")
          .insert(adminIds.map((id: string) => ({ user_id: id, kind: "system", title: text.title, body: text.body })));
        if (insertError) throw insertError;
        await Promise.all(adminIds.map((id: string) =>
          sendPush(id, { title: text.title, body: text.body.slice(0, 180), tag: `provider-${outcome.kind}-${uid}` }).catch(() => {})));
      }
      res.json({ sent: true, reopened });
    } catch (err: any) {
      console.error("[review-request]", err?.message || err);
      res.status(500).json({ error: "Envoi impossible. Réessayez plus tard." });
    }
  };
}
