// Supabase Auth errors -> short French messages. Never echoes the raw error text, and never says
// whether an e-mail address has an account: a wrong e-mail and a wrong password read the same,
// and a sign-up with an address that already exists reads like any other failed sign-up.
import { passwordHint } from "./passwordPolicy.ts";

export function authErrorMessage(err: unknown, action: "signin" | "signup"): string {
  const e = (err ?? {}) as { code?: string; status?: number; message?: string };
  const code = String(e.code || "");
  const msg = String(e.message || "").toLowerCase();

  if (code === "over_request_rate_limit" || code === "over_email_send_rate_limit" || e.status === 429) {
    return "Trop de tentatives. Patientez quelques minutes puis réessayez.";
  }
  if (code === "captcha_failed") return "La vérification anti-robot a échoué. Réessayez.";
  if (code === "weak_password" || msg.includes("password should") || msg.includes("weak")) {
    return msg.includes("pwned") || msg.includes("leaked") || msg.includes("breach")
      ? "Ce mot de passe figure dans des fuites de données connues. Choisissez-en un autre."
      : `Mot de passe trop faible : ${passwordHint("fr").toLowerCase()}.`;
  }
  if (action === "signin") {
    if (code === "email_not_confirmed") {
      return "Confirmez d'abord votre adresse e-mail avec le code ou le lien reçu.";
    }
    return "E-mail ou mot de passe incorrect.";
  }
  if (code === "email_address_invalid" || code === "validation_failed") return "Adresse e-mail invalide.";
  // user_already_exists / email_exists and anything unexpected: same neutral wording.
  return "Inscription impossible avec ces informations. Si vous avez déjà un compte, connectez-vous.";
}
