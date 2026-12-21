import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Mail, RefreshCw } from "lucide-react";
import brandLogo from "../assets/images/one_village_logo_1784027088635.jpg";
import { supabaseService } from "../lib/supabase.ts";
import { passwordHint, passwordProblem } from "../lib/passwordPolicy.ts";

/**
 * /claim#<userId>.<token> — an offline provider (account created by an admin) takes it over:
 * 1. chooses an email, which receives a confirmation code;
 * 2. enters the code and a password;
 * 3. is signed in.
 * The token sits in the URL fragment so it is never sent to a server log; it is read once and
 * wiped from the address bar straight away.
 */

type Lang = "fr" | "en";
const T = {
  fr: {
    title: "Activer mon compte", done: "Compte activé", yourListing: "Votre fiche",
    intro: "L'équipe One Village a créé cette fiche pour vous. Indiquez votre adresse e-mail : nous y envoyons un code pour la confirmer.",
    email: "Votre adresse e-mail", sendCode: "Recevoir le code",
    codeSent: (e: string) => `Code envoyé à ${e}. Il peut mettre une minute à arriver ; pensez aux courriers indésirables.`,
    code: "Code reçu par e-mail", password: "Choisissez un mot de passe", confirm: "Confirmer le mot de passe",
    activate: "Activer mon compte", resend: "Renvoyer le code", resendIn: (s: number) => `Renvoyer dans ${s} s`,
    changeEmail: "Changer d'adresse", mismatch: "Les deux mots de passe ne correspondent pas.",
    once: "Ce lien ne fonctionne qu'une seule fois.", invalid: "Ce lien n'est pas valide. Demandez un nouveau lien à l'équipe One Village.",
    success: "Votre adresse e-mail est confirmée et votre compte est à vous. Connectez-vous désormais avec cet e-mail et votre mot de passe pour gérer votre fiche.",
    open: "Ouvrir One Village", signIn: "Se connecter", home: "Aller sur One Village", resent: "Nouveau code envoyé.",
    strength: ["Trop court", "Faible", "Correct", "Solide"], step: (n: number) => `Étape ${n} sur 2`,
  },
  en: {
    title: "Activate my account", done: "Account activated", yourListing: "Your listing",
    intro: "The One Village team created this listing for you. Enter your email address: we'll send a code to confirm it.",
    email: "Your email address", sendCode: "Send me the code",
    codeSent: (e: string) => `Code sent to ${e}. It can take a minute to arrive; check your spam folder too.`,
    code: "Code from the email", password: "Choose a password", confirm: "Confirm the password",
    activate: "Activate my account", resend: "Resend the code", resendIn: (s: number) => `Resend in ${s}s`,
    changeEmail: "Use another address", mismatch: "The two passwords don't match.",
    once: "This link works only once.", invalid: "This link isn't valid. Ask the One Village team for a new one.",
    success: "Your email is confirmed and the account is yours. From now on, sign in with this email and your password to manage your listing.",
    open: "Open One Village", signIn: "Sign in", home: "Go to One Village", resent: "New code sent.",
    strength: ["Too short", "Weak", "Fair", "Strong"], step: (n: number) => `Step ${n} of 2`,
  },
};

const inputClass =
  "w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-3.5 py-3 text-base text-amber-950 outline-none focus:ring-2 focus:ring-[#E8A317]/60";
const primary =
  "w-full flex items-center justify-center gap-2 bg-[#E8A317] hover:bg-[#F2B840] text-[#11211A] font-bold text-sm py-3 rounded-xl cursor-pointer disabled:opacity-60";

function readLink(): { userId: string; token: string } | null {
  const raw = window.location.hash.replace(/^#/, "");
  const dot = raw.indexOf(".");
  if (dot < 1) return null;
  return { userId: raw.slice(0, dot), token: raw.slice(dot + 1) };
}

class ClaimError extends Error {
  constructor(message: string, public data: any) { super(message); }
}
async function post(path: string, body: any) {
  const res = await fetch(`/api/claim${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ClaimError(data.error || `Erreur ${res.status}`, data);
  return data;
}

function strength(p: string): 0 | 1 | 2 | 3 {
  if (p.length < 8) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  if (p.length >= 12 && kinds >= 3) return 3;
  return kinds >= 2 ? 2 : 1;
}

export default function ClaimAccount() {
  const [link] = useState(readLink);
  const [lang, setLang] = useState<Lang>(() => (navigator.language?.startsWith("en") ? "en" : "fr"));
  const t = T[lang];
  const [account, setAccount] = useState<{ fullName: string; businessName: string; city: string } | null>(null);
  const [error, setError] = useState(link ? "" : T.fr.invalid);
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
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
          if (!localStorage.getItem("ov_lang")) setLang(a.language === "en" ? "en" : "fr");
          // A code was already sent (page reopened): go straight to entering it.
          if (a.codeSentAt && a.email) {
            setStep("code");
            setResendAt(new Date(a.codeSentAt).getTime() + a.resendSeconds * 1000);
          }
        })
        .catch((e) => setError(e.message));
    }
    return () => meta.remove();
  }, [link]);

  useEffect(() => {
    document.title = `${t.title} — One Village`;
  }, [t]);

  useEffect(() => {
    if (resendAt <= Date.now()) return;
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, [resendAt]);
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));

  const run = async (work: () => Promise<void>) => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await work();
    } catch (err: any) {
      setError(err.message);
      if (err instanceof ClaimError) {
        if (err.data?.retryAfter) setResendAt(Date.now() + err.data.retryAfter * 1000);
        if (err.data?.restart) {
          setStep("email");
          setCode("");
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const sendCode = (again = false) =>
    run(async () => {
      const r = await post("/start", { ...link, email: email.trim(), language: lang });
      setEmail(r.email);
      setStep("code");
      setNow(Date.now());
      setResendAt(Date.now() + r.resendSeconds * 1000);
      if (again) setNotice(t.resent);
    });

  const activate = (e: React.FormEvent) => {
    e.preventDefault();
    const weak = passwordProblem(password, lang);
    if (weak) return setError(weak);
    if (password !== confirm) return setError(t.mismatch);
    run(async () => {
      try {
        const { email: saved } = await post("/", { ...link, email, code, password });
        const login = await supabaseService.signIn(saved, password).catch(() => ({ success: false }));
        setSignedIn(!!login.success);
        setStep("done");
      } finally {
        setPassword("");
        setConfirm("");
      }
    });
  };

  const score = useMemo(() => strength(password), [password]);

  return (
    <div className="min-h-[100dvh] bg-[#11211A] font-sans antialiased flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white text-[#11211A] rounded-[26px] p-6 sm:p-7 space-y-5 shadow-2xl">
        <div className="flex items-center gap-3">
          <img src={brandLogo} alt="One Village" className="w-11 h-11 rounded-2xl object-cover" />
          <div className="flex-1 min-w-0">
            <h1 className="font-display text-xl text-amber-950 leading-tight">{step === "done" ? t.done : t.title}</h1>
            <p className="text-xs text-amber-800/70 mt-0.5">{step === "done" ? "One Village" : account ? t.step(step === "email" ? 1 : 2) : "One Village"}</p>
          </div>
          <div className="flex rounded-full border border-amber-200 p-0.5 text-[11px] font-bold" role="group" aria-label="Langue / Language">
            {(["fr", "en"] as Lang[]).map((l) => (
              <button
                key={l}
                onClick={() => { setLang(l); try { localStorage.setItem("ov_lang", l); } catch {} }}
                aria-pressed={lang === l}
                className={`px-2 py-1 rounded-full uppercase cursor-pointer ${lang === l ? "bg-[#11211A] text-white" : "text-amber-900"}`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>

        {step === "done" ? (
          <div className="space-y-4 text-center">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <p className="text-sm text-amber-950">{t.success}</p>
            <p className="text-xs font-mono text-amber-800/80 break-all">{email}</p>
            <a href="/" className="block w-full bg-[#11211A] text-white font-bold text-sm py-3 rounded-xl">{signedIn ? t.open : t.signIn}</a>
          </div>
        ) : (
          <>
            {account && (
              <div className="rounded-2xl bg-[#F7F4EC] border border-amber-100 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700">{t.yourListing}</p>
                <p className="font-serif font-bold text-lg text-amber-950 leading-tight mt-1">{account.businessName || account.fullName}</p>
                <p className="text-xs text-amber-800/80">{[account.fullName !== account.businessName ? account.fullName : "", account.city].filter(Boolean).join(" · ")}</p>
              </div>
            )}

            {error && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">{error}</p>}
            {notice && <p role="status" className="text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2.5">{notice}</p>}

            {link && !account && !error && <Loader2 className="w-6 h-6 animate-spin mx-auto text-amber-800" />}

            {account && step === "email" && (
              <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); sendCode(); }}>
                <p className="text-sm text-amber-900">{t.intro}</p>
                <div>
                  <label htmlFor="claim-email" className="block text-xs font-semibold text-amber-900 mb-1.5">{t.email}</label>
                  <input id="claim-email" type="email" required autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
                </div>
                <button disabled={busy || wait > 0} className={primary}>
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />} {wait > 0 ? t.resendIn(wait) : t.sendCode}
                </button>
              </form>
            )}

            {account && step === "code" && (
              <form className="space-y-4" onSubmit={activate}>
                <p className="text-sm text-amber-900">{t.codeSent(email)}</p>
                <div>
                  <label htmlFor="claim-code" className="block text-xs font-semibold text-amber-900 mb-1.5">{t.code}</label>
                  <input
                    id="claim-code"
                    required
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9 ]{4,12}"
                    maxLength={12}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))}
                    className={`${inputClass} font-mono tracking-[0.3em] text-center text-lg`}
                  />
                </div>
                <div>
                  <label htmlFor="claim-password" className="block text-xs font-semibold text-amber-900 mb-1.5">{t.password}</label>
                  <div className="relative">
                    <input id="claim-password" type={show ? "text" : "password"} required minLength={8} maxLength={72} title={passwordHint(lang)} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${inputClass} pr-11`} />
                    <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Masquer / Hide" : "Afficher / Show"} className="absolute right-3 top-1/2 -translate-y-1/2 text-amber-800/60 cursor-pointer">
                      {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {password && (
                    <div className="mt-2 flex items-center gap-2" aria-live="polite">
                      <div className="flex-1 grid grid-cols-3 gap-1">
                        {[1, 2, 3].map((i) => (
                          <span key={i} className={`h-1.5 rounded-full ${score >= i ? (score === 1 ? "bg-orange-500" : score === 2 ? "bg-amber-500" : "bg-emerald-600") : "bg-amber-100"}`} />
                        ))}
                      </div>
                      <span className="text-[11px] font-semibold text-amber-800 w-16 text-right">{t.strength[score]}</span>
                    </div>
                  )}
                </div>
                <div>
                  <label htmlFor="claim-confirm" className="block text-xs font-semibold text-amber-900 mb-1.5">{t.confirm}</label>
                  <input id="claim-confirm" type={show ? "text" : "password"} required minLength={8} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputClass} />
                </div>
                <button disabled={busy || score === 0} className={primary}>
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} {t.activate}
                </button>
                <div className="flex items-center justify-between text-xs font-semibold">
                  <button type="button" onClick={() => { setStep("email"); setCode(""); setError(""); setNotice(""); }} className="flex items-center gap-1 text-amber-900 cursor-pointer">
                    <ArrowLeft className="w-3.5 h-3.5" /> {t.changeEmail}
                  </button>
                  <button type="button" disabled={busy || wait > 0} onClick={() => sendCode(true)} className="flex items-center gap-1 text-amber-900 disabled:text-amber-800/40 cursor-pointer">
                    <RefreshCw className="w-3.5 h-3.5" /> {wait > 0 ? t.resendIn(wait) : t.resend}
                  </button>
                </div>
              </form>
            )}

            {account && <p className="text-[11px] text-amber-800/60 text-center">{t.once}</p>}

            {!account && error && (
              <a href="/" className="block text-center text-sm font-bold text-amber-900 underline">{t.home}</a>
            )}
          </>
        )}
      </div>
    </div>
  );
}
