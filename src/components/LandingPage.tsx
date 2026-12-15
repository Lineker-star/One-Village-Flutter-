/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState } from "react";
import { motion, useScroll, useTransform, type Variants } from "motion/react";
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Globe,
  Languages,
  MessageCircle,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Star,
  Wallet,
} from "lucide-react";
import { ServiceCategory } from "../types.ts";
import { SUB_CATEGORIES } from "../data/bertouaData.ts";
import { ALL_CITIES, CAMEROON_CITIES, citiesByRegion } from "../data/cameroonCities.ts";
import { setActiveCity, useActiveCity } from "../lib/city.ts";
import CityChip from "./CityPicker.tsx";
import AppDownloadButtons from "./AppDownload.tsx";
import brandLogo from "../assets/images/one_village_logo_1784027088635.jpg";
import heroStreet from "../assets/images/landing/community-5.jpg";
import imgElectrician from "../assets/images/misc/ELectrician 2.jpg";
import imgShoe from "../assets/images/misc/Shoe mender 2.jpg";
import imgHair from "../assets/images/misc/Hair Dresser 2.jpg";
import imgPlumber from "../assets/images/misc/Plumbers 2.jpg";
import imgCarpenter from "../assets/images/misc/Carpenters 2.jpg";
import imgPhone from "../assets/images/misc/Phone Repairer.jpg";
import imgMason from "../assets/images/misc/BrickLayer 2.jpg";
import imgTV from "../assets/images/misc/TV repairer.jpg";

interface LandingPageProps {
  lang: "fr" | "en";
  setLang: (l: "fr" | "en") => void;
  /** Create an account (sign-up). */
  onGetStarted: () => void;
  /** Open the sign-in form. */
  onSignIn?: () => void;
  /** Enter the app as a guest, optionally with a search pre-filled. */
  onExplore?: (query?: string) => void;
}

const rise: Variants = {
  hidden: { opacity: 0, y: 24 },
  show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: [0.22, 1, 0.36, 1] } },
};
const stagger: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.08 } } };

const TRADES = [
  { img: imgElectrician, fr: "Électriciens", en: "Electricians", q: "électricien" },
  { img: imgPlumber, fr: "Plombiers", en: "Plumbers", q: "plombier" },
  { img: imgHair, fr: "Coiffure", en: "Hairdressers", q: "coiffure" },
  { img: imgMason, fr: "Maçons", en: "Masons", q: "maçon" },
  { img: imgPhone, fr: "Réparation téléphone", en: "Phone repair", q: "téléphone" },
  { img: imgCarpenter, fr: "Menuisiers", en: "Carpenters", q: "menuisier" },
  { img: imgShoe, fr: "Cordonniers", en: "Shoe menders", q: "cordonnier" },
  { img: imgTV, fr: "Réparation TV", en: "TV repair", q: "télé" },
];

export default function LandingPage({ lang, setLang, onGetStarted, onSignIn, onExplore }: LandingPageProps) {
  const fr = lang === "fr";
  const city = useActiveCity();
  const cityLabel = city === ALL_CITIES ? (fr ? "partout au Cameroun" : "anywhere in Cameroon") : city;
  const [query, setQuery] = useState("");
  const tradeCount = Object.keys(ServiceCategory).length + SUB_CATEGORIES.length;

  const heroRef = useRef<HTMLElement | null>(null);
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ["start start", "end start"] });
  const imgY = useTransform(scrollYProgress, [0, 1], ["0%", "12%"]);

  const explore = (q?: string) => (onExplore ? onExplore(q) : onGetStarted());
  const signIn = () => (onSignIn ? onSignIn() : onGetStarted());

  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  const steps = fr
    ? [
        { t: "Choisissez votre ville", d: "Yaoundé, Douala, Garoua, Kribi ou votre petite ville : One Village vous montre ce qui est près de chez vous." },
        { t: "Comparez des profils vérifiés", d: "Pièce d'identité contrôlée, avis de vrais clients, tarifs affichés. Discutez avant de vous engager." },
        { t: "Réservez, payez comme vous voulez", d: "MTN MoMo, Orange Money ou espèces à la fin du travail. Vous confirmez, puis vous notez." },
      ]
    : [
        { t: "Pick your city", d: "Yaoundé, Douala, Garoua, Kribi or your small town — One Village shows you what's close to home." },
        { t: "Compare verified profiles", d: "ID-checked providers, reviews from real clients, visible rates. Chat before you commit." },
        { t: "Book and pay your way", d: "MTN MoMo, Orange Money, or cash when the job is done. You confirm, then you review." },
      ];

  const trust = [
    { icon: BadgeCheck, t: fr ? "Identité vérifiée" : "ID-verified", d: fr ? "Chaque prestataire montre sa CNI avant d'être publié." : "Every provider shows their national ID before going live." },
    { icon: Star, t: fr ? "Avis authentiques" : "Real reviews", d: fr ? "Seuls les clients ayant réservé peuvent noter." : "Only clients who actually booked can leave one." },
    { icon: Wallet, t: "Mobile Money", d: fr ? "MTN MoMo, Orange Money ou cash — à vous de voir." : "MTN MoMo, Orange Money or cash — your call." },
    { icon: Languages, t: fr ? "Bilingue, et plus" : "Bilingual, and more", d: fr ? "Français, English, et un assistant qui connaît les langues locales." : "French, English, and an assistant that knows local languages." },
  ];

  const regions = citiesByRegion();

  return (
    <div className="min-h-screen bg-[#F5F1E6] text-[#11211A] antialiased overflow-x-hidden">
      {/* ───────────────────────── Top bar ───────────────────────── */}
      <header className="sticky top-0 z-30 bg-[#F5F1E6]/85 backdrop-blur-md border-b border-amber-900/5">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <a href="/" className="flex items-center gap-2.5 shrink-0" aria-label="One Village">
            <img src={brandLogo} alt="" className="w-9 h-9 rounded-xl object-contain bg-white ring-1 ring-amber-900/10" />
            <span className="font-display text-xl text-amber-950 tracking-tight">One Village</span>
          </a>
          <nav className="hidden md:flex items-center gap-7 text-sm text-amber-900/80">
            <button onClick={() => scrollTo("how")} className="link-draw cursor-pointer">{fr ? "Comment ça marche" : "How it works"}</button>
            <button onClick={() => scrollTo("cities")} className="link-draw cursor-pointer">{fr ? "Villes" : "Cities"}</button>
            <button onClick={() => scrollTo("download")} className="link-draw cursor-pointer">{fr ? "L'application" : "The app"}</button>
          </nav>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setLang(fr ? "en" : "fr")}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-900 rounded-full hover:bg-amber-100/70 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              {fr ? "EN" : "FR"}
            </button>
            <button onClick={signIn} className="px-4 py-2 text-sm font-semibold text-amber-950 rounded-full hover:bg-amber-100/70 cursor-pointer">
              {fr ? "Se connecter" : "Sign in"}
            </button>
            <button
              onClick={onGetStarted}
              className="hidden sm:inline-flex px-4 py-2 text-sm font-semibold text-white bg-amber-950 hover:bg-amber-900 rounded-full cursor-pointer transition-colors"
            >
              {fr ? "Créer un compte" : "Join"}
            </button>
          </div>
        </div>
      </header>

      {/* ───────────────────────── Hero ───────────────────────── */}
      <section ref={heroRef} className="relative">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-10 sm:pt-16 pb-16 lg:pb-24 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <motion.div variants={stagger} initial="hidden" animate="show" className="lg:col-span-6 relative z-10">
            <motion.div variants={rise} className="flex flex-wrap items-center gap-2 text-sm text-amber-800">
              <span>{fr ? "Vous êtes à" : "You're in"}</span>
              <CityChip lang={lang} variant="header" />
            </motion.div>

            <motion.h1
              variants={rise}
              className="font-display mt-5 text-[2.6rem] leading-[1.02] sm:text-6xl lg:text-[4.4rem] text-amber-950"
            >
              {fr ? (
                <>
                  Le bon artisan,
                  <br />
                  <em className="text-orange-700 not-italic sm:italic">au coin de la rue.</em>
                </>
              ) : (
                <>
                  The right hands,
                  <br />
                  <em className="text-orange-700 not-italic sm:italic">just down the road.</em>
                </>
              )}
            </motion.h1>

            <motion.p variants={rise} className="mt-6 text-base sm:text-lg text-amber-900/75 max-w-xl leading-relaxed">
              {fr
                ? `Électricien, couturière, moto-taxi, répétiteur… Trouvez des gens de confiance ${city === ALL_CITIES ? "partout au Cameroun" : `à ${city}`}, discutez avec eux et payez par Mobile Money ou en espèces.`
                : `Electricians, tailors, moto-taxis, tutors… Find people you can trust ${city === ALL_CITIES ? "anywhere in Cameroon" : `in ${city}`}, chat with them, and pay by Mobile Money or cash.`}
            </motion.p>

            <motion.form
              variants={rise}
              onSubmit={(e) => {
                e.preventDefault();
                explore(query.trim() || undefined);
              }}
              className="mt-8 flex items-center gap-2 bg-white rounded-2xl p-2 pl-4 shadow-[var(--shadow-soft)] ring-1 ring-amber-900/10 max-w-xl focus-within:ring-2 focus-within:ring-amber-700/40"
            >
              <Search className="w-5 h-5 text-amber-600 shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={fr ? "De quoi avez-vous besoin ? ex : plombier" : "What do you need? e.g. plumber"}
                className="flex-1 min-w-0 bg-transparent py-2.5 text-[15px] text-amber-950 placeholder:text-amber-700/45 focus:outline-none"
                aria-label={fr ? "Rechercher un service" : "Search for a service"}
              />
              <button
                type="submit"
                className="shrink-0 inline-flex items-center gap-1.5 bg-[#E8A317] hover:bg-[#F2B840] text-amber-950 font-bold text-sm px-4 sm:px-5 py-3 rounded-xl cursor-pointer transition-colors"
              >
                <span className="hidden sm:inline">{fr ? "Trouver" : "Find"}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </motion.form>

            <motion.div variants={rise} className="mt-4 flex flex-wrap gap-2">
              {(fr ? ["Électricien", "Couture", "Moto-taxi", "Répétiteur", "Ménage"] : ["Electrician", "Tailor", "Moto-taxi", "Tutor", "Cleaning"]).map((s) => (
                <button
                  key={s}
                  onClick={() => explore(s)}
                  className="px-3 py-1.5 rounded-full text-xs font-medium text-amber-900 bg-amber-100/60 hover:bg-amber-200/70 cursor-pointer transition-colors"
                >
                  {s}
                </button>
              ))}
            </motion.div>

            <motion.div variants={rise} className="mt-10 pt-8 border-t border-amber-900/10">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-700/70 mb-3">
                {fr ? "Emportez One Village dans votre poche" : "Take One Village with you"}
              </p>
              <AppDownloadButtons lang={lang} tone="light" />
            </motion.div>
          </motion.div>

          {/* Photo composition */}
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1], delay: 0.1 }}
            className="lg:col-span-6 relative"
          >
            <div className="relative aspect-[4/5] sm:aspect-[5/5] lg:aspect-[4/5] rounded-[2rem] overflow-hidden ring-1 ring-amber-900/10">
              <motion.img
                src={heroStreet}
                alt={fr ? "Une rue animée un jour de marché au Cameroun" : "A busy market street in Cameroon"}
                style={{ y: imgY }}
                className="absolute inset-0 w-full h-[112%] object-cover object-[60%_center] will-change-transform"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-amber-950/50 via-transparent to-transparent" />
              <p className="absolute bottom-5 left-5 right-5 text-white/90 text-sm font-display italic">
                {fr ? "« Ici, tout le monde connaît quelqu'un qui sait faire. »" : "“Around here, everyone knows someone who can fix it.”"}
              </p>
            </div>

            {/* Floating provider card — a realistic preview of what users see in the app */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.55, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
              className="absolute -left-3 sm:-left-8 top-8 sm:top-12 w-[15.5rem] bg-white rounded-2xl p-3.5 shadow-[var(--shadow-lift)] ring-1 ring-amber-900/5"
            >
              <span className="absolute -top-2.5 right-3 text-[9px] font-bold uppercase tracking-wider bg-yellow-400 text-amber-950 px-2 py-0.5 rounded-full">
                {fr ? "Exemple" : "Example"}
              </span>
              <div className="flex items-center gap-3">
                <img src={imgElectrician} alt="" className="w-11 h-11 rounded-xl object-cover" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-amber-950 flex items-center gap-1">
                    Jean-Paul E. <BadgeCheck className="w-4 h-4 text-amber-600" />
                  </p>
                  <p className="text-xs text-amber-800/70 truncate">{fr ? "Électricien" : "Electrician"} · {city === ALL_CITIES ? "Douala" : city}</p>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1 font-semibold text-amber-950">
                  <Star className="w-3.5 h-3.5 fill-yellow-400 text-yellow-400" /> 4.9
                  <span className="text-amber-700/60 font-normal">(38)</span>
                </span>
                <span className="font-mono text-amber-900">5 000 F / {fr ? "visite" : "visit"}</span>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.75, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
              className="absolute -right-2 sm:-right-6 bottom-16 sm:bottom-20 bg-amber-950 text-white rounded-2xl px-4 py-3 shadow-[var(--shadow-lift)] max-w-[14rem]"
            >
              <p className="text-[11px] text-amber-200/80 flex items-center gap-1.5">
                <MessageCircle className="w-3.5 h-3.5" /> {fr ? "il y a 2 min" : "2 min ago"}
              </p>
              <p className="text-sm mt-1 leading-snug">
                {fr ? "« Je peux passer demain à 9h. Ça vous va ? »" : "“I can come by tomorrow at 9. Does that work?”"}
              </p>
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* ───────────────────────── Cities marquee ───────────────────────── */}
      <section aria-label={fr ? "Villes" : "Cities"} className="bg-amber-950 text-amber-50 overflow-hidden">
        <div className="tricolor-rule" />
        <div className="py-4 flex whitespace-nowrap">
          <div className="flex shrink-0 animate-[marquee_60s_linear_infinite] gap-10 pr-10">
            {[...CAMEROON_CITIES, ...CAMEROON_CITIES].map((c, i) => (
              <span key={i} className="font-display text-lg sm:text-xl text-amber-50/85 flex items-center gap-10">
                {c.name}
                <span className="w-1.5 h-1.5 rounded-full bg-yellow-500/80" />
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ───────────────────────── Trades ───────────────────────── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-8 py-20 sm:py-28">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 mb-10">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-orange-700">{tradeCount}+ {fr ? "métiers" : "trades"}</p>
            <h2 className="font-display text-4xl sm:text-5xl text-amber-950 mt-3 leading-[1.05]">
              {fr ? "Les métiers qui font tourner le quartier." : "The trades that keep the neighbourhood running."}
            </h2>
          </div>
          <button onClick={() => explore()} className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-950 link-draw cursor-pointer self-start sm:self-auto">
            {fr ? "Tout parcourir" : "Browse everything"} <ArrowUpRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex gap-4 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 sm:grid sm:grid-cols-4 sm:overflow-visible snap-x snap-mandatory">
          {TRADES.map((tr, i) => (
            <motion.button
              key={tr.q}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.5, delay: (i % 4) * 0.06, ease: [0.22, 1, 0.36, 1] }}
              onClick={() => explore(tr.q)}
              className={`group relative shrink-0 w-[62vw] sm:w-auto snap-start rounded-3xl overflow-hidden text-left cursor-pointer ${
                i % 3 === 0 ? "aspect-[3/4]" : "aspect-[3/4] sm:aspect-[4/5]"
              }`}
            >
              <img src={tr.img} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.05]" />
              <div className="absolute inset-0 bg-gradient-to-t from-amber-950/80 via-amber-950/10 to-transparent" />
              <span className="absolute left-4 right-4 bottom-4 flex items-end justify-between gap-2">
                <span className="font-display text-xl sm:text-2xl text-white leading-tight">{fr ? tr.fr : tr.en}</span>
                <span className="w-9 h-9 rounded-full bg-white/15 backdrop-blur flex items-center justify-center text-white group-hover:bg-yellow-500 group-hover:text-amber-950 transition-colors shrink-0">
                  <ArrowUpRight className="w-4 h-4" />
                </span>
              </span>
            </motion.button>
          ))}
        </div>
      </section>

      {/* ───────────────────────── How it works ───────────────────────── */}
      <section id="how" className="bg-white border-y border-amber-900/5 scroll-mt-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-20 sm:py-28 grid lg:grid-cols-12 gap-12">
          <div className="lg:col-span-4">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-orange-700">{fr ? "Comment ça marche" : "How it works"}</p>
            <h2 className="font-display text-4xl sm:text-5xl text-amber-950 mt-3 leading-[1.05]">
              {fr ? "Simple comme un coup de fil." : "As simple as a phone call."}
            </h2>
            <p className="mt-5 text-amber-900/70 leading-relaxed">
              {fr
                ? "Pas de commission cachée, pas de jargon. Vous trouvez, vous discutez, vous décidez."
                : "No hidden fees, no jargon. You find, you talk, you decide."}
            </p>
          </div>
          <ol className="lg:col-span-8 grid sm:grid-cols-3 gap-8 sm:gap-6">
            {steps.map((s, i) => (
              <motion.li
                key={i}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.4 }}
                transition={{ duration: 0.5, delay: i * 0.1 }}
                className="relative pt-6 border-t-2 border-amber-950"
              >
                <span className="font-display text-6xl text-yellow-500/90 leading-none">0{i + 1}</span>
                <h3 className="mt-4 text-lg font-bold text-amber-950">{s.t}</h3>
                <p className="mt-2 text-sm text-amber-900/70 leading-relaxed">{s.d}</p>
              </motion.li>
            ))}
          </ol>
        </div>
      </section>

      {/* ───────────────────────── Two sides ───────────────────────── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-8 py-20 sm:py-28 grid md:grid-cols-2 gap-5">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          className="rounded-[2rem] bg-yellow-100/70 p-8 sm:p-10 flex flex-col"
        >
          <Search className="w-7 h-7 text-amber-950" />
          <h3 className="font-display text-3xl text-amber-950 mt-6">{fr ? "Besoin d'un coup de main ?" : "Need a hand?"}</h3>
          <p className="mt-3 text-amber-900/75 leading-relaxed flex-1">
            {fr
              ? "Parcourez les prestataires de votre ville par métier ou par quartier, comparez les avis, réservez en quelques gestes."
              : "Browse providers in your city by trade or neighbourhood, compare reviews, and book in a few taps."}
          </p>
          <button onClick={() => explore()} className="mt-8 self-start inline-flex items-center gap-2 bg-amber-950 text-white font-semibold px-5 py-3 rounded-full hover:bg-amber-900 cursor-pointer transition-colors">
            {fr ? "Trouver un prestataire" : "Find a provider"} <ArrowRight className="w-4 h-4" />
          </button>
        </motion.div>
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ delay: 0.08 }}
          className="rounded-[2rem] bg-amber-950 text-white p-8 sm:p-10 flex flex-col weave"
        >
          <Sparkles className="w-7 h-7 text-yellow-400" />
          <h3 className="font-display text-3xl mt-6">{fr ? "Vous avez un savoir-faire ?" : "Got a skill?"}</h3>
          <p className="mt-3 text-amber-100/80 leading-relaxed flex-1">
            {fr
              ? "Créez votre profil gratuitement, faites-vous connaître dans votre ville et laissez vos clients parler pour vous."
              : "Create a free profile, get known in your city, and let happy clients speak for you."}
          </p>
          <button onClick={onGetStarted} className="mt-8 self-start inline-flex items-center gap-2 bg-[#E8A317] text-amber-950 font-semibold px-5 py-3 rounded-full hover:bg-[#F2B840] cursor-pointer transition-colors">
            {fr ? "Proposer mes services" : "Offer my services"} <ArrowRight className="w-4 h-4" />
          </button>
        </motion.div>
      </section>

      {/* ───────────────────────── Trust ───────────────────────── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-8 pb-20 sm:pb-28">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-px bg-amber-900/10 rounded-3xl overflow-hidden ring-1 ring-amber-900/10">
          {trust.map((it, i) => (
            <div key={i} className="bg-[#F7F4EC] p-7">
              <it.icon className="w-6 h-6 text-orange-700" />
              <h4 className="mt-5 font-bold text-amber-950">{it.t}</h4>
              <p className="mt-1.5 text-sm text-amber-900/70 leading-relaxed">{it.d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ───────────────────────── Download ───────────────────────── */}
      <section id="download" className="relative bg-amber-950 text-white overflow-hidden scroll-mt-16">
        <div className="absolute inset-0 weave opacity-70 pointer-events-none" />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-8 py-20 sm:py-28 grid lg:grid-cols-2 gap-14 items-center">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-yellow-400">{fr ? "Application mobile" : "Mobile app"}</p>
            <h2 className="font-display text-4xl sm:text-5xl mt-3 leading-[1.05]">
              {fr ? "Votre village, dans votre poche." : "Your village, in your pocket."}
            </h2>
            <p className="mt-5 text-amber-100/75 leading-relaxed max-w-lg">
              {fr
                ? "Recevez les messages de vos prestataires, suivez vos réservations et retrouvez vos favoris — même avec une connexion lente."
                : "Get messages from providers, track your bookings and keep your favourites close — even on a slow connection."}
            </p>
            <ul className="mt-7 space-y-3 text-sm text-amber-50/90">
              {(fr
                ? ["Installation légère, moins de 5 Mo", "Notifications pour chaque nouvelle réponse", "Fonctionne aussi hors connexion pour la consultation"]
                : ["Lightweight install, under 5 MB", "Notifications for every new reply", "Works offline for browsing what you've seen"]
              ).map((x) => (
                <li key={x} className="flex items-center gap-3">
                  <ShieldCheck className="w-4 h-4 text-yellow-400 shrink-0" /> {x}
                </li>
              ))}
            </ul>
            <AppDownloadButtons lang={lang} tone="dark" className="mt-9" />
          </div>

          {/* CSS phone — shows the real app structure, themed to the chosen city */}
          <div className="relative flex justify-center lg:justify-end">
            <div className="absolute w-72 h-72 rounded-full bg-yellow-500/20 blur-3xl -top-6 right-10 pointer-events-none" />
            <motion.div
              initial={{ opacity: 0, y: 30, rotate: -2 }}
              whileInView={{ opacity: 1, y: 0, rotate: -4 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
              className="relative w-[270px] h-[550px] rounded-[2.75rem] bg-[#0A1A13] p-2.5 shadow-2xl ring-1 ring-white/10"
            >
              <div className="absolute top-3 left-1/2 -translate-x-1/2 w-24 h-6 rounded-full bg-black z-10" />
              <div className="w-full h-full rounded-[2.2rem] bg-[#F5F1E6] overflow-hidden text-amber-950 flex flex-col">
                <div className="pt-10 px-4 pb-3 bg-white">
                  <div className="flex items-center justify-between">
                    <span className="font-display text-base">One Village</span>
                    <span className="text-[10px] font-semibold bg-amber-50 border border-amber-200 rounded-full px-2 py-1 flex items-center gap-1">
                      📍 {city === ALL_CITIES ? "Yaoundé" : city}
                    </span>
                  </div>
                  <div className="mt-3 flex items-center gap-2 bg-[#F5F1E6] rounded-xl px-3 py-2 text-[11px] text-amber-700/60">
                    <Search className="w-3.5 h-3.5" /> {fr ? "Plombier, coiffure…" : "Plumber, hair…"}
                  </div>
                </div>
                <div className="px-4 py-3 grid grid-cols-4 gap-2">
                  {["🔧", "✂️", "🏍️", "📚", "🌱", "🧹", "🩺", "🧱"].map((e, i) => (
                    <div key={i} className="aspect-square rounded-xl bg-white flex items-center justify-center text-lg ring-1 ring-amber-900/5">
                      {e}
                    </div>
                  ))}
                </div>
                <div className="px-4 space-y-2.5 flex-1">
                  {[
                    { img: imgHair, n: "Aïcha M.", r: fr ? "Coiffure" : "Hair", p: "3 000 F" },
                    { img: imgPlumber, n: "Serge T.", r: fr ? "Plomberie" : "Plumbing", p: "7 500 F" },
                    { img: imgCarpenter, n: "Moïse K.", r: fr ? "Menuiserie" : "Carpentry", p: "10 000 F" },
                  ].map((c) => (
                    <div key={c.n} className="flex items-center gap-2.5 bg-white rounded-xl p-2 ring-1 ring-amber-900/5">
                      <img src={c.img} alt="" className="w-9 h-9 rounded-lg object-cover" />
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] font-bold flex items-center gap-1">
                          {c.n} <BadgeCheck className="w-3 h-3 text-amber-600" />
                        </p>
                        <p className="text-[10px] text-amber-700/70">{c.r} · ★ 4.8</p>
                      </div>
                      <span className="text-[10px] font-mono">{c.p}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-auto bg-white border-t border-amber-100 px-5 py-3 flex justify-between text-amber-700/60">
                  {["⌂", "◎", "+", "✉", "☺"].map((g, i) => (
                    <span key={i} className={`text-sm ${i === 2 ? "w-8 h-8 -mt-5 rounded-full bg-amber-950 text-white flex items-center justify-center" : ""}`}>
                      {g}
                    </span>
                  ))}
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* ───────────────────────── Cities by region ───────────────────────── */}
      <section id="cities" className="max-w-7xl mx-auto px-4 sm:px-8 py-20 sm:py-28 scroll-mt-16">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-orange-700">{fr ? "10 régions" : "10 regions"}</p>
          <h2 className="font-display text-4xl sm:text-5xl text-amber-950 mt-3 leading-[1.05]">
            {fr ? "De Kousséri à Kribi, une seule communauté." : "From Kousséri to Kribi, one community."}
          </h2>
          <p className="mt-5 text-amber-900/70 leading-relaxed">
            {fr
              ? "Inscrivez-vous avec votre ville de résidence : vous voyez d'abord ce qui est proche de vous, et vous pouvez explorer tout le pays."
              : "Sign up with the city you live in: you'll see what's near you first, and can still explore the whole country."}
          </p>
        </div>
        <div className="mt-12 grid sm:grid-cols-2 lg:grid-cols-5 gap-x-8 gap-y-10">
          {regions.map(({ region, cities }) => (
            <div key={region.id}>
              <h3 className="text-sm font-bold text-amber-950 pb-2 border-b border-amber-900/15">{fr ? region.nameFR : region.nameEN}</h3>
              <ul className="mt-3 space-y-1.5">
                {cities.slice(0, 5).map((c) => (
                  <li key={c.name}>
                    <button
                      onClick={() => {
                        setActiveCity(c.name);
                        explore();
                      }}
                      className={`text-sm link-draw cursor-pointer ${c.name === city ? "text-orange-700 font-semibold" : "text-amber-900/75 hover:text-amber-950"}`}
                    >
                      {c.name}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* ───────────────────────── Closing CTA ───────────────────────── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-8 pb-20">
        <div className="rounded-[2rem] bg-orange-700 text-white px-8 sm:px-14 py-14 sm:py-16 flex flex-col lg:flex-row lg:items-center justify-between gap-8 relative overflow-hidden">
          <div className="absolute inset-0 weave pointer-events-none" />
          <h2 className="relative font-display text-3xl sm:text-5xl leading-[1.05] max-w-2xl">
            {fr ? `On est ensemble${city === ALL_CITIES ? "" : `, ${city}`}.` : `We're in this together${city === ALL_CITIES ? "" : `, ${city}`}.`}
          </h2>
          <div className="relative flex flex-col sm:flex-row gap-3">
            <button onClick={onGetStarted} className="inline-flex items-center justify-center gap-2 bg-white text-amber-950 font-semibold px-6 py-3.5 rounded-full hover:bg-amber-50 cursor-pointer transition-colors">
              {fr ? "Créer mon compte" : "Create my account"} <ArrowRight className="w-4 h-4" />
            </button>
            <button onClick={() => explore()} className="inline-flex items-center justify-center gap-2 border border-white/40 text-white font-semibold px-6 py-3.5 rounded-full hover:bg-white/10 cursor-pointer transition-colors">
              {fr ? "Explorer sans compte" : "Explore as a guest"}
            </button>
          </div>
        </div>
      </section>

      {/* ───────────────────────── Footer ───────────────────────── */}
      <footer className="border-t border-amber-900/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 text-sm text-amber-900/70">
          <div className="flex items-center gap-2.5">
            <img src={brandLogo} alt="" className="w-8 h-8 rounded-lg object-contain bg-white ring-1 ring-amber-900/10" />
            <span>
              <span className="font-display text-amber-950 text-base">One Village</span>
              <span className="block text-xs">{fr ? `Services de confiance, ${cityLabel}.` : `Trusted local services, ${cityLabel}.`}</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <button onClick={() => scrollTo("download")} className="inline-flex items-center gap-1.5 link-draw cursor-pointer">
              <Smartphone className="w-4 h-4" /> {fr ? "Télécharger l'app" : "Get the app"}
            </button>
            <button onClick={() => setLang(fr ? "en" : "fr")} className="link-draw cursor-pointer">{fr ? "English" : "Français"}</button>
            <span>© {new Date().getFullYear()} One Village · {fr ? "Fait au Cameroun" : "Made in Cameroon"}</span>
          </div>
        </div>
        <div className="tricolor-rule" />
      </footer>
    </div>
  );
}
