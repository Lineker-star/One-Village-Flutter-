import { useEffect, useState } from "react";
import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2 } from "lucide-react";
import brandLogo from "../assets/images/one_village_logo_1784027088635.jpg";
import { supabaseService } from "../lib/supabase.ts";

/**
 * /claim#<userId>.<token> — an offline provider (account created by an admin) chooses their own
 * email and password. The token sits in the URL fragment so it is never sent to a server log; it
 * is read once and wiped from the address bar straight away.
 */

const inputClass =
  "w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-3.5 py-3 text-base text-amber-950 outline-none focus:ring-2 focus:ring-[#E8A317]/60";

function readLink(): { userId: string; token: string } | null {
  const raw = window.location.hash.replace(/^#/, "");
  const dot = raw.indexOf(".");
  if (dot < 1) return null;
  return { userId: raw.slice(0, dot), token: raw.slice(dot + 1) };
}

async function post(path: string, body: any) {
  const res = await fetch(`/api/claim${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

export default function ClaimAccount() {
  const [link] = useState(readLink);
  const [account, setAccount] = useState<{ fullName: string; businessName: string; city: string } | null>(null);
  const [error, setError] = useState(link ? "" : "Ce lien n'est pas valide. Demandez un nouveau lien à l'équipe One Village.");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<null | { signedIn: boolean }>(null);

  useEffect(() => {
    document.title = "Activer mon compte — One Village";
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex";
    document.head.appendChild(meta);
    // Keep the token out of the address bar and history once read.
    if (window.location.hash) history.replaceState(null, "", window.location.pathname);
    if (link) {
      post("/preview", link)
        .then((a) => {
          setAccount(a);
          setEmail(a.email || "");
        })
        .catch((e) => setError(e.message));
    }
    return () => meta.remove();
  }, [link]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError("Les deux mots de passe ne correspondent pas.");
    setError("");
    setBusy(true);
    try {
      const { email: saved } = await post("/", { ...link, email: email.trim(), password });
      const login = await supabaseService.signIn(saved, password).catch(() => ({ success: false }));
      setDone({ signedIn: !!login.success });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setPassword("");
      setConfirm("");
      setBusy(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#11211A] font-sans antialiased flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white text-[#11211A] rounded-[26px] p-6 sm:p-7 space-y-5 shadow-2xl">
        <div className="flex items-center gap-3">
          <img src={brandLogo} alt="One Village" className="w-11 h-11 rounded-2xl object-cover" />
          <div>
            <h1 className="font-display text-xl text-amber-950 leading-tight">{done ? "Compte activé" : "Activer mon compte"}</h1>
            <p className="text-xs text-amber-800/70 mt-0.5">One Village</p>
          </div>
        </div>

        {done ? (
          <div className="space-y-4 text-center">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <p className="text-sm text-amber-950">
              Votre compte est à vous. Vous pouvez désormais vous connecter avec <strong>votre e-mail</strong> et votre mot de passe pour gérer votre fiche.
            </p>
            <a href="/" className="block w-full bg-[#11211A] text-white font-bold text-sm py-3 rounded-xl">
              {done.signedIn ? "Ouvrir One Village" : "Se connecter"}
            </a>
          </div>
        ) : (
          <>
            {account && (
              <div className="rounded-2xl bg-[#F7F4EC] border border-amber-100 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700">Votre fiche</p>
                <p className="font-serif font-bold text-lg text-amber-950 leading-tight mt-1">{account.businessName || account.fullName}</p>
                <p className="text-xs text-amber-800/80">{[account.fullName !== account.businessName ? account.fullName : "", account.city].filter(Boolean).join(" · ")}</p>
              </div>
            )}

            {error && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">{error}</p>}

            {link && !account && !error && <Loader2 className="w-6 h-6 animate-spin mx-auto text-amber-800" />}

            {account && (
              <form className="space-y-4" onSubmit={submit}>
                <p className="text-sm text-amber-900">
                  L'équipe One Village a créé cette fiche pour vous. Choisissez votre e-mail et un mot de passe pour en prendre le contrôle.
                </p>
                <div>
                  <label htmlFor="claim-email" className="block text-xs font-semibold text-amber-900 mb-1.5">Votre adresse e-mail</label>
                  <input id="claim-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label htmlFor="claim-password" className="block text-xs font-semibold text-amber-900 mb-1.5">Mot de passe (8 caractères minimum)</label>
                  <div className="relative">
                    <input id="claim-password" type={show ? "text" : "password"} required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${inputClass} pr-11`} />
                    <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Masquer" : "Afficher"} className="absolute right-3 top-1/2 -translate-y-1/2 text-amber-800/60 cursor-pointer">
                      {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="claim-confirm" className="block text-xs font-semibold text-amber-900 mb-1.5">Confirmer le mot de passe</label>
                  <input id="claim-confirm" type={show ? "text" : "password"} required minLength={8} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputClass} />
                </div>
                <button disabled={busy} className="w-full flex items-center justify-center gap-2 bg-[#E8A317] hover:bg-[#F2B840] text-[#11211A] font-bold text-sm py-3 rounded-xl cursor-pointer disabled:opacity-60">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} Activer mon compte
                </button>
                <p className="text-[11px] text-amber-800/60 text-center">Ce lien ne fonctionne qu'une seule fois.</p>
              </form>
            )}

            {!account && error && (
              <a href="/" className="block text-center text-sm font-bold text-amber-900 underline">Aller sur One Village</a>
            )}
          </>
        )}
      </div>
    </div>
  );
}
