/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { motion } from "motion/react";
import { Briefcase, Megaphone, Plus, Store, LayoutGrid } from "lucide-react";

export type NavView = "browse" | "dashboard" | "jobs" | "professionals" | "ads";

interface BottomNavProps {
  lang: "fr" | "en";
  /** Which tab is highlighted; "menu" covers the secondary destinations reached from the sheet. */
  active: "browse" | "ads" | "jobs" | "menu" | null;
  onNavigate: (view: NavView) => void;
  onOffer: () => void;
  onMenu: () => void;
  menuBadge?: number;
}

// Native-style tab bar for phones and the installed app (hidden from lg up, where the sidebar
// takes over). Four tabs + a raised centre action, the layout people know from the apps they
// already use. Respects the home-indicator safe area.
export default function BottomNav({ lang, active, onNavigate, onOffer, onMenu, menuBadge = 0 }: BottomNavProps) {
  const fr = lang === "fr";
  const tabs: Array<{ key: "browse" | "ads" | "jobs" | "menu"; label: string; icon: React.ComponentType<any> }> = [
    { key: "browse", label: fr ? "Accueil" : "Home", icon: Store },
    { key: "ads", label: fr ? "Annonces" : "Requests", icon: Megaphone },
    { key: "jobs", label: fr ? "Emplois" : "Jobs", icon: Briefcase },
    { key: "menu", label: fr ? "Menu" : "Menu", icon: LayoutGrid },
  ];

  const renderTab = (t: (typeof tabs)[number]) => {
    const Icon = t.icon;
    const isActive = active === t.key;
    return (
      <button
        key={t.key}
        type="button"
        onClick={() => (t.key === "menu" ? onMenu() : onNavigate(t.key))}
        aria-current={isActive ? "page" : undefined}
        className="relative flex flex-1 flex-col items-center justify-center gap-[3px] pt-2 pb-1 cursor-pointer"
        style={{ WebkitTapHighlightColor: "transparent" }}
      >
        <span className="relative">
          {isActive && (
            <motion.span
              layoutId="tab-pill"
              className="absolute -inset-x-3.5 -inset-y-1 rounded-full bg-amber-950"
              transition={{ type: "spring", stiffness: 500, damping: 38 }}
            />
          )}
          <Icon className={`relative w-[22px] h-[22px] transition-colors ${isActive ? "text-[#F2B840]" : "text-amber-900/55"}`} strokeWidth={isActive ? 2.3 : 1.9} />
          {t.key === "menu" && menuBadge > 0 && (
            <span className="absolute -top-1 -right-1.5 w-2.5 h-2.5 rounded-full bg-[#B2482A] ring-2 ring-[#FBF9F3]" />
          )}
        </span>
        <span className={`text-[10.5px] leading-none mt-1 transition-colors ${isActive ? "text-amber-950 font-semibold" : "text-amber-900/55 font-medium"}`}>
          {t.label}
        </span>
      </button>
    );
  };

  return (
    <nav aria-label={fr ? "Navigation principale" : "Primary navigation"} className="lg:hidden fixed inset-x-0 bottom-0 z-40">
      <div
        className="bg-[#FBF9F3]/95 backdrop-blur-xl border-t border-amber-900/10 shadow-[0_-8px_28px_-14px_rgba(17,33,26,0.25)] px-2"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 4px)" }}
      >
        <div className="flex items-stretch">
          {renderTab(tabs[0])}
          {renderTab(tabs[1])}
          <div className="flex flex-1 justify-center">
            <button
              type="button"
              onClick={onOffer}
              aria-label={fr ? "Proposer un service" : "Offer a service"}
              className="-mt-5 h-[56px] w-[56px] rounded-[20px] bg-[#E8A317] text-amber-950 flex items-center justify-center shadow-[0_10px_24px_-8px_rgba(232,163,23,0.8)] ring-4 ring-[#FBF9F3] active:scale-90 transition-transform cursor-pointer"
            >
              <Plus className="w-7 h-7" strokeWidth={2.6} />
            </button>
          </div>
          {renderTab(tabs[2])}
          {renderTab(tabs[3])}
        </div>
      </div>
    </nav>
  );
}
