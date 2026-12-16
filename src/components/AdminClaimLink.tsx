import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Loader2, MessageCircle, X } from "lucide-react";
import { adminAuth } from "../lib/supabase.ts";
import { ui } from "./adminUi.tsx";

/**
 * Issues a one-time "activate your account" link for a provider created offline and helps the
 * admin hand it over (copy, WhatsApp). The link is shown once: the server keeps only its hash.
 */
export default function AdminClaimLink({ account, onClose, onChanged }: { account: any; onClose: () => void; onChanged: () => void }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const hadLink = !!account.claimLinkExpiresAt && new Date(account.claimLinkExpiresAt).getTime() > Date.now();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const generate = async () => {
    if (hadLink && !link && !(await ui.confirm("Créer un nouveau lien ?", { body: "Le lien envoyé précédemment ne fonctionnera plus.", confirmLabel: "Nouveau lien" }))) return;
    setBusy(true);
    try {
      const r = await adminAuth.api(`/accounts/${account.id}/claim-link`, { method: "POST", body: "{}" });
      setLink({ url: `${window.location.origin}/claim#${r.userId}.${r.token}`, expiresAt: r.expiresAt });
      setCopied(false);
      onChanged();
    } catch (err) {
      ui.error(err);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (!(await ui.confirm("Désactiver le lien en cours ?", { danger: true, confirmLabel: "Désactiver" }))) return;
    try {
      await adminAuth.api(`/accounts/${account.id}/claim-link`, { method: "DELETE" });
      ui.toast("Lien désactivé.", "info");
      onChanged();
      onClose();
    } catch (err) {
      ui.error(err);
    }
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      ui.toast("Copie impossible : sélectionnez le lien et copiez-le.", "error");
    }
  };

  const until = link ? new Date(link.expiresAt).toLocaleDateString("fr-FR", { day: "numeric", month: "long" }) : "";
  const phone = String(account.phone || "").replace(/\D/g, "");
  const message = link
    ? `Bonjour ${account.fullName || ""}, votre fiche One Village est prête. Ouvrez ce lien pour confirmer votre e-mail et choisir votre mot de passe (valable jusqu'au ${until}, une seule fois) : ${link.url}`
    : "";

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="claim-title" className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl p-5 sm:p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#E8A317] text-[#11211A] flex items-center justify-center shrink-0"><KeyRound className="w-5 h-5" /></div>
          <div className="flex-1 min-w-0">
            <h2 id="claim-title" className="font-serif font-bold text-lg text-amber-950 leading-tight">Lien d'activation</h2>
            <p className="text-xs text-amber-800/70 truncate">{account.provider?.businessName || account.fullName}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-900" aria-label="Fermer"><X className="w-5 h-5" /></button>
        </div>

        {!link ? (
          <>
            <p className="text-sm text-amber-900">
              Le prestataire ouvre ce lien, confirme son e-mail avec un code reçu par courrier, choisit son mot de passe, puis gère sa fiche lui-même. Le lien est valable 7 jours et ne sert qu'une fois.
            </p>
            {hadLink && account.claimPendingEmail && (
              <p className="text-xs bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-emerald-900">
                Le prestataire a ouvert le lien : un code de confirmation a été envoyé à <strong>{account.claimPendingEmail}</strong>
                {account.claimCodeSentAt ? ` le ${new Date(account.claimCodeSentAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}` : ""}. Il lui reste à saisir ce code.
              </p>
            )}
            {hadLink && (
              <p className="text-xs bg-amber-50 border border-amber-200 rounded-xl p-3 text-amber-900">
                Un lien est déjà actif jusqu'au {new Date(account.claimLinkExpiresAt).toLocaleDateString("fr-FR")}. Il n'est pas réaffichable : créez-en un nouveau si besoin.
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-2">
              <button onClick={generate} disabled={busy} className="flex-1 flex items-center justify-center gap-2 bg-[#11211A] text-white font-bold text-sm py-2.5 rounded-xl disabled:opacity-60 cursor-pointer">
                {busy && <Loader2 className="w-4 h-4 animate-spin" />} {hadLink ? "Créer un nouveau lien" : "Créer le lien"}
              </button>
              {hadLink && (
                <button onClick={revoke} className="px-4 py-2.5 rounded-xl border border-red-200 text-red-800 text-sm font-bold hover:bg-red-50 cursor-pointer">Désactiver</button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="rounded-xl bg-[#F7F4EC] border border-amber-200 p-3">
              <p className="text-[11px] font-mono break-all text-amber-950 select-all">{link.url}</p>
            </div>
            <p className="text-[11px] text-amber-800/70">Valable jusqu'au {until}, une seule fois. Il ne sera plus affiché après fermeture : envoyez-le maintenant, uniquement au prestataire.</p>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={copy} className="flex items-center justify-center gap-2 border border-amber-200 text-amber-950 font-bold text-sm py-2.5 rounded-xl hover:bg-amber-50 cursor-pointer">
                {copied ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />} {copied ? "Copié" : "Copier"}
              </button>
              <a
                href={`https://wa.me/${phone}?text=${encodeURIComponent(message)}`}
                target="_blank"
                rel="noreferrer"
                aria-disabled={!phone}
                className={`flex items-center justify-center gap-2 bg-emerald-600 text-white font-bold text-sm py-2.5 rounded-xl ${phone ? "hover:bg-emerald-700" : "opacity-40 pointer-events-none"}`}
              >
                <MessageCircle className="w-4 h-4" /> WhatsApp
              </a>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
