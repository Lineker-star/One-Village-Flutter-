/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Identity verification pieces shared by the provider sign-up wizard and the "complete your
// verification" card: a selfie taken with the front camera, and a GPS fix from the device.
// The database refuses a provider registration without ID front + back, selfie and GPS
// (migration 20261221080000), so these are required, not optional.

import React, { useEffect, useMemo, useState } from "react";
import { Camera, Crosshair, Loader2, MapPin, ShieldCheck, AlertTriangle, CheckCircle2, FileText } from "lucide-react";
import { requestProviderReview, supabaseService, type ProviderKyc } from "../lib/supabase.ts";

export type GpsFix = { lat: number; lng: number; accuracy: number };

const IMAGE_ACCEPT = "image/jpeg,image/jpg,image/png,image/webp,image/heic,image/heif,.heic,.heif";

// Asks the device for a fresh, high-accuracy position. Rejects with a user-facing message.
export function captureGps(lang: "fr" | "en"): Promise<GpsFix> {
  const fr = lang === "fr";
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error(fr ? "La localisation n'est pas disponible sur cet appareil." : "Location is not available on this device."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error(fr
            ? "Accès à la localisation refusé. Autorisez la localisation pour One Village dans les réglages du navigateur ou du téléphone, puis réessayez."
            : "Location access was denied. Allow location for One Village in your browser or phone settings, then try again."));
        } else if (err.code === err.TIMEOUT) {
          reject(new Error(fr ? "La localisation a pris trop de temps. Activez le GPS, placez-vous près d'une fenêtre et réessayez." : "Location took too long. Turn on GPS, move near a window and try again."));
        } else {
          reject(new Error(fr ? "Position introuvable. Activez le GPS et réessayez." : "Could not find your position. Turn on GPS and try again."));
        }
      },
      { enableHighAccuracy: true, timeout: 25000, maximumAge: 0 }
    );
  });
}

// Distance in km between two points (haversine), for the admin's "GPS vs listed address" check.
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export const KYC_LABELS: Record<string, { fr: string; en: string }> = {
  id_number: { fr: "Numéro de CNI", en: "ID number" },
  id_front: { fr: "CNI recto", en: "ID card front" },
  id_back: { fr: "CNI verso", en: "ID card back" },
  selfie: { fr: "Selfie", en: "Selfie" },
  gps: { fr: "Position GPS", en: "GPS location" },
};

// The preview is a small thumbnail redrawn on a canvas and re-encoded as JPEG, never the picked
// file itself: lighter on memory, and the page only ever displays pixels it produced. Formats the
// browser cannot decode (HEIC on some phones) simply show a check mark instead.
function usePreview(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!file) return;
    let made: string | null = null;
    let cancelled = false;
    (async () => {
      try {
        const bmp = await createImageBitmap(file);
        const scale = Math.min(1, 320 / Math.max(bmp.width, bmp.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bmp.width * scale));
        canvas.height = Math.max(1, Math.round(bmp.height * scale));
        canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        bmp.close?.();
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.75));
        if (!blob || cancelled) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      } catch {
        /* undecodable here: the check mark stands in */
      }
    })();
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [file]);
  return url;
}

// One photo slot (ID front, ID back or selfie). The selfie slot opens the front camera on phones.
export function PhotoSlot({ lang, label, file, onFile, selfie = false, done = false }: {
  lang: "fr" | "en";
  label: string;
  file: File | null;
  onFile: (f: File) => void;
  selfie?: boolean;
  done?: boolean;
}) {
  const preview = usePreview(file);
  const fr = lang === "fr";
  return (
    <div className="border border-amber-100 p-4 rounded-xl bg-[#F7F4EC] text-center space-y-3">
      <span className="text-[10px] font-black text-amber-900 uppercase tracking-wider block">{label}</span>
      <div className="h-28 bg-amber-50 border border-amber-200/50 rounded-xl flex items-center justify-center overflow-hidden">
        {preview ? (
          <img src={preview} alt="" className={`w-full h-full ${selfie ? "object-cover" : "object-contain"}`} />
        ) : file || done ? (
          <CheckCircle2 className="w-8 h-8 text-emerald-700" aria-label={file ? (fr ? "Photo choisie" : "Photo selected") : fr ? "Déjà fourni" : "Already provided"} />
        ) : selfie ? (
          <Camera className="w-8 h-8 text-amber-800/40" />
        ) : (
          <FileText className="w-8 h-8 text-amber-800/40" />
        )}
      </div>
      <label className="px-3.5 py-1.5 border border-amber-300 hover:bg-amber-100 text-[10px] font-bold rounded-lg cursor-pointer transition-all inline-flex items-center gap-1.5">
        {selfie && <Camera className="w-3 h-3" />}
        {selfie
          ? fr ? (file || done ? "Reprendre le selfie" : "Prendre un selfie") : file || done ? "Retake selfie" : "Take a selfie"
          : fr ? (file || done ? "Changer la photo" : "Ajouter la photo") : file || done ? "Change photo" : "Add photo"}
        <input
          type="file"
          accept={IMAGE_ACCEPT}
          // Front camera on phones; a file picker elsewhere.
          {...(selfie ? { capture: "user" as const } : {})}
          className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }}
        />
      </label>
    </div>
  );
}

// "Capture my current location" with the accuracy shown, and clear errors when it fails.
export function GpsCaptureField({ lang, value, onChange }: { lang: "fr" | "en"; value: GpsFix | null; onChange: (fix: GpsFix) => void }) {
  const fr = lang === "fr";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const capture = async () => {
    setBusy(true);
    setError("");
    try {
      onChange(await captureGps(lang));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const weak = value && value.accuracy > 500;
  return (
    <div className="border border-amber-100 p-4 rounded-xl bg-[#F7F4EC] space-y-3">
      <div className="flex items-start gap-3">
        <MapPin className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <span className="text-[10px] font-black text-amber-900 uppercase tracking-wider block">
            {fr ? "Position GPS de vérification" : "Verification GPS location"}
          </span>
          <p className="text-[11px] text-amber-900/70 leading-relaxed">
            {fr
              ? "Capturez votre position depuis l'endroit où vous travaillez. Elle reste privée : seuls les administrateurs la voient, pour vérifier votre adresse."
              : "Capture your position from where you work. It stays private: only administrators see it, to check your address."}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={capture}
        disabled={busy}
        className="w-full rounded-xl bg-amber-950 text-white text-xs font-bold py-3 flex items-center justify-center gap-2 disabled:opacity-60"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Crosshair className="w-4 h-4" />}
        {value ? (fr ? "Recapturer ma position" : "Capture again") : fr ? "Capturer ma position actuelle" : "Capture my current location"}
      </button>
      {value && (
        <p className={`text-[11px] font-mono ${weak ? "text-amber-800" : "text-emerald-800"}`}>
          {value.lat.toFixed(5)}, {value.lng.toFixed(5)} · ±{value.accuracy} m
          {weak && (fr ? " — précision faible : activez le GPS et réessayez si possible." : " — low accuracy: turn on GPS and retry if you can.")}
        </p>
      )}
      {error && <p role="alert" className="text-[11px] text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
    </div>
  );
}

// Dashboard card for providers whose verification is incomplete (accounts created before the
// requirement, or with a missing item). Shows nothing once everything is provided.
export function ProviderVerificationCard({ lang, userId }: { lang: "fr" | "en"; userId: string }) {
  const fr = lang === "fr";
  const [kyc, setKyc] = useState<ProviderKyc | null | undefined>(undefined);
  const [idNumber, setIdNumber] = useState("");
  const [front, setFront] = useState<File | null>(null);
  const [back, setBack] = useState<File | null>(null);
  const [selfie, setSelfie] = useState<File | null>(null);
  const [gps, setGps] = useState<GpsFix | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = () => supabaseService.getProviderKyc([userId]).then((m) => setKyc(m.get(userId) || null)).catch(() => setKyc(null));
  useEffect(() => { load(); }, [userId]);

  if (!kyc || kyc.missing.length === 0) return null;
  const missing = new Set(kyc.missing);

  const submit = async () => {
    setError("");
    if (missing.has("id_number") && !idNumber.trim()) return setError(fr ? "Saisissez votre numéro de CNI." : "Enter your ID number.");
    if (missing.has("id_front") && !front) return setError(fr ? "Ajoutez la photo du recto de votre CNI." : "Add the front of your ID card.");
    if (missing.has("id_back") && !back) return setError(fr ? "Ajoutez la photo du verso de votre CNI." : "Add the back of your ID card.");
    if (missing.has("selfie") && !selfie) return setError(fr ? "Prenez un selfie." : "Take a selfie.");
    if (missing.has("gps") && !gps) return setError(fr ? "Capturez votre position GPS." : "Capture your GPS location.");
    setSaving(true);
    try {
      const up = (f: File | null, name: string) => (f ? supabaseService.uploadProviderMedia("id-verification", userId, f, name) : Promise.resolve(undefined));
      const [frontPath, backPath, selfiePath] = await Promise.all([up(front, "id-front.jpg"), up(back, "id-back.jpg"), up(selfie, "selfie.jpg")]);
      await supabaseService.completeProviderKyc(userId, {
        idCardNumber: missing.has("id_number") ? idNumber.trim() : undefined,
        idCardFrontPath: frontPath,
        idCardBackPath: backPath,
        selfiePath,
        gps: gps || undefined,
      });
      // The file may now be complete: the server checks it and, if so, tells the team.
      requestProviderReview().catch(() => {});
      await load();
    } catch (e: any) {
      setError(e?.message || (fr ? "Envoi impossible. Réessayez." : "Could not send. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white border-2 border-amber-300 rounded-3xl p-5 shadow-sm space-y-4">
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
          <ShieldCheck className="w-5 h-5 text-amber-900" />
        </span>
        <div className="space-y-1">
          <h3 className="font-black text-amber-950 text-sm">{fr ? "Complétez votre vérification d'identité" : "Complete your identity verification"}</h3>
          <p className="text-xs text-amber-900/75 leading-relaxed">
            {fr
              ? "Pour la sécurité de tous, chaque prestataire doit fournir sa CNI (recto et verso), un selfie et sa position GPS. Sans cela, votre profil ne peut pas être validé."
              : "For everyone's safety, every provider must provide their ID card (front and back), a selfie and their GPS location. Without them, your profile cannot be approved."}
          </p>
          <p className="text-[11px] font-bold text-amber-800 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" />
            {fr ? "Manquant : " : "Missing: "}
            {kyc.missing.map((m) => (fr ? KYC_LABELS[m]?.fr : KYC_LABELS[m]?.en) || m).join(", ")}
          </p>
        </div>
      </div>

      {missing.has("id_number") && (
        <input
          value={idNumber}
          onChange={(e) => setIdNumber(e.target.value)}
          placeholder={fr ? "Numéro de CNI" : "ID card number"}
          className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-950 font-mono"
        />
      )}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {missing.has("id_front") && <PhotoSlot lang={lang} label={fr ? "CNI recto" : "ID front"} file={front} onFile={setFront} />}
        {missing.has("id_back") && <PhotoSlot lang={lang} label={fr ? "CNI verso" : "ID back"} file={back} onFile={setBack} />}
        {missing.has("selfie") && <PhotoSlot lang={lang} label="Selfie" file={selfie} onFile={setSelfie} selfie />}
      </div>
      {missing.has("gps") && <GpsCaptureField lang={lang} value={gps} onChange={setGps} />}
      {error && <p role="alert" className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{error}</p>}
      <button
        type="button"
        onClick={submit}
        disabled={saving}
        className="w-full rounded-full bg-amber-950 text-white text-sm font-bold py-3 flex items-center justify-center gap-2 disabled:opacity-60"
      >
        {saving && <Loader2 className="w-4 h-4 animate-spin" />}
        {fr ? "Envoyer pour vérification" : "Send for verification"}
      </button>
    </div>
  );
}
