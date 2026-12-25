// Admin console → Vérifications: what a provider is told when the team approves or rejects their
// application, and how a refused approval (identity verification incomplete) is explained.
type Lang = "fr" | "en";

const ITEM_FR: Record<string, string> = {
  id_number: "numéro de pièce",
  id_front: "photo du recto",
  id_back: "photo du verso",
  selfie: "selfie",
  gps: "position GPS",
};

/** The message sent to the provider's account inbox and as a push notification. */
export function decisionText(name: string, approve: boolean, reason: string, lang: Lang): { title: string; body: string } {
  const first = (name || "").trim().split(/\s+/)[0] || "";
  if (lang === "en") {
    const hello = first ? `Hello ${first}, ` : "Hello, ";
    return approve
      ? { title: "Your provider profile is live", body: `${hello}your identity has been verified and your profile is now visible to everyone on One Village. Keep it complete with photos of your work and your prices.` }
      : { title: "Your provider application needs changes", body: `${hello}your application could not be approved yet. Reason: ${reason}. Open One Village → My space to fix it; the team will then check it again.` };
  }
  const hello = first ? `Bonjour ${first}, ` : "Bonjour, ";
  return approve
    ? { title: "Votre fiche prestataire est en ligne", body: `${hello}votre identité a été vérifiée et votre fiche est maintenant visible de tous sur One Village. Complétez-la avec des photos de vos réalisations et vos tarifs.` }
    : { title: "Votre dossier prestataire doit être corrigé", body: `${hello}votre dossier n'a pas encore pu être approuvé. Raison : ${reason}. Ouvrez One Village → Mon espace pour le corriger ; l'équipe le vérifiera ensuite à nouveau.` };
}

/**
 * The database refuses an approval while identity items are missing
 * ("Verification incomplete (missing: selfie, gps). …", SQLSTATE 23514). Returns the missing items,
 * or null when the error is something else.
 */
export function parseMissing(err: { code?: string; message?: string } | null | undefined): string[] | null {
  if (!err || err.code !== "23514") return null;
  const m = /missing: ([a-z_, ]+)\)/.exec(err.message || "");
  return m ? m[1].split(",").map((s) => s.trim()).filter(Boolean) : null;
}

export function missingSentence(items: string[]): string {
  const names = items.map((i) => ITEM_FR[i] || i).join(", ");
  return `Dossier incomplet, approbation impossible. Il manque : ${names}. Le prestataire voit cette liste dans Mon espace ; vous pouvez le relancer depuis Vérifications.`;
}
