/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";

// Shared banner for the app's section pages (Requests, Jobs, Talent): same visual language as the
// home hero, compact enough that the content starts above the fold on a phone.
export default function SectionHeader({
  icon: Icon,
  eyebrow,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  eyebrow?: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <section className="relative overflow-hidden rounded-[26px] bg-amber-950 text-white">
      <div className="absolute inset-0 weave opacity-40 pointer-events-none" />
      <div className="absolute -right-20 -top-24 w-72 h-72 rounded-full bg-[#E8A317]/20 blur-3xl pointer-events-none" />
      <div className="relative p-4 sm:p-6 lg:p-7 flex flex-col sm:flex-row sm:items-end gap-3 sm:gap-6">
        <div className="flex items-center sm:items-start gap-3 sm:gap-3.5 min-w-0 flex-1">
          <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-[#E8A317] text-amber-950 flex items-center justify-center shrink-0">
            <Icon className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            {eyebrow && <p className="hidden sm:block text-[11px] uppercase tracking-[0.16em] text-[#F2B840]/90 font-semibold">{eyebrow}</p>}
            <h2 className="font-display text-[22px] sm:text-[30px] leading-[1.05] sm:mt-0.5">{title}</h2>
            {description && <p className="hidden sm:block text-[13px] text-amber-100/70 mt-1.5 max-w-xl leading-relaxed">{description}</p>}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </section>
  );
}

export const primaryActionClass =
  "w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-[#E8A317] hover:bg-[#F2B840] text-amber-950 text-sm font-semibold px-5 py-3 rounded-full transition-colors cursor-pointer shadow-[0_10px_24px_-12px_rgba(232,163,23,0.9)]";

export const fieldClass =
  "w-full bg-white ring-1 ring-amber-900/10 focus:ring-2 focus:ring-[#E8A317]/60 rounded-full px-4 py-3 text-[13px] font-medium text-amber-950 outline-none cursor-pointer";

export function EmptyState({ icon: Icon, title, body }: { icon: React.ComponentType<{ className?: string }>; title: string; body?: string }) {
  return (
    <div className="rounded-3xl bg-white ring-1 ring-amber-900/[0.08] px-6 py-14 text-center relative overflow-hidden">
      <div className="absolute inset-x-0 top-0 h-1 tricolor-rule" />
      <span className="mx-auto w-14 h-14 rounded-full bg-[#E8A317]/15 text-[#B2482A] flex items-center justify-center">
        <Icon className="w-6 h-6" />
      </span>
      <p className="font-display text-xl text-amber-950 mt-4">{title}</p>
      {body && <p className="text-sm text-amber-800/65 mt-1.5 max-w-sm mx-auto leading-relaxed">{body}</p>}
    </div>
  );
}
