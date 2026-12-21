-- AI assistant managed from the admin console.
--
-- Admins add several AI provider keys (Gemini, OpenAI, Anthropic or any OpenAI-compatible API),
-- order them by priority and turn them on or off. The server tries them in order and moves on to
-- the next key when one fails. Admins also set the assistant's name, welcome text, suggestions,
-- extra instructions and a knowledge base the assistant uses to answer questions.
--
-- Security model:
--   * Keys are stored encrypted (AES-256-GCM) by the server; the database never sees a plain key.
--     Only the last 4 characters are kept in clear (key_hint) so admins can tell keys apart.
--   * Every table here is server-only: RLS forced, no policies, no grants to anon/authenticated.
--     The admin console reaches them through /api/admin/ai/*, which checks the admin session
--     (including 2FA) before using the service role.
--   * The usage RPC is executable by the service role only.

-- 1. Provider keys ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_provider_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('gemini', 'openai', 'anthropic', 'openai_compatible')),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  base_url text CHECK (base_url IS NULL OR (base_url ~ '^https://[^\s]+$' AND char_length(base_url) <= 300)),
  model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 120),
  vision_model text CHECK (vision_model IS NULL OR char_length(vision_model) BETWEEN 1 AND 120),
  key_ciphertext text NOT NULL CHECK (char_length(key_ciphertext) BETWEEN 20 AND 4000),
  key_hint text NOT NULL CHECK (char_length(key_hint) <= 12),
  priority integer NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 10000),
  enabled boolean NOT NULL DEFAULT true,
  supports_vision boolean NOT NULL DEFAULT false,
  success_count bigint NOT NULL DEFAULT 0,
  failure_count bigint NOT NULL DEFAULT 0,
  last_used_at timestamptz,
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 300),
  last_error_at timestamptz,
  cooldown_until timestamptz,
  created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_provider_keys_compatible_needs_url CHECK (provider <> 'openai_compatible' OR base_url IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ai_provider_keys_order_idx ON public.ai_provider_keys (enabled, priority, created_at);

-- 2. Assistant settings (a single row) ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT true,
  assistant_name text NOT NULL DEFAULT 'Assistant One Village' CHECK (char_length(assistant_name) BETWEEN 1 AND 60),
  temperature real NOT NULL DEFAULT 0.6 CHECK (temperature BETWEEN 0 AND 1.5),
  max_output_tokens integer NOT NULL DEFAULT 1024 CHECK (max_output_tokens BETWEEN 128 AND 8192),
  extra_instructions text NOT NULL DEFAULT '' CHECK (char_length(extra_instructions) <= 4000),
  knowledge_base text NOT NULL DEFAULT '' CHECK (char_length(knowledge_base) <= 40000),
  welcome_fr text NOT NULL DEFAULT '' CHECK (char_length(welcome_fr) <= 600),
  welcome_en text NOT NULL DEFAULT '' CHECK (char_length(welcome_en) <= 600),
  suggestions_fr text[] NOT NULL DEFAULT '{}' CHECK (cardinality(suggestions_fr) <= 8),
  suggestions_en text[] NOT NULL DEFAULT '{}' CHECK (cardinality(suggestions_en) <= 8),
  include_live_data boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.ai_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 3. Daily usage counters (no message content) ----------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_usage_daily (
  day date NOT NULL,
  feature text NOT NULL CHECK (char_length(feature) <= 32),
  key_ref text NOT NULL CHECK (char_length(key_ref) <= 64),  -- ai_provider_keys.id, or 'env:gemini' etc.
  requests integer NOT NULL DEFAULT 0,
  failures integer NOT NULL DEFAULT 0,
  total_latency_ms bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, feature, key_ref)
);

-- 4. Answer ratings (thumbs up / down; never the conversation itself) ------------------------------
CREATE TABLE IF NOT EXISTS public.ai_feedback (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  rating smallint NOT NULL CHECK (rating IN (-1, 1)),
  feature text NOT NULL DEFAULT 'chat' CHECK (char_length(feature) <= 32),
  lang text NOT NULL DEFAULT 'fr' CHECK (lang IN ('fr', 'en')),
  comment text CHECK (comment IS NULL OR char_length(comment) <= 500)
);
CREATE INDEX IF NOT EXISTS ai_feedback_created_idx ON public.ai_feedback (created_at DESC);

-- 5. Server-only access ------------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_provider_keys', 'ai_settings', 'ai_usage_daily', 'ai_feedback'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- 6. Recording a model call: key health and daily counters in one round trip -----------------------
CREATE OR REPLACE FUNCTION public.ai_record_call(
  p_key_ref text,
  p_feature text,
  p_ok boolean,
  p_latency_ms integer DEFAULT 0,
  p_error text DEFAULT NULL,
  p_cooldown_seconds integer DEFAULT 0
) RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_key uuid;
BEGIN
  INSERT INTO public.ai_usage_daily AS u (day, feature, key_ref, requests, failures, total_latency_ms)
  VALUES ((now() AT TIME ZONE 'Africa/Douala')::date, left(coalesce(p_feature, 'chat'), 32), left(p_key_ref, 64),
          1, CASE WHEN p_ok THEN 0 ELSE 1 END, greatest(coalesce(p_latency_ms, 0), 0))
  ON CONFLICT (day, feature, key_ref) DO UPDATE
    SET requests = u.requests + 1,
        failures = u.failures + CASE WHEN p_ok THEN 0 ELSE 1 END,
        total_latency_ms = u.total_latency_ms + greatest(coalesce(p_latency_ms, 0), 0);

  -- Only database keys have a health row; env keys are counted above and nothing more.
  IF p_key_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_key := p_key_ref::uuid;
    IF p_ok THEN
      UPDATE public.ai_provider_keys
         SET success_count = success_count + 1, last_used_at = now(), cooldown_until = NULL
       WHERE id = v_key;
    ELSE
      UPDATE public.ai_provider_keys
         SET failure_count = failure_count + 1,
             last_used_at = now(),
             last_error = left(p_error, 300),
             last_error_at = now(),
             cooldown_until = CASE WHEN coalesce(p_cooldown_seconds, 0) > 0
                                   THEN now() + make_interval(secs => least(p_cooldown_seconds, 86400))
                                   ELSE cooldown_until END
       WHERE id = v_key;
    END IF;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.ai_record_call(text, text, boolean, integer, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_record_call(text, text, boolean, integer, text, integer) TO service_role;

COMMENT ON TABLE public.ai_provider_keys IS 'AI provider keys, encrypted by the server (AES-256-GCM). Server-only.';
COMMENT ON TABLE public.ai_settings IS 'AI assistant settings edited from the admin console. Server-only.';
COMMENT ON TABLE public.ai_usage_daily IS 'Daily AI call counters per feature and key; no message content. Server-only.';
COMMENT ON TABLE public.ai_feedback IS 'Thumbs up/down on assistant answers; no transcript. Server-only.';
