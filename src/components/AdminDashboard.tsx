import { KYC_LABELS, distanceKm } from "./IdentityCapture.tsx";
import React, { useState, useEffect, useMemo } from "react";
import { motion } from "motion/react";
import {
  PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, LineChart, Line,
} from "recharts";
import {
  Users,
  FolderTree,
  BookOpen,
  AlertTriangle,
  ShieldCheck,
  Trash2,
  Check,
  X,
  RefreshCw,
  Search,
  Plus,
  Shuffle,
  ShieldAlert,
  Megaphone,
  Sparkles,
  LayoutDashboard,
  Table2,
  ChevronUp,
  ChevronDown,
  Star,
  Briefcase,
  UserCheck,
  Download,
  Bell,
  History,
  UserPlus,
  Menu,
  ClipboardList,
  TrendingUp,
  ArrowRight,
  Bot,
} from "lucide-react";
import { AdminAuditTab, AdminBroadcastTab, AdminContentTab } from "./AdminContentTabs.tsx";
import AdminAiTab from "./AdminAiTab.tsx";
import AdminAnalyticsTab, { AnalyticsSnapshot } from "./AdminAnalyticsTab.tsx";
import AdminKycReminders, { KycFollowupAlert } from "./AdminKycReminders.tsx";
import AdminAddProvider from "./AdminAddProvider.tsx";
import AdminClaimLink from "./AdminClaimLink.tsx";
import { RegistrationsOverview, UnfinishedProviders } from "./AdminRegistrations.tsx";
import { sinceText } from "../lib/adminRegistrations.ts";
import { downloadCsv, ui } from "./adminUi.tsx";
import { adminAuth, supabaseService } from "../lib/supabase.ts";
import { toTitleCase } from "../lib/textFormat.ts";

import { cityText, writableCityNeighborhoods, useActiveCity } from "../lib/city.ts";
import { ALL_NEIGHBORHOODS } from "../data/cameroonCities.ts";

interface AdminDashboardProps {
  lang: "fr" | "en";
  currentUser: any;
}

type AdminTab = "overview" | "directory" | "accounts" | "categories" | "category_suggestions" | "bookings" | "moderation" | "id_approvals" | "promoted_ads" | "job_postings" | "professional_profiles" | "content" | "broadcast" | "audit" | "ai" | "analytics";

// Item 3: donut/bar chart colors — status semantics (amber=pending, forest green=approved,
// terracotta-red=rejected) plus a general rotating palette for multi-series bar charts.
const STATUS_COLORS: Record<string, string> = {
  pending: "#E8A317",
  approved: "#1E5B40",
  rejected: "#B8492E",
};
const CHART_COLORS = ["#E8A317", "#1E5B40", "#9A3B1F", "#3C8562", "#F2B840", "#B8492E"];

export default function AdminDashboard({ 
  lang, 
  currentUser
}: AdminDashboardProps) {
  useActiveCity(); // re-render when the city changes
  const [activeTab, setActiveTab] = useState<AdminTab>("overview");

  // Data lists
  const [accounts, setAccounts] = useState<any[]>([]);
  // The overview and the Vérifications tab also use the account list; null until it has loaded.
  const [accountsReady, setAccountsReady] = useState(false);
  const [accountsError, setAccountsError] = useState("");
  const [categories, setCategories] = useState<any[]>([]);
  const [bookingsList, setBookingsList] = useState<any[]>([]);
  const [flaggedReviews, setFlaggedReviews] = useState<any[]>([]);
  // Providers' work photos (public on their profiles), newest first, for moderation.
  const [portfolioPhotos, setPortfolioPhotos] = useState<any[]>([]);
  const [promotedAdsList, setPromotedAdsList] = useState<any[]>([]);
  const [pendingProviders, setPendingProviders] = useState<any[]>([]);
  const [categorySuggestions, setCategorySuggestions] = useState<any[]>([]);

  // Item 3: Vue d'Ensemble live stats
  const [overviewStats, setOverviewStats] = useState<any | null>(null);

  // Item 1: Répertoire des Services directory
  const [directoryProviders, setDirectoryProviders] = useState<any[]>([]);
  const [directoryCategories, setDirectoryCategories] = useState<Array<{ id: number; slug: string; nameFr: string; nameEn: string }>>([]);
  const [dirFilterCategory, setDirFilterCategory] = useState("ALL");
  const [dirFilterNeighborhood, setDirFilterNeighborhood] = useState("ALL");
  const [dirFilterStatus, setDirFilterStatus] = useState("ALL");
  const [dirDateFrom, setDirDateFrom] = useState("");
  const [dirDateTo, setDirDateTo] = useState("");
  const [dirSortField, setDirSortField] = useState<"name" | "createdAt" | "rating">("createdAt");
  const [dirSortDir, setDirSortDir] = useState<"asc" | "desc">("desc");

  // Item 2: Répertoire detail panel
  const [selectedDirectoryId, setSelectedDirectoryId] = useState<string | null>(null);
  const [directoryDetail, setDirectoryDetail] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // "Offres d'Emploi" admin tab
  const [jobPostingsAdmin, setJobPostingsAdmin] = useState<any[]>([]);
  const [jobFilterStatus, setJobFilterStatus] = useState("ALL");
  const [jobFilterCategory, setJobFilterCategory] = useState("ALL");
  const [jobFilterEmploymentType, setJobFilterEmploymentType] = useState("ALL");
  const [jobSortField, setJobSortField] = useState<"title" | "createdAt" | "applicationCount">("createdAt");
  const [jobSortDir, setJobSortDir] = useState<"asc" | "desc">("desc");
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [jobDetail, setJobDetail] = useState<any | null>(null);
  const [jobDetailLoading, setJobDetailLoading] = useState(false);
  const [jobActionBusy, setJobActionBusy] = useState(false);

  // "Profils Professionnels" admin tab
  const [professionalProfilesAdmin, setProfessionalProfilesAdmin] = useState<any[]>([]);
  const [profFilterAvailability, setProfFilterAvailability] = useState("ALL");
  const [selectedProfUserId, setSelectedProfUserId] = useState<string | null>(null);
  const [profDetail, setProfDetail] = useState<any | null>(null);
  const [profDetailLoading, setProfDetailLoading] = useState(false);
  const [profActionBusy, setProfActionBusy] = useState(false);

  // Loading & Action states
  const [loading, setLoading] = useState<Record<string, boolean>>({});
  const [loadError, setLoadError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [stats, setStats] = useState<Record<string, number | null> | null>(null);
  const [showAddProvider, setShowAddProvider] = useState(false);
  const [claimFor, setClaimFor] = useState<any | null>(null);
  const [accountRole, setAccountRole] = useState<"all" | "provider" | "client" | "admin" | "suspended" | "offline" | "pending" | "unfinished" | "rejected">("all");
  const [navOpen, setNavOpen] = useState(false);
  
  // Forms states
  const [newCatNameFR, setNewCatNameFR] = useState("");
  const [newCatNameEN, setNewCatNameEN] = useState("");
  const [newCatSlug, setNewCatSlug] = useState("");
  const [newCatIcon, setNewCatIcon] = useState("");
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");
  
  // Category Merge states
  const [sourceSlug, setSourceSlug] = useState("");
  const [targetSlug, setTargetSlug] = useState("");
  const [mergeError, setMergeError] = useState("");
  const [mergeSuccess, setMergeSuccess] = useState("");

  // Provider Edit state
  const [editingProvider, setEditingProvider] = useState<any | null>(null);
  const [editName, setEditName] = useState("");
  const [editBusinessName, setEditBusinessName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editNeighborhood, setEditNeighborhood] = useState("");
  const [editRate, setEditRate] = useState(0);
  const [editRateUnit, setEditRateUnit] = useState("jour");
  const [editDescription, setEditDescription] = useState("");
  const [editLanguages, setEditLanguages] = useState<string[]>([]);
  const [editVerified, setEditVerified] = useState(false);

  // Load section-specific data on tab switch
  const fetchData = async () => {
    setLoading(prev => ({ ...prev, [activeTab]: true }));
    setLoadError("");
    try {
      if (activeTab === "overview") {
        const [ov] = await Promise.all([supabaseService.getAdminOverviewStats(), loadAccounts()]);
        setOverviewStats(ov);
      } else if (activeTab === "directory") {
        const [dirData, cats] = await Promise.all([
          supabaseService.getAllProvidersDirectory(),
          supabaseService.getAllServiceCategories(),
        ]);
        setDirectoryProviders(dirData);
        setDirectoryCategories(cats);
      } else if (activeTab === "id_approvals") {
        const [pending] = await Promise.all([supabaseService.getPendingProviders(), loadAccounts()]);
        setPendingProviders(pending);
      } else if (activeTab === "category_suggestions") {
        setCategorySuggestions(await supabaseService.getCategorySuggestions());
      } else if (activeTab === "accounts") {
        setAccounts(await adminAuth.api("/accounts"));
        setAccountsReady(true);
      } else if (activeTab === "categories") {
        setCategories((await adminAuth.api("/categories")).categories);
      } else if (activeTab === "bookings") {
        setBookingsList(await adminAuth.api("/bookings"));
      } else if (activeTab === "moderation") {
        const [reviews, photos] = await Promise.all([
          adminAuth.api("/reviews"),
          adminAuth.api("/portfolio").catch(() => []),
        ]);
        setFlaggedReviews(reviews);
        setPortfolioPhotos(photos);
      } else if (activeTab === "promoted_ads") {
        setPromotedAdsList(await adminAuth.api("/promoted-ads"));
      } else if (activeTab === "job_postings") {
        const [jobs, cats] = await Promise.all([
          supabaseService.getAllJobPostingsAdmin(),
          supabaseService.getAllServiceCategories(),
        ]);
        setJobPostingsAdmin(jobs);
        setDirectoryCategories((prev) => (prev.length ? prev : cats));
      } else if (activeTab === "professional_profiles") {
        setProfessionalProfilesAdmin(await supabaseService.getAllProfessionalProfilesAdmin());
      }
    } catch (err) {
      console.error("Admin data fetch error:", err);
      setLoadError((err as any)?.message || "Chargement impossible.");
    } finally {
      setLoading(prev => ({ ...prev, [activeTab]: false }));
    }
  };

  useEffect(() => {
    fetchData();
  }, [activeTab]);

  // Never throws: a failure is shown in the panel that needs the list, not as a blank tab.
  const loadAccounts = () => adminAuth.api("/accounts").then(
    (rows) => { setAccounts(rows); setAccountsReady(true); setAccountsError(""); },
    (err) => setAccountsError(err?.message || "erreur"),
  );

  const loadStats = () => adminAuth.api("/stats").then(setStats).catch(() => {});
  useEffect(() => {
    loadStats();
    const interval = setInterval(loadStats, 60000);
    return () => clearInterval(interval);
  }, []);

  const goTo = (tab: AdminTab) => {
    setActiveTab(tab);
    setSearchQuery("");
    setNavOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Item 3: lightweight auto-refresh for the Overview tab while it's open — a simple interval, not
  // a realtime subscription, per the task's explicit ask to keep this tab lightweight.
  useEffect(() => {
    if (activeTab !== "overview") return;
    const interval = setInterval(() => {
      supabaseService.getAdminOverviewStats().then(setOverviewStats);
      loadAccounts();
    }, 60000);
    return () => clearInterval(interval);
  }, [activeTab]);

  // Vérifications: a provider who adds a missing document while the tab is open moves to "ready"
  // within a minute (this also renews the short-lived links to the ID photos).
  useEffect(() => {
    if (activeTab !== "id_approvals") return;
    const interval = setInterval(() => {
      supabaseService.getPendingProviders().then(setPendingProviders).catch(() => {});
    }, 60000);
    return () => clearInterval(interval);
  }, [activeTab]);

  // Item 4: realtime — a new pending provider or category suggestion refreshes its queue
  // automatically regardless of which tab is currently open, so switching to either tab always
  // shows the latest without a manual refresh. Requires service_providers/category_suggestions in
  // the supabase_realtime publication — see 20260718000000_admin_dashboard_realtime.sql.
  useEffect(() => {
    const unsubscribeProviders = supabaseService.subscribeToPendingProviders(() => {
      supabaseService.getPendingProviders().then(setPendingProviders).catch(() => {});
    });
    const unsubscribeSuggestions = supabaseService.subscribeToCategorySuggestions(() => {
      supabaseService.getCategorySuggestions().then(setCategorySuggestions);
    });
    return () => {
      unsubscribeProviders();
      unsubscribeSuggestions();
    };
  }, []);

  // Répertoire detail panel — pulls the full real record for one provider (Item 2).
  const handleOpenDirectoryDetail = async (id: string) => {
    setSelectedDirectoryId(id);
    setDetailLoading(true);
    setDirectoryDetail(null);
    try {
      const detail = await supabaseService.getProviderAdminDetail(id);
      setDirectoryDetail(detail);
    } catch (err) {
      console.error("Error loading provider detail:", err);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSortClick = (field: "name" | "createdAt" | "rating") => {
    if (dirSortField === field) {
      setDirSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setDirSortField(field);
      setDirSortDir(field === "name" ? "asc" : "desc");
    }
  };

  const filteredDirectory = useMemo(() => {
    let list = directoryProviders.filter((p) => {
      if (dirFilterCategory !== "ALL" && !(p.categorySlugs || []).includes(dirFilterCategory)) return false;
      if (dirFilterNeighborhood !== "ALL" && p.neighborhoodId !== dirFilterNeighborhood) return false;
      if (dirFilterStatus !== "ALL" && p.verificationStatus !== dirFilterStatus) return false;
      if (dirDateFrom && p.createdAt.slice(0, 10) < dirDateFrom) return false;
      if (dirDateTo && p.createdAt.slice(0, 10) > dirDateTo) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const haystack = `${p.name} ${p.businessName || ""}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
    list = [...list].sort((a, b) => {
      let cmp = 0;
      if (dirSortField === "name") cmp = (a.businessName || a.name || "").localeCompare(b.businessName || b.name || "");
      else if (dirSortField === "createdAt") cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      else if (dirSortField === "rating") cmp = a.averageRating - b.averageRating;
      return dirSortDir === "asc" ? cmp : -cmp;
    });
    return list;
  }, [directoryProviders, dirFilterCategory, dirFilterNeighborhood, dirFilterStatus, dirDateFrom, dirDateTo, searchQuery, dirSortField, dirSortDir]);

  const handleRefreshOverview = () => {
    setLoading(prev => ({ ...prev, overview: true }));
    supabaseService.getAdminOverviewStats().then((stats) => {
      setOverviewStats(stats);
      setLoading(prev => ({ ...prev, overview: false }));
    });
  };

  // "Offres d'Emploi" admin tab — filters, sort, detail panel, moderation actions.
  const handleOpenJobDetail = async (id: string) => {
    setSelectedJobId(id);
    setJobDetailLoading(true);
    setJobDetail(null);
    try {
      setJobDetail(await supabaseService.getJobPostingAdminDetail(id));
    } catch (err) {
      console.error("Error loading job posting detail:", err);
    } finally {
      setJobDetailLoading(false);
    }
  };

  const handleJobSortClick = (field: "title" | "createdAt" | "applicationCount") => {
    if (jobSortField === field) {
      setJobSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setJobSortField(field);
      setJobSortDir(field === "title" ? "asc" : "desc");
    }
  };

  const handleAdminToggleJobStatus = async (jobId: string, currentStatus: "open" | "closed") => {
    setJobActionBusy(true);
    try {
      const nextStatus = currentStatus === "open" ? "closed" : "open";
      await supabaseService.setJobPostingStatus(jobId, nextStatus);
      setJobPostingsAdmin((prev) => prev.map((j) => (j.id === jobId ? { ...j, status: nextStatus } : j)));
      setJobDetail((prev: any) => (prev ? { ...prev, status: nextStatus } : prev));
    } catch (err: any) {
      ui.error(err);
    } finally {
      setJobActionBusy(false);
    }
  };

  const handleAdminDeleteJob = async (jobId: string) => {
    const confirmMsg = lang === "fr" ? "Supprimer définitivement cette offre d'emploi ?" : "Permanently delete this job posting?";
    if (!(await ui.confirm(confirmMsg, { danger: true, confirmLabel: "Supprimer" }))) return;
    setJobActionBusy(true);
    try {
      await supabaseService.deleteJobPosting(jobId);
      setJobPostingsAdmin((prev) => prev.filter((j) => j.id !== jobId));
      setSelectedJobId(null);
      setJobDetail(null);
    } catch (err: any) {
      ui.error(err);
    } finally {
      setJobActionBusy(false);
    }
  };

  const filteredJobPostings = useMemo(() => {
    let list = jobPostingsAdmin.filter((j) => {
      if (jobFilterStatus !== "ALL" && j.status !== jobFilterStatus) return false;
      if (jobFilterCategory !== "ALL" && j.categorySlug !== jobFilterCategory) return false;
      if (jobFilterEmploymentType !== "ALL" && j.employmentType !== jobFilterEmploymentType) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const haystack = `${j.title} ${j.posterName} ${j.companyName || ""}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
    list = [...list].sort((a, b) => {
      let cmp = 0;
      if (jobSortField === "title") cmp = a.title.localeCompare(b.title);
      else if (jobSortField === "createdAt") cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      else if (jobSortField === "applicationCount") cmp = a.applicationCount - b.applicationCount;
      return jobSortDir === "asc" ? cmp : -cmp;
    });
    return list;
  }, [jobPostingsAdmin, jobFilterStatus, jobFilterCategory, jobFilterEmploymentType, searchQuery, jobSortField, jobSortDir]);

  // "Profils Professionnels" admin tab — filter, detail panel, moderation action.
  const handleOpenProfDetail = async (userId: string) => {
    setSelectedProfUserId(userId);
    setProfDetailLoading(true);
    setProfDetail(null);
    try {
      setProfDetail(await supabaseService.getProfessionalProfileAdminDetail(userId));
    } catch (err) {
      console.error("Error loading professional profile detail:", err);
    } finally {
      setProfDetailLoading(false);
    }
  };

  const handleAdminDeleteProfile = async (userId: string) => {
    const confirmMsg = lang === "fr"
      ? "Supprimer définitivement ce profil professionnel ?"
      : "Permanently delete this professional profile?";
    if (!(await ui.confirm(confirmMsg, { danger: true, confirmLabel: "Supprimer" }))) return;
    setProfActionBusy(true);
    try {
      await supabaseService.deleteProfessionalProfile(userId);
      setProfessionalProfilesAdmin((prev) => prev.filter((p) => p.userId !== userId));
      setSelectedProfUserId(null);
      setProfDetail(null);
    } catch (err: any) {
      ui.error(err);
    } finally {
      setProfActionBusy(false);
    }
  };

  const filteredProfessionalProfiles = useMemo(() => {
    return professionalProfilesAdmin.filter((p) => {
      if (profFilterAvailability !== "ALL" && p.availabilityStatus !== profFilterAvailability) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        if (!`${p.fullName} ${p.headline}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [professionalProfilesAdmin, profFilterAvailability, searchQuery]);

  const visibleAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accounts.filter((a) => {
      if (accountRole === "pending") { if (a.provider?.status !== "pending") return false; }
      else if (accountRole === "unfinished") { if (a.role !== "provider" || a.provider) return false; }
      else if (accountRole === "rejected") { if (a.provider?.status !== "rejected") return false; }
      else if (accountRole === "suspended" ? !a.isSuspended : accountRole === "offline" ? !a.createdByAdmin : accountRole !== "all" && a.role !== accountRole) return false;
      if (!q) return true;
      return `${a.fullName || ""} ${a.phone || ""} ${a.email || ""} ${a.city || ""} ${a.provider?.businessName || ""} ${a.id}`.toLowerCase().includes(q);
    });
  }, [accounts, accountRole, searchQuery]);

  // Every write goes through the admin API; failures are shown, never swallowed.
  const attempt = async (work: () => Promise<any>): Promise<boolean> => {
    try {
      await work();
      return true;
    } catch (err: any) {
      console.error("Admin action failed:", err);
      ui.error(err);
      return false;
    }
  };
  const post = (path: string, body: any) => adminAuth.api(path, { method: "POST", body: JSON.stringify(body) });

  // Account operations
  const handleToggleSuspension = async (userId: string, isSuspended: boolean) => {
    if (!isSuspended && !(await ui.confirm("Suspendre ce compte ?", { body: "La personne ne pourra plus se connecter et sa fiche sera masquée.", danger: true, confirmLabel: "Suspendre" }))) return;
    if (await attempt(() => post(`/accounts/${userId}/suspend`, { suspend: !isSuspended }))) {
      ui.toast(isSuspended ? "Compte réactivé." : "Compte suspendu.");
      fetchData();
      loadStats();
    }
  };

  const handleSetRole = async (acc: any, role: "admin" | "client" | "provider") => {
    const message = role === "admin"
      ? `Donner TOUS les droits d'administration à ${acc.fullName || acc.email} ?`
      : `Retirer les droits d'administration de ${acc.fullName || acc.email} ?`;
    if (!(await ui.confirm(message, { danger: role === "admin", confirmLabel: "Confirmer" }))) return;
    if (await attempt(() => post(`/accounts/${acc.id}/role`, { role }))) {
      ui.toast("Rôle mis à jour.");
      fetchData();
    }
  };

  const handleDeleteAccount = async (acc: any) => {
    if (!(await ui.confirm(`Supprimer définitivement ${acc.fullName || acc.email || "ce compte"} ?`, { body: "Son compte, sa fiche, ses réservations et ses messages seront effacés. Cette action est irréversible.", danger: true, confirmLabel: "Supprimer" }))) return;
    if (await attempt(() => adminAuth.api(`/accounts/${acc.id}`, { method: "DELETE" }))) {
      ui.toast("Compte supprimé.");
      fetchData();
      loadStats();
    }
  };

  const handleStartEdit = (acc: any) => {
    const prov = acc.provider;
    setEditingProvider(acc);
    setEditName(acc.fullName || "");
    setEditBusinessName(prov.businessName || "");
    setEditPhone(acc.phone || "");
    setEditNeighborhood(prov.neighborhoodId);
    setEditRate(prov.rateFCFA);
    setEditRateUnit(prov.rateUnit);
    setEditDescription(prov.description || "");
    setEditLanguages(prov.languages);
    setEditVerified(prov.verified);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProvider) return;
    const ok = await attempt(() => post(`/providers/${editingProvider.id}/edit`, {
      name: editName.trim(),
      businessName: editBusinessName.trim(),
      phone: editPhone.trim(),
      neighborhoodId: editNeighborhood,
      rateFCFA: editRate,
      rateUnit: editRateUnit,
      description: editDescription.trim(),
      languages: editLanguages,
      verified: editVerified,
    }));
    if (ok) {
      ui.toast("Fiche enregistrée.");
      setEditingProvider(null);
      fetchData();
    }
  };

  // Category operations
  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    setFormSuccess("");
    if (!newCatNameFR.trim() || !newCatNameEN.trim() || !newCatSlug.trim()) {
      setFormError("Veuillez remplir tous les champs.");
      return;
    }
    try {
      setCategories(await post("/categories", {
        nameFR: newCatNameFR.trim(),
        nameEN: newCatNameEN.trim(),
        slug: newCatSlug.trim(),
        icon: newCatIcon.trim() || "Sprout",
      }));
      setFormSuccess("Catégorie créée avec succès !");
      setNewCatNameFR("");
      setNewCatNameEN("");
      setNewCatSlug("");
      setNewCatIcon("");
    } catch (err: any) {
      setFormError(err?.message || "Une erreur est survenue.");
    }
  };

  const handleMergeCategories = async (e: React.FormEvent) => {
    e.preventDefault();
    setMergeError("");
    setMergeSuccess("");
    if (!sourceSlug || !targetSlug) {
      setMergeError("Sélectionnez la catégorie source et la catégorie cible.");
      return;
    }
    if (sourceSlug === targetSlug) {
      setMergeError("La catégorie cible doit être différente de la source.");
      return;
    }
    if (!(await ui.confirm(`Fusionner ${sourceSlug} dans ${targetSlug} ?`, { body: "Tous les prestataires, réservations, annonces et offres seront ré-assignés, puis le métier source sera supprimé.", danger: true, confirmLabel: "Fusionner" }))) {
      return;
    }

    try {
      setMergeSuccess((await post("/categories/merge", { sourceSlug, targetSlug })).message);
      setSourceSlug("");
      setTargetSlug("");
      fetchData();
    } catch (err: any) {
      setMergeError(err?.message || "Échec de la fusion.");
    }
  };

  // Booking operations
  const handleForceBookingStatus = async (bookingId: string, action: "complete" | "cancel") => {
    if (!(await ui.confirm(`${action === "complete" ? "Terminer de force" : "Annuler de force"} cette réservation ?`, { danger: action === "cancel" }))) return;
    if (await attempt(() => post(`/bookings/${bookingId}/force-action`, { action }))) {
      ui.toast(action === "complete" ? "Réservation terminée." : "Réservation annulée.");
      fetchData();
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    if (!(await ui.confirm("Supprimer définitivement cet avis ?", { body: "La note moyenne du prestataire sera recalculée.", danger: true, confirmLabel: "Supprimer" }))) return;
    if (await attempt(() => adminAuth.api(`/reviews/${reviewId}`, { method: "DELETE" }))) {
      ui.toast("Avis supprimé.");
      fetchData();
    }
  };

  const handleDeletePortfolioPhoto = async (photoId: string) => {
    if (!(await ui.confirm("Retirer cette photo du profil ?", { body: "La photo est supprimée du profil public et du stockage.", danger: true, confirmLabel: "Supprimer" }))) return;
    if (await attempt(() => adminAuth.api(`/portfolio/${photoId}`, { method: "DELETE" }))) {
      ui.toast("Photo supprimée.");
      setPortfolioPhotos((prev) => prev.filter((p) => p.id !== photoId));
    }
  };

  // Approval decisions go through the admin API (POST /providers/:id/decision): the database still
  // refuses an approval while identity items are missing, the provider is told in their inbox and
  // by push notification, and the decision is written to the admin journal.
  const decideProvider = async (providerId: string, approve: boolean, reason = ""): Promise<boolean> => {
    try {
      const r = await post(`/providers/${providerId}/decision`, { approve, reason });
      setPendingProviders(prev => prev.filter(p => p.id !== providerId));
      const told = r?.notified ? " Le prestataire a été prévenu." : "";
      ui.toast(approve ? `Prestataire approuvé et publié.${told}` : `Dossier rejeté.${told}`, approve ? "success" : "info");
      loadStats();
      if (activeTab === "accounts" || activeTab === "directory") fetchData();
      else loadAccounts();
      return true;
    } catch (err) {
      console.error("Provider decision failed:", err);
      ui.error(err);
      return false;
    }
  };

  const handleAdminApprove = async (providerId: string, name?: string) => {
    if (!(await ui.confirm(`Approuver ${name || "ce prestataire"} ?`, { body: "Sa fiche devient visible de tous et il reçoit un message de confirmation.", confirmLabel: "Approuver" }))) return false;
    return decideProvider(providerId, true);
  };

  const handleAdminReject = (providerId: string, reason: string) => decideProvider(providerId, false, reason);

  // Category suggestion operations — approving creates a real service_categories row and links
  // the originally-submitting provider to it; rejecting just closes the suggestion out.
  const handleReviewSuggestion = async (suggestion: any, approve: boolean) => {
    const confirmMsg = approve
      ? (lang === "fr" ? `Créer la catégorie "${suggestion.categoryName}" et l'attribuer au prestataire ?` : `Create category "${suggestion.categoryName}" and assign it to the provider?`)
      : (lang === "fr" ? "Rejeter cette suggestion de catégorie ?" : "Reject this category suggestion?");
    if (!(await ui.confirm(confirmMsg, { danger: !approve, confirmLabel: approve ? "Créer" : "Rejeter" }))) return;

    try {
      await supabaseService.reviewCategorySuggestion(suggestion.id, approve, {
        categoryName: suggestion.categoryName,
        providerId: suggestion.providerId,
      });
      setCategorySuggestions(prev => prev.filter(s => s.id !== suggestion.id));
      ui.toast(approve ? "Métier créé." : "Suggestion rejetée.", approve ? "success" : "info");
      loadStats();
      if (activeTab === "accounts") fetchData();
    } catch (err: any) {
      // Surfaces the real Postgrest/Supabase error (which step failed + message/code/details/hint —
      // see reviewCategorySuggestion's describeError) instead of a one-size-fits-all alert that
      // hides what actually broke.
      console.error("Error reviewing category suggestion:", err);
      const detail = err?.message || String(err);
      ui.toast(`Erreur lors du traitement de la suggestion : ${detail}`, "error");
    }
  };

  const handleModerateAd = async (adId: string, action: "approve" | "reject") => {
    let reason = "";
    if (action === "reject") {
      const input = await ui.prompt("Rejeter cette publicité", { body: "Raison communiquée à l'annonceur.", required: false, placeholder: "Le contenu ne respecte pas nos critères d'approbation.", danger: true, confirmLabel: "Rejeter" });
      if (input === null) return; // cancelled
      reason = input || "Le contenu de la publicité ne respecte pas nos critères d'approbation.";
    } else {
      if (!(await ui.confirm("Mettre cette publicité en ligne ?", { body: "Vérifiez d'abord la réception du paiement.", confirmLabel: "Approuver" }))) return;
    }

    try {
      await post(`/promoted-ads/${adId}/moderate`, { action, reason });
      ui.toast(action === "approve" ? "Publicité en ligne." : "Publicité rejetée.", action === "approve" ? "success" : "info");
      fetchData();
      loadStats();
    } catch (err: any) {
      ui.error(err);
    }
  };

  // Navigation, grouped by job; badges show what is waiting.
  const badge = (k: string) => (stats && typeof stats[k] === "number" ? (stats[k] as number) : 0);
  const NAV: Array<{ group: string; items: Array<{ id: AdminTab; label: string; icon: any; badge?: number }> }> = [
    { group: "Pilotage", items: [
      { id: "overview", label: "Vue d'ensemble", icon: LayoutDashboard },
      { id: "analytics", label: "Statistiques", icon: TrendingUp },
      { id: "audit", label: "Journal", icon: History },
    ] },
    { group: "À traiter", items: [
      { id: "id_approvals", label: "Vérifications", icon: ShieldCheck, badge: badge("pendingIds") },
      { id: "category_suggestions", label: "Suggestions de métiers", icon: Sparkles, badge: badge("suggestions") },
      { id: "promoted_ads", label: "Publicités", icon: Megaphone, badge: badge("adsToCheck") },
      { id: "moderation", label: "Avis", icon: AlertTriangle },
    ] },
    { group: "Communauté", items: [
      { id: "accounts", label: "Comptes", icon: Users },
      { id: "directory", label: "Prestataires", icon: Table2 },
      { id: "bookings", label: "Réservations", icon: BookOpen },
      { id: "job_postings", label: "Offres d'emploi", icon: Briefcase },
      { id: "professional_profiles", label: "Profils pros", icon: UserCheck },
      { id: "content", label: "Annonces & entreprises", icon: ClipboardList },
    ] },
    { group: "Plateforme", items: [
      { id: "categories", label: "Métiers & fusion", icon: FolderTree },
      { id: "broadcast", label: "Notifications", icon: Bell },
      { id: "ai", label: "Assistant IA", icon: Bot },
    ] },
  ];
  const current = NAV.flatMap((g) => g.items).find((i) => i.id === activeTab)!;
  const todo = badge("pendingIds") + badge("suggestions") + badge("adsToCheck");

  const navList = (
    <nav className="space-y-5" aria-label="Sections de l'administration">
      {NAV.map((g) => (
        <div key={g.group}>
          <p className="px-3 mb-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-800/50">{g.group}</p>
          <ul className="space-y-0.5">
            {g.items.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <li key={item.id}>
                  <button
                    onClick={() => goTo(item.id)}
                    aria-current={active ? "page" : undefined}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-bold transition-colors cursor-pointer ${
                      active ? "bg-[#11211A] text-white shadow-sm" : "text-amber-950/80 hover:bg-amber-100/70"
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? "text-[#F2B840]" : "text-amber-700"}`} />
                    <span className="flex-1 text-left truncate">{item.label}</span>
                    {!!item.badge && (
                      <span className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-black flex items-center justify-center ${active ? "bg-[#F2B840] text-[#11211A]" : "bg-orange-600 text-white"}`}>
                        {item.badge > 99 ? "99+" : item.badge}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="lg:flex lg:gap-6 lg:items-start">
      {/* Sidebar (desktop) */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-20 bg-white border border-amber-100 rounded-3xl p-3 shadow-sm max-h-[calc(100vh-6rem)] overflow-y-auto">
        <button
          onClick={() => setShowAddProvider(true)}
          className="w-full mb-4 flex items-center justify-center gap-2 bg-[#E8A317] hover:bg-[#F2B840] text-[#11211A] font-black text-sm py-2.5 rounded-xl transition-colors cursor-pointer"
        >
          <UserPlus className="w-4 h-4" /> Ajouter un prestataire
        </button>
        {navList}
      </aside>

      {/* Drawer (mobile & tablet) */}
      {navOpen && (
        <div className="lg:hidden fixed inset-0 z-[80] bg-black/40" onClick={() => setNavOpen(false)}>
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-[#FBF8F1] p-4 overflow-y-auto shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <p className="font-serif font-bold text-amber-950">Administration</p>
              <button onClick={() => setNavOpen(false)} className="p-2 rounded-lg hover:bg-amber-100" aria-label="Fermer le menu"><X className="w-5 h-5" /></button>
            </div>
            {navList}
          </div>
        </div>
      )}

      <div className="flex-1 min-w-0 space-y-5">
      {/* Section header */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => setNavOpen(true)}
          className="lg:hidden relative p-2.5 rounded-xl bg-white border border-amber-200 text-amber-950 cursor-pointer"
          aria-label="Ouvrir le menu"
        >
          <Menu className="w-5 h-5" />
          {todo > 0 && <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-orange-600 text-white text-[9px] font-black flex items-center justify-center">{todo > 9 ? "9+" : todo}</span>}
        </button>
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-amber-700">Console d'administration</p>
          <h2 className="font-serif font-bold text-xl sm:text-2xl text-amber-950 truncate">{current.label}</h2>
        </div>
        <button
          onClick={() => { fetchData(); loadStats(); }}
          className="p-2.5 rounded-xl bg-white border border-amber-200 text-amber-900 hover:bg-amber-50 cursor-pointer"
          aria-label="Actualiser"
          title="Actualiser"
        >
          <RefreshCw className={`w-4 h-4 ${loading[activeTab] ? "animate-spin" : ""}`} />
        </button>
        <button
          onClick={() => setShowAddProvider(true)}
          className="lg:hidden p-2.5 rounded-xl bg-[#E8A317] text-[#11211A] cursor-pointer"
          aria-label="Ajouter un prestataire"
        >
          <UserPlus className="w-4 h-4" />
        </button>
      </div>

      {/* SEARCH BAR / GLOBAL FILTER (except for tabs with their own filter UI) */}
      {activeTab !== "categories" && activeTab !== "broadcast" && activeTab !== "category_suggestions" && activeTab !== "overview" && (
        <div className="relative">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={lang === "fr" ? "Filtrer par nom, téléphone, ID..." : "Filter by name, phone, ID..."}
            className="w-full bg-white border border-amber-200 rounded-2xl pl-11 pr-4 py-3 text-xs text-amber-950 focus:outline-none focus:ring-1 focus:ring-[#E8A317]"
          />
          <Search className="w-4 h-4 text-amber-700 absolute left-4 top-1/2 -translate-y-1/2" />
        </div>
      )}

      {loadError && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-2xl px-4 py-3">{loadError}</p>}

      {/* TAB CONTENTS */}
      {activeTab === "content" && <AdminContentTab search={searchQuery} />}
      {activeTab === "broadcast" && <AdminBroadcastTab />}
      {activeTab === "audit" && <AdminAuditTab search={searchQuery} />}
      {activeTab === "ai" && <AdminAiTab />}
      {activeTab === "analytics" && <AdminAnalyticsTab />}

      {/* 0. VUE D'ENSEMBLE / OVERVIEW (Item 3) */}
      {activeTab === "overview" && (
        <motion.div key="overview" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="space-y-6">
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            {[
              { label: "Membres", value: stats?.users, sub: stats?.newUsers != null ? `+${stats.newUsers} cette semaine` : "", icon: Users, tone: "bg-[#11211A] text-white", go: "accounts" as AdminTab },
              { label: "Prestataires publiés", value: stats?.approved, sub: stats?.providers != null ? `${stats.providers} compte${stats.providers === 1 ? "" : "s"} prestataire${stats.providers === 1 ? "" : "s"}` : "", icon: ShieldCheck, tone: "bg-white text-amber-950", go: "directory" as AdminTab },
              { label: "Réservations en cours", value: stats?.bookingsOpen, sub: stats?.bookingsDone != null ? `${stats.bookingsDone} terminée${stats.bookingsDone === 1 ? "" : "s"}` : "", icon: BookOpen, tone: "bg-white text-amber-950", go: "bookings" as AdminTab },
              { label: "Annonces ouvertes", value: stats?.openRequests, sub: stats?.jobsOpen != null ? `${stats.jobsOpen} offres d'emploi` : "", icon: TrendingUp, tone: "bg-white text-amber-950", go: "content" as AdminTab },
            ].map((k) => {
              const Icon = k.icon;
              return (
                <button key={k.label} onClick={() => goTo(k.go)} className={`${k.tone} text-left rounded-2xl p-4 border border-amber-100 shadow-sm hover:-translate-y-0.5 transition-transform cursor-pointer`}>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider opacity-70">{k.label}</span>
                    <Icon className="w-4 h-4 opacity-60" />
                  </div>
                  <p className="font-serif font-bold text-3xl mt-2 tabular-nums">{k.value ?? "—"}</p>
                  <p className="text-[11px] opacity-70 mt-0.5 truncate">{k.sub}</p>
                </button>
              );
            })}
          </div>

          <RegistrationsOverview
            accounts={accountsReady ? accounts : null}
            error={accountsReady ? "" : accountsError}
            onApprove={(a) => handleAdminApprove(a.id, a.provider?.businessName || a.fullName)}
            onOpenApprovals={() => goTo("id_approvals")}
            onOpenAccounts={() => goTo("accounts")}
          />

          <KycFollowupAlert onOpen={() => goTo("id_approvals")} />

          <AnalyticsSnapshot onOpen={() => goTo("analytics")} />

          <div className="bg-white border border-amber-100 rounded-3xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-black text-amber-950 text-sm uppercase flex items-center gap-2"><ClipboardList className="w-4 h-4" /> À traiter</h3>
              <span className="text-[11px] text-amber-800/70">{todo === 0 ? "Tout est à jour" : `${todo} élément${todo > 1 ? "s" : ""}`}</span>
            </div>
            <div className="grid sm:grid-cols-3 gap-2">
              {[
                { label: "Pièces d'identité à vérifier", n: badge("pendingIds"), go: "id_approvals" as AdminTab },
                { label: "Métiers suggérés", n: badge("suggestions"), go: "category_suggestions" as AdminTab },
                { label: "Publicités à valider", n: badge("adsToCheck"), go: "promoted_ads" as AdminTab },
              ].map((t) => (
                <button key={t.label} onClick={() => goTo(t.go)} className={`flex items-center gap-3 p-3 rounded-xl border text-left cursor-pointer transition-colors ${t.n ? "border-orange-200 bg-orange-50 hover:bg-orange-100" : "border-amber-100 bg-[#F7F4EC] hover:bg-amber-50"}`}>
                  <span className={`w-9 h-9 rounded-lg flex items-center justify-center font-black text-sm ${t.n ? "bg-orange-600 text-white" : "bg-emerald-100 text-emerald-800"}`}>{t.n ? t.n : <Check className="w-4 h-4" />}</span>
                  <span className="flex-1 text-xs font-bold text-amber-950">{t.label}</span>
                  <ArrowRight className="w-4 h-4 text-amber-700" />
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-black text-amber-950 text-sm uppercase">
                  {lang === "fr" ? "Vue d'Ensemble de la Plateforme" : "Platform Overview"}
                </h3>
                <p className="text-[11px] text-amber-800 font-serif">
                  {lang === "fr" ? "Statistiques en direct — actualisation automatique toutes les 60 secondes." : "Live statistics — auto-refreshes every 60 seconds."}
                </p>
              </div>
              <button
                onClick={handleRefreshOverview}
                disabled={loading["overview"]}
                className="flex items-center gap-1.5 bg-[#1E5B40] hover:bg-[#3C8562] text-white font-black text-[10px] uppercase px-3.5 py-2.5 rounded-xl transition-colors cursor-pointer disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading["overview"] ? "animate-spin" : ""}`} />
                <span>{lang === "fr" ? "Actualiser" : "Refresh"}</span>
              </button>
            </div>
          </div>

          {loading["overview"] && !overviewStats ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5 bg-white border border-amber-100 rounded-3xl">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Chargement...</span>
            </div>
          ) : !overviewStats ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 border border-dashed border-amber-200 rounded-3xl bg-[#F7F4EC]">
              {lang === "fr" ? "Aucune donnée disponible (Supabase non configuré ?)." : "No data available (Supabase not configured?)."}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm hover:shadow-md transition-shadow">
                  <h4 className="font-black text-amber-950 text-xs uppercase mb-4">
                    {lang === "fr" ? "Prestataires par statut" : "Providers by Verification Status"}
                  </h4>
                  <ResponsiveContainer width="100%" height={220}>
                    <PieChart>
                      <Pie
                        data={[
                          { key: "pending", name: lang === "fr" ? "En attente" : "Pending", value: overviewStats.providersByStatus.pending },
                          { key: "approved", name: lang === "fr" ? "Approuvé" : "Approved", value: overviewStats.providersByStatus.approved },
                          { key: "rejected", name: lang === "fr" ? "Rejeté" : "Rejected", value: overviewStats.providersByStatus.rejected },
                        ]}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={55}
                        outerRadius={85}
                        paddingAngle={2}
                      >
                        {["pending", "approved", "rejected"].map((key) => (
                          <Cell key={key} fill={STATUS_COLORS[key]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: "10px" }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm hover:shadow-md transition-shadow">
                  <h4 className="font-black text-amber-950 text-xs uppercase mb-4">
                    {lang === "fr" ? "Prestataires par métier" : "Providers per Category"}
                  </h4>
                  <ResponsiveContainer width="100%" height={220}>
                    <BarChart data={overviewStats.providersByCategory.map((c: any) => ({ name: lang === "fr" ? c.nameFr : c.nameEn, count: c.count }))}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#EFE3C6" />
                      <XAxis dataKey="name" tick={{ fontSize: 9 }} interval={0} angle={-25} textAnchor="end" height={60} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#E8A317" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm hover:shadow-md transition-shadow lg:col-span-2">
                  <h4 className="font-black text-amber-950 text-xs uppercase mb-4">
                    {lang === "fr" ? "Nouvelles inscriptions (30 derniers jours)" : "New Registrations (Last 30 Days)"}
                  </h4>
                  <ResponsiveContainer width="100%" height={220}>
                    <LineChart data={overviewStats.registrationsLast30Days.map((d: any) => ({ ...d, label: d.date.slice(5) }))}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#EFE3C6" />
                      <XAxis dataKey="label" tick={{ fontSize: 9 }} interval={2} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="count" stroke="#1E5B40" strokeWidth={2.5} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>

                <div className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm hover:shadow-md transition-shadow">
                  <h4 className="font-black text-amber-950 text-xs uppercase mb-4">
                    {lang === "fr" ? "Réservations par statut" : "Bookings by Status"}
                  </h4>
                  {overviewStats.bookingsByStatus.length === 0 ? (
                    <div className="h-[220px] flex items-center justify-center text-xs text-amber-800/60 italic font-serif">
                      {lang === "fr" ? "Aucune réservation enregistrée." : "No bookings recorded yet."}
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height={220}>
                      <BarChart data={overviewStats.bookingsByStatus}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#EFE3C6" />
                        <XAxis dataKey="status" tick={{ fontSize: 9 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                          {overviewStats.bookingsByStatus.map((entry: any, idx: number) => (
                            <Cell key={entry.status} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>

                <div className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm hover:shadow-md transition-shadow">
                  <h4 className="font-black text-amber-950 text-xs uppercase mb-4">
                    {lang === "fr" ? "Distribution des notes (1-5 étoiles)" : "Rating Distribution (1-5 Stars)"}
                  </h4>
                  <ResponsiveContainer width="100%" height={220}>
                    <BarChart data={overviewStats.ratingDistribution.map((r: any) => ({ name: `${r.stars}★`, count: r.count }))}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#EFE3C6" />
                      <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#3C8562" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-3">
                  <h4 className="font-black text-amber-950 text-xs uppercase">
                    {lang === "fr" ? "Top 5 — Réservations" : "Top 5 — Bookings"}
                  </h4>
                  {overviewStats.topByBookings.length === 0 ? (
                    <p className="text-xs text-amber-800/60 italic font-serif">{lang === "fr" ? "Pas encore de données." : "No data yet."}</p>
                  ) : (
                    <ol className="space-y-2">
                      {overviewStats.topByBookings.map((p: any, idx: number) => (
                        <li key={p.id} className="flex items-center justify-between bg-[#F7F4EC] border border-amber-100 rounded-xl px-3.5 py-2.5 hover:bg-amber-50/60 transition-colors">
                          <span className="flex items-center gap-2.5 text-xs font-bold text-amber-950">
                            <span className="w-5 h-5 rounded-full bg-[#E8A317] text-[#11211A] text-[10px] font-black flex items-center justify-center shrink-0">{idx + 1}</span>
                            {p.businessName || p.name}
                          </span>
                          <span className="text-[11px] font-black text-amber-800 font-mono">{p.bookingsCount} {lang === "fr" ? "résa." : "bookings"}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>

                <div className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-3">
                  <h4 className="font-black text-amber-950 text-xs uppercase">
                    {lang === "fr" ? "Top 5 — Mieux notés" : "Top 5 — Highest Rated"}
                  </h4>
                  {overviewStats.topByRating.length === 0 ? (
                    <p className="text-xs text-amber-800/60 italic font-serif">{lang === "fr" ? "Pas encore d'avis." : "No reviews yet."}</p>
                  ) : (
                    <ol className="space-y-2">
                      {overviewStats.topByRating.map((p: any, idx: number) => (
                        <li key={p.id} className="flex items-center justify-between bg-[#F7F4EC] border border-amber-100 rounded-xl px-3.5 py-2.5 hover:bg-amber-50/60 transition-colors">
                          <span className="flex items-center gap-2.5 text-xs font-bold text-amber-950">
                            <span className="w-5 h-5 rounded-full bg-[#1E5B40] text-white text-[10px] font-black flex items-center justify-center shrink-0">{idx + 1}</span>
                            {p.businessName || p.name}
                          </span>
                          <span className="text-[11px] font-black text-amber-800 font-mono flex items-center gap-1">
                            <Star className="w-3 h-3 fill-[#E8A317] text-[#E8A317]" />
                            {p.averageRating.toFixed(1)} ({p.reviewCount})
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>
            </>
          )}
        </motion.div>
      )}

      {/* 0b. RÉPERTOIRE DES SERVICES (Item 1) */}
      {activeTab === "directory" && (
        <motion.div key="directory" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-5">
          <div>
            <h3 className="font-black text-amber-950 text-sm uppercase">
              {lang === "fr" ? "Répertoire des Services" : "Services Directory"}
            </h3>
            <p className="text-[11px] text-amber-800 font-serif">
              {lang === "fr" ? "Tous les prestataires enregistrés, quel que soit leur statut de vérification." : "Every registered provider, regardless of verification status."}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="space-y-1">
              <label className="text-[9px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Catégorie" : "Category"}</label>
              <select
                value={dirFilterCategory}
                onChange={(e) => setDirFilterCategory(e.target.value)}
                className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-2.5 py-2 text-[11px] text-amber-950 focus:outline-none"
              >
                <option value="ALL">{lang === "fr" ? "Toutes" : "All"}</option>
                {directoryCategories.map((c) => (
                  <option key={c.slug} value={c.slug}>{lang === "fr" ? c.nameFr : c.nameEn}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[9px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Quartier" : "Neighborhood"}</label>
              <select
                value={dirFilterNeighborhood}
                onChange={(e) => setDirFilterNeighborhood(e.target.value)}
                className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-2.5 py-2 text-[11px] text-amber-950 focus:outline-none"
              >
                <option value="ALL">{lang === "fr" ? "Tous" : "All"}</option>
                {writableCityNeighborhoods().map((n) => (
                  <option key={n.id} value={n.id}>{n.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[9px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Statut" : "Status"}</label>
              <select
                value={dirFilterStatus}
                onChange={(e) => setDirFilterStatus(e.target.value)}
                className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-2.5 py-2 text-[11px] text-amber-950 focus:outline-none"
              >
                <option value="ALL">{lang === "fr" ? "Tous" : "All"}</option>
                <option value="approved">{lang === "fr" ? "Approuvé" : "Approved"}</option>
                <option value="pending">{lang === "fr" ? "En attente" : "Pending"}</option>
                <option value="rejected">{lang === "fr" ? "Rejeté" : "Rejected"}</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[9px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Depuis le" : "From"}</label>
              <input
                type="date"
                value={dirDateFrom}
                onChange={(e) => setDirDateFrom(e.target.value)}
                className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-2.5 py-2 text-[11px] text-amber-950 focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[9px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Jusqu'au" : "To"}</label>
              <input
                type="date"
                value={dirDateTo}
                onChange={(e) => setDirDateTo(e.target.value)}
                className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-2.5 py-2 text-[11px] text-amber-950 focus:outline-none"
              />
            </div>
          </div>

          {loading["directory"] ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Chargement...</span>
            </div>
          ) : filteredDirectory.length === 0 ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 border border-dashed border-amber-200 rounded-2xl bg-[#F7F4EC]">
              {lang === "fr" ? "Aucun prestataire ne correspond à ces filtres." : "No provider matches these filters."}
            </div>
          ) : (
            <div className="overflow-x-auto border border-amber-100 rounded-2xl">
              <table className="w-full text-left text-xs divide-y divide-amber-100">
                <thead className="bg-[#F7F4EC] text-amber-950 font-bold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-4 py-3 cursor-pointer select-none" onClick={() => handleSortClick("name")}>
                      <span className="flex items-center gap-1">
                        {lang === "fr" ? "Nom de l'activité" : "Business Name"}
                        {dirSortField === "name" && (dirSortDir === "asc" ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
                      </span>
                    </th>
                    <th className="px-4 py-3">{lang === "fr" ? "Catégorie" : "Category"}</th>
                    <th className="px-4 py-3">{lang === "fr" ? "Sous-métier" : "Subcategory"}</th>
                    <th className="px-4 py-3">{lang === "fr" ? "Quartier" : "Neighborhood"}</th>
                    <th className="px-4 py-3">{lang === "fr" ? "Ville" : "City"}</th>
                    <th className="px-4 py-3">{lang === "fr" ? "Statut" : "Status"}</th>
                    <th className="px-4 py-3 cursor-pointer select-none" onClick={() => handleSortClick("createdAt")}>
                      <span className="flex items-center gap-1">
                        {lang === "fr" ? "Créé le" : "Created"}
                        {dirSortField === "createdAt" && (dirSortDir === "asc" ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
                      </span>
                    </th>
                    <th className="px-4 py-3 cursor-pointer select-none" onClick={() => handleSortClick("rating")}>
                      <span className="flex items-center gap-1">
                        {lang === "fr" ? "Note" : "Rating"}
                        {dirSortField === "rating" && (dirSortDir === "asc" ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-50">
                  {filteredDirectory.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => handleOpenDirectoryDetail(p.id)}
                      className="cursor-pointer hover:bg-amber-50/50 transition-colors"
                    >
                      <td className="px-4 py-3 font-bold text-amber-950">{p.businessName || p.name}</td>
                      <td className="px-4 py-3 text-amber-900">{p.categoryDisplay || "—"}</td>
                      <td className="px-4 py-3 text-amber-800/80">{p.subcategoryDisplay || "—"}</td>
                      <td className="px-4 py-3 text-amber-900">{ALL_NEIGHBORHOODS.find((n) => n.id === p.neighborhoodId)?.name || toTitleCase(p.neighborhoodId) || "—"}</td>
                      <td className="px-4 py-3 text-amber-900">{p.city}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                          p.verificationStatus === "approved"
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                            : p.verificationStatus === "rejected"
                              ? "bg-rose-100 text-rose-800 border border-rose-200"
                              : "bg-amber-100 text-amber-800 border border-amber-200"
                        }`}>
                          {p.verificationStatus === "approved" ? (lang === "fr" ? "Approuvé" : "Approved")
                            : p.verificationStatus === "rejected" ? (lang === "fr" ? "Rejeté" : "Rejected")
                            : (lang === "fr" ? "En attente" : "Pending")}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-amber-800">{new Date(p.createdAt).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US")}</td>
                      <td className="px-4 py-3 font-mono text-amber-900">
                        <span className="flex items-center gap-1">
                          <Star className="w-3 h-3 fill-[#E8A317] text-[#E8A317]" />
                          {p.averageRating.toFixed(1)} <span className="text-amber-800/50">({p.reviewCount})</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </motion.div>
      )}

      {/* 0c. OFFRES D'EMPLOI (Item 4) */}
      {activeTab === "job_postings" && (
        <motion.div key="job_postings" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-5">
          <div>
            <h3 className="font-black text-amber-950 text-sm uppercase">
              {lang === "fr" ? "Offres d'Emploi" : "Job Postings"}
            </h3>
            <p className="text-[11px] text-amber-800 font-serif">
              {lang === "fr" ? "Toutes les offres d'emploi, quel que soit leur statut." : "Every job posting, regardless of status."}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-[9px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Statut" : "Status"}</label>
              <select
                value={jobFilterStatus}
                onChange={(e) => setJobFilterStatus(e.target.value)}
                className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-2.5 py-2 text-[11px] text-amber-950 focus:outline-none"
              >
                <option value="ALL">{lang === "fr" ? "Tous" : "All"}</option>
                <option value="open">{lang === "fr" ? "Ouverte" : "Open"}</option>
                <option value="closed">{lang === "fr" ? "Fermée" : "Closed"}</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[9px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Catégorie" : "Category"}</label>
              <select
                value={jobFilterCategory}
                onChange={(e) => setJobFilterCategory(e.target.value)}
                className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-2.5 py-2 text-[11px] text-amber-950 focus:outline-none"
              >
                <option value="ALL">{lang === "fr" ? "Toutes" : "All"}</option>
                {directoryCategories.map((c) => (
                  <option key={c.slug} value={c.slug}>{lang === "fr" ? c.nameFr : c.nameEn}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[9px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Type de contrat" : "Employment Type"}</label>
              <select
                value={jobFilterEmploymentType}
                onChange={(e) => setJobFilterEmploymentType(e.target.value)}
                className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-2.5 py-2 text-[11px] text-amber-950 focus:outline-none"
              >
                <option value="ALL">{lang === "fr" ? "Tous" : "All"}</option>
                <option value="full_time">{lang === "fr" ? "Temps plein" : "Full-time"}</option>
                <option value="part_time">{lang === "fr" ? "Temps partiel" : "Part-time"}</option>
                <option value="contract">{lang === "fr" ? "Contrat" : "Contract"}</option>
                <option value="gig">{lang === "fr" ? "Mission ponctuelle" : "Gig"}</option>
              </select>
            </div>
          </div>

          {loading["job_postings"] ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Chargement...</span>
            </div>
          ) : filteredJobPostings.length === 0 ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 border border-dashed border-amber-200 rounded-2xl bg-[#F7F4EC]">
              {lang === "fr" ? "Aucune offre ne correspond à ces filtres." : "No job posting matches these filters."}
            </div>
          ) : (
            <div className="overflow-x-auto border border-amber-100 rounded-2xl">
              <table className="w-full text-left text-xs divide-y divide-amber-100">
                <thead className="bg-[#F7F4EC] text-amber-950 font-bold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-4 py-3 cursor-pointer select-none" onClick={() => handleJobSortClick("title")}>
                      <span className="flex items-center gap-1">
                        {lang === "fr" ? "Titre" : "Title"}
                        {jobSortField === "title" && (jobSortDir === "asc" ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
                      </span>
                    </th>
                    <th className="px-4 py-3">{lang === "fr" ? "Publié par" : "Posted by"}</th>
                    <th className="px-4 py-3">{lang === "fr" ? "Catégorie" : "Category"}</th>
                    <th className="px-4 py-3">{lang === "fr" ? "Statut" : "Status"}</th>
                    <th className="px-4 py-3 cursor-pointer select-none" onClick={() => handleJobSortClick("applicationCount")}>
                      <span className="flex items-center gap-1">
                        {lang === "fr" ? "Candidatures" : "Applications"}
                        {jobSortField === "applicationCount" && (jobSortDir === "asc" ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
                      </span>
                    </th>
                    <th className="px-4 py-3 cursor-pointer select-none" onClick={() => handleJobSortClick("createdAt")}>
                      <span className="flex items-center gap-1">
                        {lang === "fr" ? "Créée le" : "Created"}
                        {jobSortField === "createdAt" && (jobSortDir === "asc" ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-50">
                  {filteredJobPostings.map((j) => (
                    <tr key={j.id} onClick={() => handleOpenJobDetail(j.id)} className="cursor-pointer hover:bg-amber-50/50 transition-colors">
                      <td className="px-4 py-3 font-bold text-amber-950">{j.title}</td>
                      <td className="px-4 py-3 text-amber-900">{j.companyName || j.posterName || "—"}</td>
                      <td className="px-4 py-3 text-amber-800/80">
                        {j.categoryNameFr ? (lang === "fr" ? j.categoryNameFr : j.categoryNameEn) : (j.customCategory || "—")}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                          j.status === "open"
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                            : "bg-neutral-100 text-neutral-700 border border-neutral-200"
                        }`}>
                          {j.status === "open" ? (lang === "fr" ? "Ouverte" : "Open") : (lang === "fr" ? "Fermée" : "Closed")}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-amber-900">{j.applicationCount}</td>
                      <td className="px-4 py-3 font-mono text-amber-800">{new Date(j.createdAt).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </motion.div>
      )}

      {/* 0d. PROFILS PROFESSIONNELS (Item 4) */}
      {activeTab === "professional_profiles" && (
        <motion.div key="professional_profiles" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-5">
          <div>
            <h3 className="font-black text-amber-950 text-sm uppercase">
              {lang === "fr" ? "Profils Professionnels" : "Professional Profiles"}
            </h3>
            <p className="text-[11px] text-amber-800 font-serif">
              {lang === "fr" ? "Tous les profils, y compris ceux incomplets ou non publiés publiquement." : "Every profile, including incomplete ones not yet publicly visible."}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-[9px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Disponibilité" : "Availability"}</label>
              <select
                value={profFilterAvailability}
                onChange={(e) => setProfFilterAvailability(e.target.value)}
                className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-2.5 py-2 text-[11px] text-amber-950 focus:outline-none"
              >
                <option value="ALL">{lang === "fr" ? "Toutes" : "All"}</option>
                <option value="open_to_work">{lang === "fr" ? "Ouvert aux opportunités" : "Open to work"}</option>
                <option value="employed">{lang === "fr" ? "En poste" : "Employed"}</option>
                <option value="not_looking">{lang === "fr" ? "Ne cherche pas" : "Not looking"}</option>
              </select>
            </div>
          </div>

          {loading["professional_profiles"] ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Chargement...</span>
            </div>
          ) : filteredProfessionalProfiles.length === 0 ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 border border-dashed border-amber-200 rounded-2xl bg-[#F7F4EC]">
              {lang === "fr" ? "Aucun profil ne correspond à ces filtres." : "No profile matches these filters."}
            </div>
          ) : (
            <div className="overflow-x-auto border border-amber-100 rounded-2xl">
              <table className="w-full text-left text-xs divide-y divide-amber-100">
                <thead className="bg-[#F7F4EC] text-amber-950 font-bold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-4 py-3">{lang === "fr" ? "Nom" : "Name"}</th>
                    <th className="px-4 py-3">{lang === "fr" ? "Titre" : "Headline"}</th>
                    <th className="px-4 py-3">{lang === "fr" ? "Disponibilité" : "Availability"}</th>
                    <th className="px-4 py-3">{lang === "fr" ? "CV" : "CV"}</th>
                    <th className="px-4 py-3">{lang === "fr" ? "Visible au public" : "Publicly visible"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-50">
                  {filteredProfessionalProfiles.map((p) => (
                    <tr key={p.userId} onClick={() => handleOpenProfDetail(p.userId)} className="cursor-pointer hover:bg-amber-50/50 transition-colors">
                      <td className="px-4 py-3 font-bold text-amber-950">{p.fullName || "—"}</td>
                      <td className="px-4 py-3 text-amber-900">{p.headline || "—"}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                          p.availabilityStatus === "open_to_work"
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                            : p.availabilityStatus === "employed"
                              ? "bg-amber-100 text-amber-800 border border-amber-200"
                              : "bg-neutral-100 text-neutral-700 border border-neutral-200"
                        }`}>
                          {p.availabilityStatus === "open_to_work" ? (lang === "fr" ? "Ouvert" : "Open")
                            : p.availabilityStatus === "employed" ? (lang === "fr" ? "En poste" : "Employed")
                            : (lang === "fr" ? "Ne cherche pas" : "Not looking")}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-amber-800/80">{p.hasCv ? (lang === "fr" ? "Oui" : "Yes") : "—"}</td>
                      <td className="px-4 py-3">
                        {p.isComplete ? (
                          <span className="text-emerald-800 text-[9px] font-black uppercase">{lang === "fr" ? "Oui" : "Yes"}</span>
                        ) : (
                          <span className="text-amber-800/60 text-[9px] font-black uppercase italic">{lang === "fr" ? "Incomplet" : "Incomplete"}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </motion.div>
      )}

      {/* 1. ID APPROVALS QUEUE */}
      {activeTab === "id_approvals" && (
        <motion.div key="id_approvals" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-6">
          <AdminKycReminders />
          <div className="flex justify-between items-center border-b border-amber-50 pb-3">
            <div>
              <h3 className="font-black text-amber-950 text-sm uppercase">
                {lang === "fr" ? "File d'attente de conformité ID" : "ID Card Compliance Verification"}
              </h3>
              <p className="text-[11px] text-amber-800 font-serif">
                {lang === "fr" ? `Examinez les pièces d'identité nationales des marchands de ${cityText(lang)}` : "Inspect national identity cards to verify local merchants"}
              </p>
            </div>
            <span className="bg-amber-50 text-amber-800 border border-amber-200 px-3 py-1 rounded-full text-xs font-black font-mono">
              {pendingProviders.length} {lang === "fr" ? "En attente" : "Pending"}
            </span>
          </div>

          {pendingProviders.length > 0 && (() => {
            const ready = pendingProviders.filter((p) => p.missing.length === 0).length;
            return (
              <p className="text-[12px] text-amber-900 bg-[#F7F4EC] border border-amber-100 rounded-xl px-3 py-2">
                <strong>{ready}</strong> dossier{ready > 1 ? "s" : ""} prêt{ready > 1 ? "s" : ""} à approuver (affichés en premier) ·{" "}
                <strong>{pendingProviders.length - ready}</strong> incomplet{pendingProviders.length - ready > 1 ? "s" : ""}.
                {pendingProviders.length - ready > 0 && " Un dossier incomplet ne peut pas être approuvé : relancez le prestataire avec l'outil ci-dessus ou sur WhatsApp."}
              </p>
            );
          })()}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pendingProviders.length === 0 ? (
              <div className="col-span-full text-center py-12 text-xs font-serif text-amber-800 border border-dashed border-amber-200 rounded-2xl bg-[#F7F4EC]">
                🎉 {lang === "fr" ? "Aucune pièce d'identité en attente de vérification !" : "No profiles pending identity validation!"}
              </div>
            ) : (
              pendingProviders
                .filter(p => `${p.name} ${p.businessName || ""}`.toLowerCase().includes(searchQuery.toLowerCase()) || p.phone.includes(searchQuery))
                // Ready to approve first, then the longest waiting.
                .sort((a, b) => (a.missing.length === 0 ? 0 : 1) - (b.missing.length === 0 ? 0 : 1) || Date.parse(a.createdAt || "") - Date.parse(b.createdAt || ""))
                .map((p) => (
                  <div key={p.id} className="border border-amber-100 rounded-2xl p-4 bg-[#F7F4EC]/40 space-y-4 hover:shadow-md hover:border-amber-200 transition-all">
                    <div className="flex flex-wrap justify-between items-start gap-4">
                      <div className="space-y-1">
                        <h4 className="font-black text-amber-950 text-sm">{p.name}</h4>
                        {p.businessName && p.businessName !== p.name && <p className="text-[12px] font-bold text-amber-900">{p.businessName}</p>}
                        <p className="text-[11px] text-amber-800">
                          Inscrit {sinceText(p.createdAt)}
                          {p.createdAt && <> · {new Date(p.createdAt).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" })}</>}
                          {" · "}
                          <strong className={p.missing.length === 0 ? "text-emerald-800" : "text-red-800"}>{p.missing.length === 0 ? "Dossier complet" : "Dossier incomplet"}</strong>
                        </p>
                        <p className="text-[11px] text-amber-800 font-mono">WhatsApp/Phone: {p.phone || "—"}</p>
                        <p className="text-[11px] text-amber-800">
                          Quartier: <strong className="text-amber-950">{ALL_NEIGHBORHOODS.find((n) => n.id === p.neighborhoodId)?.name || toTitleCase(p.neighborhoodId)}</strong>
                        </p>
                        {p.idNumber && (
                          <p className="text-[10px] font-mono bg-amber-100/70 text-amber-900 px-2.5 py-0.5 rounded inline-block border border-amber-200/50">
                            CNI N°: {p.idNumber}
                          </p>
                        )}
                        {p.created_by_admin && (
                          <span className="text-[9px] font-bold text-red-800 bg-red-50 px-1.5 py-0.5 rounded border border-red-100 ml-2">
                            Offline (Créé par l'Admin)
                          </span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] bg-amber-800 text-white font-bold px-2 py-1 rounded uppercase">
                          {p.category}
                        </span>
                        <p className="text-xs font-black text-amber-950 mt-1.5 font-mono">
                          {p.rateFCFA} F / {p.rateUnit}
                        </p>
                      </div>
                    </div>

                    <div className="border-t border-amber-100 pt-3 space-y-2">
                      <span className="text-[10px] font-black text-amber-950 uppercase tracking-wider block">
                        {lang === "fr" ? "CNI, selfie et position :" : "ID card, selfie and location:"}
                      </span>
                      
                      <div className="grid grid-cols-3 gap-3">
                        {p.idCardFrontUrl ? (
                          <a href={p.idCardFrontUrl!} target="_blank" rel="noopener noreferrer" className="space-y-1 block">
                            <span className="text-[9px] text-amber-800 font-serif font-semibold">Recto (Devant)</span>
                            <img
                              src={p.idCardFrontUrl!}
                              alt="ID Front"
                              className="w-full h-24 object-cover rounded-xl border border-amber-200 shadow-inner bg-white hover:scale-[1.02] transition-transform cursor-zoom-in"
                              referrerPolicy="no-referrer"
                            />
                          </a>
                        ) : (
                          <div className="h-24 bg-red-50 border border-red-100 rounded-xl flex items-center justify-center text-[10px] font-bold text-red-800 text-center px-1">Recto manquant</div>
                        )}
                        {p.idCardBackUrl ? (
                          <a href={p.idCardBackUrl!} target="_blank" rel="noopener noreferrer" className="space-y-1 block">
                            <span className="text-[9px] text-amber-800 font-serif font-semibold">Verso (Derrière)</span>
                            <img
                              src={p.idCardBackUrl!}
                              alt="ID Back"
                              className="w-full h-24 object-cover rounded-xl border border-amber-200 shadow-inner bg-white hover:scale-[1.02] transition-transform cursor-zoom-in"
                              referrerPolicy="no-referrer"
                            />
                          </a>
                        ) : (
                          <div className="h-24 bg-red-50 border border-red-100 rounded-xl flex items-center justify-center text-[10px] font-bold text-red-800 text-center px-1">Verso manquant</div>
                        )}
                        {p.selfieUrl ? (
                          <a href={p.selfieUrl!} target="_blank" rel="noopener noreferrer" className="space-y-1 block">
                            <span className="text-[9px] text-amber-800 font-serif font-semibold">Selfie</span>
                            <img
                              src={p.selfieUrl!}
                              alt="Selfie"
                              className="w-full h-24 object-cover rounded-xl border border-amber-200 shadow-inner bg-white hover:scale-[1.02] transition-transform cursor-zoom-in"
                              referrerPolicy="no-referrer"
                            />
                          </a>
                        ) : (
                          <div className="h-24 bg-red-50 border border-red-100 rounded-xl flex items-center justify-center text-[10px] font-bold text-red-800 text-center px-1">Selfie manquant</div>
                        )}
                      </div>
                      {p.gps ? (
                        <div className="text-[11px] text-amber-900 bg-white border border-amber-100 rounded-xl px-3 py-2 space-y-0.5">
                          <p>
                            <strong>GPS :</strong>{" "}
                            <a
                              className="underline font-mono"
                              href={`https://www.openstreetmap.org/?mlat=${p.gps.lat}&mlon=${p.gps.lng}#map=17/${p.gps.lat}/${p.gps.lng}`}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {p.gps.lat.toFixed(5)}, {p.gps.lng.toFixed(5)}
                            </a>
                            {p.gps.accuracy != null && <> · ±{p.gps.accuracy} m</>}
                            {p.gps.capturedAt && <> · {new Date(p.gps.capturedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</>}
                          </p>
                          {p.listed && (() => {
                            const km = distanceKm(p.gps!, p.listed!);
                            return (
                              <p className={km > 5 ? "text-red-800 font-bold" : "text-emerald-800"}>
                                {lang === "fr" ? "Distance avec l'adresse déclarée" : "Distance from the listed address"} : {km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`}
                                {km > 5 && (lang === "fr" ? " — à vérifier" : " — check this")}
                              </p>
                            );
                          })()}
                        </div>
                      ) : (
                        <p className="text-[11px] font-bold text-red-800 bg-red-50 border border-red-100 rounded-xl px-3 py-2">
                          {lang === "fr" ? "Position GPS manquante" : "GPS location missing"}
                        </p>
                      )}
                      {p.missing.length > 0 && (
                        <p className="text-[11px] text-amber-900 bg-amber-100/60 border border-amber-200 rounded-xl px-3 py-2">
                          {lang === "fr" ? "Dossier incomplet, approbation impossible. Manquant : " : "Incomplete, cannot be approved. Missing: "}
                          <strong>{p.missing.map((m) => (lang === "fr" ? KYC_LABELS[m]?.fr : KYC_LABELS[m]?.en) || m).join(", ")}</strong>
                          {lang === "fr" ? ". Le prestataire voit la liste dans son tableau de bord." : ". The provider sees the list on their dashboard."}
                        </p>
                      )}
                    </div>

                    <div className="flex gap-2.5 pt-2">
                      <button
                        onClick={() => handleAdminApprove(p.id, p.businessName || p.name)}
                        disabled={p.missing.length > 0}
                        title={p.missing.length > 0 ? (lang === "fr" ? "Vérification incomplète" : "Verification incomplete") : undefined}
                        className="flex-1 bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-700/40 disabled:cursor-not-allowed text-white font-black text-xs py-2.5 rounded-xl transition-all cursor-pointer shadow-sm text-center"
                      >
                        {lang === "fr" ? "Approuver (Rendre Public)" : "Approve & Verify Merchant"}
                      </button>
                      <button
                        onClick={async () => {
                          const reason = await ui.prompt("Rejeter ce dossier", { body: "La raison est communiquée au prestataire.", placeholder: "Ex. photo de CNI illisible", danger: true, confirmLabel: "Rejeter" });
                          if (reason) await handleAdminReject(p.id, reason);
                        }}
                        className="px-4 py-2.5 border border-red-200 text-red-800 hover:bg-red-50 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                      >
                        {lang === "fr" ? "Rejeter" : "Reject"}
                      </button>
                    </div>
                  </div>
                ))
            )}
          </div>

          {accountsReady && <UnfinishedProviders accounts={accounts} />}
        </motion.div>
      )}

      {/* 2. USER ACCOUNTS MANAGEMENT */}
      {activeTab === "accounts" && (
        <motion.div key="accounts" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {([
                ["all", "Tous", accounts.length],
                ["provider", "Prestataires", accounts.filter((a) => a.role === "provider").length],
                ["pending", "En attente", accounts.filter((a) => a.provider?.status === "pending").length],
                ["unfinished", "Fiche non créée", accounts.filter((a) => a.role === "provider" && !a.provider).length],
                ["rejected", "Rejetés", accounts.filter((a) => a.provider?.status === "rejected").length],
                ["client", "Clients", accounts.filter((a) => a.role === "client").length],
                ["admin", "Admins", accounts.filter((a) => a.role === "admin").length],
                ["offline", "Hors ligne", accounts.filter((a) => a.createdByAdmin).length],
                ["suspended", "Suspendus", accounts.filter((a) => a.isSuspended).length],
              ] as const).map(([id, label, count]) => (
                <button
                  key={id}
                  onClick={() => setAccountRole(id)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border cursor-pointer ${accountRole === id ? "bg-[#11211A] text-white border-[#11211A]" : "bg-white text-amber-900 border-amber-200 hover:border-amber-400"}`}
                >
                  {label} <span className="opacity-60 tabular-nums">{count}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2 shrink-0">
              <button
                onClick={() => downloadCsv("comptes-onevillage", visibleAccounts.map((a) => ({
                  nom: a.fullName, role: a.role, telephone: a.phone, email: a.email, ville: a.city,
                  fiche: a.provider?.businessName || "", verifie: a.provider ? (a.provider.verified ? "oui" : "non") : "",
                  suspendu: a.isSuspended ? "oui" : "non", hors_ligne: a.createdByAdmin ? "oui" : "non",
                  inscrit_le: a.createdAt, derniere_connexion: a.lastSignInAt || "",
                })))}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-200 text-amber-900 text-xs font-bold hover:bg-amber-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <button
                onClick={() => setShowAddProvider(true)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#11211A] text-white text-xs font-bold cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" /> Prestataire hors ligne
              </button>
            </div>
          </div>

          {loading["accounts"] ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Chargement...</span>
            </div>
          ) : (
            <div className="overflow-x-auto border border-amber-100 rounded-2xl">
              <table className="w-full text-left text-xs divide-y divide-amber-100">
                <thead className="bg-[#F7F4EC] text-amber-950 font-bold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-4 py-3">Utilisateur</th>
                    <th className="px-4 py-3">Contact</th>
                    <th className="px-4 py-3">Rôle</th>
                    <th className="px-4 py-3">Statut CNI / Vérif.</th>
                    <th className="px-4 py-3">Inscrit le</th>
                    <th className="px-4 py-3">Code Parrainage</th>
                    <th className="px-4 py-3">Dernière connexion</th>
                    <th className="px-4 py-3 text-right">Actions de modération</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-50">
                  {visibleAccounts.length === 0 && (
                    <tr><td colSpan={8} className="px-4 py-10 text-center text-amber-800/70">Aucun compte ne correspond.</td></tr>
                  )}
                  {visibleAccounts.map((acc) => {
                      const pObj = acc.provider;
                      return (
                        <tr key={acc.id} className={`hover:bg-amber-50/40 transition-colors ${acc.isSuspended ? "bg-rose-50/40" : ""}`}>
                          <td className="px-4 py-3">
                            <div className="font-bold text-amber-950 flex items-center gap-1.5">
                              {acc.fullName || <span className="italic text-amber-800/50">Non renseigné</span>}
                              {acc.isSuspended && (
                                <span className="bg-rose-100 text-rose-800 text-[8px] font-bold uppercase px-1 py-0.5 rounded">Suspendu</span>
                              )}
                              {acc.createdByAdmin && !acc.claimedAt && (
                                <span className="bg-sky-100 text-sky-800 text-[8px] font-bold uppercase px-1 py-0.5 rounded" title="Créé depuis la console, pas encore activé par le prestataire">Hors ligne</span>
                              )}
                              {acc.claimPendingEmail && !acc.claimedAt && (
                                <span className="bg-amber-100 text-amber-900 text-[8px] font-bold uppercase px-1 py-0.5 rounded" title={`Code de confirmation envoyé à ${acc.claimPendingEmail}`}>Code envoyé</span>
                              )}
                              {acc.claimedAt && (
                                <span className="bg-emerald-100 text-emerald-800 text-[8px] font-bold uppercase px-1 py-0.5 rounded" title={`Activé par le prestataire le ${new Date(acc.claimedAt).toLocaleDateString("fr-FR")}`}>Activé</span>
                              )}
                            </div>
                            <span className="text-[10px] text-amber-800/60 block font-mono">UID: {acc.id}</span>
                          </td>
                          <td className="px-4 py-3 font-mono space-y-0.5">
                            {acc.phone && <div className="text-amber-950">{acc.phone}</div>}
                            {acc.email && <div className="text-amber-800/80">{acc.email}</div>}
                          </td>
                          <td className="px-4 py-3">
                            <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                              acc.role === "admin"
                                ? "bg-[#1E5B40]/10 text-[#1E5B40]"
                                : acc.role === "provider"
                                  ? "bg-amber-100 text-amber-900"
                                  : "bg-neutral-100 text-neutral-800"
                            }`}>
                              {acc.role}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            {pObj ? (
                              <div className="flex flex-col gap-1">
                                <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase text-center w-max ${
                                  pObj.verified 
                                    ? "bg-emerald-100 text-emerald-800 border border-emerald-200" 
                                    : pObj.status === "rejected"
                                      ? "bg-rose-100 text-rose-800 border border-rose-200"
                                      : "bg-amber-100 text-amber-800 border border-amber-200"
                                }`}>
                                  {pObj.verified 
                                    ? (lang === "fr" ? "Vérifié" : "Verified")
                                    : pObj.status === "rejected"
                                      ? (lang === "fr" ? "Rejeté" : "Rejected")
                                      : (lang === "fr" ? "En attente" : "Pending")}
                                </span>
                                {pObj.status === "rejected" && pObj.rejectionReason && (
                                  <span className="text-[9px] text-red-700 italic font-serif">
                                    {pObj.rejectionReason}
                                  </span>
                                )}
                                {pObj.status === "pending" && (
                                  pObj.missing?.length
                                    ? <span className="text-[9px] text-red-800">Manque : {pObj.missing.map((m: string) => KYC_LABELS[m]?.fr || m).join(", ")}</span>
                                    : <span className="text-[9px] font-bold text-emerald-800">Dossier complet</span>
                                )}
                              </div>
                            ) : acc.role === "provider" ? (
                              <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase bg-amber-50 text-amber-900 border border-amber-200" title="Inscrit comme prestataire, formulaire non terminé">Fiche non créée</span>
                            ) : (
                              <span className="text-amber-800/40 font-mono">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-amber-900 whitespace-nowrap" title={acc.createdAt ? new Date(acc.createdAt).toLocaleString("fr-FR") : ""}>
                            {acc.createdAt ? new Date(acc.createdAt).toLocaleDateString("fr-FR") : "—"}
                            <span className="block text-[10px] text-amber-800/60">{sinceText(acc.createdAt)}</span>
                          </td>
                          <td className="px-4 py-3 font-mono text-amber-950 font-bold">{acc.referralCode || "—"}</td>
                          <td className="px-4 py-3 text-amber-900 whitespace-nowrap">{acc.lastSignInAt ? new Date(acc.lastSignInAt).toLocaleDateString("fr-FR") : "—"}</td>
                          <td className="px-4 py-3 text-right space-x-2">
                            {pObj && (
                              <>
                                <button
                                  onClick={() => handleStartEdit(acc)}
                                  className="px-2 py-1 text-[10px] font-black bg-blue-50 border border-blue-200 text-blue-900 rounded-lg hover:bg-blue-100 transition-colors cursor-pointer"
                                >
                                  {lang === "fr" ? "Modifier" : "Edit"}
                                </button>
                                {acc.phone && (
                                  <a
                                    href={`https://wa.me/${acc.phone.replace(/\D/g, "")}?text=${encodeURIComponent(
                                      lang === "fr"
                                        ? `Bonjour ${acc.fullName}, je suis l'administrateur de la plateforme One Village ${cityText(lang)}. Je vous contacte concernant votre compte prestataire.`
                                        : `Hello ${acc.fullName}, I am the administrator of the One Village ${cityText(lang)} platform. I am contacting you regarding your provider account.`
                                    )}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center px-2 py-1 text-[10px] font-black bg-emerald-100 border border-emerald-300 text-emerald-950 rounded-lg hover:bg-emerald-200 transition-colors"
                                  >
                                    WhatsApp
                                  </a>
                                )}
                                {pObj && !pObj.verified && (
                                  <button
                                    onClick={() => handleAdminApprove(acc.id, pObj.businessName || acc.fullName)}
                                    className="px-2 py-1 text-[10px] font-black bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg hover:bg-emerald-100 transition-colors cursor-pointer"
                                  >
                                    {lang === "fr" ? "Approuver" : "Approve"}
                                  </button>
                                )}
                                {pObj && pObj.status !== "rejected" && (
                                  <button
                                    onClick={async () => {
                                      const reason = await ui.prompt("Rejeter ce prestataire", { body: "La raison est communiquée au prestataire.", required: false, placeholder: "Documents incorrects", danger: true, confirmLabel: "Rejeter" });
                                      if (reason !== null) handleAdminReject(acc.id, reason || "Documents incorrects");
                                    }}
                                    className="px-2 py-1 text-[10px] font-black bg-red-50 border border-red-200 text-red-900 rounded-lg hover:bg-red-100 transition-colors cursor-pointer"
                                  >
                                    {lang === "fr" ? "Rejeter" : "Reject"}
                                  </button>
                                )}
                              </>
                            )}
                            {acc.createdByAdmin && !acc.claimedAt && (
                              <button
                                onClick={() => setClaimFor(acc)}
                                className="px-2 py-1 text-[10px] font-black bg-[#E8A317]/15 border border-[#E8A317]/50 text-amber-950 rounded-lg hover:bg-[#E8A317]/25 transition-colors cursor-pointer"
                              >
                                Lien d'activation
                              </button>
                            )}
                            {acc.id !== currentUser?.id && (
                              <>
                                <button
                                  onClick={() => handleSetRole(acc, acc.role === "admin" ? (pObj ? "provider" : "client") : "admin")}
                                  className="px-2 py-1 text-[10px] font-black bg-amber-50 border border-amber-200 text-amber-900 rounded-lg hover:bg-amber-100 transition-colors cursor-pointer"
                                >
                                  {acc.role === "admin" ? "Retirer Admin" : "Rendre Admin"}
                                </button>
                                <button
                                  onClick={() => handleToggleSuspension(acc.id, acc.isSuspended)}
                                  className={`px-2.5 py-1 text-[10px] font-black rounded-lg transition-colors cursor-pointer ${
                                    acc.isSuspended
                                      ? "bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100"
                                      : "bg-red-50 text-red-800 border border-red-200 hover:bg-red-100"
                                  }`}
                                >
                                  {acc.isSuspended ? "Débloquer" : "Suspendre"}
                                </button>
                                <button
                                  onClick={() => handleDeleteAccount(acc)}
                                  className="px-2 py-1 text-[10px] font-black bg-rose-50 border border-rose-200 text-rose-900 rounded-lg hover:bg-rose-100 transition-colors cursor-pointer"
                                >
                                  Supprimer
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </motion.div>
      )}

      {/* 3. CATEGORY MANAGEMENT & MERGING */}
      {activeTab === "categories" && (
        <motion.div key="categories" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          
          {/* Add Category Form */}
          <div className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-4">
            <h3 className="font-black text-amber-950 text-sm uppercase">
              {lang === "fr" ? "Créer un nouveau métier local" : "Add New Service Category"}
            </h3>

            {formError && <div className="bg-red-50 border border-red-200 text-red-800 p-3 rounded-xl text-xs font-bold">{formError}</div>}
            {formSuccess && <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-3 rounded-xl text-xs font-bold">{formSuccess}</div>}

            <form onSubmit={handleAddCategory} className="space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-amber-950 uppercase block">Nom en Français</label>
                <input
                  type="text"
                  required
                  value={newCatNameFR}
                  onChange={(e) => setNewCatNameFR(e.target.value)}
                  placeholder="ex: Coiffure & Beauté"
                  className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-950 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-black text-amber-950 uppercase block">Nom en Anglais (English)</label>
                <input
                  type="text"
                  required
                  value={newCatNameEN}
                  onChange={(e) => setNewCatNameEN(e.target.value)}
                  placeholder="ex: Hairdressing & Beauty"
                  className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-950 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-amber-950 uppercase block">Identifiant unique (Slug)</label>
                  <input
                    type="text"
                    required
                    value={newCatSlug}
                    onChange={(e) => setNewCatSlug(e.target.value)}
                    placeholder="ex: hair"
                    className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-2.5 text-xs font-mono text-amber-950 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-black text-amber-950 uppercase block">Nom de l'icône Lucide</label>
                  <input
                    type="text"
                    value={newCatIcon}
                    onChange={(e) => setNewCatIcon(e.target.value)}
                    placeholder="ex: Scissors"
                    className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-950 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full bg-[#E8A317] hover:bg-[#F2B840] text-[#11211A] font-black text-xs py-3 rounded-xl cursor-pointer transition-colors"
              >
                Créer la catégorie
              </button>
            </form>
          </div>

          {/* Merge & Architecture Clean Up */}
          <div className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-4">
            <h3 className="font-black text-amber-950 text-sm uppercase">
              {lang === "fr" ? "Fusionner et réorganiser les catégories" : "Category Consolidation & Merging"}
            </h3>
            <p className="text-[11px] text-amber-800 font-serif leading-relaxed">
              {lang === "fr"
                ? `Si les villageois de ${cityText(lang)} créent des catégories redondantes (ex: 'Moto-taxi' et 'Transport'), utilisez cet outil pour fusionner la source vers la cible. Tous les prestataires correspondants seront automatiquement migrés.`
                : "Consolidate duplicate categories. All associated service providers and statistics will automatically be reassigned to the target category."}
            </p>

            {mergeError && <div className="bg-red-50 border border-red-200 text-red-800 p-3 rounded-xl text-xs font-bold">{mergeError}</div>}
            {mergeSuccess && <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-3 rounded-xl text-xs font-bold">{mergeSuccess}</div>}

            <form onSubmit={handleMergeCategories} className="space-y-4 pt-2">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-amber-950 uppercase block">Catégorie SOURCE (À supprimer)</label>
                  <select
                    value={sourceSlug}
                    onChange={(e) => setSourceSlug(e.target.value)}
                    className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-3 py-2.5 text-xs text-amber-950 focus:outline-none"
                  >
                    <option value="">-- Choisir --</option>
                    {categories.map(cat => (
                      <option key={cat.id} value={cat.slug}>{cat.nameFR} ({cat.slug})</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-black text-amber-950 uppercase block">Catégorie CIBLE (Conserver)</label>
                  <select
                    value={targetSlug}
                    onChange={(e) => setTargetSlug(e.target.value)}
                    className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-3 py-2.5 text-xs text-amber-950 focus:outline-none"
                  >
                    <option value="">-- Choisir --</option>
                    {categories.map(cat => (
                      <option key={cat.id} value={cat.slug}>{cat.nameFR} ({cat.slug})</option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="submit"
                className="w-full bg-[#1E5B40] hover:bg-[#3C8562] text-white font-black text-xs py-3 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Shuffle className="w-4 h-4" />
                <span>Exécuter la fusion solidaire</span>
              </button>
            </form>
          </div>

          {/* Current Category tree list */}
          <div className="col-span-full bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-4">
            <h3 className="font-black text-amber-950 text-sm uppercase">
              {lang === "fr" ? "Arborescence actuelle des métiers" : "Current Active Services Grid"}
            </h3>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {categories.map((cat) => (
                <div key={cat.id} className="border border-amber-100 bg-[#F7F4EC]/50 p-3 rounded-xl flex items-center justify-between hover:border-amber-200 hover:shadow-sm transition-all">
                  <div className="space-y-0.5">
                    <span className="font-bold text-amber-950 text-xs">{cat.nameFR}</span>
                    <span className="text-[9px] text-amber-800/70 block font-mono">Slug: {cat.slug}</span>
                  </div>
                  {cat.isSuggested && (
                    <span className="bg-amber-100 text-amber-900 border border-amber-200 text-[8px] font-bold uppercase px-1.5 py-0.5 rounded">Sug</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </motion.div>
      )}

      {/* 3b. CATEGORY SUGGESTIONS REVIEW QUEUE */}
      {activeTab === "category_suggestions" && (
        <motion.div key="category_suggestions" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="space-y-1">
            <h3 className="font-black text-amber-950 text-sm uppercase">
              {lang === "fr" ? "Suggestions de nouveaux métiers" : "New Category Suggestions"}
            </h3>
            <p className="text-[11px] text-amber-800 font-serif leading-relaxed">
              {lang === "fr"
                ? "Ces catégories ont été proposées par des prestataires lors de leur inscription (option « Autre »). Approuver crée le métier et l'attribue automatiquement au prestataire concerné."
                : "These categories were suggested by providers who picked \"Other\" during registration. Approving creates the category and links it back to that provider automatically."}
            </p>
          </div>

          {loading["category_suggestions"] ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Chargement...</span>
            </div>
          ) : categorySuggestions.length === 0 ? (
            <div className="text-center py-12 text-xs font-serif text-emerald-800 border border-dashed border-emerald-200 rounded-2xl bg-emerald-50/20">
              ✓ {lang === "fr" ? "Aucune suggestion en attente !" : "No pending suggestions!"}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {categorySuggestions.map((s) => (
                <div key={s.id} className="border border-amber-100 rounded-2xl p-4 bg-[#F7F4EC]/40 space-y-3 hover:shadow-md hover:border-amber-200 transition-all">
                  <div>
                    <h4 className="font-black text-amber-950 text-sm">{s.categoryName}</h4>
                    <p className="text-[11px] text-amber-800 font-serif mt-1">{s.description}</p>
                    <p className="text-[10px] text-amber-700 font-mono mt-1.5">
                      {lang === "fr" ? "Proposé par" : "Suggested by"}: {s.submitterName || "—"}
                    </p>
                  </div>
                  <div className="flex gap-2.5">
                    <button
                      onClick={() => handleReviewSuggestion(s, true)}
                      className="flex-1 bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs py-2.5 rounded-xl transition-all cursor-pointer shadow-sm text-center"
                    >
                      {lang === "fr" ? "Approuver & Créer" : "Approve & Create"}
                    </button>
                    <button
                      onClick={() => handleReviewSuggestion(s, false)}
                      className="px-4 py-2.5 border border-red-200 text-red-800 hover:bg-red-50 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                    >
                      {lang === "fr" ? "Rejeter" : "Reject"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </motion.div>
      )}

      {/* 4. BOOKINGS MANAGEMENT & DISPUTES */}
      {activeTab === "bookings" && (
        <motion.div key="bookings" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="space-y-1">
            <h3 className="font-black text-amber-950 text-sm uppercase">
              {lang === "fr" ? "Supervision des réservations & Litiges" : "Booking Arbitration & Dispute Settlement"}
            </h3>
            <p className="text-[11px] text-amber-800 font-serif leading-relaxed">
              {lang === "fr"
                ? `En cas de désaccord entre le prestataire et le client sur l'état d'avancement d'un chantier à ${cityText(lang)}, l'administrateur peut trancher le litige en forçant soit la complétion de la prestation , soit son annulation. Cela change le statut de la réservation ; aucun paiement n'est déclenché.`
                : "Arbitrate disputes between clients and merchants. Admin has powers to force-complete or force-cancel a booking. This changes its status only; no money moves."}
            </p>
          </div>

          {loading["bookings"] ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Chargement des réservations...</span>
            </div>
          ) : bookingsList.length === 0 ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 border border-dashed border-amber-200 rounded-2xl bg-[#F7F4EC]">
              Aucune réservation enregistrée dans le système.
            </div>
          ) : (
            <div className="space-y-3">
              {bookingsList
                .filter(b => 
                  b.customerName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
                  b.providerName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
                  b.id.includes(searchQuery)
                )
                .map((b) => (
                  <div key={b.id} className="border border-amber-100 rounded-2xl p-4 bg-[#F7F4EC]/30 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 hover:shadow-md hover:border-amber-200 transition-all">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-amber-950 text-xs">Commande #{b.id}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider ${
                          b.status === "completed" 
                            ? "bg-neutral-100 text-neutral-800" 
                            : b.status === "cancelled"
                              ? "bg-red-100 text-red-800"
                              : "bg-amber-100 text-amber-800 border border-amber-200"
                        }`}>
                          {b.status}
                        </span>
                      </div>
                      <p className="text-xs text-amber-900 font-serif">
                        Client: <strong>{b.customerName}</strong> ({b.customerPhone}) → Prestataire: <strong>{b.providerName}</strong>
                      </p>
                      <p className="text-[10px] text-amber-800 font-mono">
                        Date: {new Date(b.scheduledDate).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })} • Montant: <strong className="text-amber-950">{b.agreedRateFCFA.toLocaleString("fr-FR")} F</strong>
                      </p>
                    </div>

                    <div className="flex gap-2 w-full md:w-auto">
                      {!["completed", "cancelled"].includes(b.status) && (
                        <>
                          <button
                            onClick={() => handleForceBookingStatus(b.id, "complete")}
                            className="flex-1 md:flex-none bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-black uppercase px-3 py-2 rounded-xl cursor-pointer"
                          >
                            Forcer la complétion (Arbitrer en faveur du Prestataire)
                          </button>
                          <button
                            onClick={() => handleForceBookingStatus(b.id, "cancel")}
                            className="flex-1 md:flex-none bg-red-800 hover:bg-red-900 text-white text-[10px] font-black uppercase px-3 py-2 rounded-xl cursor-pointer"
                          >
                            Forcer l'annulation (Arbitrer en faveur du Client)
                          </button>
                        </>
                      )}
                      
                    </div>
                  </div>
                ))}
            </div>
          )}
        </motion.div>
      )}

      {/* 5. ABUSE MODERATION QUEUE */}
      {activeTab === "moderation" && (
        <motion.div key="moderation" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="space-y-1">
            <h3 className="font-black text-amber-950 text-sm uppercase">
              {lang === "fr" ? "Avis des clients" : "Customer Reviews"}
            </h3>
            <p className="text-[11px] text-amber-800 font-serif leading-relaxed">
              {lang === "fr"
                ? "Tous les avis publiés, du plus récent au plus ancien. Supprimer un avis recalcule la note du prestataire."
                : "Every published review, newest first. Deleting one recalculates the provider's rating."}
            </p>
          </div>

          {loading["moderation"] ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Chargement de la modération...</span>
            </div>
          ) : flaggedReviews.length === 0 ? (
            <div className="text-center py-12 text-xs font-serif text-emerald-800 border border-dashed border-emerald-200 rounded-2xl bg-emerald-50/20">
              {lang === "fr" ? "Aucun avis pour le moment." : "No reviews yet."}
            </div>
          ) : (
            <div className="space-y-3">
              {flaggedReviews.filter((rev) => `${rev.reviewerName} ${rev.providerName} ${rev.text}`.toLowerCase().includes(searchQuery.toLowerCase())).map((rev) => (
                <div key={rev.id} className="border border-amber-100 rounded-2xl p-4 space-y-3 hover:shadow-md transition-shadow">
                  <div className="flex justify-between items-start flex-wrap gap-2">
                    <div>
                      <span className="font-bold text-amber-950 text-xs">{rev.reviewerName} → {rev.providerName}</span>
                      <span className="text-[10px] text-amber-800/60 block">{new Date(rev.createdAt).toLocaleDateString("fr-FR")}</span>
                    </div>

                    <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-950"><Star className="w-3.5 h-3.5 fill-yellow-400 text-yellow-400" />{rev.stars}/5</span>
                  </div>

                  <p className="text-xs text-amber-950 bg-white/70 border border-amber-100 p-3.5 rounded-xl font-serif italic">
                    {rev.text || "(sans commentaire)"}
                  </p>

                  <div className="flex gap-2 pt-1 justify-end">
                    <button
                      onClick={() => handleDeleteReview(rev.id)}
                      className="bg-red-800 hover:bg-red-900 text-white text-[10px] font-black uppercase px-3 py-2 rounded-xl cursor-pointer flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Supprimer définitivement</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="pt-4 border-t border-amber-100 space-y-3">
            <div className="space-y-1">
              <h3 className="font-black text-amber-950 text-sm uppercase">{lang === "fr" ? "Photos de réalisations" : "Work photos"}</h3>
              <p className="text-[11px] text-amber-800 font-serif leading-relaxed">
                {lang === "fr"
                  ? "Photos publiées par les prestataires sur leur profil public (200 plus récentes). Retirez toute photo inappropriée ou qui n'est pas un travail du prestataire."
                  : "Photos providers published on their public profile (latest 200). Remove anything inappropriate or not the provider's own work."}
              </p>
            </div>
            {portfolioPhotos.length === 0 ? (
              <p className="text-xs text-amber-800 border border-dashed border-amber-200 rounded-2xl bg-[#F7F4EC] text-center py-6">
                {lang === "fr" ? "Aucune photo publiée pour l'instant." : "No photos yet."}
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {portfolioPhotos.map((p) => (
                  <div key={p.id} className="border border-amber-100 rounded-2xl overflow-hidden bg-[#F7F4EC]/40">
                    <a href={p.url} target="_blank" rel="noopener noreferrer" className="block aspect-square">
                      <img src={p.url} alt={p.caption || ""} loading="lazy" className="w-full h-full object-cover" />
                    </a>
                    <div className="p-2 space-y-1">
                      <p className="text-[10px] font-bold text-amber-950 truncate">{p.providerName}</p>
                      {p.caption && <p className="text-[10px] text-amber-800 line-clamp-2">{p.caption}</p>}
                      <p className="text-[9px] text-amber-800/70">{new Date(p.createdAt).toLocaleDateString("fr-FR")}</p>
                      <button
                        onClick={() => handleDeletePortfolioPhoto(p.id)}
                        className="w-full bg-red-800 hover:bg-red-900 text-white text-[10px] font-black uppercase px-2 py-1.5 rounded-lg cursor-pointer flex items-center justify-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> {lang === "fr" ? "Retirer" : "Remove"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </motion.div>
      )}

      {/* 6. PROMOTED ADS / SPONSORING */}
      {activeTab === "promoted_ads" && (
        <motion.div key="promoted_ads" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="bg-white border border-amber-100 rounded-3xl p-6 shadow-sm space-y-6">
          <div className="space-y-1">
            <h3 className="font-black text-amber-950 text-sm uppercase">
              {lang === "fr" ? "Modération & Suivi des Publicités Sponsors" : "Sponsorship & Promoted Ads Management"}
            </h3>
            <p className="text-[11px] text-amber-800 font-serif leading-relaxed">
              {lang === "fr"
                ? `Examinez les campagnes de promotion soumises par les prestataires de ${cityText(lang)}. Après paiement Mobile Money, approuvez-les pour diffusion sur l'accueil ou les catégories.`
                : "Approve or reject paid advertisement banners submitted by service providers. Once approved, ads go live in designated carousels."}
            </p>
          </div>

          {loading["promoted_ads"] ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Chargement des campagnes...</span>
            </div>
          ) : promotedAdsList.length === 0 ? (
            <div className="text-center py-12 text-xs font-serif text-amber-800 border border-dashed border-amber-200 rounded-2xl bg-amber-50/10">
              {lang === "fr" ? "Aucune campagne publicitaire enregistrée." : "No advertising campaigns submitted yet."}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Filter subheadings */}
              <div>
                <h4 className="text-xs font-bold text-amber-900 border-b border-amber-100 pb-1 uppercase mb-3 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                  {lang === "fr" ? "Demandes de Sponsoring" : "Ad Campaign Submissions"}
                </h4>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {promotedAdsList.map((ad) => (
                    <div key={ad.id} className="border border-amber-100 rounded-2xl bg-amber-50/10 p-4 flex flex-col justify-between space-y-4 hover:shadow-md hover:border-amber-200 transition-all">
                      <div className="space-y-3">
                        <div className="flex justify-between items-start flex-wrap gap-2">
                          <div>
                            <h5 className="font-black text-amber-950 text-xs">{ad.providerName}</h5>
                            <p className="text-[10px] text-amber-700 font-mono">Tél: {ad.providerPhone}</p>
                          </div>
                          
                          <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded border ${
                            ad.status === "approved" ? "bg-emerald-100 text-emerald-800 border-emerald-200" :
                            ad.status === "pending_approval" ? "bg-amber-100 text-amber-800 border-amber-200" :
                            ad.status === "rejected" ? "bg-red-100 text-red-800 border-red-200" :
                            "bg-gray-100 text-gray-800 border-gray-200"
                          }`}>
                            {ad.status === "approved" ? (lang === "fr" ? "Actif / Diffusé" : "Live / Active") :
                             ad.status === "pending_approval" ? (lang === "fr" ? "Paiement à vérifier" : "Check payment") :
                             ad.status === "rejected" ? (lang === "fr" ? "Rejeté" : "Rejected") :
                             (lang === "fr" ? "En attente paiement" : "Unpaid / Draft")}
                          </span>
                        </div>

                        {/* Ad details */}
                        <div className="grid grid-cols-2 gap-2 text-[10px] bg-white border border-amber-100 p-2.5 rounded-xl font-mono">
                          <div>
                            <span className="text-amber-800 block">Placement:</span>
                            <span className="font-bold text-amber-950 uppercase">{ad.placement === "home" ? "Accueil (Carousel)" : ad.placement}</span>
                          </div>
                          <div>
                            <span className="text-amber-800 block">Budget Spend:</span>
                            <span className="font-bold text-red-800">{ad.budgetFCFA?.toLocaleString()} FCFA</span>
                          </div>
                          <div>
                            <span className="text-amber-800 block">Période:</span>
                            <span className="font-bold text-amber-950">{ad.startDate} / {ad.endDate}</span>
                          </div>
                          <div>
                            <span className="text-amber-800 block">Paiement déclaré:</span>
                            <span className="font-bold text-amber-950 text-[9px] truncate block" title={ad.paymentPhone || ""}>
                              {ad.paymentMethod ? `${ad.paymentMethod} ${ad.paymentPhone || ""}` : "Aucun"}
                            </span>
                          </div>
                        </div>

                        {/* Performance metrics */}
                        {ad.status === "approved" && (
                          <div className="grid grid-cols-2 gap-2 text-center text-[10px] bg-amber-50 border border-amber-200 p-2.5 rounded-xl font-mono">
                            <div>
                              <span className="text-amber-800 block">Impression/Vues</span>
                              <span className="font-bold text-amber-950 text-xs">{ad.impressions || 0}</span>
                            </div>
                            <div>
                              <span className="text-amber-800 block">Clics / Leads</span>
                              <span className="font-bold text-amber-950 text-xs">{ad.clicks || 0}</span>
                            </div>
                          </div>
                        )}

                        {/* Rejection comment */}
                        {ad.status === "rejected" && ad.rejectionReason && (
                          <p className="text-[10px] text-red-800 bg-red-50 border border-red-100 p-2 rounded-xl">
                            <strong>Motif du rejet:</strong> {ad.rejectionReason}
                          </p>
                        )}

                        {/* Image preview */}
                        <div className="border border-amber-100 rounded-xl overflow-hidden bg-amber-100/30">
                          <img 
                            src={ad.mediaUrl} 
                            alt="Preview Sponsor" 
                            className="w-full h-32 object-cover"
                            referrerPolicy="no-referrer"
                          />
                        </div>
                      </div>

                      {/* Admin moderation buttons */}
                      {ad.status === "pending_approval" && (
                        <div className="flex gap-2 pt-2 border-t border-amber-100">
                          <button
                            onClick={() => handleModerateAd(ad.id, "approve")}
                            className="flex-1 bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-black uppercase py-2 rounded-xl cursor-pointer flex items-center justify-center gap-1 shadow-sm transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Approuver</span>
                          </button>
                          <button
                            onClick={() => handleModerateAd(ad.id, "reject")}
                            className="flex-1 bg-red-800 hover:bg-red-900 text-white text-[10px] font-black uppercase py-2 rounded-xl cursor-pointer flex items-center justify-center gap-1 shadow-sm transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Rejeter</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </motion.div>
      )}

      {/* DYNAMIC EDIT PROVIDER MODAL OVERLAY */}
      {editingProvider && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[999] overflow-y-auto animate-fade-in p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 sm:p-8 border border-amber-100 shadow-2xl mx-auto my-8 space-y-6">
            
            {/* Modal Header */}
            <div className="flex justify-between items-center border-b border-amber-50 pb-4">
              <div>
                <h3 className="font-black text-amber-950 text-sm uppercase">
                  {lang === "fr" ? "Modifier la Fiche du Prestataire" : "Edit Provider Details"}
                </h3>
                <p className="text-[11px] text-amber-800 font-serif mt-1">
                  {lang === "fr" 
                    ? "Mettez à jour les coordonnées et les informations de service affichées dans l'application."
                    : "Update details and service criteria displayed inside the application."}
                </p>
              </div>
              <button
                onClick={() => setEditingProvider(null)}
                className="text-amber-800 hover:text-amber-950 bg-amber-50 hover:bg-amber-100 px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleSaveEdit} className="space-y-5">
              
              {/* Name & Business Name */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-amber-950 uppercase block">
                    {lang === "fr" ? "Nom Complet" : "Full Name"}
                  </label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-amber-950 uppercase block">
                    {lang === "fr" ? "Nom de l'activité / Commerce" : "Business Name"}
                  </label>
                  <input
                    type="text"
                    value={editBusinessName}
                    onChange={(e) => setEditBusinessName(e.target.value)}
                    placeholder={lang === "fr" ? "ex: Coiffure de l'Est" : "ex: Hair Styling East"}
                    className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
              </div>

              {/* Phone & Category */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-amber-950 uppercase block">
                    {lang === "fr" ? "Numéro de Téléphone (WhatsApp)" : "Phone (WhatsApp)"}
                  </label>
                  <input
                    type="text"
                    required
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-2.5 text-xs font-mono text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
              </div>

              {/* Neighborhood & Rate */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1 sm:col-span-1">
                  <label className="text-[10px] font-black text-amber-950 uppercase block">
                    {lang === "fr" ? `Quartier de ${cityText(lang)}` : `${cityText(lang)} Neighborhood`}
                  </label>
                  <select
                    value={editNeighborhood}
                    onChange={(e) => setEditNeighborhood(e.target.value)}
                    className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-3 py-2.5 text-xs text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  >
                    {!writableCityNeighborhoods().some((nh) => nh.id === editNeighborhood) && (
                      <option value={editNeighborhood}>{ALL_NEIGHBORHOODS.find((nh) => nh.id === editNeighborhood)?.name || editNeighborhood || "—"}</option>
                    )}
                    {writableCityNeighborhoods().map((nh) => (
                      <option key={nh.id} value={nh.id}>
                        {nh.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-amber-950 uppercase block">
                    {lang === "fr" ? "Tarif Journalier (FCFA)" : "Daily Rate (FCFA)"}
                  </label>
                  <input
                    type="number"
                    value={editRate}
                    onChange={(e) => setEditRate(Number(e.target.value))}
                    className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-2.5 text-xs font-mono text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-amber-950 uppercase block">
                    {lang === "fr" ? "Unité du Tarif" : "Rate Unit"}
                  </label>
                  <select
                    value={editRateUnit}
                    onChange={(e) => setEditRateUnit(e.target.value)}
                    className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-3 py-2.5 text-xs text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  >
                    <option value="jour">{lang === "fr" ? "Par jour" : "Per day"}</option>
                    <option value="heure">{lang === "fr" ? "Par heure" : "Per hour"}</option>
                    <option value="prestation">{lang === "fr" ? "Par prestation" : "Per service"}</option>
                  </select>
                </div>
              </div>

              {/* Description / Bio */}
              <div className="space-y-1">
                <label className="text-[10px] font-black text-amber-950 uppercase block">
                  {lang === "fr" ? "Description & Compétences" : "Description & Bio"}
                </label>
                <textarea
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  rows={3}
                  className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-950 focus:outline-none focus:ring-1 focus:ring-amber-500 font-serif"
                />
              </div>

              {/* Status and Verification checkbox */}
              <div className="flex items-center gap-2 bg-[#F7F4EC] border border-amber-100 p-4 rounded-2xl">
                <input
                  type="checkbox"
                  id="editVerifiedCheckbox"
                  checked={editVerified}
                  onChange={(e) => setEditVerified(e.target.checked)}
                  className="w-4 h-4 text-emerald-600 border-amber-300 rounded focus:ring-emerald-500"
                />
                <label htmlFor="editVerifiedCheckbox" className="text-xs font-bold text-amber-950 cursor-pointer">
                  {lang === "fr" 
                    ? "Prestataire officiellement Vérifié par l'Administration (Affiche le badge doré)" 
                    : "Officially Verified Provider by Admin (Displays the golden badge)"}
                </label>
              </div>

              {/* Action Buttons */}
              <div className="flex gap-3 pt-3 border-t border-amber-50">
                <button
                  type="button"
                  onClick={() => setEditingProvider(null)}
                  className="flex-1 py-3 border border-amber-200 text-amber-900 font-bold text-xs rounded-xl hover:bg-amber-50 transition-colors cursor-pointer"
                >
                  {lang === "fr" ? "Annuler" : "Cancel"}
                </button>
                <button
                  type="submit"
                  className="flex-1 py-3 bg-[#E8A317] hover:bg-[#F2B840] text-[#11211A] font-black text-xs rounded-xl shadow-md transition-colors cursor-pointer"
                >
                  {lang === "fr" ? "Enregistrer les modifications" : "Save Changes"}
                </button>
              </div>

            </form>
          </div>
        </div>
      )}

      {/* PROVIDER DETAIL MODAL — Répertoire des Services row click (Item 2). Pulls only real
          columns from service_providers/profiles (see supabaseService.getProviderAdminDetail) — no
          "gender" field is shown because it doesn't exist anywhere in the schema or registration
          wizard; nothing here is fabricated. */}
      {selectedDirectoryId && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[999] overflow-y-auto animate-fade-in p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.2 }}
            className="bg-white rounded-3xl max-w-3xl w-full p-6 sm:p-8 border border-amber-100 shadow-2xl mx-auto my-8 space-y-6"
          >
            <div className="flex justify-between items-start border-b border-amber-50 pb-4">
              <div>
                <h3 className="font-black text-amber-950 text-sm uppercase">
                  {lang === "fr" ? "Fiche Prestataire Complète" : "Full Provider Record"}
                </h3>
                {directoryDetail && (
                  <p className="text-[11px] text-amber-800 font-serif mt-1">
                    {directoryDetail.businessName || directoryDetail.name}
                  </p>
                )}
              </div>
              <button
                onClick={() => { setSelectedDirectoryId(null); setDirectoryDetail(null); }}
                className="text-amber-800 hover:text-amber-950 bg-amber-50 hover:bg-amber-100 px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            {detailLoading ? (
              <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Chargement...</span>
              </div>
            ) : !directoryDetail ? (
              <div className="text-center py-12 text-xs font-serif text-red-800">
                {lang === "fr" ? "Impossible de charger la fiche de ce prestataire." : "Could not load this provider's record."}
              </div>
            ) : (
              <div className="space-y-5">
                {/* Status + quick actions */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-[#F7F4EC] border border-amber-100 rounded-2xl p-4">
                  <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                    directoryDetail.verificationStatus === "approved"
                      ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                      : directoryDetail.verificationStatus === "rejected"
                        ? "bg-rose-100 text-rose-800 border border-rose-200"
                        : "bg-amber-100 text-amber-800 border border-amber-200"
                  }`}>
                    {directoryDetail.verificationStatus === "approved" ? (lang === "fr" ? "Approuvé" : "Approved")
                      : directoryDetail.verificationStatus === "rejected" ? (lang === "fr" ? "Rejeté" : "Rejected")
                      : (lang === "fr" ? "En attente" : "Pending")}
                  </span>
                  <div className="flex gap-2">
                    {directoryDetail.verificationStatus !== "approved" && (
                      <button
                        onClick={async () => {
                          if (!(await handleAdminApprove(directoryDetail.id, directoryDetail.businessName || directoryDetail.name))) return;
                          setSelectedDirectoryId(null);
                          setDirectoryDetail(null);
                          fetchData();
                        }}
                        className="bg-emerald-700 hover:bg-emerald-800 text-white font-black text-[10px] uppercase px-3 py-2 rounded-xl transition-colors cursor-pointer"
                      >
                        {lang === "fr" ? "Approuver" : "Approve"}
                      </button>
                    )}
                    {directoryDetail.verificationStatus !== "rejected" && (
                      <button
                        onClick={async () => {
                          const reason = await ui.prompt("Rejeter ce prestataire", { body: "La raison est communiquée au prestataire.", required: false, placeholder: "Documents incorrects", danger: true, confirmLabel: "Rejeter" });
                          if (reason === null) return;
                          if (!(await handleAdminReject(directoryDetail.id, reason || "Documents incorrects"))) return;
                          setSelectedDirectoryId(null);
                          setDirectoryDetail(null);
                          fetchData();
                        }}
                        className="border border-red-200 text-red-800 hover:bg-red-50 font-bold text-[10px] uppercase px-3 py-2 rounded-xl transition-colors cursor-pointer"
                      >
                        {lang === "fr" ? "Rejeter" : "Reject"}
                      </button>
                    )}
                    {directoryDetail.whatsappNumber && (
                      <a
                        href={`https://wa.me/${directoryDetail.whatsappNumber.replace(/[\s+]/g, "")}`}
                        target="_blank"
                        rel="noreferrer"
                        className="bg-emerald-100 border border-emerald-300 text-emerald-950 font-black text-[10px] uppercase px-3 py-2 rounded-xl hover:bg-emerald-200 transition-colors"
                      >
                        WhatsApp
                      </a>
                    )}
                  </div>
                </div>

                {/* Contact / basic info — real columns only */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Nom complet" : "Full Name"}</span>
                    <p className="text-amber-900">{directoryDetail.name || "—"}</p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Téléphone" : "Phone"}</span>
                    <p className="text-amber-900 font-mono">{directoryDetail.phone || "—"}</p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">WhatsApp</span>
                    <p className="text-amber-900 font-mono">{directoryDetail.whatsappNumber || "—"}</p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Langues parlées" : "Languages"}</span>
                    <p className="text-amber-900">{directoryDetail.languages?.length ? directoryDetail.languages.join(", ") : "—"}</p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Ville / Quartier" : "City / Neighborhood"}</span>
                    <p className="text-amber-900">
                      {directoryDetail.city}, {ALL_NEIGHBORHOODS.find((n) => n.id === directoryDetail.neighborhoodId)?.name || toTitleCase(directoryDetail.neighborhoodId)}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Tarification" : "Pricing"}</span>
                    <p className="text-amber-900 font-mono">
                      {directoryDetail.hasFixedPricing
                        ? `${directoryDetail.basePrice?.toLocaleString()} ${directoryDetail.currency || "XAF"} / ${directoryDetail.rateUnit || "—"}`
                        : (lang === "fr" ? "Prix sur devis" : "Quote on request")}
                    </p>
                  </div>
                </div>

                {/* Categories */}
                <div className="space-y-1.5">
                  <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Métiers déclarés" : "Declared Trades"}</span>
                  {directoryDetail.categories.length === 0 ? (
                    <p className="text-xs text-amber-800/60 italic font-serif">{lang === "fr" ? "Aucun (suggestion en attente probable)" : "None (likely a pending suggestion)"}</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {directoryDetail.categories.map((c: any, idx: number) => (
                        <span key={idx} className="bg-amber-50 border border-amber-200 text-amber-900 text-[10px] font-bold px-2.5 py-1 rounded-full">
                          {lang === "fr" ? c.nameFr : c.nameEn}{c.subcategory ? ` · ${c.subcategory}` : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Bio / Description */}
                {directoryDetail.bio && (
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Bio (profil utilisateur)" : "Bio (user profile)"}</span>
                    <p className="text-xs text-amber-900 font-serif italic bg-[#F7F4EC] border border-amber-100 rounded-xl p-3">{directoryDetail.bio}</p>
                  </div>
                )}
                <div className="space-y-1">
                  <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Description du service" : "Service Description"}</span>
                  <p className="text-xs text-amber-900 font-serif bg-[#F7F4EC] border border-amber-100 rounded-xl p-3">
                    {directoryDetail.descriptionFr || directoryDetail.descriptionEn || "—"}
                  </p>
                </div>

                {/* Rating summary */}
                <div className="flex items-center gap-2 text-xs">
                  <Star className="w-4 h-4 fill-[#E8A317] text-[#E8A317]" />
                  <span className="font-black text-amber-950">{directoryDetail.averageRating.toFixed(1)} / 5</span>
                  <span className="text-amber-800/60">({directoryDetail.reviewCount} {lang === "fr" ? "avis" : "reviews"})</span>
                  <span className="text-amber-800/40 ml-auto font-mono text-[10px]">
                    {lang === "fr" ? "Inscrit le" : "Registered on"} {new Date(directoryDetail.createdAt).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US")}
                  </span>
                </div>

                {/* Rejection reason if applicable */}
                {directoryDetail.rejectionReason && (
                  <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl text-xs">
                    <strong>{lang === "fr" ? "Motif du rejet :" : "Rejection reason:"}</strong> {directoryDetail.rejectionReason}
                  </div>
                )}

                {/* ID Verification */}
                <div className="border-t border-amber-100 pt-4 space-y-2">
                  <span className="text-[10px] font-black text-amber-950 uppercase block">
                    {lang === "fr" ? "Vérification d'identité" : "ID Verification"}
                  </span>
                  {directoryDetail.idNumber && (
                    <p className="text-[10px] font-mono bg-amber-100/70 text-amber-900 px-2.5 py-0.5 rounded inline-block border border-amber-200/50">
                      CNI N°: {directoryDetail.idNumber}
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-3 mt-2">
                    {directoryDetail.idCardFrontUrl ? (
                      <div className="space-y-1">
                        <span className="text-[9px] text-amber-800 font-serif font-semibold">Recto</span>
                        <img src={directoryDetail.idCardFrontUrl} alt="ID Front" className="w-full h-28 object-cover rounded-xl border border-amber-200 shadow-inner bg-white" referrerPolicy="no-referrer" />
                      </div>
                    ) : (
                      <div className="h-28 bg-amber-100/40 rounded-xl flex items-center justify-center text-[10px] font-medium text-amber-800 italic">
                        {lang === "fr" ? "Pas d'image" : "No Image"}
                      </div>
                    )}
                    {directoryDetail.idCardBackUrl ? (
                      <div className="space-y-1">
                        <span className="text-[9px] text-amber-800 font-serif font-semibold">Verso</span>
                        <img src={directoryDetail.idCardBackUrl} alt="ID Back" className="w-full h-28 object-cover rounded-xl border border-amber-200 shadow-inner bg-white" referrerPolicy="no-referrer" />
                      </div>
                    ) : (
                      <div className="h-28 bg-amber-100/40 rounded-xl flex items-center justify-center text-[10px] font-medium text-amber-800 italic">
                        {lang === "fr" ? "Pas d'image" : "No Image"}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}

      {/* JOB POSTING DETAIL MODAL — "Offres d'Emploi" admin tab row click (Item 4). */}
      {selectedJobId && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[999] overflow-y-auto animate-fade-in p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.2 }}
            className="bg-white rounded-3xl max-w-2xl w-full p-6 sm:p-8 border border-amber-100 shadow-2xl mx-auto my-8 space-y-5"
          >
            <div className="flex justify-between items-start border-b border-amber-50 pb-4">
              <div>
                <h3 className="font-black text-amber-950 text-sm uppercase">
                  {lang === "fr" ? "Détail de l'Offre d'Emploi" : "Job Posting Detail"}
                </h3>
                {jobDetail && <p className="text-[11px] text-amber-800 font-serif mt-1">{jobDetail.title}</p>}
              </div>
              <button
                onClick={() => { setSelectedJobId(null); setJobDetail(null); }}
                className="text-amber-800 hover:text-amber-950 bg-amber-50 hover:bg-amber-100 px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            {jobDetailLoading ? (
              <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Chargement...</span>
              </div>
            ) : !jobDetail ? (
              <div className="text-center py-12 text-xs font-serif text-red-800">
                {lang === "fr" ? "Impossible de charger cette offre." : "Could not load this job posting."}
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 bg-[#F7F4EC] border border-amber-100 rounded-2xl p-4">
                  <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                    jobDetail.status === "open"
                      ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                      : "bg-neutral-100 text-neutral-700 border border-neutral-200"
                  }`}>
                    {jobDetail.status === "open" ? (lang === "fr" ? "Ouverte" : "Open") : (lang === "fr" ? "Fermée" : "Closed")}
                  </span>
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleAdminToggleJobStatus(jobDetail.id, jobDetail.status)}
                      disabled={jobActionBusy}
                      className="bg-amber-800 hover:bg-amber-900 text-white font-black text-[10px] uppercase px-3 py-2 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {jobDetail.status === "open" ? (lang === "fr" ? "Fermer" : "Close") : (lang === "fr" ? "Rouvrir" : "Reopen")}
                    </button>
                    <button
                      onClick={() => handleAdminDeleteJob(jobDetail.id)}
                      disabled={jobActionBusy}
                      className="border border-red-200 text-red-800 hover:bg-red-50 font-bold text-[10px] uppercase px-3 py-2 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {lang === "fr" ? "Supprimer" : "Delete"}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Publié par" : "Posted by"}</span>
                    <p className="text-amber-900">{jobDetail.posterName || "—"}{jobDetail.posterPhone ? ` · ${jobDetail.posterPhone}` : ""}</p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Entreprise" : "Company"}</span>
                    <p className="text-amber-900">{jobDetail.companyName || (lang === "fr" ? "Particulier" : "Individual")}</p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Catégorie" : "Category"}</span>
                    <p className="text-amber-900">
                      {jobDetail.categoryNameFr ? (lang === "fr" ? jobDetail.categoryNameFr : jobDetail.categoryNameEn) : (jobDetail.customCategory || "—")}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Type de contrat" : "Employment Type"}</span>
                    <p className="text-amber-900">{jobDetail.employmentType}</p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Quartier" : "Neighborhood"}</span>
                    <p className="text-amber-900">{jobDetail.neighborhoodId ? (ALL_NEIGHBORHOODS.find((n) => n.id === jobDetail.neighborhoodId)?.name || toTitleCase(jobDetail.neighborhoodId)) : "—"}</p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Salaire" : "Salary"}</span>
                    <p className="text-amber-900 font-mono">{jobDetail.salaryRange || "—"}</p>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Description" : "Description"}</span>
                  <p className="text-xs text-amber-900 font-serif bg-[#F7F4EC] border border-amber-100 rounded-xl p-3 whitespace-pre-line break-words">{jobDetail.description}</p>
                </div>

                <div className="flex items-center justify-between text-[10px] text-amber-800/70 font-mono">
                  <span>{jobDetail.applicationCount} {lang === "fr" ? "candidature(s)" : "application(s)"}</span>
                  <span>{lang === "fr" ? "Publiée le" : "Posted on"} {new Date(jobDetail.createdAt).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US")}</span>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}

      {/* PROFESSIONAL PROFILE DETAIL MODAL — "Profils Professionnels" admin tab row click (Item 4). */}
      {selectedProfUserId && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[999] overflow-y-auto animate-fade-in p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.2 }}
            className="bg-white rounded-3xl max-w-2xl w-full p-6 sm:p-8 border border-amber-100 shadow-2xl mx-auto my-8 space-y-5"
          >
            <div className="flex justify-between items-start border-b border-amber-50 pb-4">
              <div>
                <h3 className="font-black text-amber-950 text-sm uppercase">
                  {lang === "fr" ? "Détail du Profil Professionnel" : "Professional Profile Detail"}
                </h3>
                {profDetail && <p className="text-[11px] text-amber-800 font-serif mt-1">{profDetail.fullName}</p>}
              </div>
              <button
                onClick={() => { setSelectedProfUserId(null); setProfDetail(null); }}
                className="text-amber-800 hover:text-amber-950 bg-amber-50 hover:bg-amber-100 px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            {profDetailLoading ? (
              <div className="text-center py-12 text-xs font-serif text-amber-800 flex items-center justify-center gap-1.5">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Chargement...</span>
              </div>
            ) : !profDetail ? (
              <div className="text-center py-12 text-xs font-serif text-red-800">
                {lang === "fr" ? "Impossible de charger ce profil." : "Could not load this profile."}
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 bg-[#F7F4EC] border border-amber-100 rounded-2xl p-4">
                  <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-800 border border-amber-200">
                    {profDetail.availabilityStatus === "open_to_work" ? (lang === "fr" ? "Ouvert aux opportunités" : "Open to work")
                      : profDetail.availabilityStatus === "employed" ? (lang === "fr" ? "En poste" : "Employed")
                      : (lang === "fr" ? "Ne cherche pas" : "Not looking")}
                  </span>
                  <div className="flex gap-2">
                    {profDetail.cvSignedUrl && (
                      <a
                        href={profDetail.cvSignedUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1.5 bg-[#1E5B40] hover:bg-[#3C8562] text-white font-black text-[10px] uppercase px-3 py-2 rounded-xl transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        CV
                      </a>
                    )}
                    <button
                      onClick={() => handleAdminDeleteProfile(profDetail.userId)}
                      disabled={profActionBusy}
                      className="border border-red-200 text-red-800 hover:bg-red-50 font-bold text-[10px] uppercase px-3 py-2 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {lang === "fr" ? "Supprimer" : "Delete"}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Nom complet" : "Full Name"}</span>
                    <p className="text-amber-900">{profDetail.fullName || "—"}</p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Téléphone" : "Phone"}</span>
                    <p className="text-amber-900 font-mono">{profDetail.phone || "—"}</p>
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Titre" : "Headline"}</span>
                    <p className="text-amber-900">{profDetail.headline || "—"}</p>
                  </div>
                  {profDetail.yearsExperience != null && (
                    <div className="space-y-1">
                      <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Expérience" : "Experience"}</span>
                      <p className="text-amber-900">{profDetail.yearsExperience} {lang === "fr" ? "an(s)" : "year(s)"}</p>
                    </div>
                  )}
                </div>

                {profDetail.skills.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Compétences" : "Skills"}</span>
                    <div className="flex flex-wrap gap-2">
                      {profDetail.skills.map((s: string) => (
                        <span key={s} className="bg-amber-50 border border-amber-200 text-amber-900 text-[10px] font-bold px-2.5 py-1 rounded-full">{s}</span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <span className="text-[10px] font-black text-amber-950 uppercase block">{lang === "fr" ? "Bio" : "Bio"}</span>
                  <p className="text-xs text-amber-900 font-serif bg-[#F7F4EC] border border-amber-100 rounded-xl p-3 whitespace-pre-line break-words">{profDetail.bio || "—"}</p>
                </div>

                <p className="text-[10px] text-amber-800/70 font-mono">
                  {lang === "fr" ? "Créé le" : "Created on"} {new Date(profDetail.createdAt).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US")}
                </p>
              </div>
            )}
          </motion.div>
        </div>
      )}
      </div>

      {claimFor && <AdminClaimLink account={claimFor} onClose={() => setClaimFor(null)} onChanged={() => activeTab === "accounts" && fetchData()} />}

      {showAddProvider && (
        <AdminAddProvider
          onClose={() => setShowAddProvider(false)}
          onClaim={(acc) => { setShowAddProvider(false); setClaimFor(acc); }}
          onCreated={() => {
            loadStats();
            if (activeTab === "accounts" || activeTab === "directory" || activeTab === "id_approvals") fetchData();
          }}
        />
      )}
    </div>
  );
}
