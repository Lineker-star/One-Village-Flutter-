// Phone / WhatsApp numbers members type in their profile. The database accepts only digits, +, (),
// spaces, dots and dashes, up to 30 characters (profiles_phone_format); this checks the same rule
// before saving, plus a sensible number of digits, so the member sees a clear message instead.
export type PhoneError = "format" | "length";
export type PhoneCheck = { ok: boolean; value: string; error?: PhoneError };

export function checkPhone(input: string): PhoneCheck {
  const value = (input || "").trim().replace(/\s+/g, " ");
  if (!value) return { ok: true, value: "" };
  if (!/^[0-9+() .-]{1,30}$/.test(value)) return { ok: false, value, error: "format" };
  const digits = value.replace(/\D/g, "").length;
  if (digits < 8 || digits > 15) return { ok: false, value, error: "length" };
  return { ok: true, value };
}

export function phoneErrorText(error: PhoneError | undefined, fr: boolean): string {
  return error === "format"
    ? fr ? "Utilisez seulement des chiffres, +, espaces ou tirets." : "Use only digits, +, spaces or dashes."
    : fr ? "Le numéro doit compter entre 8 et 15 chiffres (ex. +237 6XX XX XX XX)." : "The number must have 8 to 15 digits (e.g. +237 6XX XX XX XX).";
}
