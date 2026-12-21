import express from "express";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { passwordProblem } from "../src/lib/passwordPolicy.ts";

/**
 * Claim flow for providers an admin created offline (see POST /api/admin/providers).
 *
 * 1. The admin issues a one-time link (POST /api/admin/accounts/:id/claim-link). Only the SHA-256 of
 *    its token is kept, in the user's app_metadata (writable by the service role only), with an
 *    expiry. The token travels in the URL fragment (/claim#<userId>.<token>), so it never reaches a
 *    server log or a Referer header.
 * 2. POST /api/claim/start — the provider gives their email. Supabase's own mailer (the one that
 *    already sends sign-up codes) emails them a code: we register a short-lived, unconfirmed
 *    "verifier" auth user for that address, which makes Supabase send its "Confirm signup" code.
 *    Admin-made accounts can't get that email themselves because their address can't be unconfirmed.
 * 3. POST /api/claim — code + password. The code is checked with Supabase (verifyOtp); only then is
 *    the verifier deleted and the real account given the confirmed email and the password. The
 *    link token is cleared, so each link works once.
 *
 * Verifier users are deleted on success, on a new code, when the admin replaces or revokes the
 * link, and by sweepVerifiers() after an hour, so an abandoned attempt never holds an address.
 */

export const CLAIM_TTL_DAYS = 7;
const RESEND_SECONDS = 60;
const MAX_CODE_ATTEMPTS = 5;
const VERIFIER_TTL_MS = 60 * 60_000;
const PLACEHOLDER_DOMAIN = "@offline.onevillage.site";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

type Pending = { email: string; verifier_id: string; sent_at: string; attempts: number };

export function issueClaimToken(): { token: string; claim: { hash: string; expires_at: string } } {
  const token = randomBytes(32).toString("base64url");
  const expires_at = new Date(Date.now() + CLAIM_TTL_DAYS * 864e5).toISOString();
  return { token, claim: { hash: sha256(token), expires_at } };
}

// A verifier is a throwaway account created only to prove an e-mail address. The marker lives in
// app_metadata, which only the server can write: user_metadata is editable by the account itself,
// so it must never decide anything (hiding an account from the admin list, or getting it deleted).
// Verifiers started before this change carry the marker in user_metadata only; such an account is
// still treated as a verifier while it has never been signed in to nor confirmed, which no real
// member account can be (setting user_metadata needs a session).
type VerifierCandidate = Pick<User, "app_metadata" | "user_metadata"> & Partial<Pick<User, "last_sign_in_at" | "email_confirmed_at">>;
export function verifierFor(u: VerifierCandidate | null | undefined): string | null {
  const server = (u?.app_metadata as any)?.claim_verifier_for;
  if (typeof server === "string" && server) return server;
  const legacy = (u?.user_metadata as any)?.claim_verifier_for;
  if (typeof legacy === "string" && legacy && !u?.last_sign_in_at && !u?.email_confirmed_at) return legacy;
  return null;
}
export const isVerifier = (u: VerifierCandidate | null | undefined) => verifierFor(u) !== null;

async function allUsers(db: SupabaseClient): Promise<User[]> {
  const out: User[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    out.push(...data.users);
    if (data.users.length < 1000) return out;
  }
}

// Removes verifier users that outlived any code they could have received. Best effort.
export async function sweepVerifiers(db: SupabaseClient, users?: User[]) {
  try {
    const list = users || (await allUsers(db));
    const stale = list.filter((u) => isVerifier(u) && Date.now() - new Date(u.created_at).getTime() > VERIFIER_TTL_MS);
    await Promise.all(stale.map((u) => db.auth.admin.deleteUser(u.id).catch(() => {})));
  } catch (err: any) {
    console.warn("sweepVerifiers:", err?.message || err);
  }
}

export async function dropVerifier(db: SupabaseClient, claim: any) {
  const id = claim?.pending?.verifier_id;
  if (id) await db.auth.admin.deleteUser(id).catch(() => {});
}

// Per-IP limiter. Tokens are 256 bits so guessing is hopeless; this protects the mailer and auth API.
const hits = new Map<string, { n: number; reset: number }>();
function limited(key: string, max: number): boolean {
  const now = Date.now();
  const a = hits.get(key);
  if (!a || a.reset < now) {
    hits.set(key, { n: 1, reset: now + 15 * 60_000 });
    return false;
  }
  return ++a.n > max;
}

const INVALID = "Ce lien n'est pas valide. Demandez un nouveau lien à l'équipe One Village.";

export function createClaimRouter(getAdmin: () => SupabaseClient | null, supabaseUrl: () => string) {
  const r = express.Router();

  // A client with no session for the public auth endpoints (sign-up code emails, code checks).
  const publicAuth = () =>
    createClient(supabaseUrl(), process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "", {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });

  const fail = (res: express.Response, status: number, error: string, extra: object = {}) => res.status(status).json({ error, ...extra });

  // Checks the link and returns the account, or an error suitable for the page.
  const check = async (body: any): Promise<{ db: SupabaseClient; user: User; claim: any } | { status: number; error: string }> => {
    const userId = String(body?.userId || "");
    const token = String(body?.token || "");
    if (!UUID.test(userId) || token.length < 20 || token.length > 100) return { status: 400, error: INVALID };
    const db = getAdmin();
    if (!db) return { status: 503, error: "Service indisponible." };
    const { data, error } = await db.auth.admin.getUserById(userId);
    const user = data?.user;
    if (error || !user) return { status: 400, error: INVALID };
    const claim = (user.app_metadata as any)?.claim;
    if (!claim?.hash) return { status: 400, error: INVALID };
    const a = Buffer.from(sha256(token), "hex");
    const b = Buffer.from(String(claim.hash), "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return { status: 400, error: INVALID };
    if (new Date(claim.expires_at).getTime() < Date.now()) {
      return { status: 410, error: "Ce lien a expiré. Demandez un nouveau lien à l'équipe One Village." };
    }
    if ((user as any).banned_until && new Date((user as any).banned_until).getTime() > Date.now()) {
      return { status: 403, error: "Ce compte est suspendu. Contactez l'équipe One Village." };
    }
    return { db, user, claim };
  };

  const saveClaim = (db: SupabaseClient, id: string, claim: any) => db.auth.admin.updateUserById(id, { app_metadata: { claim } });

  const handler = (fn: (req: express.Request, res: express.Response) => Promise<any>) => async (req: express.Request, res: express.Response) => {
    try {
      if (limited(`all:${req.ip}`, 60)) return fail(res, 429, "Trop de tentatives. Réessayez dans 15 minutes.");
      await fn(req, res);
    } catch (err: any) {
      console.error("claim:", err);
      fail(res, 500, "Erreur interne. Réessayez dans un instant.");
    }
  };

  r.post("/preview", handler(async (req, res) => {
    const c = await check(req.body);
    if ("error" in c) return fail(res, c.status, c.error);
    const [{ data: profile }, { data: listing }] = await Promise.all([
      c.db.from("profiles").select("full_name, city, preferred_language").eq("id", c.user.id).maybeSingle(),
      c.db.from("service_providers").select("business_name").eq("user_id", c.user.id).maybeSingle(),
    ]);
    const pending: Pending | undefined = c.claim.pending;
    res.json({
      fullName: profile?.full_name || "",
      businessName: listing?.business_name || "",
      city: profile?.city || "",
      language: profile?.preferred_language === "en" ? "en" : "fr",
      // A real address the admin entered can be suggested; the internal placeholder never is.
      email: pending?.email || ((c.user.app_metadata as any)?.offline ? "" : c.user.email || ""),
      codeSentAt: pending?.sent_at || null,
      resendSeconds: RESEND_SECONDS,
    });
  }));

  // Step 2: email the code.
  r.post("/start", handler(async (req, res) => {
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 200) return fail(res, 400, "Adresse e-mail invalide.");
    if (email.endsWith(PLACEHOLDER_DOMAIN)) return fail(res, 400, "Utilisez votre propre adresse e-mail.");
    if (limited(`mail:${req.ip}`, 8)) return fail(res, 429, "Trop d'e-mails envoyés. Réessayez dans 15 minutes.");

    const c = await check(req.body);
    if ("error" in c) return fail(res, c.status, c.error);
    const pending: Pending | undefined = c.claim.pending;
    if (pending?.sent_at) {
      const wait = RESEND_SECONDS - Math.floor((Date.now() - new Date(pending.sent_at).getTime()) / 1000);
      if (wait > 0) return fail(res, 429, `Patientez ${wait} s avant de demander un nouveau code.`, { retryAfter: wait });
    }

    const users = await allUsers(c.db);
    const owner = users.find((u) => (u.email || "").toLowerCase() === email);
    if (owner && owner.id !== c.user.id && verifierFor(owner) !== c.user.id) {
      return fail(res, 409, "Cette adresse e-mail est déjà utilisée par un autre compte.");
    }
    // Start clean: drop this account's previous verifier and any leftover for the same address.
    await dropVerifier(c.db, c.claim);
    if (owner && owner.id !== c.user.id) await c.db.auth.admin.deleteUser(owner.id).catch(() => {});
    sweepVerifiers(c.db, users);

    const { data, error } = await publicAuth().auth.signUp({
      email,
      password: randomBytes(24).toString("base64url"),
      options: { data: { claim_verifier_for: c.user.id, preferred_language: req.body?.language === "en" ? "en" : "fr" } },
    });
    if (error || !data.user) {
      console.error("claim start signUp:", error?.message);
      const rate = /rate|too many|seconds/i.test(error?.message || "");
      return fail(res, rate ? 429 : 502, rate ? "Trop d'e-mails envoyés pour le moment. Réessayez dans quelques minutes." : "L'e-mail n'a pas pu être envoyé. Vérifiez l'adresse et réessayez.");
    }
    if (data.session) {
      // The project confirms addresses automatically: no email went out, so ownership can't be proven.
      await c.db.auth.admin.deleteUser(data.user.id).catch(() => {});
      return fail(res, 503, "La confirmation par e-mail n'est pas activée sur ce service. Contactez l'équipe One Village.");
    }
    // Server-side marker (see verifierFor): the sign-up above can only write user_metadata.
    const { error: markError } = await c.db.auth.admin.updateUserById(data.user.id, { app_metadata: { claim_verifier_for: c.user.id } });
    if (markError) {
      await c.db.auth.admin.deleteUser(data.user.id).catch(() => {});
      throw markError;
    }
    const next: Pending = { email, verifier_id: data.user.id, sent_at: new Date().toISOString(), attempts: 0 };
    const { error: saveError } = await saveClaim(c.db, c.user.id, { ...c.claim, pending: next });
    if (saveError) throw saveError;
    res.json({ email, sentAt: next.sent_at, resendSeconds: RESEND_SECONDS });
  }));

  // Step 3: code + password.
  r.post("/", handler(async (req, res) => {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const code = String(req.body?.code || "").replace(/\s/g, "");
    const password = String(req.body?.password || "");
    if (!/^\d{4,10}$/.test(code)) return fail(res, 400, "Entrez le code reçu par e-mail.");
    const weak = passwordProblem(password, req.body?.language === "en" ? "en" : "fr");
    if (weak) return fail(res, 400, weak);

    const c = await check(req.body);
    if ("error" in c) return fail(res, c.status, c.error);
    const pending: Pending | undefined = c.claim.pending;
    if (!pending || pending.email !== email) return fail(res, 400, "Demandez d'abord un code pour cette adresse.", { restart: true });
    if (pending.attempts >= MAX_CODE_ATTEMPTS) return fail(res, 429, "Trop de codes incorrects. Demandez un nouveau code.", { restart: true });

    const { data, error } = await publicAuth().auth.verifyOtp({ email, token: code, type: "signup" });
    if (error || data.user?.id !== pending.verifier_id) {
      const attempts = pending.attempts + 1;
      await saveClaim(c.db, c.user.id, { ...c.claim, pending: { ...pending, attempts } });
      const left = MAX_CODE_ATTEMPTS - attempts;
      return fail(res, 400, left > 0 ? `Code incorrect ou expiré. ${left} essai${left > 1 ? "s" : ""} restant${left > 1 ? "s" : ""}.` : "Trop de codes incorrects. Demandez un nouveau code.", left > 0 ? {} : { restart: true });
    }

    // Address proven: free it from the verifier, then hand it to the real account.
    await c.db.auth.admin.deleteUser(pending.verifier_id);
    const now = new Date().toISOString();
    const { error: updateError } = await c.db.auth.admin.updateUserById(c.user.id, {
      email,
      password,
      email_confirm: true,
      // app_metadata is merged key by key; null removes the spent token.
      app_metadata: { offline: false, claim: null, claimed_at: now, email_verified_at: now },
    });
    if (updateError) {
      const taken = /already|registered|exists/i.test(updateError.message);
      await saveClaim(c.db, c.user.id, { ...c.claim, pending: undefined });
      return fail(res, taken ? 409 : 500, taken ? "Cette adresse e-mail est déjà utilisée par un autre compte." : "Impossible d'activer le compte.", { restart: true });
    }
    await c.db.from("admin_audit_log")
      .insert({ admin_id: null, action: "CLAIM", target: c.user.id, details: { email, verified: true } })
      .then(({ error: e }) => e && console.warn("audit log:", e.message));
    res.json({ success: true, email });
  }));

  return r;
}
