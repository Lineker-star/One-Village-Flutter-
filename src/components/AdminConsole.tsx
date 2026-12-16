import React, { useCallback, useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Loader2, LogOut, ShieldCheck } from "lucide-react";
import brandLogo from "../assets/images/one_village_logo_1784027088635.jpg";
import { adminAuth, AdminAuthState } from "../lib/supabase.ts";
import { AdminUiHost } from "./adminUi.tsx";

const AdminDashboard = React.lazy(() => import("./AdminDashboard.tsx"));

const IDLE_MS = 30 * 60 * 1000;

const inputClass =
  "w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-3 text-base sm:text-sm text-amber-950 outline-none focus:ring-2 focus:ring-[#E8A317]/60";
const buttonClass =
  "w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-950 hover:bg-amber-900 text-white text-sm font-semibold py-3 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-default";

function CodeForm({ busy, onSubmit, label }: { busy: boolean; onSubmit: (code: string) => void; label: string }) {
  const [code, setCode] = useState("");
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(code);
        setCode("");
      }}
    >
      <label className="block text-xs font-semibold text-amber-900" htmlFor="totp">Code à 6 chiffres</label>
      <input
        id="totp"
        autoFocus
        inputMode="numeric"
        autoComplete="one-time-code"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        className={`${inputClass} text-center font-mono tracking-[0.4em] !text-xl`}
      />
      <button className={buttonClass} disabled={busy || code.length !== 6}>
        {busy && <Loader2 className="w-4 h-4 animate-spin" />} {label}
      </button>
    </form>
  );
}

// Dedicated admin entrance (see src/lib/adminLink.ts): password, then a mandatory TOTP code. The
// server and the database policies check the same two things independently of this screen.
export default function AdminConsole() {
  const [state, setState] = useState<AdminAuthState | null>(null);
  const [enrollment, setEnrollment] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const enrolling = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setState(await adminAuth.getState());
    } catch (err: any) {
      setState({ step: "signin" });
      setError(err?.message || "Connexion à Supabase impossible.");
    }
  }, []);

  useEffect(() => {
    const previous = document.title;
    document.title = "Console — One Village";
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    refresh();
    const off = adminAuth.onSignedOut(() => {
      setEnrollment(null);
      setState({ step: "signin" });
    });
    return () => {
      document.title = previous;
      meta.remove();
      off();
    };
  }, [refresh]);

  const step = state?.step;

  // First sign-in: create the authenticator entry once (StrictMode runs effects twice in dev).
  useEffect(() => {
    if (step !== "enroll" || enrollment || enrolling.current) return;
    enrolling.current = true;
    adminAuth
      .enroll()
      .then(setEnrollment)
      .catch((err) => setError(err?.message || "Impossible d'activer la double authentification."))
      .finally(() => { enrolling.current = false; });
  }, [step, enrollment]);

  // Sign out after 30 minutes without activity.
  useEffect(() => {
    if (step !== "ready") return;
    let last = Date.now();
    const touch = () => { last = Date.now(); };
    const events = ["pointerdown", "keydown", "scroll"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const timer = setInterval(() => {
      if (Date.now() - last > IDLE_MS) adminAuth.signOut();
    }, 30_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch));
      clearInterval(timer);
    };
  }, [step]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      await refresh();
    } catch (err: any) {
      setError(err?.message || "Une erreur est survenue.");
    } finally {
      setBusy(false);
    }
  };

  if (state?.step === "ready") {
    return (
      <div className="min-h-screen bg-[#F5F1E6] text-[#11211A] font-sans antialiased">
        <header className="sticky top-0 z-30 bg-amber-950 text-white">
          <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-14 flex items-center gap-3">
            <img src={brandLogo} alt="" className="w-8 h-8 rounded-lg object-cover" />
            <span className="font-display text-lg">Console</span>
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-200 px-2 py-0.5 text-[10px] font-bold"><ShieldCheck className="w-3 h-3" /> 2FA active</span>
            <span className="ml-auto hidden sm:block text-xs text-amber-100/70 truncate">{state.user.email}</span>
            <button
              onClick={() => adminAuth.signOut()}
              className="ml-auto sm:ml-0 inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs font-semibold cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Se déconnecter
            </button>
          </div>
        </header>
        <main className="max-w-[1400px] mx-auto px-3 sm:px-6 py-4 sm:py-6">
          <React.Suspense fallback={<Loader2 className="w-6 h-6 animate-spin mx-auto my-24 text-amber-800" />}>
            <AdminDashboard lang="fr" currentUser={state.user} />
          </React.Suspense>
        </main>
        <AdminUiHost />
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-amber-950 font-sans antialiased flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white text-[#11211A] rounded-[26px] p-6 sm:p-7 space-y-5 shadow-2xl">
        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-2xl bg-[#E8A317] text-amber-950 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </span>
          <div>
            <h1 className="font-display text-xl text-amber-950 leading-tight">
              {step === "enroll" ? "Activer la double authentification" : step === "verify" ? "Vérification" : "Accès réservé"}
            </h1>
            {step === "verify" && <p className="text-xs text-amber-800/70 mt-0.5">Ouvrez votre application d'authentification.</p>}
          </div>
        </div>

        {error && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">{error}</p>}

        {!state && <Loader2 className="w-6 h-6 animate-spin mx-auto text-amber-800" />}

        {step === "signin" && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                try {
                  await adminAuth.signIn(email.trim(), password);
                } finally {
                  setPassword("");
                }
              });
            }}
          >
            <div>
              <label htmlFor="admin-email" className="block text-xs font-semibold text-amber-900 mb-1.5">Adresse e-mail</label>
              <input id="admin-email" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label htmlFor="admin-password" className="block text-xs font-semibold text-amber-900 mb-1.5">Mot de passe</label>
              <div className="relative">
                <input id="admin-password" type={showPassword ? "text" : "password"} required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${inputClass} pr-11`} />
                <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Masquer" : "Afficher"} className="absolute right-3 top-1/2 -translate-y-1/2 text-amber-800/60 cursor-pointer">
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <button className={buttonClass} disabled={busy}>{busy && <Loader2 className="w-4 h-4 animate-spin" />} Continuer</button>
          </form>
        )}

        {state?.step === "verify" && (
          <CodeForm busy={busy} label="Ouvrir la console" onSubmit={(code) => run(() => adminAuth.verify(state.factorId, code))} />
        )}

        {step === "enroll" && !enrollment && !error && <Loader2 className="w-6 h-6 animate-spin mx-auto text-amber-800" />}
        {step === "enroll" && enrollment && (
          <div className="space-y-4">
            <p className="text-sm text-amber-900/80 leading-relaxed">
              Scannez ce code avec Google Authenticator, Microsoft Authenticator ou Authy, puis saisissez le code affiché.
            </p>
            <img src={enrollment.qr} alt="Code QR à scanner" className="w-44 h-44 mx-auto rounded-xl border border-amber-100 bg-white p-2" />
            <div className="text-xs text-amber-800/80">
              Ou saisissez cette clé, et gardez-la en lieu sûr : elle sert à reconfigurer l'application si vous changez de téléphone.
              <code className="block mt-1.5 font-mono text-[13px] text-amber-950 bg-[#F7F4EC] rounded-lg px-3 py-2 break-all select-all">{enrollment.secret}</code>
            </div>
            <CodeForm busy={busy} label="Activer et ouvrir la console" onSubmit={(code) => run(() => adminAuth.verify(enrollment.factorId, code))} />
          </div>
        )}

        {(step === "verify" || step === "enroll") && (
          <button onClick={() => adminAuth.signOut()} className="w-full text-center text-xs font-semibold text-amber-800/70 hover:text-amber-950 cursor-pointer">
            Utiliser un autre compte
          </button>
        )}
      </div>
    </div>
  );
}
