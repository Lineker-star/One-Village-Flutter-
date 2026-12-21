// The AI engine: reads the admin's settings and provider keys, then answers with the first key
// that works. Keys are tried by priority; a failing key is put on a short cooldown (longer for a
// rejected key) so the next request goes straight to a healthy one. Keys from the environment
// (GEMINI_API_KEY, COARENA_API_KEY) are used after the database keys, so the assistant keeps
// working before any key has been added in the console.
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret } from "./crypto.ts";
import { callModel, CallInput, ModelTarget, ProviderError, ProviderKind, Turn } from "./providers.ts";

export interface AiSettings {
  enabled: boolean;
  assistantName: string;
  temperature: number;
  maxOutputTokens: number;
  extraInstructions: string;
  knowledgeBase: string;
  welcomeFr: string;
  welcomeEn: string;
  suggestionsFr: string[];
  suggestionsEn: string[];
  includeLiveData: boolean;
  updatedAt: string | null;
}

export const DEFAULT_SETTINGS: AiSettings = {
  enabled: true,
  assistantName: "Assistant One Village",
  temperature: 0.6,
  maxOutputTokens: 1024,
  extraInstructions: "",
  knowledgeBase: "",
  welcomeFr: "",
  welcomeEn: "",
  suggestionsFr: [],
  suggestionsEn: [],
  includeLiveData: true,
  updatedAt: null,
};

export function settingsFromRow(r: any): AiSettings {
  if (!r) return { ...DEFAULT_SETTINGS };
  return {
    enabled: r.enabled !== false,
    assistantName: r.assistant_name || DEFAULT_SETTINGS.assistantName,
    temperature: Number.isFinite(Number(r.temperature)) ? Number(r.temperature) : DEFAULT_SETTINGS.temperature,
    maxOutputTokens: Number(r.max_output_tokens) || DEFAULT_SETTINGS.maxOutputTokens,
    extraInstructions: r.extra_instructions || "",
    knowledgeBase: r.knowledge_base || "",
    welcomeFr: r.welcome_fr || "",
    welcomeEn: r.welcome_en || "",
    suggestionsFr: Array.isArray(r.suggestions_fr) ? r.suggestions_fr : [],
    suggestionsEn: Array.isArray(r.suggestions_en) ? r.suggestions_en : [],
    includeLiveData: r.include_live_data !== false,
    updatedAt: r.updated_at || null,
  };
}

interface KeyRow {
  ref: string;          // ai_provider_keys.id, or "env:gemini" / "env:coarena"
  label: string;
  provider: ProviderKind;
  apiKey: string;
  baseUrl: string | null;
  models: string[];
  visionModels: string[];
  vision: boolean;
  cooldownUntil: number;
}

interface Candidate { key: KeyRow; model: string }

export type Feature = "chat" | "stream" | "vision" | "guide" | "search" | "test";

export interface RunOptions {
  feature: Feature;
  system: string;
  turns: Turn[];
  image?: { mimeType: string; data: string };
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  onDelta?: (text: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Only this key (the console's Test button); no failover, no cooldown. */
  onlyKeyId?: string;
}

export interface RunResult { text: string; keyRef: string; model: string; latencyMs: number }

export class NoAiAvailable extends Error {
  reason: "disabled" | "no_keys" | "all_failed";
  lastError?: ProviderError;
  constructor(reason: NoAiAvailable["reason"], lastError?: ProviderError) {
    super(reason);
    this.reason = reason;
    this.lastError = lastError;
  }
}

const CACHE_MS = 30_000;
const COOLDOWN_S: Partial<Record<ProviderError["kind"], number>> = {
  auth: 3600,
  quota: 120,
  not_found: 600,
  unavailable: 30,
  timeout: 30,
  network: 20,
};

const split = (s: string | null | undefined) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);

export function createAiEngine(getDb: () => SupabaseClient | null) {
  let cache: { at: number; settings: AiSettings; keys: KeyRow[]; undecryptable: number } | null = null;
  // Cooldowns are kept in memory too: the database row is only re-read every CACHE_MS.
  const cooldown = new Map<string, number>();

  function envKeys(): KeyRow[] {
    const out: KeyRow[] = [];
    if (process.env.GEMINI_API_KEY) {
      const models = split(process.env.GEMINI_MODELS || "gemini-2.5-flash,gemini-2.0-flash,gemini-3.5-flash");
      out.push({ ref: "env:gemini", label: "GEMINI_API_KEY (Vercel)", provider: "gemini", apiKey: process.env.GEMINI_API_KEY, baseUrl: null, models, visionModels: models, vision: true, cooldownUntil: 0 });
    }
    if (process.env.COARENA_API_KEY) {
      const model = process.env.COARENA_MODEL || "gpt-6-luna";
      out.push({
        ref: "env:coarena", label: "COARENA_API_KEY (Vercel)", provider: "openai_compatible", apiKey: process.env.COARENA_API_KEY,
        baseUrl: (process.env.COARENA_URL || "https://coarena.ai/api/v1").replace(/\/+$/, ""), models: [model], visionModels: [model], vision: true, cooldownUntil: 0,
      });
    }
    return out;
  }

  async function load(force = false) {
    if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache;
    const db = getDb();
    let settings = { ...DEFAULT_SETTINGS };
    const keys: KeyRow[] = [];
    let undecryptable = 0;
    if (db) {
      try {
        const [s, k] = await Promise.all([
          db.from("ai_settings").select("*").eq("id", 1).maybeSingle(),
          db.from("ai_provider_keys")
            .select("id, provider, label, base_url, model, vision_model, key_ciphertext, supports_vision, cooldown_until")
            .eq("enabled", true)
            .order("priority", { ascending: true })
            .order("created_at", { ascending: true }),
        ]);
        if (!s.error) settings = settingsFromRow(s.data);
        for (const r of (k.error ? [] : k.data) || []) {
          const apiKey = decryptSecret(r.key_ciphertext);
          if (!apiKey) { undecryptable++; continue; }
          const models = split(r.model);
          keys.push({
            ref: r.id, label: r.label, provider: r.provider, apiKey, baseUrl: r.base_url || null, models,
            visionModels: r.vision_model ? split(r.vision_model) : models, vision: !!r.supports_vision,
            cooldownUntil: r.cooldown_until ? Date.parse(r.cooldown_until) : 0,
          });
        }
      } catch (err: any) {
        console.warn("[ai] could not read AI settings/keys:", err?.message || err);
      }
    }
    cache = { at: Date.now(), settings, keys: [...keys, ...envKeys()], undecryptable };
    return cache;
  }

  function record(ref: string, feature: Feature, ok: boolean, latencyMs: number, err?: ProviderError, cooldownS = 0) {
    const db = getDb();
    if (!db) return;
    db.rpc("ai_record_call", {
      p_key_ref: ref, p_feature: feature, p_ok: ok, p_latency_ms: Math.round(latencyMs),
      p_error: err ? `${err.kind}: ${err.message}`.slice(0, 300) : null, p_cooldown_seconds: cooldownS,
    }).then(({ error }) => { if (error) console.warn("[ai] usage not recorded:", error.message); });
  }

  function candidatesFor(keys: KeyRow[], vision: boolean): Candidate[] {
    const out: Candidate[] = [];
    for (const key of keys) {
      if (vision && !key.vision) continue;
      for (const model of vision ? key.visionModels : key.models) out.push({ key, model });
    }
    return out;
  }

  const coolKey = (c: Candidate, kind: ProviderError["kind"]) => (kind === "auth" || kind === "quota" ? c.key.ref : `${c.key.ref}|${c.model}`);
  const cooledUntil = (c: Candidate) => Math.max(c.key.cooldownUntil, cooldown.get(c.key.ref) || 0, cooldown.get(`${c.key.ref}|${c.model}`) || 0);

  async function run(opts: RunOptions): Promise<RunResult> {
    const state = await load();
    const settings = state.settings;
    if (!settings.enabled && !opts.onlyKeyId) throw new NoAiAvailable("disabled");

    let list = candidatesFor(state.keys, !!opts.image);
    if (opts.onlyKeyId) list = candidatesFor(state.keys.filter((k) => k.ref === opts.onlyKeyId), false).slice(0, 1);
    if (!list.length) throw new NoAiAvailable("no_keys");

    // Healthy candidates first (in priority order), then the cooled ones, soonest-available first.
    const now = Date.now();
    const ordered = opts.onlyKeyId ? list : [
      ...list.filter((c) => cooledUntil(c) <= now),
      ...list.filter((c) => cooledUntil(c) > now).sort((a, b) => cooledUntil(a) - cooledUntil(b)),
    ];
    const deadKeys = new Set<string>();
    let lastError: ProviderError | undefined;

    for (const c of ordered) {
      if (deadKeys.has(c.key.ref)) continue;
      if (opts.signal?.aborted) break;
      let emitted = false;
      const started = Date.now();
      const target: ModelTarget = { provider: c.key.provider, apiKey: c.key.apiKey, model: c.model, baseUrl: c.key.baseUrl };
      const input: CallInput = {
        system: opts.system,
        turns: opts.turns,
        image: opts.image,
        json: opts.json,
        temperature: opts.temperature ?? settings.temperature,
        maxTokens: opts.maxTokens ?? settings.maxOutputTokens,
        signal: opts.signal,
        timeoutMs: opts.timeoutMs,
        onDelta: opts.onDelta ? (d) => { emitted = true; opts.onDelta!(d); } : undefined,
      };
      try {
        const text = await callModel(target, input);
        const latencyMs = Date.now() - started;
        cooldown.delete(c.key.ref);
        cooldown.delete(`${c.key.ref}|${c.model}`);
        c.key.cooldownUntil = 0;
        record(c.key.ref, opts.feature, true, latencyMs);
        return { text, keyRef: c.key.ref, model: c.model, latencyMs };
      } catch (err: any) {
        const e = err instanceof ProviderError ? err : new ProviderError(String(err?.message || err), 502, "network");
        lastError = e;
        if (opts.signal?.aborted) break;
        if (emitted) {
          // Part of an answer already reached the user: stop here rather than repeat it from another key.
          record(c.key.ref, opts.feature, true, Date.now() - started);
          return { text: "", keyRef: c.key.ref, model: c.model, latencyMs: Date.now() - started };
        }
        const secs = opts.onlyKeyId ? 0 : COOLDOWN_S[e.kind] || 0;
        if (secs) cooldown.set(coolKey(c, e.kind), Date.now() + secs * 1000);
        if (e.kind === "auth" || e.kind === "quota") deadKeys.add(c.key.ref);
        console.warn(`[ai:${opts.feature}] ${c.key.label} / ${c.model} failed — ${e.kind} ${e.message}`);
        record(c.key.ref, opts.feature, false, Date.now() - started, e, e.kind === "auth" || e.kind === "quota" ? secs : 0);
        if (opts.onlyKeyId) break;
      }
    }
    throw new NoAiAvailable("all_failed", lastError);
  }

  return {
    run,
    load,
    invalidate: () => { cache = null; },
    clearCooldown: (ref: string) => {
      for (const k of [...cooldown.keys()]) if (k === ref || k.startsWith(`${ref}|`)) cooldown.delete(k);
      cache = null;
    },
    async status() {
      const s = await load();
      return {
        enabled: s.settings.enabled,
        chat: s.settings.enabled && s.keys.length > 0,
        vision: s.settings.enabled && s.keys.some((k) => k.vision),
        keys: s.keys.length,
        undecryptable: s.undecryptable,
        env: { gemini: !!process.env.GEMINI_API_KEY, coarena: !!process.env.COARENA_API_KEY },
      };
    },
  };
}

export type AiEngine = ReturnType<typeof createAiEngine>;

/** Pulls the first JSON object out of a model answer (some models wrap it in prose or fences). */
export function parseJsonObject(text: string): any | null {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try { return JSON.parse(t); } catch { /* fall through */ }
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try { return JSON.parse(t.slice(start, end + 1)); } catch { /* no JSON */ }
  }
  return null;
}
