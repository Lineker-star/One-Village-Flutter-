import { useEffect, useMemo, useState } from "react";
import { X, UserPlus, Camera, Loader2, ShieldCheck, CheckCircle2 } from "lucide-react";
import { adminAuth } from "../lib/supabase.ts";
import { CitySelectField } from "./CityPicker.tsx";
import { getNeighborhoodsForCity } from "../data/cameroonCities.ts";
import { SUB_CATEGORIES } from "../data/bertouaData.ts";
import { adminField, ui } from "./adminUi.tsx";

/**
 * Creates a real provider for someone who can't sign up themselves (no smartphone, no email):
 * the server makes a Supabase auth account, completes the profile, publishes the listing and
 * attaches the photos. The provider can later claim the account through a password reset once
 * an email is added.
 */

const RATE_UNITS = [
  { id: "jour", label: "par jour" },
  { id: "heure", label: "par heure" },
  { id: "course", label: "par course" },
  { id: "tâche", label: "par tâche" },
];
const LANGUAGES = ["FR", "EN", "Gbaya", "Makaa", "Fulfulde"];

type Photo = { file: File; preview: string } | null;

function PhotoPicker({ label, value, onChange }: { label: string; value: Photo; onChange: (p: Photo) => void }) {
  return (
    <label className="relative flex flex-col items-center justify-center gap-1 h-24 rounded-xl border-2 border-dashed border-amber-200 bg-[#F7F4EC] text-amber-800/70 text-[11px] font-bold cursor-pointer hover:border-amber-400 overflow-hidden">
      {value ? (
        <>
          <img src={value.preview} alt="" className="absolute inset-0 w-full h-full object-cover" />
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); onChange(null); }}
            className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-0.5"
            aria-label="Retirer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </>
      ) : (
        <>
          <Camera className="w-5 h-5" />
          {label}
        </>
      )}
      <input
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onChange({ file, preview: URL.createObjectURL(file) });
          e.target.value = "";
        }}
      />
    </label>
  );
}

function Field({ label, required, children, hint }: { label: string; required?: boolean; children: React.ReactNode; hint?: string }) {
  return (
    <div>
      <label className="block text-xs font-bold text-amber-900 mb-1.5">
        {label}
        {required && <span className="text-orange-600"> *</span>}
      </label>
      {children}
      {hint && <p className="text-[10px] text-amber-800/60 mt-1">{hint}</p>}
    </div>
  );
}

export default function AdminAddProvider({ onClose, onCreated, onClaim }: { onClose: () => void; onCreated: () => void; onClaim?: (account: any) => void }) {
  const [categories, setCategories] = useState<Array<{ slug: string; nameFR: string }>>([]);
  const [form, setForm] = useState({
    fullName: "",
    businessName: "",
    phone: "",
    whatsapp: "",
    email: "",
    city: "",
    neighborhoodId: "",
    address: "",
    categorySlug: "",
    subcategories: [] as string[],
    descriptionFR: "",
    descriptionEN: "",
    rateFCFA: "",
    rateUnit: "jour",
    languages: ["FR"] as string[],
    idCardNumber: "",
    verified: true,
  });
  const [photos, setPhotos] = useState<{ avatar: Photo; banner: Photo; idFront: Photo; idBack: Photo }>({ avatar: null, banner: null, idFront: null, idBack: null });
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; name: string; warning?: string } | null>(null);

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    adminAuth.api("/categories")
      .then((body: { categories: any[] }) => setCategories(body.categories.map((c) => ({ slug: c.slug, nameFR: c.nameFR || c.slug }))))
      .catch(ui.error);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const neighborhoods = useMemo(() => getNeighborhoodsForCity(form.city), [form.city]);
  const subOptions = useMemo(() => SUB_CATEGORIES.filter((s) => s.cat === form.categorySlug), [form.categorySlug]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.city) return ui.toast("Choisissez la ville du prestataire.", "error");
    if (!form.categorySlug) return ui.toast("Choisissez un métier.", "error");
    setBusy("Création du compte…");
    try {
      const subLabels = form.subcategories.map((id) => SUB_CATEGORIES.find((s) => s.id === id)?.labelFR.replace(/\s*\p{Extended_Pictographic}.*$/u, "") || id);
      const { id } = await adminAuth.api("/providers", {
        method: "POST",
        body: JSON.stringify({
          ...form,
          subcategory: subLabels.join(", "),
          rateFCFA: Number(form.rateFCFA) || 0,
        }),
      });

      // The account exists from here on: a failed photo is reported, not fatal.
      let warning: string | undefined;
      const anyPhoto = photos.avatar || photos.banner || photos.idFront || photos.idBack;
      if (anyPhoto) {
        setBusy("Envoi des photos…");
        try {
          const media: Record<string, string> = {};
          if (photos.avatar) media.avatarUrl = (await adminAuth.uploadFor(id, "provider-media", "avatar", photos.avatar.file)).publicUrl!;
          if (photos.banner) media.bannerUrl = (await adminAuth.uploadFor(id, "provider-media", "banner", photos.banner.file)).publicUrl!;
          if (photos.idFront) media.idCardFrontPath = (await adminAuth.uploadFor(id, "id-verification", "id_front", photos.idFront.file)).path;
          if (photos.idBack) media.idCardBackPath = (await adminAuth.uploadFor(id, "id-verification", "id_back", photos.idBack.file)).path;
          await adminAuth.api(`/providers/${id}/media`, { method: "POST", body: JSON.stringify(media) });
        } catch (err: any) {
          warning = `Le compte est créé, mais les photos n'ont pas pu être envoyées (${err?.message || err}).`;
        }
      }
      setDone({ id, name: form.businessName || form.fullName, warning });
      onCreated();
    } catch (err) {
      ui.error(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm sm:p-4" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-provider-title"
        className="bg-white w-full sm:max-w-2xl max-h-[94vh] flex flex-col rounded-t-3xl sm:rounded-3xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 sm:px-6 py-4 border-b border-amber-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-900 text-white flex items-center justify-center">
              <UserPlus className="w-5 h-5" />
            </div>
            <div>
              <h2 id="add-provider-title" className="font-serif font-bold text-lg text-amber-950 leading-tight">Ajouter un prestataire hors ligne</h2>
              <p className="text-[11px] text-amber-800/70">Pour un artisan sans smartphone ni e-mail : un vrai compte et une fiche publique.</p>
            </div>
          </div>
          <button onClick={onClose} disabled={!!busy} className="p-2 rounded-lg hover:bg-amber-50 text-amber-900 disabled:opacity-40" aria-label="Fermer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {done ? (
          <div className="p-8 text-center space-y-4">
            <CheckCircle2 className="w-14 h-14 text-emerald-600 mx-auto" />
            <div>
              <p className="font-serif font-bold text-xl text-amber-950">{done.name} est en ligne</p>
              <p className="text-sm text-amber-800/80 mt-1">
                {form.verified ? "La fiche est publiée et vérifiée." : "La fiche attend la vérification d'identité."}
              </p>
            </div>
            {done.warning && <p className="text-xs bg-orange-50 border border-orange-200 text-orange-900 rounded-xl p-3 text-left">{done.warning}</p>}
            <div className="flex flex-col sm:flex-row gap-2 justify-center">
              {onClaim && (
                <button
                  onClick={() => onClaim({ id: done.id, fullName: form.fullName, phone: form.whatsapp || form.phone, provider: { businessName: done.name } })}
                  className="px-5 py-2.5 rounded-xl bg-[#E8A317] text-[#11211A] font-bold text-sm"
                >
                  Créer son lien d'activation
                </button>
              )}
              <button onClick={onClose} className="px-5 py-2.5 rounded-xl bg-amber-900 text-white font-bold text-sm">Terminer</button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col min-h-0">
          <div className="overflow-y-auto px-5 sm:px-6 py-5 space-y-6">
            <section className="space-y-3">
              <h3 className="text-[11px] font-black uppercase tracking-widest text-amber-700">Identité & contact</h3>
              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Nom complet" required>
                  <input className={adminField} value={form.fullName} onChange={(e) => set("fullName", e.target.value)} required maxLength={120} />
                </Field>
                <Field label="Nom commercial" hint="Facultatif : le nom complet est utilisé sinon.">
                  <input className={adminField} value={form.businessName} onChange={(e) => set("businessName", e.target.value)} maxLength={120} />
                </Field>
                <Field label="Téléphone" required>
                  <input className={adminField} type="tel" inputMode="tel" placeholder="6XX XX XX XX" value={form.phone} onChange={(e) => set("phone", e.target.value)} required maxLength={30} />
                </Field>
                <Field label="WhatsApp" hint="Si différent du téléphone.">
                  <input className={adminField} type="tel" inputMode="tel" value={form.whatsapp} onChange={(e) => set("whatsapp", e.target.value)} maxLength={30} />
                </Field>
                <Field label="E-mail" hint="Facultatif. Sans e-mail, le compte est géré par l'administration.">
                  <input className={adminField} type="email" value={form.email} onChange={(e) => set("email", e.target.value)} maxLength={200} />
                </Field>
                <Field label="N° de CNI">
                  <input className={adminField} value={form.idCardNumber} onChange={(e) => set("idCardNumber", e.target.value)} maxLength={40} />
                </Field>
              </div>
            </section>

            <section className="space-y-3">
              <h3 className="text-[11px] font-black uppercase tracking-widest text-amber-700">Localisation</h3>
              <div className="grid sm:grid-cols-2 gap-3">
                <CitySelectField lang="fr" label="Ville" required value={form.city} onChange={(c: string) => setForm((f) => ({ ...f, city: c, neighborhoodId: "" }))} />
                <Field label="Quartier">
                  {neighborhoods.length ? (
                    <select className={adminField} value={form.neighborhoodId} onChange={(e) => set("neighborhoodId", e.target.value)}>
                      <option value="">—</option>
                      {neighborhoods.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
                    </select>
                  ) : (
                    <input className={adminField} value={form.neighborhoodId} onChange={(e) => set("neighborhoodId", e.target.value)} placeholder="Nom du quartier" maxLength={80} />
                  )}
                </Field>
              </div>
              <Field label="Adresse / repère" hint="Ex. « derrière la pharmacie du marché ». Le quartier et la ville sont utilisés sinon.">
                <input className={adminField} value={form.address} onChange={(e) => set("address", e.target.value)} maxLength={200} />
              </Field>
            </section>

            <section className="space-y-3">
              <h3 className="text-[11px] font-black uppercase tracking-widest text-amber-700">Activité</h3>
              <Field label="Métier" required>
                <select className={adminField} value={form.categorySlug} onChange={(e) => setForm((f) => ({ ...f, categorySlug: e.target.value, subcategories: [] }))} required>
                  <option value="">Choisir…</option>
                  {categories.map((c) => <option key={c.slug} value={c.slug}>{c.nameFR}</option>)}
                </select>
              </Field>
              {subOptions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {subOptions.map((s) => {
                    const on = form.subcategories.includes(s.id);
                    return (
                      <button
                        type="button"
                        key={s.id}
                        onClick={() => set("subcategories", on ? form.subcategories.filter((x) => x !== s.id) : [...form.subcategories, s.id])}
                        className={`px-3 py-1.5 rounded-full text-xs font-bold border ${on ? "bg-amber-900 text-white border-amber-900" : "bg-white text-amber-900 border-amber-200 hover:border-amber-400"}`}
                      >
                        {s.labelFR}
                      </button>
                    );
                  })}
                </div>
              )}
              <Field label="Description (français)" required>
                <textarea className={`${adminField} min-h-[90px]`} value={form.descriptionFR} onChange={(e) => set("descriptionFR", e.target.value)} required maxLength={2000} placeholder="Savoir-faire, expérience, disponibilités…" />
              </Field>
              <Field label="Description (anglais)" hint="Facultatif : la version française est reprise sinon.">
                <textarea className={`${adminField} min-h-[70px]`} value={form.descriptionEN} onChange={(e) => set("descriptionEN", e.target.value)} maxLength={2000} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Tarif (FCFA)" hint="Laisser vide : « sur devis ».">
                  <input className={adminField} type="number" min={0} step={100} inputMode="numeric" value={form.rateFCFA} onChange={(e) => set("rateFCFA", e.target.value)} />
                </Field>
                <Field label="Unité">
                  <select className={adminField} value={form.rateUnit} onChange={(e) => set("rateUnit", e.target.value)}>
                    {RATE_UNITS.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
                  </select>
                </Field>
              </div>
              <Field label="Langues parlées">
                <div className="flex flex-wrap gap-1.5">
                  {LANGUAGES.map((l) => {
                    const on = form.languages.includes(l);
                    return (
                      <button
                        type="button"
                        key={l}
                        onClick={() => set("languages", on ? form.languages.filter((x) => x !== l) : [...form.languages, l])}
                        className={`px-3 py-1.5 rounded-full text-xs font-bold border ${on ? "bg-amber-900 text-white border-amber-900" : "bg-white text-amber-900 border-amber-200"}`}
                      >
                        {l}
                      </button>
                    );
                  })}
                </div>
              </Field>
            </section>

            <section className="space-y-3">
              <h3 className="text-[11px] font-black uppercase tracking-widest text-amber-700">Photos</h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <PhotoPicker label="Photo" value={photos.avatar} onChange={(p) => setPhotos((x) => ({ ...x, avatar: p }))} />
                <PhotoPicker label="Bannière" value={photos.banner} onChange={(p) => setPhotos((x) => ({ ...x, banner: p }))} />
                <PhotoPicker label="CNI recto" value={photos.idFront} onChange={(p) => setPhotos((x) => ({ ...x, idFront: p }))} />
                <PhotoPicker label="CNI verso" value={photos.idBack} onChange={(p) => setPhotos((x) => ({ ...x, idBack: p }))} />
              </div>
              <p className="text-[10px] text-amber-800/60">Les photos de CNI restent privées : seule l'administration peut les voir.</p>
            </section>

            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 cursor-pointer">
              <input type="checkbox" className="mt-0.5 w-4 h-4 accent-emerald-700" checked={form.verified} onChange={(e) => set("verified", e.target.checked)} />
              <span>
                <span className="flex items-center gap-1.5 text-sm font-bold text-emerald-900"><ShieldCheck className="w-4 h-4" /> Identité vérifiée en personne</span>
                <span className="block text-[11px] text-emerald-900/70">Cochez si vous avez vu la CNI. Sinon la fiche part dans la file « Vérifications ».</span>
              </span>
            </label>

            </div>
            <div className="shrink-0 px-5 sm:px-6 py-3 bg-white border-t border-amber-100 rounded-b-3xl flex gap-2 justify-end">
              <button type="button" onClick={onClose} disabled={!!busy} className="px-4 py-2.5 rounded-xl text-sm font-bold text-amber-900 hover:bg-amber-50 disabled:opacity-40">Annuler</button>
              <button type="submit" disabled={!!busy} className="px-5 py-2.5 rounded-xl bg-amber-900 text-white font-bold text-sm flex items-center gap-2 disabled:opacity-60">
                {busy ? <><Loader2 className="w-4 h-4 animate-spin" /> {busy}</> : <><UserPlus className="w-4 h-4" /> Créer le prestataire</>}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
