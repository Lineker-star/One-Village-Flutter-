-- Provider work photos ("Mes réalisations"): each provider uploads photos of their own work, shown
-- on their public profile. Replaces the stock photos that were removed in PR #29.
--
--   * Files live in a dedicated public bucket, provider-portfolio, under <provider id>/<uuid>.<ext>:
--     JPEG, PNG or WebP only, 5 MB at most. Public like the provider's banner, because the profile
--     page itself is public; paths are random, so photos of pending providers cannot be guessed.
--   * Rows in public.provider_portfolio_items say which photos are shown. Everyone sees the photos
--     of approved providers; a provider sees and manages their own; at most 12 per provider.
--   * A provider writes only into their own folder, and only once they have a provider listing.
--     Admins remove photos through the server (service role) from the console.

-- Bucket ------------------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('provider-portfolio', 'provider-portfolio', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Upload into your own folder, only with a provider listing. No overwrite (no UPDATE policy).
CREATE POLICY portfolio_objects_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'provider-portfolio'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND EXISTS (SELECT 1 FROM public.service_providers sp WHERE sp.user_id = (SELECT auth.uid()))
  );
-- Storage needs SELECT as well as DELETE to remove a file: both limited to your own folder.
CREATE POLICY portfolio_objects_select_own ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'provider-portfolio' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
CREATE POLICY portfolio_objects_delete_own ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'provider-portfolio' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

-- Table -------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.provider_portfolio_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES public.service_providers (user_id) ON DELETE CASCADE,
  storage_path text NOT NULL UNIQUE
    CHECK (storage_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'),
  caption text CHECK (caption IS NULL OR char_length(caption) <= 140),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- The file must sit in the provider's own folder.
  CONSTRAINT provider_portfolio_items_own_folder CHECK (split_part(storage_path, '/', 1) = provider_id::text)
);
CREATE INDEX IF NOT EXISTS provider_portfolio_items_provider_idx
  ON public.provider_portfolio_items (provider_id, created_at DESC);

ALTER TABLE public.provider_portfolio_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_portfolio_items FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_portfolio_items FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.provider_portfolio_items TO anon, authenticated;
GRANT INSERT (provider_id, storage_path, caption) ON public.provider_portfolio_items TO authenticated;
GRANT UPDATE (caption) ON public.provider_portfolio_items TO authenticated;
GRANT DELETE ON public.provider_portfolio_items TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.provider_portfolio_items TO service_role;

CREATE POLICY portfolio_select ON public.provider_portfolio_items
  FOR SELECT TO anon, authenticated
  USING (
    provider_id = (SELECT auth.uid())
    OR EXISTS (SELECT 1 FROM public.service_providers sp
               WHERE sp.user_id = provider_portfolio_items.provider_id AND sp.verification_status = 'approved')
  );
CREATE POLICY portfolio_insert_own ON public.provider_portfolio_items
  FOR INSERT TO authenticated
  WITH CHECK (provider_id = (SELECT auth.uid()));
CREATE POLICY portfolio_update_own ON public.provider_portfolio_items
  FOR UPDATE TO authenticated
  USING (provider_id = (SELECT auth.uid())) WITH CHECK (provider_id = (SELECT auth.uid()));
CREATE POLICY portfolio_delete_own ON public.provider_portfolio_items
  FOR DELETE TO authenticated
  USING (provider_id = (SELECT auth.uid()));

-- At most 12 photos per provider (checked under a per-provider lock so two uploads can't race).
CREATE OR REPLACE FUNCTION private.limit_portfolio_items()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('portfolio:' || NEW.provider_id::text, 0));
  IF (SELECT count(*) FROM public.provider_portfolio_items WHERE provider_id = NEW.provider_id) >= 12 THEN
    RAISE EXCEPTION 'Vous avez atteint la limite de 12 photos. Supprimez-en une pour en ajouter une autre.'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.limit_portfolio_items() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_limit_portfolio_items ON public.provider_portfolio_items;
CREATE TRIGGER trg_limit_portfolio_items
  BEFORE INSERT ON public.provider_portfolio_items
  FOR EACH ROW EXECUTE FUNCTION private.limit_portfolio_items();

COMMENT ON TABLE public.provider_portfolio_items IS
  'Photos of a provider''s own work (bucket provider-portfolio). Public for approved providers; at most 12 each.';
