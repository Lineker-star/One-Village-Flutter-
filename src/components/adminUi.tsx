import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

// In-page replacements for window.alert / confirm / prompt in the admin console: styled, keyboard
// friendly, never blocking the tab. Call ui.toast / await ui.confirm / await ui.prompt anywhere;
// <AdminUiHost /> (mounted once by AdminConsole) renders them.

type Toast = { id: number; text: string; kind: "success" | "error" | "info" };
type Dialog = {
  kind: "confirm" | "prompt";
  title: string;
  body?: string;
  confirmLabel: string;
  danger: boolean;
  required: boolean;
  placeholder?: string;
  resolve: (value: any) => void;
};

let toasts: Toast[] = [];
let dialog: Dialog | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => ({ toasts, dialog });
let last = snapshot();
const getSnapshot = () => {
  if (last.toasts !== toasts || last.dialog !== dialog) last = snapshot();
  return last;
};

const openDialog = (d: Omit<Dialog, "resolve">) =>
  new Promise<any>((resolve) => {
    dialog?.resolve(d.kind === "prompt" ? null : false);
    dialog = { ...d, resolve };
    emit();
  });

export const ui = {
  toast(text: string, kind: Toast["kind"] = "success") {
    const id = ++seq;
    toasts = [...toasts, { id, text, kind }].slice(-4);
    emit();
    setTimeout(() => {
      toasts = toasts.filter((t) => t.id !== id);
      emit();
    }, kind === "error" ? 7000 : 3500);
  },
  error(err: any) {
    ui.toast(err?.message || String(err), "error");
  },
  confirm(title: string, opts: { body?: string; confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
    return openDialog({ kind: "confirm", title, body: opts.body, confirmLabel: opts.confirmLabel || "Confirmer", danger: !!opts.danger, required: false });
  },
  // Resolves to the trimmed text, or null if cancelled.
  prompt(title: string, opts: { body?: string; confirmLabel?: string; required?: boolean; placeholder?: string; danger?: boolean } = {}): Promise<string | null> {
    return openDialog({ kind: "prompt", title, body: opts.body, confirmLabel: opts.confirmLabel || "Valider", danger: !!opts.danger, required: opts.required ?? true, placeholder: opts.placeholder });
  },
};

function DialogBox({ d }: { d: Dialog }) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const close = (value: any) => {
    dialog = null;
    emit();
    d.resolve(value);
  };
  const submit = () => {
    if (d.kind === "confirm") return close(true);
    if (d.required && !text.trim()) return inputRef.current?.focus();
    close(text.trim());
  };
  useEffect(() => {
    (d.kind === "prompt" ? inputRef.current : confirmRef.current)?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close(d.kind === "prompt" ? null : false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d]);

  return (
    <div className="fixed inset-0 z-[1100] bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4" onClick={() => close(d.kind === "prompt" ? null : false)}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white rounded-t-[26px] sm:rounded-3xl p-5 sm:p-6 pb-[calc(env(safe-area-inset-bottom,0px)+20px)] shadow-2xl space-y-4"
      >
        <div className="flex gap-3">
          <span className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${d.danger ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
            {d.danger ? <AlertTriangle className="w-5 h-5" /> : <Info className="w-5 h-5" />}
          </span>
          <div className="min-w-0 pt-0.5">
            <h2 id="admin-dialog-title" className="font-semibold text-amber-950 leading-snug">{d.title}</h2>
            {d.body && <p className="text-sm text-amber-900/70 mt-1 leading-relaxed">{d.body}</p>}
          </div>
        </div>
        {d.kind === "prompt" && (
          <textarea
            ref={inputRef}
            rows={3}
            value={text}
            placeholder={d.placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && submit()}
            className="w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-amber-950 outline-none focus:ring-2 focus:ring-[#E8A317]/60"
          />
        )}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button onClick={() => close(d.kind === "prompt" ? null : false)} className="px-4 py-2.5 rounded-xl text-sm font-semibold text-amber-900 hover:bg-amber-50 cursor-pointer">
            Annuler
          </button>
          <button
            ref={confirmRef}
            onClick={submit}
            disabled={d.kind === "prompt" && d.required && !text.trim()}
            className={`px-4 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-40 ${d.danger ? "bg-red-700 hover:bg-red-800" : "bg-amber-950 hover:bg-amber-900"}`}
          >
            {d.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function AdminUiHost() {
  const { toasts: list, dialog: d } = useSyncExternalStore(subscribe, getSnapshot);
  return (
    <>
      {d && <DialogBox key={String(d.resolve)} d={d} />}
      <div aria-live="polite" className="fixed z-[1200] bottom-4 right-4 left-4 sm:left-auto sm:w-96 flex flex-col gap-2 pointer-events-none">
        {list.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm shadow-lg ring-1 animate-fade-in ${
              t.kind === "error" ? "bg-red-50 text-red-900 ring-red-200" : t.kind === "info" ? "bg-white text-amber-950 ring-amber-200" : "bg-[#11211A] text-white ring-black/10"
            }`}
          >
            {t.kind === "error" ? <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> : t.kind === "info" ? <Info className="w-4 h-4 mt-0.5 shrink-0" /> : <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[#F2B840]" />}
            <span className="flex-1 leading-snug">{t.text}</span>
            <button
              aria-label="Fermer"
              onClick={() => {
                toasts = toasts.filter((x) => x.id !== t.id);
                emit();
              }}
              className="opacity-60 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

// --- Small shared building blocks ------------------------------------------------------------

export const adminField =
  "w-full bg-[#F7F4EC] border border-amber-200 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-amber-950 outline-none focus:ring-2 focus:ring-[#E8A317]/60";

export function downloadCsv(filename: string, rows: Array<Record<string, any>>) {
  if (!rows.length) return ui.toast("Rien à exporter.", "info");
  const cols = Object.keys(rows[0]);
  const cell = (v: any) => {
    const s = v == null ? "" : Array.isArray(v) ? v.join(" | ") : String(v);
    // Leading = + - @ would run as a formula in Excel.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",;\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const csv = "﻿" + [cols.join(";"), ...rows.map((r) => cols.map((c) => cell(r[c])).join(";"))].join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
