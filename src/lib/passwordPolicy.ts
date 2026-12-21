// One password rule for every place a password is chosen (sign-up, claim-account page and its
// server route). Mirrors the Supabase Auth setting: minimum 8 characters with lower case, upper case
// and a digit. Supabase also rejects passwords found in known breaches once leaked-password
// protection is on; that error is mapped in authErrors.ts.
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 72; // bcrypt ignores anything longer

export function passwordHint(lang: "fr" | "en" = "fr"): string {
  return lang === "en"
    ? "At least 8 characters, with an upper-case letter, a lower-case letter and a digit"
    : "8 caractères minimum, avec une majuscule, une minuscule et un chiffre";
}

// Returns a user-facing message, or null when the password is acceptable.
export function passwordProblem(password: string, lang: "fr" | "en" = "fr"): string | null {
  const ok =
    password.length >= PASSWORD_MIN &&
    password.length <= PASSWORD_MAX &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /[0-9]/.test(password);
  if (ok) return null;
  if (password.length > PASSWORD_MAX) {
    return lang === "en" ? "The password is too long (72 characters maximum)." : "Le mot de passe est trop long (72 caractères maximum).";
  }
  return lang === "en" ? `Password too weak: ${passwordHint("en").toLowerCase()}.` : `Mot de passe trop faible : ${passwordHint("fr").toLowerCase()}.`;
}
