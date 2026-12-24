/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from "react";
import brandLogo from "../assets/images/one_village_logo_1784027088635.jpg";
import {
  Sparkles,
  MessageSquare,
  Languages,
  FileText,
  Landmark,
  Send,
  Loader2,
  Volume2,
  VolumeX,
  Globe,
  Mic,
  MicOff,
  Play,
  HelpCircle,
  AlertTriangle,
  Camera,
  Copy,
  User,
  Paperclip,
  Bot,
  Check,
  RotateCcw,
  Square,
  ThumbsUp,
  ThumbsDown,
} from "lucide-react";

import { cityText, useActiveCity } from "../lib/city.ts";
import { randomId, SIGNED_OUT_EVENT } from "../lib/localData.ts";
import { aiHeaders } from "../lib/supabase.ts";

interface AIGuideProps {
  onApplyPolishedDescription?: (text: string) => void;
  lang: "fr" | "en";
  /** Opens a provider's profile when the assistant recommends someone from the directory. */
  onOpenProvider?: (providerId: string) => void;
  /** Text put in the chat box on open (e.g. a search that found nothing); the member sends it. */
  initialQuestion?: string;
}

// Curated local dialects phrase dictionary (Phase 8 - Stage C: Offline Phrase-Matching)
const localPhrases = [
  { fr: "Bonjour", en: "Hello", Gbaya: "Sango nɛ ko", Makaa: "O bwa we", Fulfulde: "Jam bandu" },
  { fr: "Comment ça va ?", en: "How are you?", Gbaya: "Moké dukiè ?", Makaa: "Mende de ?", Fulfulde: "No korbuda ?" },
  { fr: "Merci", en: "Thank you", Gbaya: "Gara tènɛ", Makaa: "Mende me baia", Fulfulde: "A balti mbe" },
  { fr: "Combien ça coûte ?", en: "How much is it?", Gbaya: "Bó dòn ?", Makaa: "Nte jil ?", Fulfulde: "Nof foti ?" },
  { fr: "Au revoir", en: "Goodbye", Gbaya: "Kpaa bɛn", Makaa: "Ngwul bo", Fulfulde: "Bo jam" },
];

export default function AIGuide({ onApplyPolishedDescription, lang, onOpenProvider, initialQuestion }: AIGuideProps) {
  useActiveCity(); // re-render when the city changes
  const [activeTab, setActiveTab] = useState<"translate" | "polish" | "pricing" | "chat">("chat");
  const [inputText, setInputText] = useState("");
  const [targetLang, setTargetLang] = useState("Gbaya");
  const [response, setResponse] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (initialQuestion) { setActiveTab("chat"); setInputText(initialQuestion); }
  }, [initialQuestion]);
  const [audioPlaying, setAudioPlaying] = useState(false);

  // --- Stateful conversation (memory + continuity) -------------------------------------
  // The chat tab keeps a real transcript so the assistant remembers prior turns. It is persisted to
  // localStorage (per browser) and sent with every turn: the server is stateless per request and
  // uses the client history as the source of truth (works on Vercel serverless cold starts).
  type ChatTurn = {
    role: "user" | "assistant";
    content: string;
    ts?: number;
    /** Small preview of a photo the user attached (data URL). */
    image?: string;
    /** Assistant turn that failed: shown with a retry button, never sent back to the model. */
    error?: boolean;
  };
  const [chatMessages, setChatMessages] = useState<ChatTurn[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [visionLoading, setVisionLoading] = useState(false);
  const chatSessionIdRef = React.useRef<string>("");
  const chatScrollRef = React.useRef<HTMLDivElement | null>(null);
  const chatFileRef = React.useRef<HTMLInputElement | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const stickRef = React.useRef(true);

  // Name, welcome text and suggested questions are set by the team in the admin console.
  const [aiConfig, setAiConfig] = useState<{ name: string; welcome: { fr: string; en: string }; suggestions: { fr: string[]; en: string[] } } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/config").then((r) => (r.ok ? r.json() : null)).then((d) => { if (!cancelled && d) setAiConfig(d); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Thumbs up / down per answer (keyed by its timestamp). A thumbs-down opens an optional comment box.
  const [rated, setRated] = useState<Record<number, 1 | -1>>({});
  const [commentFor, setCommentFor] = useState<number | null>(null);
  const [commentText, setCommentText] = useState("");
  const sendFeedback = async (ts: number, rating: 1 | -1, comment?: string) => {
    setRated((r) => ({ ...r, [ts]: rating }));
    setCommentFor(null);
    setCommentText("");
    fetch("/api/ai/feedback", { method: "POST", headers: await aiHeaders(), body: JSON.stringify({ rating, lang, feature: "chat", comment: comment?.trim() || undefined }) }).catch(() => {});
  };

  // Load any prior transcript + session id once on mount (per browser).
  useEffect(() => {
    try {
      let sid = localStorage.getItem("ov_chat_session");
      if (!sid) {
        sid = randomId("sess_");
        localStorage.setItem("ov_chat_session", sid);
      }
      chatSessionIdRef.current = sid;
      const saved = localStorage.getItem("ov_chat_history");
      if (saved) {
        const parsed = JSON.parse(saved);
        // Drop bubbles left empty by a reply that was cut off when the page closed.
        if (Array.isArray(parsed)) setChatMessages(parsed.filter((m: any) => m && typeof m.content === "string" && (m.content || m.image)).slice(-30));
      }
    } catch {
      chatSessionIdRef.current = randomId("sess_");
    }
    // Sign-out wipes the stored transcript; drop the in-memory copy too so it isn't written back.
    const onSignedOut = () => {
      abortRef.current?.abort();
      setChatMessages([]);
      chatSessionIdRef.current = randomId("sess_");
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => {
      window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
      abortRef.current?.abort();
    };
  }, []);

  // Persist the transcript (photos only as small previews; drop them if storage is full).
  useEffect(() => {
    const keep = chatMessages.filter((m) => m.content || m.image).slice(-30);
    try {
      localStorage.setItem("ov_chat_history", JSON.stringify(keep));
    } catch {
      try { localStorage.setItem("ov_chat_history", JSON.stringify(keep.map(({ image, ...m }) => m))); } catch { /* ignore */ }
    }
    const el = chatScrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [chatMessages]);

  const onChatScroll = () => {
    const el = chatScrollRef.current;
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const errText = (status: number, serverMsg?: string) => {
    if (serverMsg) return serverMsg;
    if (status === 429) return lang === "fr" ? "Beaucoup de demandes en ce moment. Patientez une minute." : "Lots of requests right now. Please wait a minute.";
    return lang === "fr" ? "Je n'ai pas pu répondre. Réessayez." : "I couldn't answer. Please try again.";
  };

  // Runs one assistant turn for `history` (which ends with the user's message). Tokens stream in
  // over SSE (/api/chat/stream); if the stream fails before the first token it falls back to
  // /api/chat. Stop aborts the request and keeps whatever was already written.
  const runAssistant = async (history: ChatTurn[]) => {
    const payload = history
      .filter((m) => !m.error && m.content.trim())
      .map((m) => ({ role: m.role, content: m.content }));
    stickRef.current = true;
    setChatMessages([...history, { role: "assistant", content: "", ts: Date.now() }]);
    setChatLoading(true);
    setStreaming(true);

    const patchLast = (patch: Partial<ChatTurn>) =>
      setChatMessages((prev) => {
        const copy = [...prev];
        const i = copy.length - 1;
        if (i >= 0 && copy[i].role === "assistant") copy[i] = { ...copy[i], ...patch };
        return copy;
      });

    const controller = new AbortController();
    abortRef.current = controller;
    const body = JSON.stringify({ sessionId: chatSessionIdRef.current, lang, messages: payload });
    let acc = "";
    try {
      const headers = await aiHeaders();
      let streamed = false;
      try {
        const res = await fetch("/api/chat/stream", { method: "POST", headers, body, signal: controller.signal });
        if (res.status === 429) {
          const data = await res.json().catch(() => ({}));
          patchLast({ content: errText(429, data.error), error: true });
          return;
        }
        if (!res.ok || !res.body) throw new Error("stream unavailable");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split("\n\n");
          buffer = parts.pop() || "";
          for (const part of parts) {
            const line = part.trim();
            if (!line.startsWith("data:")) continue;
            try {
              const evt = JSON.parse(line.slice(5).trim());
              if (evt.delta) {
                acc += evt.delta;
                streamed = true;
                patchLast({ content: acc });
              } else if (evt.error && !streamed) {
                patchLast({ content: evt.error, error: true });
                return;
              }
            } catch { /* ignore a malformed SSE line */ }
          }
        }
        if (!streamed) throw new Error("no tokens");
      } catch (err: any) {
        if (controller.signal.aborted) throw err;
        if (streamed) return; // connection dropped mid-answer: keep what arrived
        const res2 = await fetch("/api/chat", { method: "POST", headers, body, signal: controller.signal });
        const data = await res2.json().catch(() => ({}));
        if (res2.ok && data.reply) patchLast({ content: data.reply });
        else patchLast({ content: errText(res2.status, data.error), error: true });
      }
    } catch {
      if (controller.signal.aborted) {
        // Stopped by the user: keep the partial answer, or remove the empty bubble.
        if (!acc) setChatMessages((prev) => (prev.length && prev[prev.length - 1].role === "assistant" && !prev[prev.length - 1].content ? prev.slice(0, -1) : prev));
      } else {
        patchLast({ content: lang === "fr" ? "Connexion impossible. Vérifiez votre réseau puis réessayez." : "Couldn't connect. Check your network and try again.", error: true });
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setChatLoading(false);
      setStreaming(false);
    }
  };

  const sendChat = (raw: string) => {
    const text = raw.trim();
    if (!text || chatLoading || visionLoading) return;
    setInputText("");
    runAssistant([...chatMessages.filter((m) => !m.error), { role: "user", content: text, ts: Date.now() }]);
  };

  const handleChatSend = (e: React.FormEvent) => {
    e.preventDefault();
    sendChat(inputText);
  };

  const stopChat = () => abortRef.current?.abort();

  // Retry a failed answer, or regenerate the last one: re-run from the last user message.
  const rerunLast = () => {
    if (chatLoading) return;
    let end = chatMessages.length;
    while (end > 0 && chatMessages[end - 1].role === "assistant") end--;
    if (end === 0) return;
    runAssistant(chatMessages.slice(0, end));
  };

  // Photo → vision analysis. The photo is downscaled first (phone photos are several MB), shown as
  // a small preview in the conversation, and the analysis becomes part of the chat history.
  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !file.type.startsWith("image/") || chatLoading || visionLoading) return;
    const question = inputText.trim();
    setInputText("");
    setVisionLoading(true);
    stickRef.current = true;
    let preview: string | undefined;
    try {
      const { compressImage, blobToBase64 } = await import("../lib/image.ts");
      const [full, thumb] = await Promise.all([compressImage(file, 1280, 0.8), compressImage(file, 240, 0.6)]);
      preview = `data:${thumb.mimeType};base64,${await blobToBase64(thumb.blob)}`;
      setChatMessages((prev) => [...prev.filter((m) => !m.error), {
        role: "user",
        content: question || (lang === "fr" ? "[Photo] Qu'est-ce que c'est, et quel service me faut-il ?" : "[Photo] What is this, and which service do I need?"),
        image: preview,
        ts: Date.now(),
      }]);
      const res = await fetch("/api/ai-vision", {
        method: "POST",
        headers: await aiHeaders(),
        body: JSON.stringify({ imageBase64: await blobToBase64(full.blob), mimeType: full.mimeType, lang, prompt: question || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      setChatMessages((prev) => [...prev, res.ok && data.text
        ? { role: "assistant", content: data.text, ts: Date.now() }
        : { role: "assistant", content: errText(res.status, data.error), ts: Date.now(), error: true }]);
    } catch {
      setChatMessages((prev) => [...prev, { role: "assistant", content: lang === "fr" ? "Échec de l'analyse de la photo." : "Photo analysis failed.", ts: Date.now(), error: true }]);
    } finally {
      setVisionLoading(false);
    }
  };

  const plainText = (text: string) => text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[#*`_]/g, "").trim();

  // Per-message read-aloud (French/English TTS).
  const speakMessage = (text: string) => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(plainText(text));
    u.lang = lang === "fr" ? "fr-FR" : "en-US";
    window.speechSynthesis.speak(u);
  };

  const [copiedAt, setCopiedAt] = useState<number | null>(null);
  const copyMessage = (i: number, text: string) => {
    navigator.clipboard?.writeText(plainText(text)).then(() => {
      setCopiedAt(i);
      setTimeout(() => setCopiedAt((c) => (c === i ? null : c)), 1500);
    }).catch(() => {});
  };

  // Small, safe markdown renderer (React nodes, no HTML injection): paragraphs, bullet and numbered
  // lists, headings, **bold**, *italic*, `code` and links. [Name](provider:ID) becomes a button that
  // opens that provider's profile; only http(s) links are rendered as real links.
  const renderInline = (text: string, key: string): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*\s][^*]*)\*/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let n = 0;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push(text.slice(last, m.index));
      const k = `${key}-${n++}`;
      if (m[1] !== undefined) {
        const target = m[2];
        if (target.startsWith("provider:") && onOpenProvider) {
          const id = target.slice(9);
          out.push(
            <button key={k} type="button" onClick={() => onOpenProvider(id)} className="inline font-semibold text-[#B2482A] underline decoration-[#B2482A]/40 underline-offset-2 hover:decoration-[#B2482A] cursor-pointer">
              {m[1]}
            </button>
          );
        } else if (/^(job|company|pro):[\w-]{1,64}$/.test(target)) {
          // In-app pages the assistant can point to: a job offer, a company page, a professional profile.
          const [kind, id] = target.split(":");
          out.push(<a key={k} href={`/${kind}/${encodeURIComponent(id)}`} className="font-semibold text-[#B2482A] underline decoration-[#B2482A]/40 underline-offset-2 hover:decoration-[#B2482A]">{m[1]}</a>);
        } else if (/^https?:\/\//i.test(target)) {
          out.push(<a key={k} href={target} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 text-amber-900">{m[1]}</a>);
        } else {
          out.push(<strong key={k}>{m[1]}</strong>);
        }
      } else if (m[3] !== undefined) out.push(<strong key={k}>{m[3]}</strong>);
      else if (m[4] !== undefined) out.push(<code key={k} className="px-1 py-0.5 rounded bg-amber-100/70 text-[0.92em]">{m[4]}</code>);
      else if (m[5] !== undefined) out.push(<em key={k}>{m[5]}</em>);
      last = re.lastIndex;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  };

  const renderRich = (text: string): React.ReactNode => {
    const blocks: React.ReactNode[] = [];
    const lines = text.replace(/\r/g, "").split("\n");
    let i = 0;
    let b = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      const bullet = /^\s*[-*•]\s+/;
      const numbered = /^\s*\d+[.)]\s+/;
      if (bullet.test(line) || numbered.test(line)) {
        const ordered = numbered.test(line);
        const items: string[] = [];
        while (i < lines.length && (ordered ? numbered : bullet).test(lines[i])) {
          items.push(lines[i].replace(ordered ? numbered : bullet, ""));
          i++;
        }
        const Tag = ordered ? "ol" : "ul";
        blocks.push(
          <Tag key={b++} className={`${ordered ? "list-decimal" : "list-disc"} pl-5 space-y-1 my-1.5`}>
            {items.map((it, j) => <li key={j}>{renderInline(it, `l${b}-${j}`)}</li>)}
          </Tag>
        );
        continue;
      }
      const heading = /^\s*#{1,4}\s+(.*)$/.exec(line);
      if (heading) {
        blocks.push(<p key={b++} className="font-semibold mt-2 mb-0.5">{renderInline(heading[1], `h${b}`)}</p>);
        i++;
        continue;
      }
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !bullet.test(lines[i]) && !numbered.test(lines[i]) && !/^\s*#{1,4}\s+/.test(lines[i])) {
        para.push(lines[i]);
        i++;
      }
      blocks.push(
        <p key={b++} className="my-1 first:mt-0 last:mb-0">
          {para.map((p, j) => <React.Fragment key={j}>{j > 0 && <br />}{renderInline(p, `p${b}-${j}`)}</React.Fragment>)}
        </p>
      );
    }
    return blocks;
  };

  const configured = aiConfig?.suggestions?.[lang]?.filter(Boolean) || [];
  const quickReplies = configured.length ? configured : lang === "fr"
    ? ["Trouver un plombier", "Prix d'un moto-taxi", "Un bon coiffeur", "Offres d'emploi"]
    : ["Find a plumber", "Moto-taxi price", "A good barber", "Job openings"];

  // Clears the conversation (memory reset) — local transcript + server session.
  const handleChatReset = () => {
    abortRef.current?.abort();
    setChatMessages([]);
    try {
      localStorage.removeItem("ov_chat_history");
    } catch {
      /* ignore */
    }
    if (chatSessionIdRef.current) {
      fetch("/api/chat/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: chatSessionIdRef.current }),
      }).catch(() => {});
    }
  };

  // Is the assistant configured? A cheap status call (it used to send a real "ping" prompt to the
  // model on every visit, spending quota just to find out).
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/status")
      .then((r) => (r.ok ? r.json() : { chat: true }))
      .then((data) => { if (!cancelled) setAiAvailable(data?.chat !== false); })
      .catch(() => { if (!cancelled) setAiAvailable(navigator.onLine !== false); });
    return () => {
      cancelled = true;
    };
  }, []);

  // Speech Recognition & Synthesis States (Phase 8 - Stage B)
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const t = {
    fr: {
      title: "Assistant One Village",
      subtitle: `Trouvez un service, traduisez une demande ou estimez un tarif à ${cityText(lang)}`,
      chatPlaceholder: `Posez-moi une question sur ${cityText(lang)}, les langues locales ou One Village...`,
      translatePlaceholder: "Entrez votre phrase en français ou anglais...",
      polishPlaceholder: "Décrivez votre service brièvement (ex: je lave le manioc, rapide, Mokolo, 3000f)...",
      pricingPlaceholder: "Quel service souhaitez-vous tarifer ? (ex: Moto-taxi, Maçon, Ménage...)",
      translateBtn: "Traduire en langue locale",
      polishBtn: "Rendre professionnel",
      pricingBtn: "Estimer le prix juste",
      applyBtn: "Appliquer la description",
      tabs: {
        chat: "Discuter",
        translate: "Traducteur",
        polish: "Rédacteur Pro",
        pricing: "Prix justes",
      },
      thinking: "L'assistant réfléchit...",
      audioPrompt: "Écouter la prononciation locale (Phonétique)",
      unsupportedAudio: "Audio bientôt disponible pour ce dialecte spécifique !",
      offlinePhrasesTitle: `Phrases courantes de ${cityText(lang)} (Traduction Instantanée)`,
      listening: "Écoute en cours... parlez maintenant",
      voiceUnavailable: "La dictée vocale n'est pas activée sur ce navigateur.",
      speakResponse: "Lire à voix haute",
      stopSpeech: "Arrêter la lecture"
    },
    en: {
      title: "One Village Assistant",
      subtitle: `Find a service, translate a request, or estimate a fair price in ${cityText(lang)}`,
      chatPlaceholder: `Ask me a question about ${cityText(lang)}, local languages or One Village...`,
      translatePlaceholder: "Enter your sentence in English or French...",
      polishPlaceholder: "Describe your service briefly (e.g. I clear fields, fast work, Mokolo, 5000f)...",
      pricingPlaceholder: "What service do you want to price? (e.g. Moto-taxi, Mason, Housework...)",
      translateBtn: "Translate to Local Language",
      polishBtn: "Make Professional",
      pricingBtn: "Estimate Fair Price",
      applyBtn: "Apply Description",
      tabs: {
        chat: "Chat",
        translate: "Translator",
        polish: "Pro Writer",
        pricing: "Fair prices",
      },
      thinking: "The assistant is thinking...",
      audioPrompt: "Listen to local pronunciation (Phonetic)",
      unsupportedAudio: "Audio coming soon for this specific dialect!",
      offlinePhrasesTitle: `Common ${cityText(lang)} Phrases (Instant Match)`,
      listening: "Listening... speak now",
      voiceUnavailable: "Voice recognition is not supported on this browser.",
      speakResponse: "Read response aloud",
      stopSpeech: "Stop reading"
    }
  }[lang];

  // Stage B: Speech to Text (STT) for French/English using Web Speech API
  const handleStartListening = () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert(t.voiceUnavailable);
      return;
    }

    if (isListening) {
      setIsListening(false);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.lang = lang === "fr" ? "fr-FR" : "en-US";
    recognition.interimResults = true; // live partial transcript for a natural, responsive feel
    recognition.maxAlternatives = 3; // request alternatives for better accuracy on accents/dialects

    recognition.onstart = () => {
      setIsListening(true);
    };

    recognition.onresult = (event: any) => {
      // Build final + interim transcript. Finalized segments are appended; the interim segment
      // is shown live so the user sees words appear as they speak.
      let finalText = "";
      let interimText = "";
      for (let i = 0; i < event.results.length; i++) {
        const seg = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += seg + " ";
        else interimText += seg;
      }
      // Preserve any text the user already typed before dictating.
      setInputText((prev) => {
        const base = prev.replace(/\[interim:.*\]$/s, "").trim();
        const composed = (base ? base + " " : "") + finalText.trim() + (interimText ? ` [interim:${interimText.trim()}]` : "");
        return composed;
      });
    };

    recognition.onerror = (err: any) => {
      console.error("Speech recognition error:", err);
      // no-speech / aborted are non-fatal; don't surface an error for them.
      if (err?.error !== "no-speech" && err?.error !== "aborted") {
        // silently reset; the mic button returns to idle
      }
      setIsListening(false);
    };

    recognition.onend = () => {
      // Strip any leftover interim marker so the field is clean after dictation ends.
      setInputText((prev) => prev.replace(/\s*\[interim:.*?\]\s*$/s, "").trim());
      setIsListening(false);
    };

    recognition.start();
  };

  // Stage B: Text to Speech (TTS) using Web Speech Synthesis
  const handleSpeakText = (textToSpeak: string) => {
    if (!window.speechSynthesis) {
      alert("Speech synthesis is not supported on this browser.");
      return;
    }

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }

    const cleanText = textToSpeak.replace(/[#*`_]/g, "").trim();
    const utterance = new SpeechSynthesisUtterance(cleanText);
    
    // Choose appropriate locale voice
    utterance.lang = lang === "fr" ? "fr-FR" : "en-US";
    
    utterance.onend = () => {
      setIsSpeaking(false);
    };
    utterance.onerror = () => {
      setIsSpeaking(false);
    };

    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  const handleAISubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;

    setLoading(true);
    setResponse(null);

    try {
      const res = await fetch("/api/ai-guide", {
        method: "POST",
        headers: await aiHeaders(),
        body: JSON.stringify({
          prompt: inputText,
          task: activeTab,
          targetLang: activeTab === "translate" ? targetLang : undefined,
          lang,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        setResponse(data.text);
      } else {
        setResponse(data.error || "Une erreur est survenue.");
      }
    } catch (err) {
      console.error(err);
      setResponse("Impossible de contacter le guide communautaire. Vérifiez votre connexion.");
    } finally {
      setLoading(false);
    }
  };

  // Simulated phonetic readout for local dialects (Gbaya, Makaa, Fulfulde)
  const playSimulatedAudio = (phraseText: string) => {
    setAudioPlaying(true);
    
    // Let's use synthesized phonetic speaking for the regional translation to give an immersive voice read!
    if (window.speechSynthesis) {
      const speechParts = phraseText.split(":");
      const targetPronunciation = speechParts[speechParts.length - 1].trim();
      const utterance = new SpeechSynthesisUtterance(targetPronunciation);
      utterance.lang = "fr-FR"; // read local dialect with a French-adjacent phonology
      utterance.rate = 0.85; // slower rate for learning
      utterance.onend = () => setAudioPlaying(false);
      utterance.onerror = () => setAudioPlaying(false);
      window.speechSynthesis.speak(utterance);
    } else {
      setTimeout(() => {
        setAudioPlaying(false);
      }, 2000);
    }
  };

  // Stage C: Offline Phrase-matching instant clicks
  const handleSelectPhrase = (phrase: typeof localPhrases[0]) => {
    const selectedDialectValue = phrase[targetLang as "Gbaya" | "Makaa" | "Fulfulde" | "fr" | "en"] || phrase.Gbaya;
    const sourceLabel = lang === "fr" ? phrase.fr : phrase.en;
    
    setResponse(`${sourceLabel} ➔ ${targetLang} : ${selectedDialectValue}`);
  };

  return (
    <div id="ai-guide-widget" className="bg-white/55 border border-[#E8A317]/25 rounded-2xl p-6 shadow-xl overflow-hidden backdrop-blur-md">
      {/* AI availability banner: replaces the old silent failure where users typed, got no
          answer, and were left wondering why. Shown until the probe resolves, then only while
          the service is actually down. The offline phrasebook below still works without it. */}
      {aiAvailable === false && (
        <div className="mb-5 flex items-start gap-3 bg-amber-50 border border-amber-300 text-amber-900 text-sm rounded-xl px-4 py-3">
          <AlertTriangle className="w-5 h-5 mt-0.5 shrink-0 text-amber-600" />
          <div>
            <p className="font-bold">
              {lang === "fr" ? "Service temporairement indisponible" : "Service temporarily unavailable"}
            </p>
            <p className="text-amber-800/80">
              {lang === "fr"
                ? "L'assistant est momentanément hors ligne. Réessayez dans un instant."
                : "The assistant is temporarily offline. Please try again shortly."}
            </p>
          </div>
        </div>
      )}
      {aiAvailable === null && (
        <div className="mb-5 flex items-center gap-2 text-xs text-amber-700/70">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          {lang === "fr" ? "Vérification de la disponibilité..." : "Checking availability..."}
        </div>
      )}
      <div className="flex items-start justify-between gap-4 mb-5">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-full bg-amber-600 overflow-hidden shrink-0 shadow-sm border border-amber-500">
            <img
              src={brandLogo}
              alt="AI Guide Logo"
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
            />
          </div>
          <div>
            <h3 className="font-semibold text-amber-950 flex items-center gap-2">
              {t.title}
              <span className="inline-flex items-center gap-1 text-[10px] bg-amber-200/60 text-amber-900 px-2 py-0.5 rounded-full font-medium">
                <Sparkles className="w-3 h-3 text-amber-700 animate-pulse" />
                AI Guide
              </span>
            </h3>
            <p className="text-xs text-amber-800/80 mt-0.5">{t.subtitle}</p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap bg-amber-100/50 p-1 rounded-xl gap-1 mb-5">
        {(["chat", "translate", "polish", "pricing"] as const).map((tab) => {
          const icons = {
            chat: MessageSquare,
            translate: Languages,
            polish: FileText,
            pricing: Landmark,
          };
          const Icon = icons[tab];
          return (
            <button
              key={tab}
              id={`tab-ai-${tab}`}
              onClick={() => {
                setActiveTab(tab);
                setInputText("");
                setResponse(null);
              }}
              className={`flex-initial sm:flex-1 flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-all duration-150 hover:scale-[1.03] active:scale-[0.97] cursor-pointer ${
                activeTab === tab
                  ? "bg-[#E8A317] text-[#11211A] shadow-sm"
                  : "text-amber-800 hover:bg-amber-200/40"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{t.tabs[tab]}</span>
            </button>
          );
        })}
      </div>

      <div className="space-y-4">
          {/* Stateful chat thread (memory + continuity) — shown only on the Chat tab */}
          {activeTab === "chat" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-amber-950 flex items-center gap-1">
                  <MessageSquare className="w-3.5 h-3.5 text-amber-700" />
                  {lang === "fr" ? "Conversation" : "Conversation"}
                  {chatMessages.length > 0 && (
                    <span className="ml-1 text-[10px] font-medium text-amber-800/60">
                      ({chatMessages.filter((m) => m.role === "user").length})
                    </span>
                  )}
                </span>
                {chatMessages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleChatReset}
                    disabled={chatLoading}
                    className="text-[10px] font-semibold text-amber-700 hover:text-amber-950 disabled:opacity-40 cursor-pointer px-2 py-1 rounded-md hover:bg-amber-100/60 transition-colors"
                  >
                    {lang === "fr" ? "Nouvelle discussion" : "New chat"}
                  </button>
                )}
              </div>

              <div
                ref={chatScrollRef}
                onScroll={onChatScroll}
                aria-live="polite"
                className="h-[min(58vh,520px)] min-h-[300px] overflow-y-auto space-y-3 pr-1 bg-gradient-to-b from-amber-50/40 to-white border border-amber-100 rounded-2xl p-3.5 scrollbar-thin"
              >
                {chatMessages.length === 0 && (
                  <div className="flex flex-col items-center text-center py-10 px-4 gap-3">
                    <div className="w-14 h-14 rounded-full bg-amber-600 overflow-hidden shadow-md border border-amber-500">
                      <img src={brandLogo} alt="Assistant" className="w-full h-full object-cover" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-amber-950">
                        {aiConfig?.name
                          ? (lang === "fr" ? `Bonjour ! Je suis ${aiConfig.name}` : `Hi! I'm ${aiConfig.name}`)
                          : (lang === "fr" ? "Bonjour ! Je suis votre assistant One Village" : "Hi! I'm your One Village assistant")}
                      </p>
                      <p className="text-xs text-amber-800/70 mt-1 max-w-sm whitespace-pre-line">
                        {aiConfig?.welcome?.[lang]?.trim() ? aiConfig.welcome[lang] : lang === "fr"
                          ? `Je connais toute l'application : les prestataires de ${cityText(lang)} et leurs tarifs, les emplois, les annonces, comment devenir prestataire vérifié… Posez votre question, ou envoyez une photo du problème.`
                          : `I know the whole app: providers in ${cityText(lang)} and their rates, jobs, requests, how to become a verified provider… Ask a question, or send a photo of the problem.`}
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-1.5 max-w-sm">
                      {quickReplies.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => sendChat(q)}
                          disabled={aiAvailable === false}
                          className="text-[11px] font-medium bg-white border border-amber-200 text-amber-900 px-3 py-1.5 rounded-full hover:bg-amber-100/60 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {chatMessages.map((m, i) => {
                  const isUser = m.role === "user";
                  const isLast = i === chatMessages.length - 1;
                  const showTyping = !isUser && isLast && m.content === "" && streaming;
                  const canRerun = !isUser && isLast && !chatLoading && !visionLoading;
                  return (
                    <div key={i} className={`flex gap-2 ${isUser ? "justify-end" : "justify-start"} animate-fade-in`}>
                      {!isUser && (
                        <div className="w-7 h-7 rounded-full bg-amber-600 overflow-hidden shrink-0 mt-0.5 border border-amber-500">
                          <img src={brandLogo} alt="" className="w-full h-full object-cover" />
                        </div>
                      )}
                      <div className={`max-w-[85%] sm:max-w-[78%] ${isUser ? "items-end" : "items-start"} flex flex-col`}>
                        {m.image && (
                          <img src={m.image} alt={lang === "fr" ? "Photo envoyée" : "Photo sent"} className="mb-1 w-36 h-36 object-cover rounded-2xl border border-amber-200" />
                        )}
                        <div
                          className={`px-3.5 py-2.5 rounded-2xl text-[13px] leading-relaxed shadow-sm ${
                            isUser
                              ? "bg-[#E8A317] text-[#11211A] rounded-tr-sm"
                              : m.error
                              ? "bg-red-50 text-red-900 border border-red-200 rounded-tl-sm"
                              : "bg-white text-amber-950 border border-amber-100 rounded-tl-sm"
                          }`}
                        >
                          {showTyping ? (
                            <div className="flex items-center gap-1.5 py-1" aria-label={t.thinking}>
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-bounce" style={{ animationDelay: "0ms" }} />
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-bounce" style={{ animationDelay: "120ms" }} />
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-bounce" style={{ animationDelay: "240ms" }} />
                            </div>
                          ) : isUser ? (
                            <span className="whitespace-pre-line">{m.content}</span>
                          ) : m.error ? (
                            <span className="flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{m.content}</span>
                          ) : (
                            <div className="break-words">{renderRich(m.content)}</div>
                          )}
                        </div>
                        {!isUser && !showTyping && m.content && (
                          <div className="flex items-center gap-2.5 mt-1 px-1">
                            {m.error ? (
                              canRerun && (
                                <button type="button" onClick={rerunLast} className="text-[11px] font-semibold text-amber-900 hover:text-amber-950 flex items-center gap-1 cursor-pointer">
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  {lang === "fr" ? "Réessayer" : "Retry"}
                                </button>
                              )
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => speakMessage(m.content)}
                                  className="text-amber-600 hover:text-amber-900 transition-colors cursor-pointer"
                                  title={lang === "fr" ? "Lire à voix haute" : "Read aloud"}
                                  aria-label={lang === "fr" ? "Lire à voix haute" : "Read aloud"}
                                >
                                  <Volume2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => copyMessage(i, m.content)}
                                  className="text-amber-600 hover:text-amber-900 transition-colors cursor-pointer"
                                  title={lang === "fr" ? "Copier" : "Copy"}
                                  aria-label={lang === "fr" ? "Copier" : "Copy"}
                                >
                                  {copiedAt === i ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                                </button>
                                {m.ts && !(isLast && streaming) && (
                                  rated[m.ts] ? (
                                    <span className="text-[10px] text-amber-700/70">{lang === "fr" ? "Merci pour votre avis" : "Thanks for the feedback"}</span>
                                  ) : (
                                    <>
                                      <button type="button" onClick={() => sendFeedback(m.ts!, 1)} className="text-amber-600 hover:text-emerald-700 transition-colors cursor-pointer" title={lang === "fr" ? "Réponse utile" : "Helpful"} aria-label={lang === "fr" ? "Réponse utile" : "Helpful"}>
                                        <ThumbsUp className="w-3.5 h-3.5" />
                                      </button>
                                      <button type="button" onClick={() => setCommentFor(commentFor === m.ts ? null : m.ts!)} className="text-amber-600 hover:text-red-700 transition-colors cursor-pointer" title={lang === "fr" ? "Pas utile" : "Not helpful"} aria-label={lang === "fr" ? "Pas utile" : "Not helpful"} aria-expanded={commentFor === m.ts}>
                                        <ThumbsDown className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )
                                )}
                                {canRerun && (
                                  <button
                                    type="button"
                                    onClick={rerunLast}
                                    className="text-amber-600 hover:text-amber-900 transition-colors cursor-pointer"
                                    title={lang === "fr" ? "Autre réponse" : "Regenerate"}
                                    aria-label={lang === "fr" ? "Autre réponse" : "Regenerate"}
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                            {m.ts && (
                              <span className="text-[9px] text-amber-700/50">
                                {new Date(m.ts).toLocaleTimeString(lang === "fr" ? "fr-FR" : "en-US", { hour: "2-digit", minute: "2-digit" })}
                              </span>
                            )}
                          </div>
                        )}
                        {!isUser && m.ts && commentFor === m.ts && (
                          <form
                            onSubmit={(e) => { e.preventDefault(); sendFeedback(m.ts!, -1, commentText); }}
                            className="mt-1.5 w-full max-w-sm flex flex-col gap-1.5 bg-white border border-amber-200 rounded-xl p-2"
                          >
                            <textarea
                              value={commentText}
                              onChange={(e) => setCommentText(e.target.value)}
                              maxLength={500}
                              rows={2}
                              autoFocus
                              placeholder={lang === "fr" ? "Qu'est-ce qui n'allait pas ? (facultatif — n'écrivez pas d'informations personnelles)" : "What was wrong? (optional — no personal details please)"}
                              className="text-[12px] text-amber-950 bg-amber-50/50 rounded-lg px-2 py-1.5 outline-none focus:ring-2 focus:ring-[#E8A317]/50 resize-none"
                            />
                            <div className="flex justify-end gap-1.5">
                              <button type="button" onClick={() => sendFeedback(m.ts!, -1)} className="text-[11px] font-semibold text-amber-800 px-2 py-1 rounded-md hover:bg-amber-100 cursor-pointer">{lang === "fr" ? "Ignorer" : "Skip"}</button>
                              <button type="submit" className="text-[11px] font-semibold bg-[#11211A] text-white px-2.5 py-1 rounded-md cursor-pointer">{lang === "fr" ? "Envoyer" : "Send"}</button>
                            </div>
                          </form>
                        )}
                      </div>
                      {isUser && (
                        <div className="w-7 h-7 rounded-full bg-amber-200 flex items-center justify-center shrink-0 mt-0.5">
                          <User className="w-4 h-4 text-amber-800" />
                        </div>
                      )}
                    </div>
                  );
                })}

                {visionLoading && (
                  <div className="flex gap-2 justify-start">
                    <div className="w-7 h-7 rounded-full bg-amber-600 overflow-hidden shrink-0 border border-amber-500">
                      <img src={brandLogo} alt="" className="w-full h-full object-cover" />
                    </div>
                    <div className="bg-white border border-amber-100 rounded-2xl rounded-tl-sm px-3.5 py-2.5 flex items-center gap-2 text-xs text-amber-700">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      {lang === "fr" ? "J'examine la photo…" : "Looking at the photo…"}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "translate" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 bg-amber-100/40 p-3 rounded-xl border border-amber-200/30">
                <span className="text-[11px] font-bold text-amber-950 flex items-center gap-1">
                  <Globe className="w-3.5 h-3.5 text-amber-700" />
                  Langue :
                </span>
                <div className="flex flex-wrap gap-1">
                  {["Gbaya", "Makaa", "Fulfulde", "Français", "English"].map((langName) => (
                    <button
                      type="button"
                      key={langName}
                      onClick={() => setTargetLang(langName)}
                      className={`px-2.5 py-0.5 rounded-md text-[10px] font-bold transition-colors ${
                        targetLang === langName
                          ? "bg-amber-700 text-white"
                          : "bg-white text-amber-900 border border-amber-200/80 hover:bg-amber-50"
                      }`}
                    >
                      {langName}
                    </button>
                  ))}
                </div>
              </div>

              {/* Stage C: Offline matching phrase helper box */}
              {["Gbaya", "Makaa", "Fulfulde"].includes(targetLang) && (
                <div className="bg-amber-50/50 border border-amber-200/30 p-3 rounded-xl space-y-2">
                  <p className="text-[10px] font-bold text-amber-950 flex items-center gap-1">
                    <HelpCircle className="w-3 h-3 text-amber-700" />
                    {t.offlinePhrasesTitle}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {localPhrases.map((phrase, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleSelectPhrase(phrase)}
                        className="bg-white border border-amber-200/50 text-[10px] px-2.5 py-1 rounded-lg text-amber-900 hover:bg-amber-100/40 transition-colors font-medium cursor-pointer"
                      >
                        {lang === "fr" ? phrase.fr : phrase.en}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Prompt Entry & STT Micro option */}
          <form
            onSubmit={(e) => {
              if (activeTab === "chat") {
                handleChatSend(e);
              } else {
                handleAISubmit(e);
              }
            }}
            className="space-y-4"
          >
            <div className="relative">
              <textarea
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  // Enter sends on the chat tab (Shift+Enter = newline); other tabs keep default.
                  const coarse = window.matchMedia?.("(pointer: coarse)").matches;
                  if (activeTab === "chat" && e.key === "Enter" && !e.shiftKey && !coarse && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleChatSend(e as any);
                  }
                }}
                placeholder={
                  activeTab === "chat"
                    ? t.chatPlaceholder
                    : activeTab === "translate"
                    ? t.translatePlaceholder
                    : activeTab === "polish"
                    ? t.polishPlaceholder
                    : t.pricingPlaceholder
                }
                className={`w-full ${activeTab === "chat" ? "min-h-[64px]" : "min-h-[90px]"} max-h-[160px] bg-white border border-amber-200 rounded-xl p-3.5 text-sm text-amber-950 placeholder-amber-900/40 focus:outline-none focus:ring-2 focus:ring-amber-600 focus:border-transparent transition-all pr-32`}
              />

              <div className="absolute bottom-3 right-3 flex items-center gap-2">
                {/* Image attach (chat tab only) → Gemini vision */}
                {activeTab === "chat" && (
                  <>
                    <input
                      ref={chatFileRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleImagePick}
                    />
                    <button
                      type="button"
                      onClick={() => chatFileRef.current?.click()}
                      disabled={visionLoading || chatLoading}
                      title={lang === "fr" ? "Joindre une image" : "Attach image"}
                      className="p-2 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 disabled:opacity-40 transition-all cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                    </button>
                  </>
                )}
                {/* Stage B Pulse Microphone Button */}
                <button
                  type="button"
                  onClick={handleStartListening}
                  title={t.listening}
                  className={`p-2 rounded-lg transition-all ${
                    isListening
                      ? "bg-rose-600 text-white animate-pulse"
                      : "bg-amber-100 hover:bg-amber-200 text-amber-900"
                  }`}
                >
                  {isListening ? (
                    <MicOff className="w-4 h-4" />
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </button>

                {activeTab === "chat" && streaming ? (
                <button
                  type="button"
                  onClick={stopChat}
                  title={lang === "fr" ? "Arrêter" : "Stop"}
                  aria-label={lang === "fr" ? "Arrêter la réponse" : "Stop the answer"}
                  className="p-2 bg-amber-950 text-white rounded-lg transition-all active:scale-95 cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                </button>
                ) : (
                <button
                  type="submit"
                  disabled={(activeTab === "chat" ? chatLoading || visionLoading : loading) || !inputText.trim()}
                  id="btn-ai-submit"
                  className="p-2 bg-[#E8A317] hover:bg-[#F2B840] text-[#11211A] rounded-lg disabled:opacity-45 transition-all duration-150 hover:scale-105 active:scale-95 cursor-pointer"
                >
                  {(activeTab === "chat" ? chatLoading : loading) ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </button>
                )}
              </div>
            </div>
          </form>
      </div>

      {/* Response Box (single-shot tools only — the Chat tab renders its own thread) */}
      {(loading || response) && activeTab !== "chat" && (
        <div className="mt-5 bg-white border border-amber-100 rounded-2xl p-4 shadow-inner space-y-3">
          {loading ? (
            <div className="flex items-center gap-2.5 text-xs text-amber-800 py-4">
              <Loader2 className="w-4 h-4 animate-spin text-amber-700" />
              <span>{t.thinking}</span>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="text-sm text-amber-950 leading-relaxed whitespace-pre-line font-serif italic">
                {response}
              </div>

              {/* Action utilities depending on tab */}
              <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-amber-50">
                {/* Dialect Audio phonetic speech */}
                {response && response.includes("➔") && (
                  <button
                    onClick={() => playSimulatedAudio(response)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      audioPlaying
                        ? "bg-emerald-500 text-white"
                        : "bg-amber-100 hover:bg-amber-200/70 text-amber-900"
                    }`}
                  >
                    <Volume2 className={`w-3.5 h-3.5 ${audioPlaying ? "animate-bounce" : ""}`} />
                    {audioPlaying ? "Audio..." : t.audioPrompt}
                  </button>
                )}

                {/* French/English Device Speech Reader (TTS) */}
                {response && !response.includes("➔") && (
                  <button
                    onClick={() => handleSpeakText(response)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      isSpeaking
                        ? "bg-rose-600 text-white"
                        : "bg-amber-100 hover:bg-amber-200/70 text-amber-900"
                    }`}
                  >
                    {isSpeaking ? (
                      <>
                        <VolumeX className="w-3.5 h-3.5" />
                        {t.stopSpeech}
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5" />
                        {t.speakResponse}
                      </>
                    )}
                  </button>
                )}

                {activeTab === "polish" && onApplyPolishedDescription && (
                  <button
                    onClick={() => {
                      if (response) {
                        const cleanText = response.replace(/Titre:.*?\n/i, "").replace(/Description:.*?\n/i, "").trim();
                        onApplyPolishedDescription(cleanText);
                      }
                    }}
                    className="bg-[#E8A317] hover:bg-[#F2B840] text-[#11211A] flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-150 hover:scale-105 active:scale-95 shadow-sm"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {t.applyBtn}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
