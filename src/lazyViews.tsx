import React, { Suspense, type ComponentProps, type ComponentType, type ReactNode } from "react";

/**
 * Screens that most visits never open, split out of the first download. Each export behaves like
 * the original component (same props) but loads its code on first render, showing `fallback`
 * meanwhile. Keeps the start-up bundle small on slow mobile connections.
 */

export function PageFallback() {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-amber-700 text-sm" role="status">
      <span className="w-4 h-4 border-2 border-amber-300 border-t-amber-700 rounded-full animate-spin" />
      <span>Chargement…</span>
    </div>
  );
}

function deferred<C extends ComponentType<any>>(load: () => Promise<{ default: C }>, fallback: ReactNode = null) {
  const Lazy = React.lazy(load);
  const View = (props: ComponentProps<C>) => (
    <Suspense fallback={fallback}>
      <Lazy {...(props as any)} />
    </Suspense>
  );
  // Lets callers warm the chunk before it is needed (e.g. on hover or idle).
  View.preload = load;
  return View;
}

const page = <PageFallback />;

export const MessagesView = deferred(() => import("./components/MessagesView.tsx"), page);
export const AIGuide = deferred(() => import("./components/AIGuide.tsx"), page);
export const JobsBrowsePage = deferred(() => import("./components/JobsBrowsePage.tsx"), page);
export const JobDetailPage = deferred(() => import("./components/JobDetailPage.tsx"), page);
export const ProfessionalDirectoryPage = deferred(() => import("./components/ProfessionalDirectoryPage.tsx"), page);
export const PublicProfessionalProfile = deferred(() => import("./components/PublicProfessionalProfile.tsx"), page);
export const PublicCompanyPage = deferred(() => import("./components/PublicCompanyPage.tsx"), page);
export const OnboardingFlow = deferred(() => import("./components/OnboardingFlow.tsx"), page);
// Overlays: nothing to show while they load.
export const ProviderProfile = deferred(() => import("./components/ProviderProfile.tsx"));
export const BookingModal = deferred(() => import("./components/BookingModal.tsx"));
export const ProfileSettings = deferred(() => import("./components/ProfileSettings.tsx"));
