// Reminders to providers whose identity verification is incomplete (most registered before ID
// front/back, selfie and GPS became mandatory). Each provider gets, in their own language and
// listing exactly what is missing:
//   1. a notice in their account inbox (public.member_notices, shown on every device),
//   2. a push notification on devices where they turned notifications on,
//   3. an e-mail, when an e-mail service is configured (RESEND_API_KEY + EMAIL_FROM).
// Mounted at /api/admin/kyc-reminders behind requireAdmin (admin role + 2FA).
import express from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

type Lang = "fr" | "en";
type Item = "id_number" | "id_front" | "id_back" | "selfie" | "gps";
export type Group = "unapproved" | "approved";

const LABELS: Record<Item, Record<Lang, string>> = {
  id_number: { fr: "le numéro de votre pièce d'identité", en: "your ID card number" },
  id_front: { fr: "la photo du recto de votre pièce d'identité", en: "a photo of the front of your ID card" },
  id_back: { fr: "la photo du verso de votre pièce d'identité", en: "a photo of the back of your ID card" },
  selfie: { fr: "un selfie pris avec l'appareil photo avant", en: "a selfie taken with the front camera" },
  gps: { fr: "votre position GPS (captée depuis votre téléphone)", en: "your GPS location (captured from your phone)" },
};

/** Same rule as private.provider_kyc_missing() in the database. */
export function missingItems(r: any): Item[] {
  const out: Item[] = [];
  if (!r.id_card_number || !String(r.id_card_number).trim()) out.push("id_number");
  if (!r.id_card_front_url) out.push("id_front");
  if (!r.id_card_back_url) out.push("id_back");
  if (!r.selfie_url) out.push("selfie");
  if (r.kyc_latitude == null || r.kyc_longitude == null) out.push("gps");
  return out;
}

const list = (items: string[], lang: Lang) =>
  items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} ${lang === "fr" ? "et" : "and"} ${items[items.length - 1]}`;

export function reminderText(name: string, items: Item[], lang: Lang, group: Group) {
  const who = name?.trim() ? ` ${name.trim().split(/\s+/)[0]}` : "";
  const what = list(items.map((i) => LABELS[i][lang]), lang);
  if (lang === "en") {
    return {
      title: "Complete your identity verification",
      body: `Hello${who}, for everyone's safety every provider on One Village must verify their identity. Your account is still missing ${what}. Open One Village → My space and add ${items.length > 1 ? "them" : "it"} in a few minutes.`
        + (group === "unapproved"
          ? " Until your verification is complete, your provider account cannot be approved and will not appear as verified."
          : " Please complete it to keep your provider profile in good standing."),
      cta: "Complete my verification",
    };
  }
  return {
    title: "Complétez votre vérification d'identité",
    body: `Bonjour${who}, pour la sécurité de tous, chaque prestataire de One Village doit vérifier son identité. Il manque encore sur votre compte : ${what}. Ouvrez One Village → Mon espace et ${items.length > 1 ? "ajoutez-les" : "ajoutez-le"} en quelques minutes.`
      + (group === "unapproved"
        ? " Tant que votre vérification n'est pas complète, votre compte prestataire ne pourra pas être approuvé ni apparaître comme vérifié."
        : " Merci de la compléter pour que votre profil prestataire reste en règle."),
    cta: "Compléter ma vérification",
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function emailHtml(t: { title: string; body: string; cta: string }, link: string, lang: Lang) {
  return `<!doctype html><html lang="${lang}"><body style="margin:0;background:#F5F1E6;font-family:Arial,Helvetica,sans-serif;color:#2b1d0e">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:16px;padding:28px" cellpadding="0" cellspacing="0"><tr><td>
<p style="margin:0 0 4px;font-size:13px;color:#8a6a3b;font-weight:bold">One Village</p>
<h1 style="margin:0 0 16px;font-size:20px;color:#11211A">${esc(t.title)}</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.55">${esc(t.body)}</p>
<a href="${esc(link)}" style="display:inline-block;background:#E8A317;color:#11211A;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:12px">${esc(t.cta)}</a>
<p style="margin:24px 0 0;font-size:12px;color:#8a6a3b">${lang === "fr"
    ? "One Village ne vous demandera jamais votre mot de passe ni votre code Mobile Money."
    : "One Village will never ask for your password or Mobile Money PIN."}</p>
</td></tr></table></td></tr></table></body></html>`;
}

export function emailConfigured(): boolean {
  return !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

async function sendEmail(to: string, subject: string, html: string, text: string): Promise<boolean> {
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, html, text }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    console.warn(`[kyc-reminders] e-mail refused: ${resp.status} ${detail.slice(0, 160)}`);
  }
  return resp.ok;
}

interface Target { userId: string; name: string; lang: Lang; group: Group; items: Item[]; lastReminder: string | null }

async function findTargets(db: SupabaseClient): Promise<Target[]> {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("service_providers")
      .select("user_id, verification_status, id_card_number, id_card_front_url, id_card_back_url, selfie_url, kyc_latitude, kyc_longitude")
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  const incomplete = rows.map((r) => ({ r, items: missingItems(r) })).filter((x) => x.items.length > 0);
  if (!incomplete.length) return [];
  const ids = incomplete.map((x) => x.r.user_id);
  const profiles = new Map<string, any>();
  const last = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 150) {
    const chunk = ids.slice(i, i + 150);
    const [p, n] = await Promise.all([
      db.from("profiles").select("id, full_name, preferred_language, role").in("id", chunk),
      db.from("member_notices").select("user_id, created_at").eq("kind", "kyc_reminder").in("user_id", chunk).order("created_at", { ascending: false }),
    ]);
    if (p.error) throw p.error;
    (p.data || []).forEach((x: any) => profiles.set(x.id, x));
    (n.data || []).forEach((x: any) => { if (!last.has(x.user_id)) last.set(x.user_id, x.created_at); });
  }
  return incomplete
    .filter((x) => profiles.get(x.r.user_id)?.role !== "admin")
    .map((x) => {
      const p = profiles.get(x.r.user_id) || {};
      return {
        userId: x.r.user_id,
        name: p.full_name || "",
        lang: (p.preferred_language === "en" ? "en" : "fr") as Lang,
        group: (x.r.verification_status === "approved" ? "approved" : "unapproved") as Group,
        items: x.items,
        lastReminder: last.get(x.r.user_id) || null,
      };
    });
}

const sendBody = z.object({
  groups: z.array(z.enum(["unapproved", "approved"])).min(1),
  channels: z.object({ inbox: z.boolean(), push: z.boolean(), email: z.boolean() }),
  /** Skip anyone reminded less than this many days ago (avoids double sends). */
  minDaysSinceLast: z.number().int().min(0).max(60).default(3),
});

export function createKycReminderRouter(
  getDb: () => SupabaseClient | null,
  sendPush: (userId: string, payload: { title: string; body: string; url?: string; tag?: string }) => Promise<unknown>,
  siteUrl: () => string,
) {
  const r = express.Router();

  r.get("/preview", async (_req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: "Base de données non configurée." });
    try {
      const targets = await findTargets(db);
      const byItem: Record<string, number> = {};
      targets.forEach((t) => t.items.forEach((i) => { byItem[i] = (byItem[i] || 0) + 1; }));
      const sample = targets.find((t) => t.group === "unapproved") || targets[0];
      res.json({
        unapproved: targets.filter((t) => t.group === "unapproved").length,
        approved: targets.filter((t) => t.group === "approved").length,
        byItem,
        recentlyReminded: targets.filter((t) => t.lastReminder && Date.now() - Date.parse(t.lastReminder) < 3 * 86400_000).length,
        emailConfigured: emailConfigured(),
        lastSentAt: targets.map((t) => t.lastReminder).filter(Boolean).sort().pop() || null,
        sample: sample ? {
          fr: reminderText("Amina", sample.items, "fr", sample.group),
          en: reminderText("Amina", sample.items, "en", sample.group),
        } : null,
      });
    } catch (err: any) {
      console.error("[kyc-reminders] preview", err?.message || err);
      res.status(500).json({ error: "Erreur de base de données." });
    }
  });

  r.post("/send", async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: "Base de données non configurée." });
    const p = sendBody.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "Requête invalide." });
    const { groups, channels, minDaysSinceLast } = p.data;
    const wantEmail = channels.email && emailConfigured();
    const link = `${siteUrl().replace(/\/+$/, "")}/?view=dashboard`;
    try {
      const cutoff = Date.now() - minDaysSinceLast * 86400_000;
      const all = await findTargets(db);
      const targets = all.filter((t) => groups.includes(t.group) && !(t.lastReminder && Date.parse(t.lastReminder) > cutoff));
      const stats = { targeted: targets.length, skippedRecent: all.filter((t) => groups.includes(t.group)).length - targets.length, inbox: 0, push: 0, email: 0, noEmail: 0, failed: 0 };

      const one = async (t: Target) => {
        const text = reminderText(t.name, t.items, t.lang, t.group);
        try {
          // The inbox notice is also the record that a reminder went out (used for the skip rule).
          const { data: notice, error } = await db.from("member_notices")
            .insert({ user_id: t.userId, kind: "kyc_reminder", title: text.title, body: text.body, view: "dashboard", created_by: res.locals.adminId })
            .select("id").single();
          if (error) throw error;
          if (channels.inbox) stats.inbox++;
          if (channels.push) {
            await sendPush(t.userId, { title: text.title, body: text.body.slice(0, 180), url: "/?view=dashboard", tag: "kyc-reminder" })
              .then(() => { stats.push++; }, () => {});
          }
          if (wantEmail) {
            const { data } = await db.auth.admin.getUserById(t.userId);
            const to = data?.user?.email;
            if (!to) stats.noEmail++;
            else if (await sendEmail(to, text.title, emailHtml(text, link, t.lang), `${text.body}\n\n${link}`).catch(() => false)) {
              stats.email++;
              await db.from("member_notices").update({ emailed_at: new Date().toISOString() }).eq("id", notice.id);
            }
          }
        } catch (err: any) {
          stats.failed++;
          console.warn("[kyc-reminders] send failed:", err?.message || err);
        }
      };
      // A few at a time: fast enough for hundreds of providers, gentle on the e-mail API's rate limit.
      for (let i = 0; i < targets.length; i += 4) await Promise.all(targets.slice(i, i + 4).map(one));

      await db.from("admin_audit_log").insert({
        admin_id: res.locals.adminId, action: "KYC reminders sent", target: null,
        details: { groups, channels: { ...channels, email: wantEmail }, ...stats },
      });
      res.json({ ...stats, emailConfigured: emailConfigured() });
    } catch (err: any) {
      console.error("[kyc-reminders] send", err?.message || err);
      res.status(500).json({ error: "L'envoi a échoué." });
    }
  });

  return r;
}
