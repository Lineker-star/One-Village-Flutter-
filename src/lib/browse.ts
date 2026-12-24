// Search and sort rules for the provider list. Pure, so they are tested without the app.

/** Lower case, accents removed, punctuation turned into spaces: "Électricien-Bâtiment" → "electricien batiment". */
export function normalizeText(s: string): string {
  return (s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Every word of the query must appear somewhere in the text (any order, accents and case ignored),
 * so "plombier bertoua" or "electricien" find "Électricien à Bertoua". A plural word also matches
 * its singular ("coiffeuses" finds "coiffeuse").
 */
export function matchesQuery(text: string, query: string): boolean {
  const words = normalizeText(query).split(" ").filter(Boolean);
  if (!words.length) return true;
  const hay = normalizeText(text);
  return words.every((w) => hay.includes(w) || (w.length > 3 && /[sx]$/.test(w) && hay.includes(w.slice(0, -1))));
}

type Rated = { rating?: number | null; reviewCount?: number | null };
type Priced = { rateFCFA?: number | null };

/** A provider has a real rating only once someone has reviewed them. */
export const hasReviews = (p: Rated) => Number(p.reviewCount || 0) > 0;

/** Rating used for ranking: providers with no reviews count as average, not as 5 stars. */
export const rankRating = (p: Rated) => (hasReviews(p) ? Number(p.rating || 0) : 4);

/** "Best rated": reviewed providers first, then by stars, then by number of reviews. */
export function compareByRating(a: Rated, b: Rated): number {
  return Number(hasReviews(b)) - Number(hasReviews(a))
    || (hasReviews(a) ? Number(b.rating || 0) - Number(a.rating || 0) : 0)
    || Number(b.reviewCount || 0) - Number(a.reviewCount || 0);
}

/** Price sorts: providers who show a price first; those without a price stay at the end. */
export function compareByPrice(dir: "asc" | "desc") {
  return (a: Priced, b: Priced): number => {
    const pa = Number(a.rateFCFA || 0), pb = Number(b.rateFCFA || 0);
    if (!pa !== !pb) return pa ? -1 : 1;
    return dir === "asc" ? pa - pb : pb - pa;
  };
}

/**
 * Categories that look like what someone searched for, for the "no results" screen. A category
 * matches when one of its name words starts with the first letters of a search word, so small
 * typos and word endings still find it ("plombie" → Plomberie, "menuisiers" → Menuiserie).
 */
export function suggestCategories<T extends { nameFr: string; nameEn: string }>(query: string, categories: T[], max = 4): T[] {
  const words = normalizeText(query).split(" ").filter((w) => w.length >= 4);
  if (!words.length) return [];
  const stems = words.map((w) => w.slice(0, Math.max(4, Math.min(6, w.length - 2))));
  return categories
    .filter((c) => {
      const names = normalizeText(`${c.nameFr} ${c.nameEn}`).split(" ");
      return stems.some((s) => names.some((n) => n.startsWith(s)));
    })
    .slice(0, max);
}
