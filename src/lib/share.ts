/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Share links for provider profiles. /p/<id> is answered by the server with a link preview
// (server/sharePreview.ts) and then opens the profile in the app.
const SITE = "https://www.onevillage.site";

export function providerShareUrl(providerId: string): string {
  return `${SITE}/p/${encodeURIComponent(providerId)}`;
}

export function providerShareText(name: string, lang: "fr" | "en"): string {
  return lang === "fr"
    ? `Découvrez ${name} sur One Village :`
    : `Check out ${name} on One Village:`;
}

export function whatsappShareLink(text: string, url: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;
}

/** The phone's own share sheet when there is one. Returns false when it isn't available. */
export async function nativeShare(title: string, text: string, url: string): Promise<boolean> {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
  try {
    await navigator.share({ title, text, url });
  } catch {
    /* closed by the user: nothing to do */
  }
  return true;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
