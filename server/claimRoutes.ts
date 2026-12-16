import express from "express";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Claim flow for providers an admin created offline (see POST /api/admin/providers).
 *
 * The admin issues a one-time link (POST /api/admin/accounts/:id/claim-link). Only the SHA-256 of
 * its token is kept, in the user's app_metadata (writable by the service role only), together with
 * an expiry. The link carries the token in the URL fragment (/claim#<userId>.<token>), so it never
 * reaches server logs or a Referer header. Opening it lets the provider choose their own email and
 * password; the token is then cleared, so each link works once.
 */

export const CLAIM_TTL_DAYS = 7;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function issueClaimToken(): { token: string; claim: { hash: string; expires_at: string } } {
  const token = randomBytes(32).toString("base64url");
  const expires_at = new Date(Date.now() + CLAIM_TTL_DAYS * 864e5).toISOString();
  return { token, claim: { hash: sha256(token), expires_at } };
}

// Small per-IP limiter: the token is 256 bits so guessing is hopeless anyway, this just keeps
// the endpoint from being used to hammer the auth API.
const attempts = new Map<string, { n: number; reset: number }>();
function limited(ip: string): boolean {
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || a.reset < now) {
    attempts.set(ip, { n: 1, reset: now + 15 * 60_000 });
    return false;
  }
  a.n++;
  return a.n > 20;
}

export function createClaimRouter(getAdmin: () => SupabaseClient | null) {
  const r = express.Router();

  // Checks the link and returns the account, or an error message suitable for the page.
  const check = async (body: any) => {
    const userId = String(body?.userId || "");
    const token = String(body?.token || "");
    const invalid = { error: "Ce lien n'est pas valide. Demandez un nouveau lien à l'équipe One Village.", status: 400 };
    if (!UUID.test(userId) || token.length < 20 || token.length > 100) return invalid;
    const db = getAdmin();
    if (!db) return { error: "Service indisponible.", status: 503 };
    const { data, error } = await db.auth.admin.getUserById(userId);
    const user = data?.user;
    if (error || !user) return invalid;
    const claim = (user.app_metadata as any)?.claim;
    if (!claim?.hash) return invalid;
    const a = Buffer.from(sha256(token), "hex");
    const b = Buffer.from(String(claim.hash), "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return invalid;
    if (new Date(claim.expires_at).getTime() < Date.now()) {
      return { error: "Ce lien a expiré. Demandez un nouveau lien à l'équipe One Village.", status: 410 };
    }
    if ((user as any).banned_until && new Date((user as any).banned_until).getTime() > Date.now()) {
      return { error: "Ce compte est suspendu. Contactez l'équipe One Village.", status: 403 };
    }
    return { db, user };
  };

  r.post("/preview", async (req, res) => {
    try {
      if (limited(req.ip || "?")) return res.status(429).json({ error: "Trop de tentatives. Réessayez dans 15 minutes." });
      const c: any = await check(req.body);
      if (c.error) return res.status(c.status).json({ error: c.error });
      const [{ data: profile }, { data: listing }] = await Promise.all([
        c.db.from("profiles").select("full_name, phone, city").eq("id", c.user.id).maybeSingle(),
        c.db.from("service_providers").select("business_name").eq("user_id", c.user.id).maybeSingle(),
      ]);
      res.json({
        fullName: profile?.full_name || "",
        businessName: listing?.business_name || "",
        city: profile?.city || "",
        // Only a real address the admin entered; the internal placeholder stays hidden.
        email: c.user.app_metadata?.offline ? "" : c.user.email || "",
      });
    } catch (err: any) {
      console.error("claim preview:", err);
      res.status(500).json({ error: "Erreur interne." });
    }
  });

  r.post("/", async (req, res) => {
    try {
      if (limited(req.ip || "?")) return res.status(429).json({ error: "Trop de tentatives. Réessayez dans 15 minutes." });
      const email = String(req.body?.email || "").trim().toLowerCase();
      const password = String(req.body?.password || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return res.status(400).json({ error: "Adresse e-mail invalide." });
      if (email.endsWith("@offline.onevillage.site")) return res.status(400).json({ error: "Utilisez votre propre adresse e-mail." });
      if (password.length < 8 || password.length > 128) return res.status(400).json({ error: "Le mot de passe doit contenir au moins 8 caractères." });

      const c: any = await check(req.body);
      if (c.error) return res.status(c.status).json({ error: c.error });
      const { error } = await c.db.auth.admin.updateUserById(c.user.id, {
        email,
        password,
        email_confirm: true,
        // app_metadata is merged key by key; null removes the spent token.
        app_metadata: { offline: false, claim: null, claimed_at: new Date().toISOString() },
      });
      if (error) {
        const taken = /already|registered|exists/i.test(error.message);
        return res.status(taken ? 409 : 500).json({ error: taken ? "Cette adresse e-mail est déjà utilisée par un autre compte." : "Impossible d'activer le compte." });
      }
      // Best effort: the admin journal shows when an account was claimed.
      await c.db.from("admin_audit_log")
        .insert({ admin_id: null, action: "CLAIM", target: c.user.id, details: { email } })
        .then(({ error: e }: any) => e && console.warn("audit log:", e.message));
      res.json({ success: true, email });
    } catch (err: any) {
      console.error("claim:", err);
      res.status(500).json({ error: "Erreur interne." });
    }
  });

  return r;
}
