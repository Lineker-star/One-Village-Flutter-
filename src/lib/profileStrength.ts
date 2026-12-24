// "Complétez votre fiche" in the provider dashboard: what a provider can still add to be found and
// chosen more often. Pure, so it is tested without a database.
export type StrengthInput = {
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  description?: string | null;
  rateFCFA?: number | null;
  whatsappNumber?: string | null;
  phone?: string | null;
  languages?: string[] | null;
  photoCount: number;
};

export type StrengthItem = {
  key: "avatar" | "banner" | "description" | "price" | "contact" | "photos" | "languages";
  done: boolean;
  /** Where the provider fixes it: their profile settings, or "Ma vitrine" on the dashboard. */
  where: "settings" | "showcase";
  label: { fr: string; en: string };
  why: { fr: string; en: string };
};

export const GOOD_DESCRIPTION_CHARS = 80;
export const GOOD_PHOTO_COUNT = 3;

export function profileStrength(p: StrengthInput): { items: StrengthItem[]; done: number; total: number; percent: number } {
  const desc = (p.description || "").trim();
  const items: StrengthItem[] = [
    { key: "avatar", done: !!p.avatarUrl, where: "settings",
      label: { fr: "Photo de profil", en: "Profile photo" },
      why: { fr: "Un visage inspire confiance.", en: "A face builds trust." } },
    { key: "banner", done: !!p.bannerUrl, where: "settings",
      label: { fr: "Photo de bannière", en: "Banner photo" },
      why: { fr: "C'est l'image de votre carte et de vos liens partagés.", en: "It's the picture on your card and shared links." } },
    { key: "description", done: desc.length >= GOOD_DESCRIPTION_CHARS, where: "settings",
      label: { fr: "Description détaillée", en: "Detailed description" },
      why: desc.length
        ? { fr: `${desc.length}/${GOOD_DESCRIPTION_CHARS} caractères : dites ce que vous faites et où.`, en: `${desc.length}/${GOOD_DESCRIPTION_CHARS} characters: say what you do and where.` }
        : { fr: "Dites ce que vous faites et où.", en: "Say what you do and where." } },
    { key: "price", done: Number(p.rateFCFA || 0) > 0, where: "settings",
      label: { fr: "Tarif indiqué", en: "Price shown" },
      why: { fr: "Les clients contactent plus volontiers quand le prix est clair.", en: "Clients reach out more when the price is clear." } },
    { key: "contact", done: !!(p.whatsappNumber || p.phone), where: "settings",
      label: { fr: "Numéro WhatsApp", en: "WhatsApp number" },
      why: { fr: "Les membres connectés peuvent vous joindre en un geste.", en: "Signed-in members can reach you in one tap." } },
    { key: "photos", done: p.photoCount >= GOOD_PHOTO_COUNT, where: "showcase",
      label: { fr: `${GOOD_PHOTO_COUNT} photos de vos travaux`, en: `${GOOD_PHOTO_COUNT} photos of your work` },
      why: { fr: `${Math.min(p.photoCount, GOOD_PHOTO_COUNT)}/${GOOD_PHOTO_COUNT} — montrez des réalisations réelles.`, en: `${Math.min(p.photoCount, GOOD_PHOTO_COUNT)}/${GOOD_PHOTO_COUNT} — show real work.` } },
    { key: "languages", done: (p.languages || []).length > 0, where: "settings",
      label: { fr: "Langues parlées", en: "Languages spoken" },
      why: { fr: "Aidez les clients à savoir comment vous parler.", en: "Help clients know how to talk to you." } },
  ];
  const done = items.filter((i) => i.done).length;
  return { items, done, total: items.length, percent: Math.round((done / items.length) * 100) };
}
