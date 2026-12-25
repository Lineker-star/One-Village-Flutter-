/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "motion/react";
import { ServiceProvider, ServiceCategory, UserProfile } from "./types.ts";
import { BERTOUA_NEIGHBORHOODS, CATEGORY_DETAILS, SUB_CATEGORIES } from "./data/bertouaData.ts";
import ServiceCard from "./components/ServiceCard.tsx";
import RecentlyViewedStrip from "./components/RecentlyViewedStrip.tsx";
import { recordProviderView } from "./lib/recentProviders.ts";
import InstallAppButton from "./components/InstallAppButton.tsx";
import BottomNav from "./components/BottomNav.tsx";
import type { NavView } from "./components/BottomNav.tsx";
import { DesktopSidebar, DesktopTopBar, MobileAppBar, MobileMenuSheet, NotificationCenter, LiveToast, VIEW_META, type AppView } from "./components/AppShell.tsx";
import AppDownloadButtons from "./components/AppDownload.tsx";
import { addInboxItem, showSystemNotification, syncPushSubscription, disablePushForDevice, installNotificationBridges, type InboxItem } from "./lib/notifications.ts";
import PwaUpdateBanner from "./components/PwaUpdateBanner.tsx";
import { isMedianApp, isInstalledApp } from "./lib/platform.ts";
import { requestPushPermission, loginPushUser, logoutPushUser, registerPushTapHandler } from "./lib/push.ts";
import { navigateToIntent } from "./lib/deepLinks.ts";
import { passwordHint, passwordProblem } from "./lib/passwordPolicy.ts";
import { noteIncoming, refreshChatUnread, resetChatUnread, useChatUnreadTotal } from "./lib/chatInbox.ts";
import type { MessageTarget } from "./components/MessagesView.tsx";
import PromotedAdsCarousel from "./components/PromotedAdsCarousel.tsx";
import SignInRequired, { takeReturnPath } from "./components/SignInRequired.tsx";
import { MessagesView, AIGuide, BookingModal, OnboardingFlow, ProviderProfile, ProfileSettings, PublicProfessionalProfile, PublicCompanyPage, JobsBrowsePage, JobDetailPage, ProfessionalDirectoryPage } from "./lazyViews.tsx";

// Code-split heavy, route-level components so they (and their large dependencies — recharts in
// AdminDashboard, jspdf + leaflet in ProviderWizard) are downloaded only when actually needed,
// shrinking the initial bundle and speeding up first paint. Lazy components must be rendered
// inside a <Suspense> boundary (see the app shell below).
const ProviderWizard = React.lazy(() => import("./components/ProviderWizard.tsx"));
const AdBoard = React.lazy(() => import("./components/AdBoard.tsx"));
const Dashboard = React.lazy(() => import("./components/Dashboard.tsx"));

// Lightweight placeholder shown while a code-split chunk loads (avoids a blank flash).
function SectionFallback() {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-amber-700 text-sm">
      <span className="w-4 h-4 border-2 border-amber-300 border-t-amber-700 rounded-full animate-spin" />
      <span>Chargement…</span>
    </div>
  );
}
import LandingPage from "./components/LandingPage.tsx";
import { clearLocalUserData } from "./lib/localData.ts";
import { supabaseService, getMyNotices, markNoticeRead } from "./lib/supabase.ts";
import brandLogo from "./assets/images/one_village_logo_1784027088635.jpg";
import ErrorBoundary from "./components/ErrorBoundary.tsx";
import CityChip, { CityPickerSheet, CitySelectField } from "./components/CityPicker.tsx";
import { useActiveCity, setActiveCity, getActiveCity, setHomeCity } from "./lib/city.ts";
import { ALL_CITIES, getNeighborhoodsForCity, sameCity, neighborhoodName, getRegionForCity } from "./data/cameroonCities.ts";
import { useFavorites } from "./lib/favorites.ts";
import { matchesQuery, compareByRating, compareByPrice, rankRating, suggestCategories } from "./lib/browse.ts";
import { trackMemberSeen, trackView, trackVisit } from "./lib/analytics.ts";
import { getTrendingIds } from "./lib/providerStats.ts";
import { useActivityBadges } from "./lib/providerFeatures.ts";
import { routeName } from "./lib/scrub.ts";
import { settleWithin } from "./lib/settleWithin.ts";

import {
  Search,
  PlusCircle,
  MapPin,
  User,
  Globe,
  Sprout,
  Bike,
  Home,
  Baby,
  Hammer,
  Scissors,
  GraduationCap,
  HeartPulse,
  Menu,
  X,
  ShieldCheck,
  CheckCircle,
  XCircle,
  HelpCircle,
  RefreshCw,
  Send,
  AlertTriangle,
  Compass,
  Eye,
  EyeOff,
  Loader2,
  ChevronDown,
  ChevronUp,
  ArrowUpDown,
  Briefcase,
  ClipboardList,
  Settings,
  LogOut,
  UserPlus,
  Sparkles,
  Heart,
  LayoutDashboard,
  LayoutGrid,
  Users,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  Share2,
  MessageSquare,
  ArrowRight,
} from "lucide-react";

// ?view=<tab> on first load (manifest shortcuts, push taps, shared links).
const deepLinkedView = (() => {
  try {
    const v = new URLSearchParams(window.location.search).get("view");
    return v && ["browse", "ai", "ads", "jobs", "professionals", "dashboard", "messages"].includes(v) ? v : null;
  } catch {
    return null;
  }
})();

// ?providerId=<id> (a provider's shared link) opens that provider's profile, even signed out.
const deepLinkedProvider = (() => {
  try {
    return new URLSearchParams(window.location.search).get("providerId");
  } catch {
    return null;
  }
})();

// ?view=messages&thread=<chatId> (chat push notifications) opens that conversation.
const deepLinkedThread = (() => {
  try {
    const id = new URLSearchParams(window.location.search).get("thread");
    return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
})();

// "Explore first": a signed-out visitor who skips the welcome / sign-in screen keeps browsing for
// the rest of this session (tab or app run); the next launch greets them with it again.
const GUEST_KEY = "ov_guest_session";
const isGuestSession = () => {
  try { return sessionStorage.getItem(GUEST_KEY) === "1"; } catch { return false; }
};
const setGuestSession = (on: boolean) => {
  try { on ? sessionStorage.setItem(GUEST_KEY, "1") : sessionStorage.removeItem(GUEST_KEY); } catch { /* ignore */ }
};

export default function App() {
  const [lang, setLang] = useState<"fr" | "en">("fr");
  const [activeView, setActiveView] = useState<"browse" | "ai" | "ads" | "jobs" | "professionals" | "dashboard" | "messages">((deepLinkedView as any) || "browse");
  // Nationwide: everything is scoped to the user's active city (or all of Cameroon).
  const activeCity = useActiveCity();
  const isAllCities = activeCity === ALL_CITIES;
  const cityName = isAllCities ? (lang === "fr" ? "tout le Cameroun" : "all of Cameroon") : activeCity;
  const cityIn = isAllCities ? (lang === "fr" ? "partout au Cameroun" : "across Cameroon") : (lang === "fr" ? `à ${activeCity}` : `in ${activeCity}`);
  const [showCityPrompt, setShowCityPrompt] = useState(false);
  const favoriteIds = useFavorites();
  const [showSavedOnly, setShowSavedOnly] = useState(false);
  // "Actifs cette semaine" filter: only providers with the active badge.
  const [showActiveOnly, setShowActiveOnly] = useState(false);

  // Native-feeling transitions between the main tabs (Median-wrapped mobile only — see
  // isMedianApp(); a no-op transition elsewhere leaves the desktop/browser PWA experience exactly
  // as it was). This app has no router (activeView is a plain state switch, not a URL change), so
  // there's no history stack to read direction from — instead, direction is inferred by comparing
  // the new view's position in a fixed left-to-right order against the previous one, same idea as
  // how a native tab bar knows push (forward) vs pop (back).
  const isMedian = isMedianApp();
  const VIEW_ORDER = ["browse", "ai", "ads", "jobs", "professionals", "messages", "dashboard"] as const;
  const prevViewRef = useRef(activeView);
  const [navDirection, setNavDirection] = useState(1);
  useEffect(() => {
    const prevIndex = VIEW_ORDER.indexOf(prevViewRef.current);
    const nextIndex = VIEW_ORDER.indexOf(activeView);
    setNavDirection(nextIndex >= prevIndex ? 1 : -1);
    prevViewRef.current = activeView;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeView]);
  void isMedian;
  const viewTransitionVariants = {
    enter: (direction: number) => ({ opacity: 0, x: direction > 0 ? 18 : -18 }),
    center: { opacity: 1, x: 0 },
    exit: (direction: number) => ({ opacity: 0, x: direction > 0 ? -18 : 18 }),
  };

  // Public professional-profile route: a plain "/pro/<userId>" path check, not a full router (this
  // app has none) — computed once from the URL at first render. See the early return further down
  // that renders PublicProfessionalProfile standalone when this is set.
  const [proProfileUserId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const match = window.location.pathname.match(/^\/pro\/([^/]+)\/?$/);
    return match ? decodeURIComponent(match[1]) : null;
  });

  // Public company-page route: "/company/<id>", same plain path-check approach as above. Unlike
  // the professional-profile route, this one needs to know currentUser (to show owner-only
  // edit/delete controls), so its early return sits after the session check instead of before it.
  const [companyPageId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const match = window.location.pathname.match(/^\/company\/([^/]+)\/?$/);
    return match ? decodeURIComponent(match[1]) : null;
  });

  // Public job-posting route: "/job/<id>" — same approach as companyPageId (needs currentUser to
  // know if the viewer is the poster or has already applied).
  const [jobPageId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const match = window.location.pathname.match(/^\/job\/([^/]+)\/?$/);
    return match ? decodeURIComponent(match[1]) : null;
  });

  // Auth state
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authTab, setAuthTab] = useState<"signin" | "signup">("signin");

  // Sign In / Sign Up form states
  const [authRole, setAuthRole] = useState<"client" | "provider">("client");
  const [authName, setAuthName] = useState("");
  const [authPhone, setAuthPhone] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authCity, setAuthCity] = useState<string>(() => {
    const c = getActiveCity();
    return c === ALL_CITIES ? "" : c;
  });
  const [authNeighborhood, setAuthNeighborhood] = useState("");
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Email OTP verification gate (Step: signup email verification). pendingOtpEmail being non-null
  // is what switches the auth modal from the signin/signup tabs to the "enter your code" screen —
  // set right after a fresh signup that needs confirming, or when a sign-in attempt bounces off an
  // unconfirmed account.
  // Supabase's actual OTP code length isn't fixed (this project's dashboard sends 8 digits; other
  // projects may send 6) and isn't configurable from the dashboard, so this only bounds obviously-
  // invalid input rather than assuming a specific length — never truncate a real code.
  const OTP_MIN_LENGTH = 6;
  const OTP_MAX_LENGTH = 10;
  const [pendingOtpEmail, setPendingOtpEmail] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [otpSubmitting, setOtpSubmitting] = useState(false);
  const [otpResendCooldown, setOtpResendCooldown] = useState(0);

  // First-time Google (or any future OAuth provider) sign-in role picker — see roleConfirmed on
  // UserProfile. Separate error/submitting state from the auth modal's since this screen renders in
  // the main body (currentUser is already set), not inside showAuthModal.
  const [roleConfirmSubmitting, setRoleConfirmSubmitting] = useState(false);
  const [roleConfirmError, setRoleConfirmError] = useState("");

  // Anonymous usage counts for the admin console (src/lib/analytics.ts): one visit per session,
  // and each screen opened. A shared page (/pro/…, /company/…, /job/…) counts as its own screen.
  useEffect(() => {
    trackVisit(lang, activeCity);
    const shared = routeName(window.location.pathname);
    if (shared !== "app" && shared !== "other") trackView(shared);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { trackView(activeView); }, [activeView]);
  useEffect(() => {
    if (currentUser?.id) trackMemberSeen(currentUser.id);
  }, [currentUser?.id]);

  useEffect(() => {
    if (otpResendCooldown <= 0) return;
    const timer = setTimeout(() => setOtpResendCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [otpResendCooldown]);

  // Intended action storage for authentication funnel
  const [pendingAction, setPendingAction] = useState<{ type: "book" | "chat" | "add_service" | "professional_profile"; provider?: ServiceProvider } | null>(null);

  // Filtering & Search
  const [searchQuery, setSearchQuery] = useState("");
  // A plain string (category slug) rather than the ServiceCategory enum: a provider can belong to
  // an admin-approved DB-only category (e.g. an approved "Autre" suggestion) that has no
  // corresponding enum member — see allCategories below, the live source of truth.
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [selectedNeighborhood, setSelectedNeighborhood] = useState<string>("ALL");
  // Specific trade (see SUB_CATEGORIES) selected via the "show more trades" pill row. Narrows
  // results by keyword-matching the trade's label against name/description/business
  // name/subcategory/custom_description (see matchesSubcategory below).
  const [selectedSubcategory, setSelectedSubcategory] = useState<string | null>(null);
  // Every category that actually exists in service_categories — the 8 "built-in" ones plus any
  // later admin-approved suggestions — fetched live so a newly-approved category (like "Informatique
  // (TIC)") shows up in the filter pills/dropdown without a rebuild. See Item 2 of the
  // service/category sync fixes.
  const [allCategories, setAllCategories] = useState<Array<{ id: number; slug: string; nameFr: string; nameEn: string }>>([]);

  useEffect(() => {
    supabaseService.getAllServiceCategories().then(setAllCategories);
  }, []);

  // Part 1, Item 1: unified search — professional profiles and open job postings, fetched once
  // (same "fetch full list, filter client-side" pattern used by the directory/browse pages) and
  // filtered by searchQuery below alongside filteredProviders, so they can render as their own
  // clearly-labeled result groups rather than merging into the provider list.
  const [allProfessionalProfilesForSearch, setAllProfessionalProfilesForSearch] = useState<Awaited<ReturnType<typeof supabaseService.getAllPublicProfessionalProfiles>>>([]);
  const [allOpenJobsForSearch, setAllOpenJobsForSearch] = useState<Awaited<ReturnType<typeof supabaseService.getOpenJobPostings>>>([]);

  useEffect(() => {
    supabaseService.getOpenJobPostings().then(setAllOpenJobsForSearch);
  }, []);
  // Professional profiles are for members only, so a guest's search does not include them.
  useEffect(() => {
    if (!currentUser?.id) {
      setAllProfessionalProfilesForSearch([]);
      return;
    }
    supabaseService.getAllPublicProfessionalProfiles().then(setAllProfessionalProfilesForSearch);
  }, [currentUser?.id]);

  const [showAllTrades, setShowAllTrades] = useState(false);
  const [sortOption, setSortOption] = useState<"relevance" | "rating" | "newest" | "price_asc" | "price_desc">("relevance");
  // Browse mode: "filtered" is the existing single flat grid (respects the category pill/dropdown);
  // "byCategory" (Item 4) instead groups every approved provider under its category heading, still
  // respecting search/neighborhood but ignoring the single-category pill so all categories show at
  // once.
  const [browseMode, setBrowseMode] = useState<"filtered" | "byCategory">("filtered");

  // AI Search box ("What do you need?")
  const [aiSearchQuery, setAiSearchQuery] = useState("");
  const [aiSearchResult, setAiSearchResult] = useState<{ category: string; explanation: string } | null>(null);
  const [aiSearchError, setAiSearchError] = useState("");
  const [aiSearching, setAiSearching] = useState(false);

  // Providers & DB state
  // `realProviders`: real Supabase-backed public discovery feed (public_provider_cards view) —
  // powers the main searchable/filterable directory grid.
  // Starts from the last list seen on this device so the directory shows instantly (and offline),
  // then refreshes from Supabase.
  const [realProviders, setRealProviders] = useState<ServiceProvider[]>(() => {
    try {
      const cached = JSON.parse(localStorage.getItem("ov_provider_cards") || "null");
      return Array.isArray(cached) ? cached : [];
    } catch {
      return [];
    }
  });

  // Modals / Interventions
  const [activeBookingProvider, setActiveBookingProvider] = useState<ServiceProvider | null>(null);
  // Conversation to open in the Messages view (from a profile, a booking, an ad or a notification).
  const [messageTarget, setMessageTarget] = useState<MessageTarget | null>(() => (deepLinkedThread ? { chatId: deepLinkedThread, nonce: Date.now() } : null));
  const chatUnread = useChatUnreadTotal();
  const openChatWith = (p: ServiceProvider, draft?: string) => {
    setMessageTarget({
      peer: { id: p.id, name: p.name, avatarUrl: (p as any).avatarUrl, phone: p.phone || undefined, whatsapp: p.whatsappNumber || undefined },
      draft,
      nonce: Date.now(),
    });
    setSelectedProviderForProfile(null);
    setShowLandingPage(false);
    setActiveView("messages");
    try { window.scrollTo({ top: 0 }); } catch { /* ignore */ }
  };
  // The assistant links the providers it recommends; open that profile (it may be outside the
  // directory currently loaded, e.g. another city).
  const openProviderById = async (id: string) => {
    let match = realProviders.find((p) => p.id === id);
    if (!match) {
      try { match = (await supabaseService.getPublicProviderCards()).find((p) => p.id === id); } catch { /* offline */ }
    }
    if (!match) return;
    setSelectedProviderForProfile(match);
    setShowLandingPage(false);
    setActiveView("browse");
    try { window.scrollTo({ top: 0 }); } catch { /* ignore */ }
  };
  // Opens a provider's profile and scrolls to the reviews (the profile view loads lazily).
  const openProviderReviews = async (id: string) => {
    await openProviderById(id);
    const started = Date.now();
    const tick = () => {
      const el = document.getElementById("reviews-section");
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      else if (Date.now() - started < 4000) setTimeout(tick, 150);
    };
    setTimeout(tick, 150);
  };
  const openThread = (chatId: string) => {
    setMessageTarget({ chatId, nonce: Date.now() });
    setShowLandingPage(false);
    setActiveView("messages");
  };
  const [showAddServiceModal, setShowAddServiceModal] = useState(false);
  const [showProfileSettings, setShowProfileSettings] = useState(false);
  // Item 2: lets "Créer un Profil Professionnel" CTAs (Explorer menu, directory page) open
  // ProfileSettings directly on its "professional" tab instead of always landing on "personal".
  const [profileSettingsInitialTab, setProfileSettingsInitialTab] = useState<"personal" | "professional" | "companies" | "jobs">("personal");
  const [selectedProviderForProfile, setSelectedProviderForProfile] = useState<ServiceProvider | null>(null);
  // "Vus récemment" on the home page (kept on this device only).
  useEffect(() => {
    if (selectedProviderForProfile?.id) recordProviderView(selectedProviderForProfile.id);
  }, [selectedProviderForProfile?.id]);
  // A search with no results can hand the question to the assistant (pre-filled, not sent).
  const [aiPrefill, setAiPrefill] = useState("");
  useEffect(() => { if (activeView !== "ai") setAiPrefill(""); }, [activeView]);
  const [selectedFilterSection, setSelectedFilterSection] = useState<"none" | "most-rated" | "trending-today" | "trending-week" | "trending-month">("none");
  // Real "Tendances" ranks (server/providerStats.ts): bookings, conversations, contact taps and
  // profile views over the chosen period. Position in the list = rank; unranked providers come after.
  const [trendRanks, setTrendRanks] = useState<Map<string, number>>(new Map());
  // Visibility for active providers: "active this week" and "replies fast" lift a provider in the
  // default orderings (never above an explicit sort the visitor chose).
  const activityBadges = useActivityBadges();
  const activityBoost = (id: string) =>
    (activityBadges.active.has(id) ? 1.25 : 1) * (activityBadges.fast.has(id) ? 1.1 : 1);
  useEffect(() => {
    if (!selectedFilterSection.startsWith("trending-")) return;
    const period = selectedFilterSection.replace("trending-", "") as "today" | "week" | "month";
    let live = true;
    getTrendingIds(period).then((ids) => { if (live) setTrendRanks(new Map(ids.map((id, i) => [id, i]))); });
    return () => { live = false; };
  }, [selectedFilterSection]);

  // Mobile responsiveness
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [realProvidersLoaded, setRealProvidersLoaded] = useState(false);

  // Header redesign (Item 5): desktop dropdowns — "Explorer" groups the four browse/discovery
  // destinations, and the user/settings menu groups language + compact-view + account actions, so
  // the top level only ever shows 1-2 primary actions plus these two dropdown triggers.
  const [exploreMenuOpen, setExploreMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const exploreMenuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);

  // Close either dropdown on an outside click — a mousedown listener (not a full-screen backdrop)
  // so a single click on another header button both closes the menu AND still activates that button.
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (exploreMenuRef.current && !exploreMenuRef.current.contains(e.target as Node)) setExploreMenuOpen(false);
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) setUserMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  // --- SEO / link-preview meta injection -----------------------------------------------
  // This app has no router (activeView is a plain state switch), so search engines and social
  // previews previously always saw the static <title>One Village</title> and the placeholder
  // og:* URLs baked into index.html — the SPA shell is identical for every path. This hook
  // rewrites the document's <title>, meta description and Open Graph / Twitter tags in place
  // whenever the rendered route changes, so deep links (/pro/<id>, /company/<id>, /job/<id>)
  // carry real, meaningful metadata instead of a blank shell. It is a no-op on the server (no
  // document object), so SSR is unaffected; the tags are simply absent until the SPA hydrates.
  const APP_DOMAIN = "https://www.onevillage.site";
  const SEO_DEFAULTS = {
    title: "One Village",
    description:
      "Trouvez des prestataires de confiance a Bertoua. Find trusted service providers in Bertoua.",
    image: `${APP_DOMAIN}/og-image.jpg`,
  };
  useEffect(() => {
    if (typeof document === "undefined") return;
    let title = SEO_DEFAULTS.title;
    let description = SEO_DEFAULTS.description;
    let image = SEO_DEFAULTS.image;
    let url = `${APP_DOMAIN}${window.location.pathname}${window.location.search}`;

    if (proProfileUserId) {
      title = "Profil professionnel - One Village";
      description =
        "Consultez le profil professionnel sur One Village, la marketplace de prestataires a Bertoua.";
    } else if (companyPageId) {
      title = "Entreprise - One Village";
      description =
        "Decouvrez l'entreprise et ses services sur One Village, Bertoua.";
    } else if (jobPageId) {
      title = "Offre d'emploi - One Village";
      description =
        "Consultez cette offre d'emploi et postulez via One Village, Bertoua.";
    } else if (activeView === "ads") {
      title = "Annonces - One Village";
      description =
        "Parcourez les petites announcements et offres promotionnelles de la communaute de Bertoua.";
    } else if (activeView === "ai") {
      title = "Assistant IA - One Village";
      description =
        "Assistant IA One Village : trouvez un service, traduisez, estimez un tarif a Bertoua.";
    } else if (activeView === "jobs") {
      title = "Emplois - One Village";
      description =
        "Trouvez les dernieres offres d'emploi ouvertes a Bertoua et postulez en ligne.";
    } else if (activeView === "professionals") {
      title = "Professionnels - One Village";
      description =
        "Annuaire des prestataires et professionnels de confiance a Bertoua.";
    } else if (activeView === "messages") {
      title = "Messages - One Village";
      description = "Vos conversations avec les prestataires et clients sur One Village.";
    } else if (activeView === "dashboard") {
      title = "Tableau de bord - One Village";
      description =
        "Gerez vos reservations, conversations et profil sur One Village.";
    }

    const setTag = (selector: string, attr: string, value: string) => {
      let el = document.querySelector(selector) as HTMLElement | null;
      if (!el) {
        el = document.createElement("meta");
        if (selector.startsWith("meta[name=")) {
          el.setAttribute("name", selector.slice(11, -2));
        } else if (selector.startsWith("meta[property=")) {
          el.setAttribute("property", selector.slice(16, -2));
        }
        document.head.appendChild(el);
      }
      el.setAttribute(attr, value);
    };

    document.title = title;
    setTag('meta[name="description"]', "content", description);
    setTag('meta[property="og:title"]', "content", title);
    setTag('meta[property="og:description"]', "content", description);
    setTag('meta[property="og:image"]', "content", image);
    setTag('meta[property="og:url"]', "content", url);
    setTag('meta[name="twitter:title"]', "content", title);
    setTag('meta[name="twitter:description"]', "content", description);
    setTag('meta[name="twitter:image"]', "content", image);
  }, [proProfileUserId, companyPageId, jobPageId, activeView]);

  // Compact view: lets logged-in users (any role) collapse the marketing/discovery sections
  // (nav browse/ads tabs, promoted ads carousel, Discovery Dashboard trending blocks) so their own
  // account content is front and center. Persisted across sessions; irrelevant while logged out.
  const [compactView, setCompactView] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem("ov_compact_view") !== "false";
  });

  useEffect(() => {
    window.localStorage.setItem("ov_compact_view", String(compactView));
  }, [compactView]);

  // Public landing page: session-based, not "shown once ever". Shown whenever there is no
  // authenticated session (fresh visit, logged-out browsing, or after logout/session expiry) —
  // see the getSession()/onAuthStateChange effect below, which flips this to false the moment a
  // real session is confirmed and back to true the moment the user logs out. Defaults to true so
  // a guest sees it first; `sessionChecked` gates the initial render so an already-logged-in
  // returning visitor doesn't flash the landing page while the session check is in flight.
  // The installed app (home-screen PWA or Android APK) opens straight into the app, like any native
  // app; the marketing landing page is for first-time web visitors.
  // showLandingPage now drives the full-screen welcome / sign-in screen every signed-out visitor
  // meets first (web and installed app alike), with an "Explore first" way past it.
  const [showLandingPage, setShowLandingPage] = useState(() => !deepLinkedView && !deepLinkedProvider && !isGuestSession());
  // The long marketing page, now only on demand ("About One Village").
  const [showAboutPage, setShowAboutPage] = useState(false);
  const [sessionChecked, setSessionChecked] = useState(false);

  const enterAsGuest = () => {
    setGuestSession(true);
    setShowLandingPage(false);
    setShowAboutPage(false);
    setPendingOtpEmail(null);
    setOtpCode("");
    setErrorMsg("");
    setSuccessMsg("");
    setActiveView("browse");
    try { window.scrollTo({ top: 0 }); } catch { /* ignore */ }
  };

  // Pagination (Phase 14 requirement)
  const [currentPage, setCurrentPage] = useState(1);
  const providersPerPage = 12;

  // A neighbourhood only makes sense inside its city.
  useEffect(() => {
    setSelectedNeighborhood("ALL");
  }, [activeCity]);

  // Reset pagination on filter/search change
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedCategory, selectedNeighborhood, selectedSubcategory, searchQuery, selectedFilterSection, sortOption, activeCity, showSavedOnly]);

  // Load the real Supabase session on mount, then keep currentUser in sync with it
  // (covers page refresh, login/logout in another tab, and token expiry) instead of localStorage.
  // Also drives showLandingPage: a confirmed session hides it, and it's what onAuthStateChange
  // uses below to bring it back the moment the user logs out.
  useEffect(() => {
    let active = true;

    // Never wait more than 8 seconds: on a stalled connection the screen would stay empty. If the
    // session shows up later, onAuthStateChange below still signs the user in.
    settleWithin(supabaseService.getSession(), 8000, null).then((user) => {
      if (!active) return;
      setSessionChecked(true);
      if (!user) return;
      setCurrentUser(user);
      setShowLandingPage(false);
    });

    const unsubscribe = supabaseService.onAuthStateChange((user) => {
      if (!active) return;
      // Back to the members-only page (profile or company) that asked this visitor to sign in.
      if (user) {
        const back = takeReturnPath();
        if (back) {
          window.location.replace(back);
          return;
        }
      }
      setCurrentUser(user);
      if (!user && !deepLinkedView) {
        setActiveView("browse");
      }
      // Session-based landing page visibility: signing in dismisses it; signing out brings it
      // back on the website — but never inside the installed app or on a ?view= deep link
      // (manifest shortcuts, notification taps), which should open the app itself.
      setShowLandingPage(!user && !isGuestSession() && !deepLinkedView && !deepLinkedProvider);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Adopt the signed-in user's home city as the active city (once per login). Users who signed up
  // before One Village went nationwide have no city yet — ask them once.
  const syncedCityForUser = useRef<string | null>(null);
  useEffect(() => {
    setHomeCity(currentUser?.city);
    if (!currentUser || syncedCityForUser.current === currentUser.id) return;
    syncedCityForUser.current = currentUser.id;
    if (currentUser.city) {
      setActiveCity(currentUser.city);
    } else if (currentUser.roleConfirmed !== false && currentUser.role !== "admin") {
      setShowCityPrompt(true);
    }
  }, [currentUser?.id, currentUser?.city]);

  const saveHomeCity = async (city: string) => {
    setActiveCity(city);
    if (!currentUser) return;
    try {
      const updated = await supabaseService.updateUserProfile({ city });
      setCurrentUser(updated);
    } catch (err) {
      console.error("Failed to save home city:", err);
      setCurrentUser({ ...currentUser, city });
    }
  };

  // Median push notifications (mobile/Median-wrapped context only — no-ops entirely elsewhere,
  // see isMedianApp()). Associating the device with the user id happens as soon as we know who
  // they are (silent, no native prompt); the actual OS permission prompt waits until onboarding is
  // complete, matching "request at an appropriate point, not immediately on cold start" rather than
  // firing it the instant a brand-new signup lands.
  useEffect(() => {
    if (!currentUser) return;
    loginPushUser(currentUser.id);
    if (isMedian && currentUser.onboarding_completed) {
      requestPushPermission(currentUser.id);
      supabaseService.registerPushSubscription(currentUser.id);
    }
    // Web Push: never prompt on load (browsers penalise that, iOS forbids it). If permission was
    // already granted, silently (re)bind this device to the signed-in user. The prompt itself is
    // offered from the notification centre, on a tap.
    supabaseService.getAccessToken().then((token) => syncPushSubscription(token));
    // Live in-app alerts (and OS notifications when the app is in the background).
    refreshChatUnread(currentUser.id).catch(() => {});
    // Realtime can miss rows while the app sleeps in the background: recount when it comes back.
    const uid = currentUser.id;
    const onVisible = () => { if (document.visibilityState === "visible") refreshChatUnread(uid).catch(() => {}); };
    document.addEventListener("visibilitychange", onVisible);
    const off = supabaseService.subscribeToLiveAlerts(currentUser.id, (a) => {
      if (a.kind === "chat") {
        const chatId = a.groupKey.replace(/^chat-/, "");
        // Already reading that conversation: no badge, no toast, no notification.
        if (!noteIncoming(chatId)) return;
        addInboxItem({ id: `chat:${a.id}`, title: a.title, body: a.body, kind: "chat", view: "messages", groupKey: a.groupKey });
        showSystemNotification(a.title, a.body, { activeView: "messages", chatId, groupKey: a.groupKey });
        return;
      }
      addInboxItem({ id: `${a.kind}:${a.id}`, title: a.title, body: a.body, kind: a.kind, view: "dashboard", groupKey: a.groupKey });
      showSystemNotification(a.title, a.body, { activeView: "dashboard", groupKey: a.groupKey });
    });
    return () => { off(); document.removeEventListener("visibilitychange", onVisible); resetChatUnread(); };
  }, [currentUser?.id, currentUser?.onboarding_completed]);

  // Messages from the One Village team (account inbox, e.g. "complete your verification"): pulled on
  // sign-in and whenever the app comes back to the foreground, so they reach every device.
  useEffect(() => {
    if (!currentUser?.id) return;
    let stopped = false;
    const sync = () => getMyNotices().then((rows) => {
      if (stopped) return;
      rows.filter((n) => !n.readAt).reverse().forEach((n) =>
        addInboxItem({ id: `notice:${n.id}`, title: n.title, body: n.body, kind: "system", view: n.view || "dashboard" }));
    }).catch(() => {});
    sync();
    const onVisible = () => { if (document.visibilityState === "visible") sync(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { stopped = true; document.removeEventListener("visibilitychange", onVisible); };
  }, [currentUser?.id]);

  // Taps on push / local notifications (service worker → page, Capacitor → page).
  useEffect(() => {
    installNotificationBridges((data) => {
      const views = ["browse", "ai", "ads", "jobs", "professionals", "dashboard", "messages"];
      if (data.kind === "chat" && typeof data.chatId === "string") {
        openThread(data.chatId);
      } else if (typeof data.activeView === "string" && views.includes(data.activeView)) {
        setShowLandingPage(false);
        setActiveView(data.activeView as any);
      } else if (typeof data.url === "string" && data.url.startsWith("/") && data.url !== "/") {
        window.location.href = data.url;
      }
    });
  }, []);

  // Notification-tap deep-linking (see src/lib/push.ts + server.ts's /api/admin/push/send, which
  // attaches this same "activeView" key to the notification's data payload). Registered once,
  // unconditionally — registerPushTapHandler itself no-ops outside supported runtimes. The handler
  // now receives a normalized DeepLinkIntent plus the raw payload; we honor the legacy activeView /
  // path fields AND route any structured intent through the central deep-link navigator.
  useEffect(() => {
    registerPushTapHandler((intent, data) => {
      const validViews = ["browse", "ai", "ads", "jobs", "professionals", "dashboard", "messages"] as const;
      if (data.kind === "chat" && typeof data.chatId === "string") {
        openThread(data.chatId);
      } else if (typeof data.activeView === "string" && (validViews as readonly string[]).includes(data.activeView)) {
        setShowLandingPage(false);
        setActiveView(data.activeView as typeof validViews[number]);
      } else if (typeof data.path === "string") {
        window.location.href = data.path;
      } else if (intent && intent.type !== "unknown") {
        // Central routing for provider/job/company/view/chat/referral intents.
        navigateToIntent(intent);
      }
    });
  }, []);

  // React to in-app deep-link navigation events (dispatched by deepLinks.navigateToIntent for
  // warm navigations that don't require a full page load — e.g. a push tap while the app is open).
  useEffect(() => {
    const onNav = (e: any) => {
      const intent = e?.detail?.intent;
      if (intent?.type === "view") {
        setShowLandingPage(false);
        setActiveView(intent.view as any);
      }
    };
    window.addEventListener("ov:navigate", onNav as any);
    return () => window.removeEventListener("ov:navigate", onNav as any);
  }, []);

  const t = {
    fr: {
      appName: "ONE VILLAGE",
      appTagline: "Services de confiance, près de chez vous",
      searchPlaceholder: "Rechercher un maçon, moto-taxi, couturier...",
      allCategories: "Toutes les catégories",
      allNeighborhoods: isAllCities ? "Tous les quartiers" : `Tous les quartiers de ${activeCity}`,
      becomeProviderBtn: "Proposer un Service",
      browseTitle: "Trouver un Prestataire de Confiance",
      noProviders: `Aucun prestataire ne correspond à vos filtres ${cityIn}.`,
      sidebarTitle: "Sagesse Locale AI",
      navBrowse: "Découvrir les Services",
      navAds: "Entraide & Annonces",
      navJobs: "Offres d'Emploi",
      navProfessionals: "Profils Professionnels",
      navDashboard: "Mon Tableau de Bord",
      navAdmin: "Console Admin",
      getServiceAppBar: "Obtenir un Service",
      signIn: "Connexion",
      signUp: "S'inscrire",
      logout: "Se déconnecter",
      trendingTitle: "Populaire cette semaine",
      trendingSubtitle: `Les prestataires les plus sollicités ${cityIn} en ce moment.`,
      aiSearchTitle: "Décrivez votre besoin, on trouve le bon métier",
      aiSearchPlaceholder: "Décrivez votre panne ou besoin (ex: mon frigo ne refroidit plus)...",
      aiSearchBtn: "Analyse Locale AI",
      aiSearchSuccess: "Catégorie suggérée :",
    },
    en: {
      appName: "ONE VILLAGE",
      appTagline: "Trusted local services, close to home",
      searchPlaceholder: "Search for a mason, moto-taxi, tailor...",
      allCategories: "All categories",
      allNeighborhoods: isAllCities ? "All neighborhoods" : `All neighborhoods in ${activeCity}`,
      becomeProviderBtn: "Offer a Service",
      browseTitle: "Find a Trusted Provider",
      noProviders: `No providers match your filters ${cityIn}.`,
      sidebarTitle: "Local Wisdom AI",
      navBrowse: "Discover Services",
      navAds: "Community Ads",
      navJobs: "Job Opportunities",
      navProfessionals: "Professional Profiles",
      navDashboard: "My Dashboard",
      navAdmin: "Admin Console",
      getServiceAppBar: "Get Service",
      signIn: "Sign In",
      signUp: "Sign Up",
      logout: "Log Out",
      trendingTitle: "Trending this week",
      trendingSubtitle: `The most requested providers ${cityIn} right now.`,
      aiSearchTitle: "Describe what you need, we'll find the right trade",
      aiSearchPlaceholder: "Describe your trouble or need (e.g. my fridge is not cooling)...",
      aiSearchBtn: "Local AI Match",
      aiSearchSuccess: "Suggested Category:",
    }
  }[lang];

  // Fetch the real Supabase-backed public discovery feed for the main browse/search grid.
  const fetchRealProviders = async () => {
    try {
      const cards = await supabaseService.getPublicProviderCards();
      // The public view only ever returns approved rows, so a provider awaiting approval won't see
      // their own pending listing there — fetch and prepend it so they can preview their card.
      if (currentUser?.role === "provider" && !cards.some((p) => p.id === currentUser.id)) {
        const own = await supabaseService.getProviderFullRecord(currentUser.id);
        if (own) cards.unshift(own);
      }
      setRealProviders(cards);
      try {
        // Only the public directory (never the signed-in provider's own pending record).
        localStorage.setItem("ov_provider_cards", JSON.stringify(cards.filter((p) => p.verified || p.status === "approved").slice(0, 300)));
        localStorage.removeItem("onevillage_providers_cache"); // old demo-data cache
      } catch { /* storage full or disabled */ }
    } catch (err) {
      console.error("Error fetching real providers:", err);
    } finally {
      setRealProvidersLoaded(true);
    }
  };

  useEffect(() => {
    fetchRealProviders();
  }, [currentUser]);

  // Connects a public professional profile's "view service provider profile" link
  // (/?providerId=<id>) back into the app: once realProviders has loaded, open that provider's
  // profile directly. Guarded with a ref so it only ever fires once per page load, not every time
  // realProviders refreshes for unrelated reasons (e.g. after a booking).
  const consumedProviderIdParam = useRef(false);
  useEffect(() => {
    if (consumedProviderIdParam.current || realProviders.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const providerId = params.get("providerId");
    if (!providerId) return;
    const match = realProviders.find((p) => p.id === providerId);
    if (match) {
      setSelectedProviderForProfile(match);
      setShowLandingPage(false);
      setActiveView("browse");
      consumedProviderIdParam.current = true;
      // Drop the param from the URL so a later refresh/share of the link doesn't re-trigger this.
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [realProviders]);

  // Handle AI Search category match
  const handleAISearch = async () => {
    if (!aiSearchQuery.trim()) return;
    setAiSearching(true);
    setAiSearchResult(null);
    setAiSearchError("");
    try {
      const res = await fetch("/api/ai-search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: aiSearchQuery, lang }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.category) {
          setAiSearchResult({
            category: data.category,
            explanation: data.explanation,
          });
          setSelectedCategory(data.category);
        } else {
          setAiSearchError(
            lang === "fr"
              ? "Aucune catégorie précise trouvée pour cette recherche — essayez de reformuler ou parcourez toutes les catégories ci-dessous."
              : "No specific category found for that search — try rephrasing, or browse all categories below."
          );
        }
      } else {
        setAiSearchError(
          lang === "fr"
            ? "L'assistant n'a pas pu répondre pour le moment. Réessayez dans un instant."
            : "The assistant couldn't respond right now. Please try again in a moment."
        );
      }
    } catch (err) {
      console.error("AI Search failed:", err);
      setAiSearchError(
        lang === "fr"
          ? "Impossible de contacter l'assistant. Vérifiez votre connexion et réessayez."
          : "Couldn't reach the assistant. Check your connection and try again."
      );
    } finally {
      setAiSearching(false);
    }
  };

  // Auth gate function
  const triggerAuthFunnel = (type: "book" | "chat" | "add_service" | "professional_profile", provider?: ServiceProvider) => {
    setPendingAction({ type, provider });
    setAuthTab("signin");
    setErrorMsg("");
    setSuccessMsg("");
    setShowAuthModal(true);
  };

  // Complete pending action post-auth
  const executePendingAction = (user: UserProfile) => {
    if (!pendingAction) return;
    if (pendingAction.type === "book" && pendingAction.provider) {
      setActiveBookingProvider(pendingAction.provider);
    } else if (pendingAction.type === "chat" && pendingAction.provider) {
      openChatWith(pendingAction.provider);
    } else if (pendingAction.type === "add_service") {
      setShowAddServiceModal(true);
    } else if (pendingAction.type === "professional_profile") {
      setProfileSettingsInitialTab("professional");
      setShowProfileSettings(true);
    }
    setPendingAction(null);
  };

  // Sign up with real Supabase email + password auth. Phone is collected here too, but only
  // ever stored as profile data — never used as a login credential (no SMS provider is set up).
  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");

    if (!authName.trim() || !authEmail.trim() || !authPassword) {
      setErrorMsg(lang === "fr" ? "Veuillez remplir tous les champs requis." : "Please fill in all required fields.");
      return;
    }
    if (!authCity.trim()) {
      setErrorMsg(lang === "fr" ? "Choisissez votre ville de résidence." : "Please choose the city you live in.");
      return;
    }
    const weakPassword = passwordProblem(authPassword, lang === "en" ? "en" : "fr");
    if (weakPassword) {
      setErrorMsg(weakPassword);
      return;
    }

    setAuthSubmitting(true);
    try {
      const signupEmail = authEmail.trim();
      const res = await supabaseService.signUp({
        email: signupEmail,
        password: authPassword,
        fullName: authName.trim(),
        phone: authPhone.trim() || undefined,
        role: authRole,
        preferredLanguage: lang,
        city: authCity.trim(),
        neighborhood: authNeighborhood.trim() || undefined,
      });
      if (!res.success) throw new Error(res.message);
      setActiveCity(authCity.trim());

      if (res.needsVerification || !res.user) {
        // Email OTP verification required before a session exists yet — switch the modal to the
        // code-entry screen instead of treating this as "done".
        setAuthPassword("");
        setPendingOtpEmail(signupEmail);
        setOtpResendCooldown(45);
        setErrorMsg("");
        setSuccessMsg("");
        return;
      }

      setCurrentUser(res.user);
      setShowAuthModal(false);
      setAuthPassword("");

      if (res.user.role === "admin") {
        setActiveView("browse"); // the admin console has its own link
      } else if (!res.user.onboarding_completed) {
        // Shown onboarding flow automatically by layout
      } else {
        executePendingAction(res.user);
      }
    } catch (err: any) {
      setErrorMsg(err.message || (lang === "fr" ? "Erreur d'inscription." : "Sign-up error."));
    } finally {
      setAuthSubmitting(false);
    }
  };

  // Sign in with real Supabase email + password auth
  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");

    if (!authEmail.trim() || !authPassword) {
      setErrorMsg(lang === "fr" ? "Veuillez remplir tous les champs." : "Please fill in all fields.");
      return;
    }

    setAuthSubmitting(true);
    try {
      const res = await supabaseService.signIn(authEmail.trim(), authPassword);
      if (!res.success || !res.user) throw new Error(res.message);

      setCurrentUser(res.user);
      setShowAuthModal(false);
      setAuthPassword("");

      // Route based on role
      if (res.user.role === "admin") {
        setActiveView("browse"); // the admin console has its own link
      } else if (!res.user.onboarding_completed) {
        // Shown onboarding flow automatically by layout
      } else {
        executePendingAction(res.user);
      }
    } catch (err: any) {
      const msg = String(err.message || "");
      if (/not confirmed/i.test(msg)) {
        // Account exists but never completed OTP verification (e.g. they closed the tab after
        // signing up) — route them back into the code-entry screen instead of a dead-end error.
        setPendingOtpEmail(authEmail.trim());
        setAuthPassword("");
        setErrorMsg(
          lang === "fr"
            ? "Votre e-mail n'est pas encore vérifié. Entrez le code envoyé par e-mail."
            : "Your email isn't verified yet. Enter the code sent to your email."
        );
      } else {
        setErrorMsg(msg || (lang === "fr" ? "Email ou mot de passe incorrect." : "Incorrect email or password."));
      }
    } finally {
      setAuthSubmitting(false);
    }
  };

  // Sign in / sign up with Google. Redirect-based — this call navigates the tab away to Google's
  // consent screen on success, so there's no "logged in" branch here at all; the existing
  // getSession()/onAuthStateChange effect picks up the resulting session when Google redirects back
  // (same code path as a page refresh — provider-agnostic, needs no changes for this).
  const handleGoogleSignIn = async () => {
    setErrorMsg("");
    setSuccessMsg("");
    const res = await supabaseService.signInWithGoogle();
    if (!res.success) {
      setErrorMsg(res.message || (lang === "fr" ? "Erreur de connexion avec Google." : "Google sign-in error."));
    }
  };

  // Verifies the code emailed for signup confirmation (see supabaseService.verifySignupOtp —
  // Supabase's auth.verifyOtp with type "signup", not a passwordless flow; email+password from
  // handleSignUp remains the actual credential, this only confirms the address). The code itself
  // is passed through untouched regardless of its length — see OTP_MIN_LENGTH/OTP_MAX_LENGTH above.
  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingOtpEmail) return;
    setErrorMsg("");
    setSuccessMsg("");

    if (otpCode.trim().length < OTP_MIN_LENGTH) {
      setErrorMsg(lang === "fr" ? "Veuillez saisir le code reçu par email." : "Please enter the code you received by email.");
      return;
    }

    setOtpSubmitting(true);
    try {
      const res = await supabaseService.verifySignupOtp(pendingOtpEmail, otpCode.trim());
      if (!res.success || !res.user) throw new Error(res.message);

      setCurrentUser(res.user);
      setShowAuthModal(false);
      setPendingOtpEmail(null);
      setOtpCode("");

      if (res.user.role === "admin") {
        setActiveView("browse"); // the admin console has its own link
      } else if (!res.user.onboarding_completed) {
        // Shown onboarding flow automatically by layout
      } else {
        executePendingAction(res.user);
      }
    } catch (err: any) {
      const msg = String(err.message || "");
      if (/expired/i.test(msg)) {
        setErrorMsg(lang === "fr" ? "Ce code a expiré. Demandez-en un nouveau ci-dessous." : "This code has expired. Request a new one below.");
      } else if (/rate limit|too many/i.test(msg)) {
        setErrorMsg(lang === "fr" ? "Trop de tentatives. Réessayez dans quelques instants." : "Too many attempts. Please try again shortly.");
      } else {
        setErrorMsg(lang === "fr" ? "Code incorrect. Veuillez réessayer." : "Incorrect code. Please try again.");
      }
    } finally {
      setOtpSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!pendingOtpEmail || otpResendCooldown > 0) return;
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await supabaseService.resendSignupOtp(pendingOtpEmail);
      if (!res.success) throw new Error(res.message);
      setSuccessMsg(lang === "fr" ? "Un nouveau code a été envoyé à votre e-mail." : "A new code has been sent to your email.");
      setOtpResendCooldown(45);
    } catch (err: any) {
      const msg = String(err.message || "");
      if (/rate limit|too many|seconds/i.test(msg)) {
        setErrorMsg(lang === "fr" ? "Veuillez patienter avant de redemander un code." : "Please wait before requesting another code.");
      } else {
        setErrorMsg(msg || (lang === "fr" ? "Erreur lors du renvoi du code." : "Error resending code."));
      }
    }
  };

  const handleCancelOtp = () => {
    setPendingOtpEmail(null);
    setOtpCode("");
    setOtpResendCooldown(0);
    setErrorMsg("");
    setSuccessMsg("");
    setAuthTab("signin");
  };

  // First-time Google sign-in: the trigger had no client/provider metadata to go on and defaulted
  // to "client" (see 20260724000000_google_oauth_role_confirmation.sql) — this is what actually
  // records their real choice. Afterwards the normal onboarding_completed gate takes over exactly
  // as it already does for a fresh email+password provider signup (ProviderWizard etc.), unchanged.
  const handleConfirmRole = async (role: "client" | "provider") => {
    if (!currentUser) return;
    setRoleConfirmSubmitting(true);
    setRoleConfirmError("");
    try {
      const updated = await supabaseService.confirmUserRole(currentUser.id, role);
      setCurrentUser(updated);
    } catch (err: any) {
      setRoleConfirmError(
        err.message || (lang === "fr" ? "Erreur lors de l'enregistrement de votre choix." : "Error saving your choice.")
      );
    } finally {
      setRoleConfirmSubmitting(false);
    }
  };

  // Logout
  const handleLogout = async () => {
    logoutPushUser();
    await disablePushForDevice();
    setGuestSession(false);
    await supabaseService.signOut();
    // Nothing personal stays in this browser for the next person (AI transcript, outbox, ...).
    clearLocalUserData();
    setCurrentUser(null);
    setActiveView("browse");
    setShowLandingPage(true);
  };

  // App Bar CTA Get Service Tapping
  const handleAppBarGetService = () => {
    if (!currentUser) {
      triggerAuthFunnel("add_service");
    } else if (currentUser.role === "provider") {
      setActiveView("dashboard");
    } else {
      // A client who wants to offer a service: open the provider listing flow directly.
      setShowAddServiceModal(true);
    }
  };

  // --- Native bottom navigation -----------------------------------------------------------
  // Switches primary sections without the long website-style scroll. Each tab closes any open
  // menus/chat and returns to the top so the transition feels like a native tab change.
  const handleBottomNavigate = (view: NavView) => {
    setShowLandingPage(false);
    setMobileMenuOpen(false);
    setExploreMenuOpen(false);
    setUserMenuOpen(false);
    setActiveView(view);
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch { /* ignore */ }
  };

  // Navigate to any section from the shell (sidebar, menu sheet, quick tiles).
  const handleBottomNavigateAny = (view: AppView) => {
    setShowLandingPage(false);
    setMobileMenuOpen(false);
    setSelectedProviderForProfile(null);
    if (view === "browse") setShowSavedOnly(false);
    setActiveView(view);
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch { /* ignore */ }
  };
  const openSaved = () => {
    setShowLandingPage(false);
    setSelectedProviderForProfile(null);
    setActiveView("browse");
    setBrowseMode("filtered");
    setShowSavedOnly((v) => (activeView === "browse" ? !v : true));
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch { /* ignore */ }
  };
  const openInboxItem = (item: InboxItem) => {
    setShowLandingPage(false);
    if (item.id.startsWith("notice:")) markNoticeRead(item.id.slice(7)).catch(() => {});
    if (item.kind === "chat" && item.groupKey?.startsWith("chat-")) openThread(item.groupKey.slice(5));
    else if (item.view) setActiveView(item.view as any);
    else if (item.url && item.url.startsWith("/") && item.url !== "/") window.location.href = item.url;
  };
  const openSignIn = () => { setAuthTab("signin"); setErrorMsg(""); setSuccessMsg(""); setShowAuthModal(true); };
  const openSignUp = () => { setAuthTab("signup"); setErrorMsg(""); setSuccessMsg(""); setShowAuthModal(true); };
  const homeGreeting = (() => {
    const h = new Date().getHours();
    if (lang === "fr") return h < 18 ? "Bonjour" : "Bonsoir";
    return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  })();

  // AI Assistant tab: dedicated page (no longer a scroll target on the home feed).
  const handleBottomAI = () => {
    setShowLandingPage(false);
    setMobileMenuOpen(false);
    setActiveView("ai");
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch { /* ignore */ }
  };

  // Center FAB: reuse the provider-signup / dashboard flow (auth-gated).
  const handleBottomOffer = () => {
    handleAppBarGetService();
  };

  // Which bottom-nav item is active. 'ai' is now a real page, so it highlights when active.
  const bottomNavActive: NavView | "ai" | null = (() => {
    switch (activeView) {
      case "browse": return "browse";
      case "ai": return "ai";
      case "dashboard": return "dashboard";
      case "jobs": return "jobs";
      case "professionals": return "professionals";
      case "ads": return "ads";
      default: return null;
    }
  })();

  // Lock background scroll while the auth (sign in / sign up) modal is open. The overlay is
  // `fixed inset-0` with a backdrop blur, but without this the long page behind it would still
  // scroll — making the "background" feel too long. Locking body scroll keeps the blurred backdrop
  // pinned to the viewport (fits the screen) while the modal box itself keeps its own height.
  useEffect(() => {
    if (!showAuthModal) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [showAuthModal]);

  // Honor ?view=<tab> on cold start (PWA manifest shortcuts, push deep links, shared URLs).
  useEffect(() => {
    try {
      const v = new URLSearchParams(window.location.search).get("view");
      const valid = ["browse", "ai", "ads", "jobs", "professionals", "dashboard"];
      if (v && valid.includes(v)) {
        setShowLandingPage(false);
        setActiveView(v as any);
      }
    } catch { /* ignore */ }
  }, []);

  // Item 2: routes straight to the Step 8b professional profile creation form (ProfileSettings'
  // "professional" tab, which renders ProfessionalProfileEditor) from the Explorer menu, the
  // Professional Directory page's CTA, or anywhere else that needs it.
  const openProfessionalProfileCreation = () => {
    if (!currentUser) {
      triggerAuthFunnel("professional_profile");
      return;
    }
    setProfileSettingsInitialTab("professional");
    setShowProfileSettings(true);
  };

  // Filter logic: Only show approved providers, OR if the current user is that provider themselves.
  // Sourced from the real Supabase-backed `realProviders` feed (public_provider_cards), not the
  // legacy mock `providers` array.
  const filteredProviders = realProviders.filter((p) => {
    const isApproved = p.verified || p.status === "approved";
    const isMine = currentUser && p.id === currentUser.id;
    const isAdmin = currentUser && currentUser.role === "admin";

    // Unverified providers are hidden from guests and other clients
    if (!isApproved && !isMine && !isAdmin) {
      return false;
    }

    // Matches business name, description (FR/EN already merged into p.description), category name
    // (all assigned categories, both languages, live built-in OR DB-only), subcategory, and
    // custom_description ("Autre" free text) — see the 20260717000000 migration, which exposes
    // subcategories/custom_descriptions on public_provider_cards for exactly this.
    const assignedCategories = (p.categories && p.categories.length > 0 ? p.categories : [p.category]);
    const categoryNameHaystack = assignedCategories
      .map((c) => {
        const builtIn = CATEGORY_DETAILS[c as ServiceCategory] as { nameFR: string; nameEN: string } | undefined;
        const live = allCategories.find((ac) => ac.slug === c);
        return `${builtIn?.nameFR || live?.nameFr || ""} ${builtIn?.nameEN || live?.nameEn || ""}`;
      })
      .join(" ");
    // Every word of the search must appear somewhere (any order; accents and case ignored), so
    // "plombier bertoua" and "electricien" work. The town is included for that reason.
    const matchesSearch = matchesQuery(
      [p.name, p.businessName || "", p.description, categoryNameHaystack, ...(p.subcategories || []), ...(p.customDescriptions || []), p.city || ""].join(" "),
      searchQuery,
    );

    const matchesCategory =
      selectedCategory === "ALL" ||
      p.category === selectedCategory ||
      (p.categories || []).includes(selectedCategory);
    const matchesNeighborhood = selectedNeighborhood === "ALL" || p.neighborhoodId === selectedNeighborhood;
    // Nationwide: a provider's own listing is always visible to them; everyone else sees their city.
    const matchesCity = isAllCities || !!isMine || sameCity(p.city || "Bertoua", activeCity);
    // Saved filter ignores the city: your favourites follow you everywhere.
    if (showSavedOnly) {
      if (!favoriteIds.includes(p.id)) return false;
    } else if (!matchesCity) return false;
    if (showActiveOnly && !activityBadges.active.has(p.id)) return false;

    // Trade-level refinement (see selectedSubcategory state comment above). Checks the real
    // provider_services.subcategory tokens first (exact match), falling back to a keyword guess
    // against name/description/business name for providers registered before that data was tracked.
    let matchesSubcategory = true;
    if (selectedSubcategory) {
      const sub = SUB_CATEGORIES.find((s) => s.id === selectedSubcategory);
      if (sub) {
        const subcategoryTokens = (p.subcategories || []).flatMap((s) => s.split(",").map((x) => x.trim()));
        if (subcategoryTokens.includes(sub.id)) {
          matchesSubcategory = true;
        } else {
          const keywords = sub.labelFR
            .replace(/[^\p{L}\s]/gu, "")
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length > 3);
          const haystack = `${p.name} ${p.businessName || ""} ${p.description}`.toLowerCase();
          matchesSubcategory = keywords.length === 0 || keywords.some((k) => haystack.includes(k));
        }
      }
    }

    return matchesSearch && matchesCategory && matchesNeighborhood && matchesSubcategory;
  });

  // Part 1, Item 1: unified search groups — professional profiles (by headline/bio/skills) and
  // open job postings (by title/description/category), shown as their own labeled sections
  // alongside filteredProviders rather than merged into one list. Empty when there's no active
  // search, so these sections simply don't render.
  const searchQueryTrimmed = searchQuery.trim().toLowerCase();
  const matchingProfessionalProfiles =
    searchQueryTrimmed === ""
      ? []
      : allProfessionalProfilesForSearch.filter((p) => matchesQuery(`${p.headline} ${p.bio} ${(p.skills || []).join(" ")}`, searchQueryTrimmed));
  const matchingJobPostings =
    searchQueryTrimmed === ""
      ? []
      : allOpenJobsForSearch.filter((j) => matchesQuery(`${j.title} ${j.description} ${j.categoryNameFr || ""} ${j.categoryNameEn || ""}`, searchQueryTrimmed));

  // Category-grouped browse view (Item 4): every approved provider grouped under its category
  // heading, using the live allCategories list so a newly-approved category gets its own section
  // automatically. Respects search + neighborhood filters but deliberately ignores the single
  // selectedCategory pill/selectedSubcategory, since the entire point of this view is to see every
  // category's providers at once rather than one at a time.
  const groupedByCategory = allCategories
    .map((cat) => {
      const items = realProviders.filter((p) => {
        const isApproved = p.verified || p.status === "approved";
        const isMine = currentUser && p.id === currentUser.id;
        const isAdmin = currentUser && currentUser.role === "admin";
        if (!isApproved && !isMine && !isAdmin) return false;

        const assignedCategories = (p.categories && p.categories.length > 0 ? p.categories : [p.category]);
        if (!assignedCategories.includes(cat.slug)) return false;

        const matchesSearch = matchesQuery(
          [p.name, p.businessName || "", p.description, ...(p.subcategories || []), ...(p.customDescriptions || []), p.city || ""].join(" "),
          searchQuery,
        );
        const matchesNeighborhood = selectedNeighborhood === "ALL" || p.neighborhoodId === selectedNeighborhood;
        const matchesCity = isAllCities || !!isMine || sameCity(p.city || "Bertoua", activeCity);

        return matchesSearch && matchesNeighborhood && matchesCity;
      });
      return { cat, items };
    })
    .filter((g) => g.items.length > 0);

  // Sort logic. An explicit sort choice (Item 3: real "Top rated"/"Newest"/"Price" control) always
  // takes priority over the Discovery Dashboard's blended/trending scores below.
  if (sortOption === "rating") {
    filteredProviders.sort(compareByRating);
  } else if (sortOption === "newest") {
    filteredProviders.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  } else if (sortOption === "price_asc") {
    filteredProviders.sort(compareByPrice("asc"));
  } else if (sortOption === "price_desc") {
    filteredProviders.sort(compareByPrice("desc"));
  } else if (selectedCategory !== "ALL") {
    // Category pages default-sort by a blended score (rating × recency × volume). A provider with
    // no reviews yet counts as average (4), not as the 5 stars shown by default.
    filteredProviders.sort((a, b) => {
      const scoreA = rankRating(a) * ((a.bookingsCount || 0) + 1) * (a.recencyScore || 0.8) * activityBoost(a.id);
      const scoreB = rankRating(b) * ((b.bookingsCount || 0) + 1) * (b.recencyScore || 0.8) * activityBoost(b.id);
      return scoreB - scoreA;
    });
  } else if (selectedFilterSection === "most-rated") {
    filteredProviders.sort((a, b) => (b.reviewCount || 0) - (a.reviewCount || 0));
  } else if (selectedFilterSection.startsWith("trending-")) {
    const rank = (p: { id: string }) => trendRanks.get(p.id) ?? Number.MAX_SAFE_INTEGER;
    filteredProviders.sort((a, b) => rank(a) - rank(b) || compareByRating(a, b));
  } else {
    // Default listing: active providers first, otherwise the usual order (sort is stable).
    filteredProviders.sort((a, b) => activityBoost(b.id) - activityBoost(a.id));
  }

  // Neighbourhoods offered in the filter: curated list for the city + any free-text ones real
  // providers there have used.
  const cityNeighborhoods = (() => {
    if (isAllCities) return [] as Array<{ id: string; name: string }>;
    const base = getNeighborhoodsForCity(activeCity).map((n) => ({ id: n.id, name: n.name }));
    const seen = new Set(base.map((n) => n.id));
    realProviders.forEach((p) => {
      if (p.neighborhoodId && sameCity(p.city || "Bertoua", activeCity) && !seen.has(p.neighborhoodId)) {
        seen.add(p.neighborhoodId);
        base.push({ id: p.neighborhoodId, name: neighborhoodName(p.neighborhoodId) });
      }
    });
    return base.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  })();
  const cityProvidersCount = realProviders.filter(
    (p) => (p.verified || p.status === "approved") && (isAllCities || sameCity(p.city || "Bertoua", activeCity))
  ).length;


  // Resolve category icons dynamically
  const getCategoryIcon = (category: string) => {
    const icons = {
      [ServiceCategory.AGRICULTURE]: Sprout,
      [ServiceCategory.TRANSPORT]: Bike,
      [ServiceCategory.HOME_HELP]: Home,
      [ServiceCategory.CHILDCARE]: Baby,
      [ServiceCategory.CONSTRUCTION]: Hammer,
      [ServiceCategory.TAILORING]: Scissors,
      [ServiceCategory.EDUCATION]: GraduationCap,
      [ServiceCategory.HEALTH]: HeartPulse,
    };
    return icons[category] || HelpCircleIcon;
  };

  const HelpCircleIcon = (props: any) => <HelpCircle {...props} />;

  const pillSelect = "h-[42px] lg:h-10 bg-white ring-1 ring-amber-900/10 rounded-full pl-3.5 pr-8 text-[13px] font-medium text-amber-950 outline-none cursor-pointer appearance-none bg-no-repeat bg-[right_0.75rem_center] bg-[length:14px] disabled:opacity-50";
  const chevronBg = { backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2311211A' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" };
  const filterControls = (
    <>
      <select value={selectedNeighborhood} onChange={(e) => setSelectedNeighborhood(e.target.value)} disabled={isAllCities} className={`${pillSelect} max-w-[190px]`} style={chevronBg} aria-label={lang === "fr" ? "Quartier" : "Neighbourhood"}>
        <option value="ALL">{lang === "fr" ? "Tous les quartiers" : "All areas"}</option>
        {cityNeighborhoods.map((nh) => <option key={nh.id} value={nh.id}>{nh.name}</option>)}
      </select>
      <select value={sortOption} onChange={(e) => setSortOption(e.target.value as typeof sortOption)} className={pillSelect} style={chevronBg} aria-label={lang === "fr" ? "Trier" : "Sort"}>
        <option value="relevance">{lang === "fr" ? "Pertinence" : "Relevance"}</option>
        <option value="rating">{lang === "fr" ? "Mieux notés" : "Top rated"}</option>
        <option value="newest">{lang === "fr" ? "Plus récents" : "Newest"}</option>
        <option value="price_asc">{lang === "fr" ? "Prix ↑" : "Price ↑"}</option>
        <option value="price_desc">{lang === "fr" ? "Prix ↓" : "Price ↓"}</option>
      </select>
      <button
        onClick={() => { setShowSavedOnly((v) => !v); setBrowseMode("filtered"); }}
        aria-pressed={showSavedOnly}
        className={`h-[42px] lg:h-10 inline-flex items-center gap-1.5 px-3.5 rounded-full text-[13px] font-medium cursor-pointer transition-colors ${showSavedOnly ? "bg-[#B2482A] text-white" : "bg-white ring-1 ring-amber-900/10 text-amber-950 hover:bg-amber-50"}`}
      >
        <Heart className={`w-4 h-4 ${showSavedOnly ? "fill-current" : ""}`} />
        {lang === "fr" ? "Favoris" : "Saved"}{favoriteIds.length > 0 && <span className="opacity-70">{favoriteIds.length}</span>}
      </button>
      <button
        onClick={() => { setShowActiveOnly((v) => !v); setBrowseMode("filtered"); }}
        aria-pressed={showActiveOnly}
        title={lang === "fr" ? "Prestataires qui ont utilisé One Village ces 7 derniers jours" : "Providers who used One Village in the last 7 days"}
        className={`h-[42px] lg:h-10 inline-flex items-center gap-1.5 px-3.5 rounded-full text-[13px] font-medium cursor-pointer transition-colors ${showActiveOnly ? "bg-emerald-700 text-white" : "bg-white ring-1 ring-amber-900/10 text-amber-950 hover:bg-amber-50"}`}
      >
        <span className={`w-2 h-2 rounded-full ${showActiveOnly ? "bg-white" : "bg-emerald-600"}`} aria-hidden="true" />
        {lang === "fr" ? "Actifs cette semaine" : "Active this week"}
        {activityBadges.active.size > 0 && <span className="opacity-70">{activityBadges.active.size}</span>}
      </button>
      <div className="h-[42px] lg:h-10 inline-flex items-center bg-white ring-1 ring-amber-900/10 rounded-full p-1 text-[13px] font-medium">
        <button onClick={() => setBrowseMode("filtered")} className={`h-full px-3 rounded-full cursor-pointer transition-colors ${browseMode === "filtered" ? "bg-amber-950 text-white" : "text-amber-900"}`}>{lang === "fr" ? "Liste" : "List"}</button>
        <button onClick={() => setBrowseMode("byCategory")} className={`h-full px-3 rounded-full cursor-pointer transition-colors ${browseMode === "byCategory" ? "bg-amber-950 text-white" : "text-amber-900"}`}>{lang === "fr" ? "Par métier" : "By trade"}</button>
      </div>
    </>
  );

  // Brief blank frame while the initial session check is in flight, so an already-logged-in
  // returning visitor never flashes the landing page before we know they have a valid session.
  if (!sessionChecked) {
    // Same look as the loading screen in index.html, so the hand-over never shows an empty page.
    return (
      <div className="min-h-screen bg-[#F5F1E6] flex flex-col items-center justify-center gap-4" role="status">
        <img src="/favicon.png" alt="One Village" className="w-[72px] h-[72px] rounded-[18px]" />
        <span className="w-[22px] h-[22px] border-[3px] border-amber-300 border-t-amber-700 rounded-full animate-spin" />
        <span className="text-sm text-amber-800">Chargement…</span>
      </div>
    );
  }

  // Public company page — rendered after the session check (unlike the professional-profile route)
  // so currentUser is resolved and owner-only edit/delete controls show correctly, but still bypasses
  // the landing-page gate so a logged-out visitor can view it directly.
  // Professional profiles (with their CVs) and company pages are for signed-in members only; the
  // database refuses them to anonymous visitors too.
  if ((proProfileUserId || companyPageId) && !currentUser) {
    return <SignInRequired lang={lang} />;
  }

  if (proProfileUserId) {
    return <PublicProfessionalProfile userId={proProfileUserId} lang={lang} />;
  }

  if (companyPageId) {
    return <PublicCompanyPage companyId={companyPageId} lang={lang} currentUserId={currentUser?.id || null} />;
  }

  // Public job-posting page — same reasoning as companyPageId above (needs currentUser resolved
  // for the apply flow / poster tools, but still bypasses the landing-page gate for guests).
  if (jobPageId) {
    return <JobDetailPage jobId={jobPageId} lang={lang} currentUserId={currentUser?.id || null} />;
  }

  // Shared by the start-up welcome screen and the in-app sign-in sheet.
  const authFormBody = (
    <>
            {/* Custom Tab selectors — hidden while the OTP code-entry screen is showing */}
            {!pendingOtpEmail && (
              <div className="flex bg-amber-950/[0.06] p-1 rounded-full">
                <button
                  onClick={() => { setAuthTab("signin"); setErrorMsg(""); setSuccessMsg(""); }}
                  className={`flex-1 py-2.5 rounded-full text-center text-[13px] font-semibold cursor-pointer transition-all ${
                    authTab === "signin"
                      ? "bg-white text-amber-950 shadow-sm"
                      : "text-amber-800/70 hover:text-amber-950"
                  }`}
                >
                  {lang === "fr" ? "Connexion" : "Sign In"}
                </button>
                <button
                  onClick={() => { setAuthTab("signup"); setErrorMsg(""); setSuccessMsg(""); }}
                  className={`flex-1 py-2.5 rounded-full text-center text-[13px] font-semibold cursor-pointer transition-all ${
                    authTab === "signup"
                      ? "bg-white text-amber-950 shadow-sm"
                      : "text-amber-800/70 hover:text-amber-950"
                  }`}
                >
                  {lang === "fr" ? "Créer un compte" : "Sign Up"}
                </button>
              </div>
            )}

            {errorMsg && (
              <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl p-3 text-xs font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {successMsg && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl p-3 text-xs font-bold flex items-center gap-2">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            {pendingOtpEmail ? (
              <div className="space-y-4">
                <div className="text-center space-y-1.5">
                  <h3 className="text-sm font-black text-amber-950">
                    {lang === "fr" ? "Vérifiez votre e-mail" : "Check your email"}
                  </h3>
                  <p className="text-xs text-amber-800 font-serif">
                    {lang === "fr" ? "Entrez le code reçu par e-mail à " : "Enter the code you received by email at "}
                    <strong className="text-amber-950">{pendingOtpEmail}</strong>.
                  </p>
                </div>

                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={OTP_MAX_LENGTH}
                    autoFocus
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, OTP_MAX_LENGTH))}
                    placeholder={lang === "fr" ? "Code reçu par e-mail" : "Code from your email"}
                    className="w-full text-center tracking-[0.4em] text-lg font-mono bg-[#F5F1E6] border border-amber-200 rounded-xl px-4 py-3 text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-800"
                  />
                  <button
                    type="submit"
                    disabled={otpSubmitting || otpCode.trim().length < OTP_MIN_LENGTH}
                    className="w-full py-3 bg-[#E8A317] hover:bg-[#F2B840] text-[#11211A] text-xs font-black uppercase tracking-wider rounded-xl transition-all shadow-md cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    {otpSubmitting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle className="w-3.5 h-3.5" />
                    )}
                    {lang === "fr" ? "Vérifier" : "Verify"}
                  </button>
                </form>

                <div className="flex items-center justify-between text-xs pt-1">
                  <button
                    type="button"
                    onClick={handleResendOtp}
                    disabled={otpResendCooldown > 0}
                    className="font-bold text-amber-900 hover:text-amber-950 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {otpResendCooldown > 0
                      ? (lang === "fr" ? `Renvoyer le code (${otpResendCooldown}s)` : `Resend code (${otpResendCooldown}s)`)
                      : (lang === "fr" ? "Renvoyer le code" : "Resend code")}
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelOtp}
                    className="font-bold text-amber-800/70 hover:text-amber-950 cursor-pointer"
                  >
                    {lang === "fr" ? "Retour" : "Back"}
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Google sign-in/up — shared across both tabs, shown once here rather than
                    duplicated inside each form below. Redirect-based: this navigates the tab away
                    on click, so there's no loading state to manage beyond the button itself. */}
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  className="w-full py-3 bg-white hover:bg-amber-50 text-amber-950 text-xs font-bold rounded-xl border border-amber-200 transition-all cursor-pointer flex items-center justify-center gap-2.5"
                >
                  <svg className="w-4 h-4" viewBox="0 0 48 48" aria-hidden="true">
                    <path fill="#FFC107" d="M43.611,20.083H42V20H24v8h11.303c-1.649,4.657-6.08,8-11.303,8c-6.627,0-12-5.373-12-12 s5.373-12,12-12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C12.955,4,4,12.955,4,24s8.955,20,20,20 s20-8.955,20-20C44,22.659,43.862,21.35,43.611,20.083z" />
                    <path fill="#FF3D00" d="M6.306,14.691l6.571,4.819C14.655,15.108,18.961,12,24,12c3.059,0,5.842,1.154,7.961,3.039 l5.657-5.657C34.046,6.053,29.268,4,24,4C16.318,4,9.656,8.337,6.306,14.691z" />
                    <path fill="#4CAF50" d="M24,44c5.166,0,9.86-1.977,13.409-5.192l-6.19-5.238C29.211,35.091,26.715,36,24,36 c-5.202,0-9.619-3.317-11.283-7.946l-6.522,5.025C9.505,39.556,16.227,44,24,44z" />
                    <path fill="#1976D2" d="M43.611,20.083H42V20H24v8h11.303c-0.792,2.237-2.231,4.166-4.087,5.571 c0.001-0.001,0.002-0.001,0.003-0.002l6.19,5.238C36.971,39.205,44,34,44,24C44,22.659,43.862,21.35,43.611,20.083z" />
                  </svg>
                  {lang === "fr" ? "Continuer avec Google" : "Continue with Google"}
                </button>

                <div className="flex items-center gap-3">
                  <div className="flex-1 border-t border-amber-100" />
                  <span className="text-[10px] font-bold text-amber-800/60 uppercase tracking-wider">
                    {lang === "fr" ? "ou" : "or"}
                  </span>
                  <div className="flex-1 border-t border-amber-100" />
                </div>

                {authTab === "signup" ? (
              <form onSubmit={handleSignUp} className="space-y-4">
                {/* Role selector */}
                <div className="flex bg-amber-50 p-1 rounded-xl border border-amber-100">
                  <button
                    type="button"
                    onClick={() => setAuthRole("client")}
                    className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider text-center cursor-pointer transition-all ${
                      authRole === "client" ? "bg-amber-800 text-white shadow-sm" : "text-amber-900"
                    }`}
                  >
                    {lang === "fr" ? "Je cherche un service" : "I'm looking for services"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthRole("provider")}
                    className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider text-center cursor-pointer transition-all ${
                      authRole === "provider" ? "bg-amber-800 text-white shadow-sm" : "text-amber-900"
                    }`}
                  >
                    {lang === "fr" ? "Je propose un service" : "I offer services"}
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-amber-900 uppercase tracking-wider block">
                    {lang === "fr" ? "Nom Complet" : "Full Name"}
                  </label>
                  <input
                    type="text"
                    required
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    placeholder="e.g. Fidèle Ndembou"
                    className="w-full bg-[#F5F1E6] border border-amber-200 rounded-xl px-4 py-3 text-base sm:text-sm text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-800"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-amber-900 uppercase tracking-wider block">
                    {lang === "fr" ? "Numéro WhatsApp / Téléphone Mobile (+237)" : "Cameroon Mobile Phone (+237)"}
                  </label>
                  <input
                    type="tel"
                    value={authPhone}
                    onChange={(e) => setAuthPhone(e.target.value)}
                    placeholder="e.g. +237 677 88 99 00"
                    className="w-full bg-[#F5F1E6] border border-amber-200 rounded-xl px-4 py-3 text-base sm:text-sm text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-800 font-mono"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <CitySelectField
                    lang={lang}
                    value={authCity}
                    onChange={(c) => { setAuthCity(c); setAuthNeighborhood(""); }}
                    required
                    label={lang === "fr" ? "Ville de résidence" : "City you live in"}
                  />
                  <div>
                    <label className="block text-xs font-bold text-amber-900 mb-1.5">
                      {lang === "fr" ? "Quartier" : "Neighborhood"} <span className="font-normal text-amber-700/60">({lang === "fr" ? "facultatif" : "optional"})</span>
                    </label>
                    <input
                      type="text"
                      list="signup-neighborhoods"
                      value={authNeighborhood}
                      onChange={(e) => setAuthNeighborhood(e.target.value)}
                      placeholder={getNeighborhoodsForCity(authCity)[0]?.name || (lang === "fr" ? "ex : Centre-ville" : "e.g. Downtown")}
                      className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl py-3 px-3.5 text-base sm:text-sm text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-800"
                    />
                    <datalist id="signup-neighborhoods">
                      {getNeighborhoodsForCity(authCity).map((n) => (
                        <option key={n.id} value={n.name} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-amber-900 uppercase tracking-wider block">
                    {lang === "fr" ? "Adresse E-mail" : "Email Address"}
                  </label>
                  <input
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="e.g. mon_email@yahoo.fr"
                    className="w-full bg-[#F5F1E6] border border-amber-200 rounded-xl px-4 py-3 text-base sm:text-sm text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-800 font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-amber-900 uppercase tracking-wider block">
                    {lang === "fr" ? "Mot de passe" : "Password"}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    maxLength={72}
                    autoComplete="new-password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder={passwordHint(lang === "en" ? "en" : "fr")}
                    className="w-full bg-[#F5F1E6] border border-amber-200 rounded-xl px-4 py-3 text-base sm:text-sm text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-800 font-mono"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="w-full py-3 bg-[#E8A317] hover:bg-[#F2B840] text-[#11211A] text-xs font-black uppercase tracking-wider rounded-xl transition-all shadow-md cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {lang === "fr" ? "Créer mon compte" : "Create My Account"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleSignIn} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-amber-900 uppercase tracking-wider block">
                    {lang === "fr" ? "Adresse E-mail" : "Email Address"}
                  </label>
                  <input
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="e.g. mon_email@yahoo.fr"
                    className="w-full bg-[#F5F1E6] border border-amber-200 rounded-xl px-4 py-3 text-base sm:text-sm text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-800 font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-amber-900 uppercase tracking-wider block">
                    {lang === "fr" ? "Mot de passe" : "Password"}
                  </label>
                  <input
                    type="password"
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-[#F5F1E6] border border-amber-200 rounded-xl px-4 py-3 text-base sm:text-sm text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-800 font-mono"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="w-full py-3 bg-[#E8A317] hover:bg-[#F2B840] text-[#11211A] text-xs font-black uppercase tracking-wider rounded-xl transition-all shadow-md cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {lang === "fr" ? "Se connecter" : "Sign In"}
                </button>
              </form>
            )}
              </>
            )}
    </>
  );

  // "About One Village": the long marketing page, opened on demand from the menu / sidebar.
  if (showAboutPage) {
    const leaveAbout = (tab?: "signin" | "signup") => {
      setShowAboutPage(false);
      if (tab && !currentUser) {
        setAuthTab(tab);
        setErrorMsg("");
        setSuccessMsg("");
        setShowLandingPage(true);
      }
      try { window.scrollTo({ top: 0 }); } catch { /* ignore */ }
    };
    return (
      <>
        <PwaUpdateBanner lang={lang} />
        <LandingPage
          lang={lang}
          setLang={setLang}
          onGetStarted={() => leaveAbout("signup")}
          onSignIn={() => leaveAbout("signin")}
          onExplore={(q) => {
            if (!currentUser) setGuestSession(true);
            setShowLandingPage(false);
            leaveAbout();
            setActiveView("browse");
            if (q) setSearchQuery(q);
          }}
        />
      </>
    );
  }

  // Start-up welcome / sign-in screen: the first thing a signed-out visitor sees, on the website
  // and in the installed app. One screen on a phone (no scrolling past marketing), split-screen on
  // desktop. "Explore first" lets them browse as a guest; booking and chat ask for an account later.
  if (showLandingPage && !currentUser) {
    const fr = lang === "fr";
    const perks = [
      { icon: ShieldCheck, t: fr ? "Prestataires vérifiés" : "Verified providers", d: fr ? "Avis réels, profils contrôlés." : "Real reviews, checked profiles." },
      { icon: MessageSquare, t: fr ? "Discutez et réservez" : "Chat and book", d: fr ? "Sans intermédiaire, au juste prix." : "Directly, at a fair price." },
      { icon: MapPin, t: fr ? "Partout au Cameroun" : "All over Cameroon", d: fr ? "Votre ville, votre quartier." : "Your city, your neighbourhood." },
    ];
    return (
      <ErrorBoundary lang={lang}>
        <PwaUpdateBanner lang={lang} />
        <div className="min-h-[100dvh] bg-amber-950 text-white font-sans antialiased lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(460px,1fr)] relative overflow-x-clip">
          <div className="absolute inset-0 weave opacity-30 pointer-events-none" />
          <div className="absolute -left-24 -top-24 w-96 h-96 rounded-full bg-[#E8A317]/25 blur-3xl pointer-events-none" />
          <div className="absolute right-[-10%] top-40 lg:top-auto lg:bottom-[-10%] lg:right-[40%] w-96 h-96 rounded-full bg-[#B2482A]/30 blur-3xl pointer-events-none" />

          {/* Brand panel */}
          <section className="relative px-5 sm:px-8 pt-[calc(env(safe-area-inset-top,0px)+18px)] pb-9 sm:pb-12 lg:p-14 xl:p-16 flex flex-col lg:min-h-[100dvh]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <img src={brandLogo} alt="" className="w-10 h-10 rounded-xl object-cover ring-2 ring-white/15" />
                <span className="font-display text-xl tracking-tight">One Village</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setLang(fr ? "en" : "fr")}
                  aria-label={fr ? "English" : "Français"}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 ring-1 ring-white/15 px-2.5 sm:px-3 py-1.5 text-xs font-semibold cursor-pointer hover:bg-white/15"
                >
                  <Globe className="w-3.5 h-3.5" /> <span className="sm:hidden">{fr ? "EN" : "FR"}</span><span className="hidden sm:inline">{fr ? "English" : "Français"}</span>
                </button>
                <button
                  onClick={enterAsGuest}
                  className="lg:hidden inline-flex items-center gap-1 rounded-full bg-[#E8A317] text-amber-950 px-3 py-1.5 text-xs font-semibold cursor-pointer active:scale-95 transition"
                >
                  {fr ? "Explorer" : "Explore"} <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-7 sm:mt-10 lg:my-auto">
              <p className="text-[11px] sm:text-xs uppercase tracking-[0.18em] text-[#F2B840] font-semibold">
                {fr ? "Services de confiance · Cameroun" : "Trusted services · Cameroon"}
              </p>
              <h1 className="font-display text-[30px] sm:text-[42px] lg:text-[56px] leading-[1.03] tracking-[-0.015em] mt-2.5 max-w-xl">
                {fr ? "L'aide qu'il vous faut, " : "The help you need, "}
                <span className="italic text-[#F2B840]">{fr ? "près de chez vous." : "close to home."}</span>
              </h1>
              <p className="hidden sm:block text-[15px] text-amber-100/70 mt-4 max-w-md leading-relaxed">
                {fr
                  ? "Artisans, réparateurs, transport, cours, emplois et entraide — trouvez ou proposez un service dans votre ville."
                  : "Craftspeople, repairs, transport, lessons, jobs and mutual aid — find or offer a service in your city."}
              </p>
              {/* Phones: perks as one swipeable row; desktop: a list */}
              <ul className="mt-5 sm:mt-7 flex lg:flex-col gap-2.5 lg:gap-4 overflow-x-auto no-scrollbar -mx-5 px-5 sm:mx-0 sm:px-0">
                {perks.map(({ icon: Icon, t: title, d }) => (
                  <li key={title} className="shrink-0 flex items-center gap-3 rounded-2xl lg:rounded-none bg-white/[0.07] lg:bg-transparent ring-1 ring-white/10 lg:ring-0 pl-2.5 pr-4 py-2.5 lg:p-0">
                    <span className="w-9 h-9 lg:w-11 lg:h-11 rounded-xl bg-[#E8A317] text-amber-950 flex items-center justify-center shrink-0">
                      <Icon className="w-[18px] h-[18px] lg:w-5 lg:h-5" />
                    </span>
                    <span>
                      <span className="block text-[13px] lg:text-[15px] font-semibold whitespace-nowrap">{title}</span>
                      <span className="hidden lg:block text-sm text-amber-100/60">{d}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <button onClick={() => setShowAboutPage(true)} className="hidden lg:inline-flex self-start items-center gap-1.5 text-sm text-amber-100/70 hover:text-white cursor-pointer">
              {fr ? "Découvrir One Village" : "About One Village"} <ArrowRight className="w-4 h-4" />
            </button>
          </section>

          {/* Auth panel — a sheet rising over the brand colour on phones */}
          <section className="relative bg-[#F5F1E6] text-[#11211A] rounded-t-[30px] lg:rounded-none flex flex-col px-5 sm:px-8 pt-6 sm:pt-8 pb-[calc(env(safe-area-inset-bottom,0px)+24px)] lg:px-14 lg:justify-center min-h-[calc(100dvh-280px)] lg:min-h-[100dvh] shadow-[0_-20px_50px_-20px_rgba(0,0,0,0.5)] lg:shadow-none">
            <div className="w-full max-w-md mx-auto">
              {!pendingOtpEmail && (
                <div className="mb-4 sm:mb-5">
                  <h2 className="font-display text-[26px] sm:text-[30px] leading-tight text-amber-950">
                    {authTab === "signin" ? (fr ? "Bon retour parmi nous" : "Welcome back") : (fr ? "Rejoignez le village" : "Join the village")}
                  </h2>
                  <p className="text-sm text-amber-800/70 mt-1">
                    {authTab === "signin"
                      ? (fr ? "Connectez-vous pour réserver, discuter et suivre vos demandes." : "Sign in to book, chat and follow your requests.")
                      : (fr ? "Gratuit. Trouvez un service ou proposez le vôtre." : "Free. Find a service or offer your own.")}
                  </p>
                </div>
              )}
              <div className="bg-white rounded-[26px] ring-1 ring-amber-900/[0.08] shadow-[0_24px_60px_-30px_rgba(17,33,26,0.35)] p-5 sm:p-6 space-y-4">
                {authFormBody}
              </div>

              <div className="flex items-center gap-3 my-4">
                <div className="flex-1 h-px bg-amber-900/10" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-800/50">{fr ? "ou" : "or"}</span>
                <div className="flex-1 h-px bg-amber-900/10" />
              </div>
              <button
                onClick={enterAsGuest}
                className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-amber-950 hover:bg-amber-900 active:scale-[0.99] text-white text-[15px] font-semibold py-3.5 cursor-pointer transition"
              >
                <Compass className="w-[18px] h-[18px] text-[#F2B840]" />
                {fr ? "Explorer d'abord, sans compte" : "Explore first, no account"}
                <ArrowRight className="w-4 h-4" />
              </button>
              <p className="text-xs text-amber-800/60 text-center mt-2.5 leading-relaxed">
                {fr ? "Parcourez librement. Un compte est demandé seulement pour réserver ou écrire." : "Browse freely. You only need an account to book or message."}
              </p>
              <button onClick={() => setShowAboutPage(true)} className="lg:hidden mx-auto mt-4 flex items-center gap-1 text-[13px] font-semibold text-[#B2482A] cursor-pointer">
                {fr ? "Découvrir One Village" : "About One Village"} <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </section>
        </div>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary lang={lang}>
      <div className="min-h-screen bg-[#F5F1E6] text-[#11211A] font-sans antialiased selection:bg-[#E8A317]/30 overflow-x-clip">
      <PwaUpdateBanner lang={lang} />

      <DesktopSidebar
        lang={lang}
        setLang={setLang}
        brandLogo={brandLogo}
        activeView={activeView}
        onNavigate={handleBottomNavigateAny}
        currentUser={currentUser}
        showSavedOnly={showSavedOnly}
        savedCount={favoriteIds.length}
        onToggleSaved={openSaved}
        onOffer={handleAppBarGetService}
        onSignIn={openSignIn}
        onSignUp={openSignUp}
        onLogout={handleLogout}
        onSettings={() => setShowProfileSettings(true)}
        onShowWelcome={() => setShowAboutPage(true)}
        messagesBadge={chatUnread}
      />

      <div className="lg:pl-[260px] min-h-screen flex flex-col">
      <MobileAppBar
        lang={lang}
        activeView={activeView}
        brandLogo={brandLogo}
        currentUser={currentUser}
        onOpenMenu={() => setMobileMenuOpen(true)}
        onHome={() => handleBottomNavigateAny("browse")}
        notificationSlot={<NotificationCenter lang={lang} currentUser={currentUser} getAccessToken={() => supabaseService.getAccessToken()} onOpenItem={openInboxItem} />}
      />
      <DesktopTopBar
        lang={lang}
        setLang={setLang}
        activeView={activeView}
        subtitle={activeView === "browse" ? (lang === "fr" ? `Services de confiance ${cityIn}` : `Trusted services ${cityIn}`) : undefined}
        searchValue={searchQuery}
        onSearchChange={(v) => {
          setSearchQuery(v);
          if (activeView !== "browse") setActiveView("browse");
          setSelectedProviderForProfile(null);
        }}
        currentUser={currentUser}
        onSignIn={openSignIn}
        onProfile={() => handleBottomNavigateAny("dashboard")}
        notificationSlot={<NotificationCenter lang={lang} currentUser={currentUser} getAccessToken={() => supabaseService.getAccessToken()} onOpenItem={openInboxItem} />}
      />

      {/* Main Body */}
      <main className={`flex-1 w-full max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 lg:pt-7 ${activeView === "messages" ? "pb-24 lg:pb-6" : "pb-28 lg:pb-12"}`}>
        
        {/* IF LOGGED IN VIA GOOGLE (OR ANY FUTURE OAUTH PROVIDER) FOR THE FIRST TIME AND ROLE ISN'T
            CONFIRMED YET -> ASK THE "LOOKING FOR SERVICES" VS "OFFERING SERVICES" QUESTION THAT
            GOOGLE HAS NO WAY TO ANSWER FOR US. Sits ahead of the onboarding_completed gate below —
            once confirmed, currentUser.role updates and that gate takes over exactly as it already
            does for a fresh email+password provider signup. */}
        {currentUser && !currentUser.roleConfirmed ? (
          <div className="animate-fade-in max-w-lg mx-auto py-12">
            <div className="bg-white border border-amber-100 rounded-3xl shadow-sm p-6 sm:p-8 space-y-5 text-center">
              <div>
                <h2 className="text-lg font-black text-amber-950">
                  {lang === "fr" ? `Bienvenue, ${currentUser.fullName || ""} !` : `Welcome, ${currentUser.fullName || ""}!`}
                </h2>
                <p className="text-xs text-amber-800 font-serif mt-1.5">
                  {lang === "fr"
                    ? "Une dernière chose avant de continuer :"
                    : "One last thing before you continue:"}
                </p>
              </div>

              {roleConfirmError && (
                <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl p-3 text-xs font-bold flex items-center gap-2 text-left">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>{roleConfirmError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={roleConfirmSubmitting}
                  onClick={() => handleConfirmRole("client")}
                  className="flex flex-col items-center gap-2 p-5 rounded-2xl border-2 border-amber-100 hover:border-[#E8A317] hover:bg-amber-50/50 transition-all cursor-pointer disabled:opacity-50"
                >
                  <Search className="w-6 h-6 text-amber-800" />
                  <span className="text-xs font-black text-amber-950">
                    {lang === "fr" ? "Je cherche un service" : "I'm looking for services"}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={roleConfirmSubmitting}
                  onClick={() => handleConfirmRole("provider")}
                  className="flex flex-col items-center gap-2 p-5 rounded-2xl border-2 border-amber-100 hover:border-[#E8A317] hover:bg-amber-50/50 transition-all cursor-pointer disabled:opacity-50"
                >
                  <Briefcase className="w-6 h-6 text-amber-800" />
                  <span className="text-xs font-black text-amber-950">
                    {lang === "fr" ? "Je propose un service" : "I offer services"}
                  </span>
                </button>
              </div>

              {roleConfirmSubmitting && (
                <div className="flex items-center justify-center gap-1.5 text-xs text-amber-800">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {lang === "fr" ? "Enregistrement..." : "Saving..."}
                </div>
              )}
            </div>
          </div>
        ) : currentUser && !currentUser.onboarding_completed ? (
          <div className="animate-fade-in max-w-4xl mx-auto py-4">
            <OnboardingFlow
              lang={lang}
              setLang={setLang}
              userId={currentUser.id}
              userPhone={currentUser.phone}
              userEmail={currentUser.email}
              onComplete={(updated) => {
                setCurrentUser(updated);
                fetchRealProviders();
                fetchRealProviders();
                setActiveView("browse");
              }}
            />
          </div>
        ) : (
          <AnimatePresence mode="wait" custom={navDirection} initial={false}>
            <motion.div
              key={activeView}
              custom={navDirection}
              variants={viewTransitionVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.2, ease: "easeOut" }}
            >
            {/* VIEW 1: HOME / BROWSE — compact app layout: hero + need box, category rail, sticky
                toolbar, paginated grid; the right rail (xl+) holds city, promotions and the app. */}
            {activeView === "browse" && (
              <div id="search-listings-container">
                {selectedProviderForProfile ? (
                  <div className="max-w-5xl mx-auto">
                    <ProviderProfile
                      provider={selectedProviderForProfile}
                      lang={lang}
                      currentUser={currentUser}
                      isLoggedIn={!!currentUser}
                      onBack={() => setSelectedProviderForProfile(null)}
                      onBook={() => {
                        if (!currentUser) triggerAuthFunnel("book", selectedProviderForProfile);
                        else setActiveBookingProvider(selectedProviderForProfile);
                      }}
                      onChat={() => {
                        if (!currentUser) {
                          triggerAuthFunnel("chat", selectedProviderForProfile);
                        } else {
                          openChatWith(selectedProviderForProfile);
                        }
                      }}
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
                    <div className="min-w-0 space-y-4 sm:space-y-5 lg:space-y-6">
                      {/* Hero + plain-language need box (AI picks the category) */}
                      {!showSavedOnly && searchQuery === "" && (
                        <section className="relative overflow-hidden rounded-[28px] bg-amber-950 text-white">
                          <div className="absolute inset-0 weave opacity-40 pointer-events-none" />
                          <div className="absolute -right-24 -top-28 w-80 h-80 rounded-full bg-[#E8A317]/25 blur-3xl pointer-events-none" />
                          <div className="absolute -left-20 -bottom-28 w-72 h-72 rounded-full bg-[#B2482A]/30 blur-3xl pointer-events-none" />
                          <div className="relative p-4 sm:p-7 lg:p-8 lg:grid lg:grid-cols-[minmax(0,1fr)_230px] lg:gap-8 lg:items-end">
                            <div className="min-w-0">
                              <p className="text-[12px] sm:text-[13px] text-amber-100/70">
                                {homeGreeting}{currentUser?.fullName ? `, ${currentUser.fullName.split(" ")[0]}` : ""}
                                <span className="mx-1.5 text-amber-100/30">•</span>
                                {isAllCities ? (lang === "fr" ? "Tout le Cameroun" : "All Cameroon") : activeCity}
                              </p>
                              <h2 className="font-display text-[23px] sm:text-[36px] lg:text-[40px] leading-[1.06] mt-1 sm:mt-2 tracking-[-0.01em]">
                                {lang === "fr" ? "De quoi avez-vous besoin " : "What do you need "}
                                <span className="italic text-[#F2B840]">{lang === "fr" ? "aujourd'hui ?" : "today?"}</span>
                              </h2>
                              <form
                                onSubmit={(e) => { e.preventDefault(); handleAISearch(); }}
                                className="mt-3.5 sm:mt-5 flex items-center gap-2 bg-white rounded-full p-1.5 pl-4 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.6)] max-w-2xl"
                              >
                                <Sparkles className="w-5 h-5 text-[#B2482A] shrink-0" />
                                <input
                                  value={aiSearchQuery}
                                  onChange={(e) => setAiSearchQuery(e.target.value)}
                                  placeholder={lang === "fr" ? "Décrivez votre besoin…" : "Describe what you need…"}
                                  className="flex-1 min-w-0 bg-transparent text-amber-950 text-[15px] placeholder:text-amber-800/45 outline-none py-1.5 sm:py-2"
                                />
                                <button
                                  type="submit"
                                  disabled={aiSearching || !aiSearchQuery.trim()}
                                  className="shrink-0 inline-flex items-center gap-1.5 bg-amber-950 hover:bg-amber-900 disabled:opacity-50 text-white text-sm font-semibold rounded-full px-4 sm:px-5 py-2.5 cursor-pointer transition-colors"
                                >
                                  {aiSearching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                                  <span className="hidden sm:inline">{lang === "fr" ? "Trouver" : "Find"}</span>
                                </button>
                              </form>
                              {!aiSearching && aiSearchResult && (
                                <p className="mt-3 text-[13px] text-amber-100/85 max-w-2xl leading-relaxed">
                                  <span className="text-[#F2B840] font-semibold">
                                    {lang === "fr" ? "→ " : "→ "}
                                    {lang === "fr" ? CATEGORY_DETAILS[aiSearchResult.category as ServiceCategory]?.nameFR : CATEGORY_DETAILS[aiSearchResult.category as ServiceCategory]?.nameEN}
                                  </span>
                                  {"  "}{aiSearchResult.explanation}
                                </p>
                              )}
                              {!aiSearching && aiSearchError && (
                                <p className="mt-3 text-[13px] text-red-200 flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" />{aiSearchError}</p>
                              )}
                              {/* Shortcuts — phones/tablets (the sidebar covers these on desktop) */}
                              <div className="lg:hidden mt-3.5 -mx-4 px-4 flex gap-2 overflow-x-auto no-scrollbar">
                                {[
                                  { k: "ai", label: lang === "fr" ? "Assistant IA" : "AI assistant", icon: Sparkles, on: () => handleBottomNavigateAny("ai") },
                                  { k: "pros", label: lang === "fr" ? "Talents" : "Talent", icon: Users, on: () => handleBottomNavigateAny("professionals") },
                                  { k: "saved", label: `${lang === "fr" ? "Favoris" : "Saved"}${favoriteIds.length ? ` · ${favoriteIds.length}` : ""}`, icon: Heart, on: () => { setShowSavedOnly(true); setBrowseMode("filtered"); } },
                                  currentUser
                                    ? { k: "me", label: lang === "fr" ? "Mon espace" : "My space", icon: LayoutDashboard, on: () => handleBottomNavigateAny("dashboard") }
                                    : { k: "in", label: lang === "fr" ? "Se connecter" : "Sign in", icon: User, on: openSignIn },
                                ].map((a) => {
                                  const Icon = a.icon;
                                  return (
                                    <button key={a.k} onClick={a.on} className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-white/10 ring-1 ring-white/15 active:bg-white/20 px-3.5 py-2 text-[13px] font-medium text-white cursor-pointer transition">
                                      <Icon className="w-4 h-4 text-[#F2B840]" />{a.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                            <dl className="hidden lg:grid grid-cols-2 gap-2.5">
                              {[
                                { k: lang === "fr" ? "Prestataires" : "Providers", v: cityProvidersCount },
                                { k: lang === "fr" ? "Métiers" : "Trades", v: SUB_CATEGORIES.length },
                                { k: lang === "fr" ? "Quartiers" : "Areas", v: isAllCities ? "—" : cityNeighborhoods.length },
                                { k: lang === "fr" ? "Favoris" : "Saved", v: favoriteIds.length },
                              ].map((s) => (
                                <div key={s.k} className="rounded-2xl bg-white/[0.07] ring-1 ring-white/10 px-3.5 py-3">
                                  <dd className="font-display text-2xl leading-none">{s.v}</dd>
                                  <dt className="text-[11px] text-amber-100/60 mt-1.5">{s.k}</dt>
                                </div>
                              ))}
                            </dl>
                          </div>
                        </section>
                      )}


                      {/* Category rail */}
                      <section>
                        <div className="flex items-end justify-between mb-2 sm:mb-3">
                          <h3 className="font-display text-[17px] sm:text-[20px] text-amber-950 leading-none">{lang === "fr" ? "Catégories" : "Categories"}</h3>
                          <button onClick={() => setShowAllTrades((v) => !v)} className="text-[13px] font-semibold text-[#B2482A] hover:text-amber-950 inline-flex items-center gap-1 cursor-pointer">
                            {showAllTrades ? (lang === "fr" ? "Masquer les métiers" : "Hide trades") : (lang === "fr" ? `Tous les métiers (${SUB_CATEGORIES.length})` : `All trades (${SUB_CATEGORIES.length})`)}
                            {showAllTrades ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                          </button>
                        </div>
                        <div className="flex gap-2 sm:gap-2.5 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 pb-1 snap-x scroll-px-4 sm:scroll-px-0">
                          {[{ slug: "ALL", nameFr: "Tout", nameEn: "All" } as { slug: string; nameFr: string; nameEn: string }, ...allCategories].map((cat, i) => {
                            const builtIn = CATEGORY_DETAILS[cat.slug as ServiceCategory] as { nameFR: string; nameEN: string } | undefined;
                            const Icon = cat.slug === "ALL" ? LayoutGrid : getCategoryIcon(cat.slug);
                            const isSelected = cat.slug === "ALL" ? selectedCategory === "ALL" && !selectedSubcategory : selectedCategory === cat.slug && !selectedSubcategory;
                            const tones = ["bg-[#E8A317]/15 text-[#8a5a00]", "bg-[#B2482A]/12 text-[#B2482A]", "bg-amber-950/[0.08] text-amber-950", "bg-[#3C8562]/15 text-[#1E5B40]"];
                            return (
                              <button
                                key={cat.slug}
                                onClick={() => { setSelectedCategory(cat.slug); setSelectedSubcategory(null); setShowSavedOnly(false); }}
                                className={`snap-start shrink-0 sm:w-[88px] flex sm:flex-col items-center gap-2 pl-1.5 pr-3.5 py-1.5 sm:px-2 sm:py-3 rounded-full sm:rounded-2xl transition-all cursor-pointer active:scale-95 ${
                                  isSelected ? "bg-amber-950 text-white shadow-lg shadow-amber-950/20" : "bg-white ring-1 ring-amber-900/[0.08] text-amber-950 hover:ring-amber-900/20"
                                }`}
                              >
                                <span className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full sm:rounded-xl flex items-center justify-center ${isSelected ? "bg-[#E8A317] text-amber-950" : tones[i % tones.length]}`}>
                                  <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
                                </span>
                                <span className="text-[13px] sm:text-[11px] font-medium leading-tight whitespace-nowrap sm:whitespace-normal sm:text-center sm:line-clamp-2">
                                  {lang === "fr" ? (builtIn?.nameFR || cat.nameFr) : (builtIn?.nameEN || cat.nameEn)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        {showAllTrades && (
                          <div className="flex flex-wrap gap-1.5 mt-3 animate-fade-in max-h-52 overflow-y-auto overscroll-contain sm:max-h-none sm:overflow-visible">
                            {SUB_CATEGORIES.map((sub) => {
                              const isSelected = selectedSubcategory === sub.id;
                              return (
                                <button
                                  key={sub.id}
                                  onClick={() => {
                                    if (isSelected) setSelectedSubcategory(null);
                                    else { setSelectedSubcategory(sub.id); setSelectedCategory(sub.cat); }
                                  }}
                                  className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                                    isSelected ? "bg-amber-950 text-white" : "bg-white ring-1 ring-amber-900/10 text-amber-900 hover:ring-amber-900/25"
                                  }`}
                                >
                                  {lang === "fr" ? sub.labelFR : sub.labelEN}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </section>

                      {/* Promotions — below the rail on phones/tablets; in the right rail on xl */}
                      {!compactView && !showSavedOnly && searchQuery === "" && selectedCategory === "ALL" && (
                        <div className="xl:hidden">
                          <PromotedAdsCarousel lang={lang} selectedCategory={selectedCategory} realProviders={realProviders} onViewProviderProfile={(prov) => setSelectedProviderForProfile(prov)} compact />
                        </div>
                      )}

                      {/* Sticky results toolbar */}
                      <section
                        className="sticky z-20 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0 py-2.5 bg-[#F5F1E6]/92 backdrop-blur-xl top-[calc(56px+env(safe-area-inset-top,0px))] lg:top-[68px]"
                      >
                        <div className="flex items-center gap-2">
                          <label className="lg:hidden relative flex-1 min-w-0">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-amber-800/50" />
                            <input
                              value={searchQuery}
                              onChange={(e) => setSearchQuery(e.target.value)}
                              placeholder={lang === "fr" ? "Rechercher…" : "Search…"}
                              className="w-full bg-white ring-1 ring-amber-900/10 focus:ring-2 focus:ring-[#E8A317]/60 rounded-full py-2.5 pl-10 pr-3 text-sm text-amber-950 outline-none"
                            />
                          </label>
                          <h3 className="hidden lg:block font-display text-[20px] text-amber-950 leading-none mr-auto">
                            {showSavedOnly ? (lang === "fr" ? "Vos favoris" : "Your saved providers") : (lang === "fr" ? "Prestataires" : "Providers")}
                            <span className="ml-2 font-sans text-sm text-amber-800/55">
                              {browseMode === "filtered" ? filteredProviders.length : groupedByCategory.reduce((n, g) => n + g.items.length, 0)}
                            </span>
                          </h3>
                          <button
                            onClick={() => setShowMobileFilters((v) => !v)}
                            className={`lg:hidden shrink-0 inline-flex items-center gap-1.5 h-[42px] px-3.5 rounded-full text-sm font-medium cursor-pointer ${showMobileFilters ? "bg-amber-950 text-white" : "bg-white ring-1 ring-amber-900/10 text-amber-950"}`}
                          >
                            <SlidersHorizontal className="w-4 h-4" />
                            {(selectedNeighborhood !== "ALL" || sortOption !== "relevance" || showSavedOnly || showActiveOnly) && <span className="w-1.5 h-1.5 rounded-full bg-[#E8A317]" />}
                          </button>
                          <div className="hidden lg:flex items-center gap-2">{filterControls}</div>
                        </div>
                        {showMobileFilters && <div className="lg:hidden flex flex-wrap items-center gap-2 mt-2.5 animate-fade-in">{filterControls}</div>}
                      </section>

                      {!searchQuery.trim() && !showSavedOnly && selectedFilterSection === "none" && (
                        <RecentlyViewedStrip lang={lang} providers={realProviders} excludeId={currentUser?.id} onOpen={(p) => setSelectedProviderForProfile(p)} />
                      )}

                      {selectedFilterSection !== "none" && (
                        <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#E8A317]/12 px-4 py-3">
                          <span className="text-sm font-medium text-amber-950">
                            {selectedFilterSection === "most-rated" && (lang === "fr" ? "Les mieux notés" : "Most rated")}
                            {selectedFilterSection === "trending-today" && (lang === "fr" ? "Tendances aujourd'hui" : "Trending today")}
                            {selectedFilterSection === "trending-week" && (lang === "fr" ? "Tendances de la semaine" : "Trending this week")}
                            {selectedFilterSection === "trending-month" && (lang === "fr" ? "Tendances du mois" : "Trending this month")}
                          </span>
                          <button onClick={() => setSelectedFilterSection("none")} className="text-xs font-semibold text-amber-950 underline cursor-pointer">{lang === "fr" ? "Effacer" : "Clear"}</button>
                        </div>
                      )}

                      {browseMode === "byCategory" ? (
                        <div className="space-y-8">
                          {groupedByCategory.length === 0 ? (
                            <div className="bg-white rounded-3xl ring-1 ring-amber-900/[0.08] p-12 text-center text-sm text-amber-800/70">{t.noProviders}</div>
                          ) : (
                            groupedByCategory.map(({ cat, items }) => {
                              const builtIn = CATEGORY_DETAILS[cat.slug as ServiceCategory] as { nameFR: string; nameEN: string } | undefined;
                              const Icon = getCategoryIcon(cat.slug);
                              return (
                                <div key={cat.slug} id={`cat-section-${cat.slug}`} className="space-y-3 scroll-mt-40">
                                  <div className="flex items-center gap-2.5">
                                    <span className="w-9 h-9 rounded-xl bg-amber-950 text-[#F2B840] flex items-center justify-center"><Icon className="w-[18px] h-[18px]" /></span>
                                    <h3 className="font-display text-xl text-amber-950">{lang === "fr" ? (builtIn?.nameFR || cat.nameFr) : (builtIn?.nameEN || cat.nameEn)}</h3>
                                    <span className="text-xs text-amber-800/55">{items.length}</span>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-2.5 sm:gap-4">
                                    {items.map((p) => (
                                      <ServiceCard
                                        key={p.id}
                                        provider={p}
                                        lang={lang}
                                        isLoggedIn={!!currentUser}
                                        onGetService={() => triggerAuthFunnel("book", p)}
                                        onBook={() => (currentUser ? setActiveBookingProvider(p) : triggerAuthFunnel("book", p))}
                                        onChat={() => (currentUser ? openChatWith(p) : triggerAuthFunnel("chat", p))}
                                        onViewProfile={() => setSelectedProviderForProfile(p)}
                                      />
                                    ))}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      ) : (
                        <div className="space-y-6">
                          {!realProvidersLoaded ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-2.5 sm:gap-4">
                              {Array.from({ length: 4 }).map((_, i) => (
                                <div key={i} className="rounded-3xl bg-white ring-1 ring-amber-900/[0.06] overflow-hidden">
                                  <div className="h-28 skeleton" />
                                  <div className="p-5 space-y-3"><div className="h-4 w-2/3 rounded skeleton" /><div className="h-3 w-1/2 rounded skeleton" /><div className="h-9 rounded-full skeleton" /></div>
                                </div>
                              ))}
                            </div>
                          ) : filteredProviders.length === 0 ? (
                            <div className="bg-white rounded-3xl ring-1 ring-amber-900/[0.08] px-6 py-12 sm:p-14 text-center relative overflow-hidden">
                              <div className="absolute inset-x-0 top-0 h-1 tricolor-rule" />
                              <span className="mx-auto w-14 h-14 rounded-full bg-[#E8A317]/15 text-[#B2482A] flex items-center justify-center">
                                {showSavedOnly ? <Heart className="w-6 h-6" /> : <MapPin className="w-6 h-6" />}
                              </span>
                              <h3 className="font-display text-2xl text-amber-950 mt-4">
                                {showSavedOnly
                                  ? (lang === "fr" ? "Aucun favori pour l'instant" : "No saved providers yet")
                                  : cityProvidersCount === 0 && !isAllCities
                                  ? (lang === "fr" ? `One Village arrive à ${activeCity}` : `One Village is coming to ${activeCity}`)
                                  : (lang === "fr" ? "Rien pour ces filtres" : "Nothing for these filters")}
                              </h3>
                              <p className="text-sm text-amber-800/70 mt-2 max-w-md mx-auto leading-relaxed">
                                {showSavedOnly
                                  ? (lang === "fr" ? "Touchez le cœur sur un prestataire pour le retrouver ici." : "Tap the heart on any provider to keep them here.")
                                  : cityProvidersCount === 0 && !isAllCities
                                  ? (lang === "fr"
                                      ? `Aucun prestataire n'est encore inscrit à ${activeCity}. Soyez le premier — ou publiez votre besoin sur le tableau d'annonces.`
                                      : `No providers have joined in ${activeCity} yet. Be the first — or post what you need on the community board.`)
                                  : t.noProviders}
                              </p>
                              <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-2.5">
                                {cityProvidersCount === 0 && !isAllCities && !showSavedOnly ? (
                                  <>
                                    <button onClick={handleAppBarGetService} className="bg-amber-950 hover:bg-amber-900 text-white text-sm font-semibold px-5 py-2.5 rounded-full cursor-pointer transition-colors">
                                      {lang === "fr" ? "Proposer mes services ici" : "Offer my services here"}
                                    </button>
                                    <button onClick={() => setActiveView("ads")} className="text-sm font-semibold text-amber-950 px-5 py-2.5 rounded-full ring-1 ring-amber-900/15 hover:bg-amber-50 cursor-pointer transition-colors">
                                      {lang === "fr" ? "Publier une annonce" : "Post a request"}
                                    </button>
                                    <button onClick={() => setActiveCity(ALL_CITIES)} className="text-sm font-semibold text-[#B2482A] px-3 py-2.5 cursor-pointer link-draw">
                                      {lang === "fr" ? "Voir tout le Cameroun" : "See all of Cameroon"}
                                    </button>
                                  </>
                                ) : (
                                  <>
                                  {searchQuery.trim() && !showSavedOnly && (() => {
                                    // No match: suggest categories that look like the search, and offer the assistant.
                                    const sugg = suggestCategories(searchQuery, allCategories);
                                    return (
                                      <div className="flex flex-wrap items-center justify-center gap-2 w-full sm:w-auto">
                                        {sugg.map((c) => (
                                          <button key={c.slug}
                                            onClick={() => { setSearchQuery(""); setSelectedSubcategory(null); setSelectedCategory(c.slug as ServiceCategory); setBrowseMode("filtered"); }}
                                            className="text-sm font-semibold text-amber-950 bg-[#E8A317]/15 hover:bg-[#E8A317]/25 px-4 py-2.5 rounded-full cursor-pointer transition-colors">
                                            {lang === "fr" ? c.nameFr : c.nameEn}
                                          </button>
                                        ))}
                                        <button
                                          onClick={() => { setAiPrefill(lang === "fr" ? `Je cherche : ${searchQuery.trim()}` : `I am looking for: ${searchQuery.trim()}`); handleBottomAI(); }}
                                          className="bg-amber-950 hover:bg-amber-900 text-white text-sm font-semibold px-5 py-2.5 rounded-full cursor-pointer transition-colors">
                                          {lang === "fr" ? "Demander à l'assistant" : "Ask the assistant"}
                                        </button>
                                      </div>
                                    );
                                  })()}
                                  <button
                                    onClick={() => { setSearchQuery(""); setSelectedCategory("ALL"); setSelectedSubcategory(null); setSelectedNeighborhood("ALL"); setSelectedFilterSection("none"); setShowSavedOnly(false); setShowActiveOnly(false); }}
                                    className="text-sm font-semibold text-amber-950 px-5 py-2.5 rounded-full ring-1 ring-amber-900/15 hover:bg-amber-50 cursor-pointer transition-colors"
                                  >
                                    {lang === "fr" ? "Effacer les filtres" : "Clear filters"}
                                  </button>
                                  </>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-2.5 sm:gap-4">
                              {filteredProviders
                                .slice((currentPage - 1) * providersPerPage, currentPage * providersPerPage)
                                .map((p, index) => (
                                  <motion.div
                                    key={p.id}
                                    initial={{ opacity: 0, y: 14 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ duration: 0.3, ease: "easeOut", delay: Math.min(index, 6) * 0.04 }}
                                  >
                                    <ServiceCard
                                      provider={p}
                                      lang={lang}
                                      isLoggedIn={!!currentUser}
                                      onGetService={() => triggerAuthFunnel("book", p)}
                                      onBook={() => (currentUser ? setActiveBookingProvider(p) : triggerAuthFunnel("book", p))}
                                      onChat={() => (currentUser ? openChatWith(p) : triggerAuthFunnel("chat", p))}
                                      onViewProfile={() => setSelectedProviderForProfile(p)}
                                    />
                                  </motion.div>
                                ))}
                            </div>
                          )}

                          {Math.ceil(filteredProviders.length / providersPerPage) > 1 && (
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                onClick={() => { setCurrentPage((prev) => Math.max(prev - 1, 1)); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                                disabled={currentPage === 1}
                                className="w-10 h-10 rounded-full bg-white ring-1 ring-amber-900/10 text-amber-950 disabled:opacity-40 flex items-center justify-center cursor-pointer"
                                aria-label={lang === "fr" ? "Précédent" : "Previous"}
                              >
                                <ChevronLeft className="w-4 h-4" />
                              </button>
                              <span className="sm:hidden px-3 text-sm font-semibold text-amber-950">{currentPage} / {Math.ceil(filteredProviders.length / providersPerPage)}</span>
                              {Array.from({ length: Math.ceil(filteredProviders.length / providersPerPage) }, (_, i) => i + 1).map((page) => (
                                <button
                                  key={page}
                                  onClick={() => { setCurrentPage(page); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                                  className={`hidden sm:inline-flex items-center justify-center w-10 h-10 rounded-full text-sm font-semibold cursor-pointer transition-colors ${currentPage === page ? "bg-amber-950 text-white" : "bg-white ring-1 ring-amber-900/10 text-amber-950 hover:bg-amber-50"}`}
                                >
                                  {page}
                                </button>
                              ))}
                              <button
                                onClick={() => { setCurrentPage((prev) => Math.min(prev + 1, Math.ceil(filteredProviders.length / providersPerPage))); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                                disabled={currentPage === Math.ceil(filteredProviders.length / providersPerPage)}
                                className="w-10 h-10 rounded-full bg-white ring-1 ring-amber-900/10 text-amber-950 disabled:opacity-40 flex items-center justify-center cursor-pointer"
                                aria-label={lang === "fr" ? "Suivant" : "Next"}
                              >
                                <ChevronRight className="w-4 h-4" />
                              </button>
                            </div>
                          )}

                          {(matchingProfessionalProfiles.length > 0 || matchingJobPostings.length > 0) && (
                            <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
                              {matchingProfessionalProfiles.length > 0 && (
                                <div className="rounded-3xl bg-white ring-1 ring-amber-900/[0.08] p-5">
                                  <h3 className="font-display text-lg text-amber-950 flex items-center gap-2">
                                    <Users className="w-[18px] h-[18px] text-[#1E5B40]" />
                                    {lang === "fr" ? "Talents" : "Talent"} <span className="font-sans text-sm text-amber-800/55">{matchingProfessionalProfiles.length}</span>
                                  </h3>
                                  <div className="mt-3 divide-y divide-amber-900/[0.06]">
                                    {matchingProfessionalProfiles.slice(0, 5).map((p) => (
                                      <a key={p.userId} href={`/pro/${p.userId}`} target="_blank" rel="noreferrer" className="flex items-center gap-3 py-2.5 hover:bg-amber-50/60 rounded-xl px-1">
                                        <span className="w-9 h-9 rounded-full bg-amber-100 overflow-hidden flex items-center justify-center shrink-0">
                                          {p.avatarUrl ? <img src={p.avatarUrl} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" /> : <User className="w-4 h-4 text-amber-800/50" />}
                                        </span>
                                        <span className="min-w-0">
                                          <span className="block text-sm font-semibold text-amber-950 truncate">{p.fullName}</span>
                                          <span className="block text-xs text-amber-800/65 truncate">{p.headline}</span>
                                        </span>
                                      </a>
                                    ))}
                                  </div>
                                </div>
                              )}
                              {matchingJobPostings.length > 0 && (
                                <div className="rounded-3xl bg-white ring-1 ring-amber-900/[0.08] p-5">
                                  <h3 className="font-display text-lg text-amber-950 flex items-center gap-2">
                                    <Briefcase className="w-[18px] h-[18px] text-[#B2482A]" />
                                    {lang === "fr" ? "Emplois" : "Jobs"} <span className="font-sans text-sm text-amber-800/55">{matchingJobPostings.length}</span>
                                  </h3>
                                  <div className="mt-3 divide-y divide-amber-900/[0.06]">
                                    {matchingJobPostings.slice(0, 5).map((j) => (
                                      <a key={j.id} href={`/job/${j.id}`} target="_blank" rel="noreferrer" className="block py-2.5 hover:bg-amber-50/60 rounded-xl px-1">
                                        <span className="block text-sm font-semibold text-amber-950 truncate">{j.title}</span>
                                        <span className="block text-xs text-amber-800/65">{j.companyName || (lang === "fr" ? "Particulier" : "Individual")}</span>
                                      </a>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Right rail (xl+) */}
                    <aside className="hidden xl:block space-y-5 sticky top-[88px]">
                      <div className="rounded-3xl bg-white ring-1 ring-amber-900/[0.08] p-5 relative overflow-hidden">
                        <div className="absolute inset-x-0 top-0 h-1 tricolor-rule" />
                        <p className="text-[11px] uppercase tracking-[0.16em] text-[#B2482A] font-semibold">
                          {isAllCities
                            ? (lang === "fr" ? "Cameroun" : "Cameroon")
                            : (lang === "fr" ? `Région ${getRegionForCity(activeCity)?.nameFR || ""}` : `${getRegionForCity(activeCity)?.nameEN || ""} Region`)}
                        </p>
                        <div className="flex items-end justify-between gap-3 mt-1.5">
                          <h4 className="font-display text-[28px] leading-none text-amber-950 truncate">{isAllCities ? (lang === "fr" ? "Tout le pays" : "Whole country") : activeCity}</h4>
                          <CityChip lang={lang} variant="inline" className="text-xs shrink-0" />
                        </div>
                        <p className="text-xs text-amber-800/65 mt-3 leading-relaxed">
                          {lang === "fr"
                            ? "Chaque profil vérifié rend le village plus fort. Invitez les artisans que vous connaissez."
                            : "Every verified profile makes the village stronger. Invite the craftspeople you know."}
                        </p>
                        <button
                          onClick={() => {
                            const url = window.location.origin;
                            const text = lang === "fr"
                              ? `Rejoins One Village ${cityIn} pour trouver ou proposer des services de confiance : ${url}`
                              : `Join One Village ${cityIn} to find or offer trusted local services: ${url}`;
                            if ((navigator as any).share) (navigator as any).share({ title: "One Village", text, url }).catch(() => {});
                            else window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
                          }}
                          className="mt-4 w-full inline-flex items-center justify-center gap-2 bg-amber-950 hover:bg-amber-900 text-white text-sm font-semibold py-2.5 rounded-full cursor-pointer transition-colors"
                        >
                          <Share2 className="w-4 h-4" /> {lang === "fr" ? "Inviter sur WhatsApp" : "Invite on WhatsApp"}
                        </button>
                      </div>

                      {!compactView && (
                        <PromotedAdsCarousel lang={lang} selectedCategory={selectedCategory} realProviders={realProviders} onViewProviderProfile={(prov) => setSelectedProviderForProfile(prov)} compact />
                      )}

                      <button onClick={() => handleBottomNavigateAny("ai")} className="w-full text-left rounded-3xl bg-[#B2482A] text-white p-5 relative overflow-hidden cursor-pointer group">
                        <div className="absolute -right-10 -bottom-10 w-40 h-40 rounded-full bg-[#E8A317]/30 blur-2xl group-hover:scale-110 transition-transform duration-500" />
                        <Sparkles className="w-6 h-6 text-[#F2B840] relative" />
                        <p className="font-display text-xl mt-3 relative">{lang === "fr" ? "Demandez à l'assistant" : "Ask the assistant"}</p>
                        <p className="text-xs text-white/75 mt-1 relative leading-relaxed">
                          {lang === "fr" ? `Prix justes ${cityIn}, traductions en langues locales, conseils.` : `Fair prices ${cityIn}, local-language translations, advice.`}
                        </p>
                        <span className="mt-3 inline-flex items-center gap-1 text-[13px] font-semibold text-[#F2B840] relative">{lang === "fr" ? "Ouvrir" : "Open"} <ChevronRight className="w-4 h-4" /></span>
                      </button>

                      {!isInstalledApp() && (
                        <div className="rounded-3xl bg-amber-950 p-5">
                          <p className="font-display text-xl text-white">{lang === "fr" ? "One Village sur votre téléphone" : "One Village on your phone"}</p>
                          <p className="text-xs text-amber-100/65 mt-1 mb-4">{lang === "fr" ? "Notifications, accès rapide, moins de données." : "Notifications, quick access, less data."}</p>
                          <AppDownloadButtons lang={lang} tone="dark" layout="stack" />
                        </div>
                      )}
                    </aside>
                  </div>
                )}
              </div>
            )}

            {/* VIEW 1b: AI ASSISTANT (dedicated page) */}
            {activeView === "ai" && (
              <div className="animate-fade-in max-w-3xl mx-auto">
                <div className="bg-white border border-amber-100 rounded-3xl p-1.5 sm:p-2 shadow-sm">
                  <AIGuide lang={lang} onApplyPolishedDescription={() => {}} onOpenProvider={openProviderById} initialQuestion={aiPrefill} />
                </div>
              </div>
            )}

            {/* VIEW 2: AD BOARD */}
            {activeView === "ads" && (
              <div className="animate-fade-in">
                <React.Suspense fallback={<SectionFallback />}>
                  <AdBoard lang={lang} currentUser={currentUser} onOpenChat={(poster, draft) => openChatWith(poster, draft)} />
                </React.Suspense>
              </div>
            )}

            {/* VIEW 2b: JOB POSTINGS BROWSE */}
            {activeView === "jobs" && (
              <div className="animate-fade-in">
                <JobsBrowsePage lang={lang} currentUserId={currentUser?.id || null} />
              </div>
            )}

            {/* VIEW 2c: PROFESSIONAL PROFILES DIRECTORY */}
            {activeView === "professionals" && (
              <div className="animate-fade-in">
                {!currentUser ? (
                  <SignInRequired lang={lang} variant="inline" onSignIn={openSignIn} />
                ) : (
                <ProfessionalDirectoryPage
                  lang={lang}
                  currentUserId={currentUser?.id || null}
                  onCreateProfile={openProfessionalProfileCreation}
                />
                )}
              </div>
            )}

            {/* MESSAGES */}
            {activeView === "messages" && (
              <div className="animate-fade-in">
                {currentUser ? (
                  <MessagesView lang={lang} currentUser={currentUser} target={messageTarget} onBrowse={() => handleBottomNavigateAny("browse")} onReviewProvider={openProviderReviews} />
                ) : (
                  <div className="max-w-md mx-auto text-center py-16 space-y-4">
                    <p className="font-display text-2xl text-amber-950">{lang === "fr" ? "Vos messages" : "Your messages"}</p>
                    <p className="text-sm text-amber-800/70">{lang === "fr" ? "Connectez-vous pour discuter avec les prestataires." : "Sign in to chat with providers."}</p>
                    <button onClick={openSignIn} className="px-5 py-2.5 rounded-full bg-amber-950 text-white text-sm font-semibold cursor-pointer">{lang === "fr" ? "Se connecter" : "Sign in"}</button>
                  </div>
                )}
              </div>
            )}

            {/* VIEW 3: USER/PROVIDER DASHBOARD */}
            {activeView === "dashboard" && (
              <div className="animate-fade-in max-w-4xl mx-auto">
                {currentUser ? (
                  <React.Suspense fallback={<SectionFallback />}>
                    <Dashboard
                      lang={lang}
                      onOpenChat={(p) => openChatWith(p)}
                      currentUser={currentUser}
                      setCurrentUser={setCurrentUser}
                      onOfferService={() => setShowAddServiceModal(true)}
                      onEditProfile={() => { setProfileSettingsInitialTab("personal"); setShowProfileSettings(true); }}
                    />
                  </React.Suspense>
                ) : (
                  <div className="text-center py-16 bg-white border border-amber-100 rounded-3xl p-8">
                    <p className="text-sm font-bold text-amber-950">Veuillez vous connecter pour accéder à votre tableau de bord.</p>
                  </div>
                )}
              </div>
            )}

            </motion.div>
          </AnimatePresence>
        )}
      </main>
      </div>

      {/* Phone / installed-app chrome: tab bar, menu sheet, live toasts. Portaled to <body> so no
          transformed ancestor can break position: fixed. Hidden while the auth modal is open. */}
      {!showAuthModal && createPortal(
        <BottomNav
          lang={lang}
          active={mobileMenuOpen ? "menu" : activeView === "browse" ? "browse" : activeView === "ads" ? "ads" : activeView === "jobs" ? "jobs" : "menu"}
          onNavigate={(v) => handleBottomNavigateAny(v as AppView)}
          onOffer={handleBottomOffer}
          onMenu={() => setMobileMenuOpen(true)}
          menuBadge={chatUnread}
        />,
        document.body
      )}
      <MobileMenuSheet
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        lang={lang}
        setLang={setLang}
        activeView={activeView}
        onNavigate={handleBottomNavigateAny}
        currentUser={currentUser}
        showSavedOnly={showSavedOnly}
        savedCount={favoriteIds.length}
        onToggleSaved={openSaved}
        onOffer={handleAppBarGetService}
        onSignIn={openSignIn}
        onSignUp={openSignUp}
        onLogout={handleLogout}
        onSettings={() => setShowProfileSettings(true)}
        onShowWelcome={() => setShowAboutPage(true)}
        messagesBadge={chatUnread}
      />
      <LiveToast lang={lang} onOpenItem={openInboxItem} />

      {/* Combined Sign In / Sign Up Modal */}
      {showAuthModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 animate-fade-in flex items-end sm:items-center justify-center sm:p-4">
          <div className="bg-white rounded-t-[28px] sm:rounded-3xl max-w-md w-full max-h-[92dvh] overflow-y-auto overscroll-contain px-5 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+20px)] sm:p-8 shadow-xl space-y-4 relative">
            <div className="sm:hidden mx-auto w-10 h-1.5 rounded-full bg-amber-900/15" />
            {!pendingOtpEmail && (
              <p className="font-display text-[22px] leading-tight text-amber-950 pr-12 pt-1 sm:pt-0">
                {pendingAction
                  ? (lang === "fr" ? "Connectez-vous pour continuer" : "Sign in to continue")
                  : authTab === "signin" ? (lang === "fr" ? "Bon retour" : "Welcome back") : (lang === "fr" ? "Rejoignez le village" : "Join the village")}
              </p>
            )}
            <button
              onClick={() => {
                setShowAuthModal(false);
                setPendingAction(null);
                setPendingOtpEmail(null);
                setOtpCode("");
                setErrorMsg("");
                setSuccessMsg("");
              }}
              className="absolute top-5 right-4 sm:top-6 sm:right-6 text-amber-800/80 hover:text-amber-950 bg-amber-50 hover:bg-amber-100 p-2 rounded-full transition-all cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            {authFormBody}
          </div>
        </div>
      )}

      {/* One-time "where do you live?" for accounts created before One Village went nationwide */}
      <CityPickerSheet
        open={showCityPrompt}
        onClose={() => setShowCityPrompt(false)}
        lang={lang}
        allowAll={false}
        value={currentUser?.city || ""}
        onSelect={(c) => { saveHomeCity(c); }}
        title={lang === "fr" ? "Dans quelle ville habitez-vous ?" : "Which city do you live in?"}
      />

      {/* Booking Modal Overlay */}
      {activeBookingProvider && currentUser && (
        <BookingModal
          provider={activeBookingProvider}
          currentUser={currentUser}
          lang={lang}
          onClose={() => setActiveBookingProvider(null)}
          onBookingSuccess={() => {
            fetchRealProviders();
            setActiveView("dashboard");
          }}
        />
      )}

      {/* "Offer a service" for a signed-in client: the real provider registration (it used to set
          a flag nothing rendered). On success the account becomes a provider account. */}
      {showAddServiceModal && currentUser && currentUser.role !== "provider" && (
        <div className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm overflow-y-auto" role="dialog" aria-modal="true" aria-label={lang === "fr" ? "Proposer un service" : "Offer a service"}>
          <div className="min-h-full flex items-start sm:items-center justify-center p-0 sm:p-6">
            <div className="w-full sm:max-w-2xl bg-white sm:rounded-3xl shadow-2xl p-4 sm:p-6">
              <React.Suspense fallback={<SectionFallback />}>
                <ProviderWizard
                  lang={lang}
                  userId={currentUser.id}
                  userPhone={currentUser.phone || ""}
                  fullName={currentUser.fullName || ""}
                  onCancel={() => setShowAddServiceModal(false)}
                  onSuccess={async () => {
                    try {
                      const updated = await supabaseService.updateUserProfile({ role: "provider", onboarding_completed: true });
                      setCurrentUser(updated);
                    } catch (err) {
                      console.error("Could not switch the account to provider:", err);
                    }
                    setShowAddServiceModal(false);
                    fetchRealProviders();
                    setActiveView("dashboard");
                  }}
                />
              </React.Suspense>
            </div>
          </div>
        </div>
      )}

      {/* My Profile Settings Overlay */}
      {showProfileSettings && currentUser && (
        <ProfileSettings
          lang={lang}
          currentUser={currentUser}
          initialTab={profileSettingsInitialTab}
          onClose={() => { setShowProfileSettings(false); setProfileSettingsInitialTab("personal"); }}
          onUpdated={(updated) => {
            setCurrentUser(updated);
            fetchRealProviders();
          }}
        />
      )}
    </div>
    </ErrorBoundary>
  );
}
