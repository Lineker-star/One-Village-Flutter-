/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * "Get the app" buttons for Android and iPhone.
 *
 * - Android: downloads the real installable APK built by .github/workflows/android.yml and served at
 *   /download/android (vercel.json redirects to the latest GitHub release asset).
 * - iPhone: Apple does not allow installing apps outside the App Store, so — unless an App Store
 *   URL is configured via VITE_IOS_APP_STORE_URL — we guide the user through Safari's "Add to Home
 *   Screen", which installs One Village as a full-screen app with its own icon.
 */

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, Download, PlusSquare, Share, Smartphone, X } from "lucide-react";
import { detectMobileOS, isInstalledApp } from "../lib/platform.ts";
import { usePwaInstall } from "../hooks/usePwaInstall.ts";

export const ANDROID_APK_URL = "/download/android";
const IOS_APP_STORE_URL: string = (import.meta as any).env?.VITE_IOS_APP_STORE_URL || "";

function AndroidGlyph({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <path d="M17.6 9.48l1.84-3.18a.38.38 0 0 0-.66-.38l-1.87 3.23a11.4 11.4 0 0 0-9.82 0L5.22 5.92a.38.38 0 0 0-.66.38L6.4 9.48A10.8 10.8 0 0 0 1 18h22a10.8 10.8 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5z" />
    </svg>
  );
}

function AppleGlyph({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <path d="M16.37 12.6c-.02-2.33 1.9-3.45 1.99-3.5-1.08-1.59-2.77-1.8-3.37-1.83-1.43-.15-2.8.84-3.53.84-.73 0-1.85-.82-3.04-.8-1.56.02-3 .91-3.8 2.31-1.62 2.81-.41 6.97 1.17 9.25.77 1.12 1.69 2.37 2.9 2.33 1.16-.05 1.6-.75 3.01-.75 1.4 0 1.8.75 3.03.73 1.25-.02 2.04-1.14 2.8-2.26.88-1.3 1.25-2.55 1.27-2.62-.03-.01-2.43-.93-2.43-3.7zM14.06 5.75c.64-.78 1.07-1.85.95-2.93-.92.04-2.04.61-2.7 1.39-.59.69-1.11 1.79-.97 2.85 1.03.08 2.08-.52 2.72-1.31z" />
    </svg>
  );
}

interface IOSInstallSheetProps {
  open: boolean;
  onClose: () => void;
  lang: "fr" | "en";
}

export function IOSInstallSheet({ open, onClose, lang }: IOSInstallSheetProps) {
  const fr = lang === "fr";
  const isIOS = detectMobileOS() === "ios";
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const steps = [
    {
      icon: Share,
      title: fr ? "Touchez « Partager »" : "Tap “Share”",
      body: fr
        ? "Dans Safari, l'icône carrée avec une flèche vers le haut, en bas de l'écran."
        : "In Safari, the square icon with an upward arrow at the bottom of the screen.",
    },
    {
      icon: PlusSquare,
      title: fr ? "« Sur l'écran d'accueil »" : "“Add to Home Screen”",
      body: fr ? "Faites défiler la liste si besoin, puis touchez cette option." : "Scroll the list if needed, then tap it.",
    },
    {
      icon: Check,
      title: fr ? "Touchez « Ajouter »" : "Tap “Add”",
      body: fr
        ? "One Village apparaît sur votre écran d'accueil et s'ouvre en plein écran, comme une application."
        : "One Village appears on your home screen and opens full-screen, like any app.",
    },
  ];

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0 bg-amber-950/55 backdrop-blur-sm" onClick={onClose} />
          <motion.div
            role="dialog"
            aria-modal="true"
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 34 }}
            className="relative w-full sm:max-w-md bg-[#F7F4EC] rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden"
            style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
          >
            <div className="tricolor-rule" />
            <div className="p-6 sm:p-7">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="w-11 h-11 rounded-2xl bg-amber-950 text-white flex items-center justify-center">
                    <AppleGlyph className="w-6 h-6" />
                  </span>
                  <div>
                    <h3 className="font-display text-2xl text-amber-950 leading-tight">
                      {fr ? "Installer sur iPhone" : "Install on iPhone"}
                    </h3>
                    <p className="text-xs text-amber-800/70">{fr ? "Moins de 10 secondes" : "Takes under 10 seconds"}</p>
                  </div>
                </div>
                <button onClick={onClose} aria-label={fr ? "Fermer" : "Close"} className="p-2 -mr-2 rounded-full hover:bg-amber-100 text-amber-800 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {!isIOS && (
                <p className="mt-5 text-sm text-amber-900 bg-yellow-50 border border-yellow-200 rounded-2xl p-3.5">
                  {fr
                    ? "Ouvrez www.onevillage.site dans Safari sur votre iPhone, puis suivez ces étapes."
                    : "Open www.onevillage.site in Safari on your iPhone, then follow these steps."}
                </p>
              )}

              <ol className="mt-6 space-y-5">
                {steps.map((s, i) => (
                  <li key={i} className="flex gap-4">
                    <span className="relative shrink-0 w-10 h-10 rounded-full bg-white border border-amber-200 flex items-center justify-center text-amber-900">
                      <s.icon className="w-[18px] h-[18px]" />
                      <span className="absolute -top-1.5 -left-1.5 w-5 h-5 rounded-full bg-yellow-500 text-[11px] font-bold text-amber-950 flex items-center justify-center">
                        {i + 1}
                      </span>
                    </span>
                    <div>
                      <p className="font-semibold text-amber-950">{s.title}</p>
                      <p className="text-sm text-amber-800/75 leading-relaxed">{s.body}</p>
                    </div>
                  </li>
                ))}
              </ol>

              <button
                onClick={onClose}
                className="mt-7 w-full bg-amber-950 hover:bg-amber-900 text-white font-semibold py-3.5 rounded-2xl cursor-pointer transition-colors"
              >
                {fr ? "Compris" : "Got it"}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

interface AppDownloadButtonsProps {
  lang: "fr" | "en";
  /** "dark" for use on dark/photographic backgrounds, "light" on paper. */
  tone?: "dark" | "light";
  layout?: "row" | "stack";
  className?: string;
}

/** The pair of store-style badges. Hidden automatically inside the installed app. */
export default function AppDownloadButtons({ lang, tone = "light", layout = "row", className = "" }: AppDownloadButtonsProps) {
  const fr = lang === "fr";
  const [iosOpen, setIosOpen] = useState(false);
  const [installed] = useState(() => isInstalledApp());
  const [startedAndroid, setStartedAndroid] = useState(false);
  const { canInstall, promptInstall } = usePwaInstall();

  if (installed) return null;

  const badge =
    tone === "dark"
      ? "bg-white text-amber-950 hover:bg-amber-50 border border-white"
      : "bg-amber-950 text-white hover:bg-amber-900 border border-amber-950";

  const onIOS = () => {
    if (IOS_APP_STORE_URL) window.open(IOS_APP_STORE_URL, "_blank", "noopener");
    else setIosOpen(true);
  };

  return (
    <div className={className}>
      <div className={`flex ${layout === "stack" ? "flex-col" : "flex-col sm:flex-row"} gap-3`}>
        <a
          href={ANDROID_APK_URL}
          onClick={() => setStartedAndroid(true)}
          download
          className={`group flex items-center gap-3 pl-4 pr-6 py-3 rounded-2xl transition-all active:scale-[0.98] ${badge}`}
        >
          <AndroidGlyph className="w-7 h-7 text-[#3DDC84] shrink-0" />
          <span className="text-left leading-tight">
            <span className="block text-[10px] uppercase tracking-[0.12em] opacity-70">
              {fr ? "Télécharger pour" : "Download for"}
            </span>
            <span className="block text-base font-bold">Android</span>
          </span>
          <Download className="w-4 h-4 ml-auto opacity-60 group-hover:opacity-100 group-hover:translate-y-0.5 transition" />
        </a>
        <button
          type="button"
          onClick={onIOS}
          className={`group flex items-center gap-3 pl-4 pr-6 py-3 rounded-2xl transition-all active:scale-[0.98] cursor-pointer ${badge}`}
        >
          <AppleGlyph className="w-7 h-7 shrink-0" />
          <span className="text-left leading-tight">
            <span className="block text-[10px] uppercase tracking-[0.12em] opacity-70">
              {IOS_APP_STORE_URL ? (fr ? "Disponible sur" : "Get it on") : fr ? "Installer sur" : "Install on"}
            </span>
            <span className="block text-base font-bold">{IOS_APP_STORE_URL ? "App Store" : "iPhone"}</span>
          </span>
          <Smartphone className="w-4 h-4 ml-auto opacity-60 group-hover:opacity-100 transition" />
        </button>
      </div>

      {startedAndroid && (
        <p className={`mt-3 text-xs leading-relaxed max-w-md ${tone === "dark" ? "text-white/75" : "text-amber-800/75"}`}>
          {fr
            ? "Le téléchargement de OneVillage.apk commence. Ouvrez-le, puis autorisez « Installer des applis inconnues » si Android le demande."
            : "OneVillage.apk is downloading. Open it, then allow “Install unknown apps” if Android asks."}
          {canInstall && (
            <>
              {" "}
              <button onClick={() => promptInstall()} className="underline underline-offset-2 font-semibold cursor-pointer">
                {fr ? "Ou installez la version web légère." : "Or install the lightweight web app."}
              </button>
            </>
          )}
        </p>
      )}

      <IOSInstallSheet open={iosOpen} onClose={() => setIosOpen(false)} lang={lang} />
    </div>
  );
}
