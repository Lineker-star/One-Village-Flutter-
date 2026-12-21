// Admin console API for the AI assistant, mounted at /api/admin/ai behind requireAdmin (admin role
// + 2FA). Kept apart from the general admin router on purpose: that router logs request bodies to
// the audit log, and an API key must never be written anywhere in clear. Here each change is
// logged by hand with the key left out.
import express from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { decryptSecret, encryptionAvailable, encryptionSource, encryptSecret, keyHint } from "./crypto.ts";
import { callModel, ProviderError, safeBaseUrl } from "./providers.ts";
import { AiEngine, settingsFromRow } from "./engine.ts";
import type { Knowledge } from "./knowledge.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const provider = z.enum(["gemini", "openai", "anthropic", "openai_compatible"]);
const modelList = z.string().trim().min(1).max(120).regex(/^[\w.:/@-]+(\s*,\s*[\w.:/@-]+)*$/, "Nom de modèle invalide.");

const keyCreate = z.object({
  provider,
  label: z.string().trim().min(1).max(80),
  baseUrl: z.string().trim().max(300).optional().nullable(),
  model: modelList,
  visionModel: modelList.optional().nullable().or(z.literal("")),
  apiKey: z.string().trim().min(8).max(500),
  priority: z.number().int().min(0).max(10000).optional(),
  enabled: z.boolean().optional(),
  supportsVision: z.boolean().optional(),
});
const keyPatch = keyCreate.partial().extend({ resetCooldown: z.boolean().optional() });

const settingsBody = z.object({
  enabled: z.boolean(),
  assistantName: z.string().trim().min(1).max(60),
  temperature: z.number().min(0).max(1.5),
  maxOutputTokens: z.number().int().min(128).max(8192),
  extraInstructions: z.string().max(4000),
  knowledgeBase: z.string().max(40000),
  welcomeFr: z.string().max(600),
  welcomeEn: z.string().max(600),
  suggestionsFr: z.array(z.string().trim().min(1).max(120)).max(8),
  suggestionsEn: z.array(z.string().trim().min(1).max(120)).max(8),
  includeLiveData: z.boolean(),
});

function publicKey(r: any) {
  return {
    id: r.id,
    provider: r.provider,
    label: r.label,
    baseUrl: r.base_url,
    model: r.model,
    visionModel: r.vision_model,
    keyHint: r.key_hint,
    priority: r.priority,
    enabled: r.enabled,
    supportsVision: r.supports_vision,
    successCount: Number(r.success_count) || 0,
    failureCount: Number(r.failure_count) || 0,
    lastUsedAt: r.last_used_at,
    lastError: r.last_error,
    lastErrorAt: r.last_error_at,
    cooldownUntil: r.cooldown_until,
    readable: !!decryptSecret(r.key_ciphertext),
    createdAt: r.created_at,
  };
}

const KEY_COLUMNS = "id, provider, label, base_url, model, vision_model, key_ciphertext, key_hint, priority, enabled, supports_vision, success_count, failure_count, last_used_at, last_error, last_error_at, cooldown_until, created_at";

export function createAiAdminRouter(getDb: () => SupabaseClient | null, engine: AiEngine, knowledge: Knowledge) {
  const r = express.Router();

  const db = (res: express.Response): SupabaseClient | null => {
    const c = getDb();
    if (!c) res.status(503).json({ error: "Base de données non configurée." });
    return c;
  };
  const audit = (res: express.Response, action: string, target: string | null, details: Record<string, unknown>) => {
    getDb()?.from("admin_audit_log").insert({ admin_id: res.locals.adminId, action, target, details })
      .then(({ error }) => { if (error) console.warn("[ai-admin] audit insert failed:", error.message); });
  };
  const bad = (res: express.Response, err: z.ZodError) =>
    res.status(400).json({ error: err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
  const fail = (res: express.Response, err: any) => {
    console.error("[ai-admin]", err?.message || err);
    res.status(500).json({ error: "Erreur de base de données." });
  };
  const changed = () => { engine.invalidate(); knowledge.clear(); };

  // Overview: engine status, where the encryption key comes from, env fallbacks.
  r.get("/status", async (_req, res) => {
    const s = await engine.status();
    res.json({ ...s, encryption: encryptionSource(), encryptionAvailable: encryptionAvailable() });
  });

  r.get("/keys", async (_req, res) => {
    const c = db(res); if (!c) return;
    const { data, error } = await c.from("ai_provider_keys").select(KEY_COLUMNS).order("priority").order("created_at");
    if (error) return fail(res, error);
    res.json((data || []).map(publicKey));
  });

  r.post("/keys", async (req, res) => {
    const c = db(res); if (!c) return;
    const p = keyCreate.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    if (!encryptionAvailable()) return res.status(503).json({ error: "Aucune clé de chiffrement sur le serveur (AI_KEYS_SECRET)." });
    const b = p.data;
    const baseUrl = b.baseUrl ? safeBaseUrl(b.baseUrl) : null;
    if (b.baseUrl && !baseUrl) return res.status(400).json({ error: "L'URL doit être en https et publique." });
    if (b.provider === "openai_compatible" && !baseUrl) return res.status(400).json({ error: "Indiquez l'URL de l'API compatible OpenAI." });
    const { data, error } = await c.from("ai_provider_keys").insert({
      provider: b.provider,
      label: b.label,
      base_url: baseUrl,
      model: b.model,
      vision_model: b.visionModel || null,
      key_ciphertext: encryptSecret(b.apiKey),
      key_hint: keyHint(b.apiKey),
      priority: b.priority ?? 100,
      enabled: b.enabled ?? true,
      supports_vision: b.supportsVision ?? b.provider !== "openai_compatible",
      created_by: res.locals.adminId,
    }).select(KEY_COLUMNS).single();
    if (error) return fail(res, error);
    audit(res, "AI key added", data.id, { label: b.label, provider: b.provider, model: b.model });
    changed();
    res.status(201).json(publicKey(data));
  });

  r.patch("/keys/:id", async (req, res) => {
    const c = db(res); if (!c) return;
    if (!UUID_RE.test(req.params.id)) return res.status(400).json({ error: "Identifiant invalide." });
    const p = keyPatch.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const b = p.data;
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (b.label !== undefined) patch.label = b.label;
    if (b.provider !== undefined) patch.provider = b.provider;
    if (b.model !== undefined) patch.model = b.model;
    if (b.visionModel !== undefined) patch.vision_model = b.visionModel || null;
    if (b.priority !== undefined) patch.priority = b.priority;
    if (b.enabled !== undefined) patch.enabled = b.enabled;
    if (b.supportsVision !== undefined) patch.supports_vision = b.supportsVision;
    if (b.baseUrl !== undefined) {
      const u = b.baseUrl ? safeBaseUrl(b.baseUrl) : null;
      if (b.baseUrl && !u) return res.status(400).json({ error: "L'URL doit être en https et publique." });
      patch.base_url = u;
    }
    if (b.apiKey) {
      if (!encryptionAvailable()) return res.status(503).json({ error: "Aucune clé de chiffrement sur le serveur." });
      patch.key_ciphertext = encryptSecret(b.apiKey);
      patch.key_hint = keyHint(b.apiKey);
      patch.cooldown_until = null;
      patch.last_error = null;
    }
    if (b.resetCooldown) { patch.cooldown_until = null; }
    const { data, error } = await c.from("ai_provider_keys").update(patch).eq("id", req.params.id).select(KEY_COLUMNS).maybeSingle();
    if (error) return fail(res, error);
    if (!data) return res.status(404).json({ error: "Clé introuvable." });
    const { apiKey: _omit, ...logged } = b;
    audit(res, "AI key updated", data.id, { ...logged, keyReplaced: !!b.apiKey });
    engine.clearCooldown(data.id);
    changed();
    res.json(publicKey(data));
  });

  r.delete("/keys/:id", async (req, res) => {
    const c = db(res); if (!c) return;
    if (!UUID_RE.test(req.params.id)) return res.status(400).json({ error: "Identifiant invalide." });
    const { data, error } = await c.from("ai_provider_keys").delete().eq("id", req.params.id).select("id, label, provider").maybeSingle();
    if (error) return fail(res, error);
    if (!data) return res.status(404).json({ error: "Clé introuvable." });
    audit(res, "AI key deleted", data.id, { label: data.label, provider: data.provider });
    changed();
    res.json({ ok: true });
  });

  // Sends a tiny prompt through one key (even a disabled one) and reports the outcome.
  r.post("/keys/:id/test", async (req, res) => {
    const c = db(res); if (!c) return;
    if (!UUID_RE.test(req.params.id)) return res.status(400).json({ error: "Identifiant invalide." });
    const { data, error } = await c.from("ai_provider_keys").select("id, provider, base_url, model, key_ciphertext").eq("id", req.params.id).maybeSingle();
    if (error) return fail(res, error);
    if (!data) return res.status(404).json({ error: "Clé introuvable." });
    const apiKey = decryptSecret(data.key_ciphertext);
    if (!apiKey) return res.json({ ok: false, error: "Clé illisible : le secret de chiffrement du serveur a changé. Saisissez la clé à nouveau." });
    const model = String(data.model).split(",")[0].trim();
    const started = Date.now();
    try {
      const text = await callModel(
        { provider: data.provider, apiKey, model, baseUrl: data.base_url },
        { system: "You are a connectivity test.", turns: [{ role: "user", content: "Reply with exactly: OK" }], temperature: 0, maxTokens: 64, timeoutMs: 20_000 },
      );
      const ms = Date.now() - started;
      await c.rpc("ai_record_call", { p_key_ref: data.id, p_feature: "test", p_ok: true, p_latency_ms: ms });
      engine.clearCooldown(data.id);
      res.json({ ok: true, model, latencyMs: ms, sample: text.slice(0, 80) });
    } catch (err: any) {
      const e = err instanceof ProviderError ? err : new ProviderError(String(err?.message || err), 502, "network");
      await c.rpc("ai_record_call", { p_key_ref: data.id, p_feature: "test", p_ok: false, p_latency_ms: Date.now() - started, p_error: `${e.kind}: ${e.message}` });
      const hint = e.kind === "auth" ? "Clé refusée par le fournisseur (invalide, révoquée ou sans accès à ce modèle)."
        : e.kind === "quota" ? "Quota ou limite de débit atteint chez le fournisseur."
        : e.kind === "not_found" ? "Modèle introuvable : vérifiez son nom exact."
        : e.kind === "timeout" ? "Le fournisseur n'a pas répondu à temps."
        : "Le fournisseur a renvoyé une erreur.";
      res.json({ ok: false, model, kind: e.kind, error: `${hint} (${e.message})` });
    }
  });

  r.get("/settings", async (_req, res) => {
    const c = db(res); if (!c) return;
    const { data, error } = await c.from("ai_settings").select("*").eq("id", 1).maybeSingle();
    if (error) return fail(res, error);
    res.json(settingsFromRow(data));
  });

  r.put("/settings", async (req, res) => {
    const c = db(res); if (!c) return;
    const p = settingsBody.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const s = p.data;
    const { data, error } = await c.from("ai_settings").upsert({
      id: 1,
      enabled: s.enabled,
      assistant_name: s.assistantName,
      temperature: s.temperature,
      max_output_tokens: s.maxOutputTokens,
      extra_instructions: s.extraInstructions,
      knowledge_base: s.knowledgeBase,
      welcome_fr: s.welcomeFr,
      welcome_en: s.welcomeEn,
      suggestions_fr: s.suggestionsFr,
      suggestions_en: s.suggestionsEn,
      include_live_data: s.includeLiveData,
      updated_by: res.locals.adminId,
      updated_at: new Date().toISOString(),
    }).select("*").single();
    if (error) return fail(res, error);
    audit(res, "AI settings updated", null, {
      enabled: s.enabled, assistantName: s.assistantName, temperature: s.temperature, maxOutputTokens: s.maxOutputTokens,
      includeLiveData: s.includeLiveData, knowledgeBaseChars: s.knowledgeBase.length, extraInstructionsChars: s.extraInstructions.length,
    });
    changed();
    res.json(settingsFromRow(data));
  });

  r.get("/usage", async (req, res) => {
    const c = db(res); if (!c) return;
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 14));
    const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
    const { data, error } = await c.from("ai_usage_daily").select("*").gte("day", since).order("day", { ascending: false });
    if (error) return fail(res, error);
    res.json(data || []);
  });

  r.get("/feedback", async (_req, res) => {
    const c = db(res); if (!c) return;
    const since = new Date(Date.now() - 30 * 86400_000).toISOString();
    const [recent, up, down] = await Promise.all([
      c.from("ai_feedback").select("id, created_at, rating, feature, lang, comment").order("created_at", { ascending: false }).limit(60),
      c.from("ai_feedback").select("id", { count: "exact", head: true }).eq("rating", 1).gte("created_at", since),
      c.from("ai_feedback").select("id", { count: "exact", head: true }).eq("rating", -1).gte("created_at", since),
    ]);
    if (recent.error) return fail(res, recent.error);
    res.json({ recent: recent.data || [], up30: up.count || 0, down30: down.count || 0 });
  });

  // Unknown paths stop here: they must not fall through to the general admin router, which logs
  // request bodies.
  r.use((_req, res) => { res.status(404).json({ error: "Not found." }); });

  return r;
}
