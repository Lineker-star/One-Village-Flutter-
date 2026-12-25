/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, MessageCircle, Share2 } from "lucide-react";
import { copyText, nativeShare, providerShareText, providerShareUrl, whatsappShareLink } from "../lib/share.ts";

interface Props {
  providerId: string;
  name: string;
  lang: "fr" | "en";
  /** "chip" sits in the profile header; "button" is a full button (provider dashboard). */
  variant?: "chip" | "button";
  label?: string;
  /** Which edge the WhatsApp / copy menu lines up with ("right": from the sm breakpoint up). */
  menuAlign?: "left" | "right";
}

/** Share a provider profile: the phone's share sheet when there is one, else WhatsApp or copy. */
export default function ShareProfileButton({ providerId, name, lang, variant = "chip", label, menuAlign = "left" }: Props) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const url = providerShareUrl(providerId);
  const text = providerShareText(name, lang);
  const fr = lang === "fr";

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const onShare = async () => {
    if (await nativeShare(name, text, url)) return;
    setOpen((v) => !v);
  };

  const onCopy = async () => {
    if (await copyText(url)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const text_ = label || (fr ? "Partager" : "Share");
  const trigger =
    variant === "chip"
      ? "flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full border border-amber-300/60 bg-white/70 text-amber-900 hover:bg-white cursor-pointer"
      : "inline-flex items-center justify-center gap-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs px-4 py-2.5 rounded-xl cursor-pointer";

  return (
    <div className="relative inline-block" ref={box}>
      <button type="button" onClick={onShare} className={trigger} aria-haspopup="menu" aria-expanded={open}>
        <Share2 className="w-3.5 h-3.5" />
        {text_}
      </button>
      {open && (
        <div role="menu" className={`absolute z-30 mt-2 ${menuAlign === "right" ? "left-0 sm:left-auto sm:right-0" : "left-0"} w-52 bg-white border border-amber-200 rounded-xl shadow-xl p-1.5 text-amber-950`}>
          <a
            role="menuitem"
            href={whatsappShareLink(text, url)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold hover:bg-emerald-50"
          >
            <MessageCircle className="w-4 h-4 text-emerald-700" />
            WhatsApp
          </a>
          <button
            role="menuitem"
            type="button"
            onClick={onCopy}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold hover:bg-amber-50 cursor-pointer"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4 text-amber-700" />}
            {copied ? (fr ? "Lien copié" : "Link copied") : fr ? "Copier le lien" : "Copy link"}
          </button>
        </div>
      )}
    </div>
  );
}
