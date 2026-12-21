/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { Lock } from "lucide-react";
import brandLogo from "../assets/images/one_village_logo_1784027088635.jpg";

// Pages a visitor may be sent back to after signing in. Anything else is ignored, so a stored
// value can never redirect somewhere unexpected.
const RETURN_KEY = "ov_return_to";
const RETURNABLE = /^\/(pro|company)\/[A-Za-z0-9-]{1,64}\/?$/;

export function rememberReturnPath(path: string) {
  if (!RETURNABLE.test(path)) return;
  try { sessionStorage.setItem(RETURN_KEY, path); } catch { /* ignore */ }
}

// Read once after sign-in: returns the page to go back to, or null.
export function takeReturnPath(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return path && RETURNABLE.test(path) ? path : null;
  } catch {
    return null;
  }
}

interface SignInRequiredProps {
  lang: "fr" | "en";
  // "page" fills the screen (standalone /pro and /company links); "inline" sits inside the app.
  variant?: "page" | "inline";
  onSignIn?: () => void;
}

// Shown instead of full CVs, professional profiles and company pages to visitors who are not
// signed in: those pages are for members only.
export default function SignInRequired({ lang, variant = "page", onSignIn }: SignInRequiredProps) {
  const fr = lang === "fr";
  const signIn = () => {
    if (onSignIn) return onSignIn();
    rememberReturnPath(window.location.pathname);
    // Leave guest browsing so the home page opens on the sign-in screen.
    try { sessionStorage.removeItem("ov_guest_session"); } catch { /* ignore */ }
    window.location.href = "/";
  };

  const card = (
    <div className="max-w-md mx-auto bg-white border border-amber-100 rounded-3xl p-8 shadow-sm text-center space-y-4">
      <span className="mx-auto w-12 h-12 rounded-full bg-amber-100 flex items-center justify-center">
        <Lock className="w-5 h-5 text-amber-900" aria-hidden="true" />
      </span>
      <h1 className="text-lg font-black text-amber-950">
        {fr ? "Réservé aux membres" : "Members only"}
      </h1>
      <p className="text-sm text-amber-900/70">
        {fr
          ? "Connectez-vous ou créez un compte gratuit pour voir les profils professionnels, les CV et les pages entreprise."
          : "Sign in or create a free account to see professional profiles, CVs and company pages."}
      </p>
      <button
        type="button"
        onClick={signIn}
        className="w-full rounded-full bg-amber-950 text-white font-bold py-3 text-sm hover:bg-amber-900 transition"
      >
        {fr ? "Se connecter" : "Sign in"}
      </button>
    </div>
  );

  if (variant === "inline") return <div className="py-10 px-4">{card}</div>;

  return (
    <div className="min-h-screen bg-[#F5F1E6] flex flex-col">
      <header className="bg-white border-b border-amber-100/80 shadow-sm">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-4">
          <a href="/" className="inline-flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-full bg-amber-100 flex items-center justify-center overflow-hidden shadow-sm border border-amber-200">
              <img src={brandLogo} alt="One Village" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
            </span>
            <span className="font-black text-amber-950 text-sm uppercase tracking-wide">One Village</span>
          </a>
        </div>
      </header>
      <main className="flex-1 flex items-center px-4 py-12">{card}</main>
    </div>
  );
}
