import React, { useState } from "react";
import { MessageSquare, PenLine, RefreshCw, Star, X } from "lucide-react";
import { getMyReview, getRatingEligibility, MyReview, RatingEligibility, saveReview } from "../lib/providerFeatures.ts";

// "Donner mon avis" on a provider profile. A member can review after a real exchange (a
// conversation in which the provider answered, or a completed booking); one review per provider,
// which they can edit later. The database enforces the same rules (20261222120000).
interface Props {
  providerId: string;
  providerName: string;
  lang: "fr" | "en";
  currentUserId?: string | null;
  onSaved: () => void;
  onOpenChat?: () => void;
  onSignIn?: () => void;
}

export default function ReviewComposer({ providerId, providerName, lang, currentUserId, onSaved, onOpenChat, onSignIn }: Props) {
  const fr = lang === "fr";
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<RatingEligibility | null>(null);
  const [existing, setExisting] = useState<MyReview | null>(null);
  const [stars, setStars] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  if (currentUserId === providerId) return null;

  const start = async () => {
    if (!currentUserId) {
      onSignIn?.();
      return;
    }
    setError("");
    setDone(false);
    setChecking(true);
    const s = await getRatingEligibility(providerId);
    setStatus(s);
    if (s === "existing") {
      const mine = await getMyReview(providerId, currentUserId);
      setExisting(mine);
      setStars(mine?.stars || 0);
      setComment(mine?.comment || "");
    } else {
      setExisting(null);
      setStars(0);
      setComment("");
    }
    setChecking(false);
    setOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId || stars < 1) {
      setError(fr ? "Choisissez une note de 1 à 5 étoiles." : "Choose 1 to 5 stars.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await saveReview({ providerId, clientId: currentUserId, stars, comment, existingId: existing?.id });
      setDone(true);
      onSaved();
      setTimeout(() => setOpen(false), 1200);
    } catch (err: any) {
      setError(err?.message || (fr ? "Enregistrement impossible." : "Could not save."));
    } finally {
      setSaving(false);
    }
  };

  const LABELS = fr ? ["", "Très décevant", "Décevant", "Correct", "Bien", "Excellent"] : ["", "Very poor", "Poor", "OK", "Good", "Excellent"];
  const canWrite = status === "eligible" || status === "existing";

  return (
    <>
      <button
        onClick={start}
        disabled={checking}
        className="inline-flex items-center gap-1.5 bg-amber-800 hover:bg-amber-900 disabled:opacity-60 text-white font-bold text-[11px] px-3.5 py-2 rounded-xl cursor-pointer"
      >
        {checking ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <PenLine className="w-3.5 h-3.5" />}
        {fr ? "Donner mon avis" : "Write a review"}
      </button>

      {open && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[9999] flex items-center justify-center p-4" role="dialog" aria-modal="true" onClick={() => setOpen(false)}>
          <div className="bg-white rounded-3xl border border-amber-100 shadow-2xl max-w-md w-full p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start gap-3">
              <div>
                <h3 className="font-black text-amber-950 text-sm">
                  {existing ? (fr ? "Modifier mon avis" : "Edit my review") : (fr ? "Votre avis sur" : "Your review of")} {!existing && providerName}
                </h3>
                {canWrite && (
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    {fr ? "Votre nom et votre avis seront visibles par les membres." : "Your name and review will be visible to members."}
                  </p>
                )}
              </div>
              <button onClick={() => setOpen(false)} className="text-amber-800 bg-amber-50 hover:bg-amber-100 p-1.5 rounded-lg cursor-pointer" aria-label={fr ? "Fermer" : "Close"}>
                <X className="w-4 h-4" />
              </button>
            </div>

            {!canWrite ? (
              <div className="space-y-3 text-xs text-amber-900">
                <p>
                  {status === "no_exchange"
                    ? (fr
                        ? `Pour garder des avis fiables, vous pourrez noter ${providerName} après un vrai échange : une conversation sur One Village où il vous a répondu, ou une prestation terminée.`
                        : `To keep reviews trustworthy, you can rate ${providerName} after a real exchange: a One Village conversation where they replied, or a completed booking.`)
                    : status === "not_approved"
                      ? (fr ? "Ce prestataire n'est pas encore vérifié." : "This provider isn't verified yet.")
                      : (fr ? "Vérification impossible pour le moment. Réessayez plus tard." : "Couldn't check right now. Please try again later.")}
                </p>
                {status === "no_exchange" && onOpenChat && (
                  <button onClick={() => { setOpen(false); onOpenChat(); }} className="inline-flex items-center gap-1.5 border border-amber-200 hover:bg-amber-50 text-amber-950 font-bold px-3 py-2 rounded-xl cursor-pointer">
                    <MessageSquare className="w-3.5 h-3.5" /> {fr ? "Écrire au prestataire" : "Message the provider"}
                  </button>
                )}
              </div>
            ) : done ? (
              <p className="text-sm font-bold text-emerald-800 text-center py-4">{fr ? "Merci, votre avis est publié." : "Thank you, your review is published."}</p>
            ) : (
              <form onSubmit={submit} className="space-y-4">
                <div className="flex flex-col items-center gap-1">
                  <div className="flex gap-1" onMouseLeave={() => setHover(0)} role="radiogroup" aria-label={fr ? "Note" : "Rating"}>
                    {[1, 2, 3, 4, 5].map((s) => (
                      <button
                        key={s}
                        type="button"
                        role="radio"
                        aria-checked={stars === s}
                        aria-label={`${s} ${fr ? "étoile(s)" : "star(s)"}`}
                        onClick={() => setStars(s)}
                        onMouseEnter={() => setHover(s)}
                        className="p-1 cursor-pointer"
                      >
                        <Star className={`w-8 h-8 ${(hover || stars) >= s ? "fill-amber-500 text-amber-500" : "text-amber-200"}`} />
                      </button>
                    ))}
                  </div>
                  <span className="text-xs font-bold text-amber-900 h-4">{LABELS[hover || stars]}</span>
                </div>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value.slice(0, 1000))}
                  rows={4}
                  placeholder={fr ? "Racontez votre expérience : ponctualité, qualité du travail, prix…" : "Tell others about your experience: punctuality, quality, price…"}
                  className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-3 py-2.5 text-xs text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-600"
                />
                {error && <p className="text-xs font-bold text-red-800">{error}</p>}
                <button type="submit" disabled={saving} className="w-full bg-amber-800 hover:bg-amber-900 disabled:opacity-60 text-white font-black text-xs py-3 rounded-xl cursor-pointer">
                  {saving ? (fr ? "Envoi…" : "Saving…") : existing ? (fr ? "Enregistrer les modifications" : "Save changes") : (fr ? "Publier mon avis" : "Publish my review")}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
