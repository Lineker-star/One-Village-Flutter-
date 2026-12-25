// Mon espace → rejected provider: "I fixed my file, check it again". The team is told by the server
// (server/reviewRequests.ts); the status itself only changes when the team decides.
import React, { useState } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import { requestProviderReview } from "../lib/supabase.ts";
import { KYC_LABELS } from "./IdentityCapture.tsx";

export default function RequestReviewButton({ lang, onReopened }: { lang: "fr" | "en"; onReopened?: () => void }) {
  const fr = lang === "fr";
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await requestProviderReview();
      if (r.sent && r.reopened) {
        setMsg({ ok: true, text: fr
          ? "Votre dossier est de nouveau en attente de vérification. Vous recevrez la décision de l'équipe ici."
          : "Your file is back in the review queue. You will get the team's decision here." });
        // Leave the message on screen a moment before the card turns into "pending".
        if (onReopened) setTimeout(onReopened, 3000);
      } else if (r.sent) {
        setMsg({ ok: true, text: r.already
          ? (fr ? "Votre demande a déjà été envoyée aujourd'hui. L'équipe va revoir votre dossier." : "Your request was already sent today. The team will review your file.")
          : (fr ? "Demande envoyée. L'équipe va revoir votre dossier et vous recevrez sa réponse ici." : "Request sent. The team will review your file and you will get the answer here.") });
      } else if (r.reason === "incomplete") {
        const items = (r.missing || []).map((m) => (fr ? KYC_LABELS[m]?.fr : KYC_LABELS[m]?.en) || m).join(", ");
        setMsg({ ok: false, text: fr ? `Complétez d'abord votre vérification d'identité : ${items}.` : `First complete your identity verification: ${items}.` });
      } else if (r.reason === "approved") {
        setMsg({ ok: true, text: fr ? "Votre fiche est déjà approuvée. Rechargez la page." : "Your profile is already approved. Reload the page." });
      } else {
        setMsg({ ok: false, text: fr ? "Impossible d'envoyer la demande pour ce compte." : "This account cannot send a request." });
      }
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message || (fr ? "Envoi impossible. Réessayez." : "Could not send. Try again.") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pt-2 space-y-1.5">
      <p className="text-xs text-red-900/80">
        {fr ? "Après avoir corrigé votre fiche ou vos documents, demandez une nouvelle vérification." : "Once you have fixed your profile or documents, ask for a new review."}
      </p>
      <button
        onClick={send}
        disabled={busy || !!msg?.ok}
        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-800 hover:bg-red-900 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
        {fr ? "J'ai corrigé : demander une nouvelle vérification" : "I fixed it: ask for a new review"}
      </button>
      {msg && <p role="status" className={`text-xs font-bold ${msg.ok ? "text-emerald-800" : "text-red-800"}`}>{msg.text}</p>}
    </div>
  );
}
