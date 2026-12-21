-- Phase 5 (2026-12-21): least privilege for the API roles, one policy per operation, helpers out of
-- the exposed schema.
--
-- 1. private schema: RLS helper and trigger functions move out of `public`, so PostgREST no longer
--    serves them as /rpc endpoints. Policies and triggers reference functions by OID and keep
--    working; function bodies that call a moved helper by name are rewritten to private.*.
--    NOTE for later migrations: call private.is_admin(), private.is_regular_member(), ... now.
-- 2. Every function pins search_path = '' (PostGIS calls are schema-qualified).
-- 3. Grants: anon is read-only, and only on public listing data; nobody but the owner gets
--    TRUNCATE / TRIGGER / REFERENCES / MAINTAIN; server-only tables are closed to the API roles;
--    default privileges keep it that way for new objects.
-- 4. FORCE ROW LEVEL SECURITY on every table. The owner (postgres) has BYPASSRLS on Supabase, so
--    this changes nothing for the SECURITY DEFINER triggers; it is defence in depth.
-- 5. Policies rebuilt: one permissive policy per table, operation and role set, auth.uid() and the
--    admin check evaluated once per statement ((SELECT ...)), explicit WITH CHECK on every UPDATE.
--    The restrictive "Admins need 2FA" / "Messages are sent as yourself" / chat-images policies stay.
-- 6. public_provider_cards becomes a security_invoker view (RLS of the caller applies).
-- 7. spatial_ref_sys (PostGIS, owned by supabase_admin) cannot get RLS from here: a statement
--    trigger refuses writes from the API roles instead.
-- 8. Bucket MIME allow-lists narrowed; covering indexes for foreign keys; no self-rating.

-- 1. private schema ------------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO anon, authenticated, service_role;

DO $$
DECLARE
  fname text;
  sig regprocedure;
BEGIN
  FOREACH fname IN ARRAY ARRAY[
    -- RLS helpers (called from policies)
    'is_admin', 'admin_mfa_satisfied', 'is_chat_participant', 'is_regular_member',
    'has_applied_to_job', 'is_poster_of_job',
    -- trigger functions
    'enforce_insert_rate_limit', 'audit_admin_change', 'guard_job_application_update',
    'guard_new_booking', 'guard_profile_update', 'guard_service_provider_row', 'handle_new_user',
    'protect_service_provider_verification_columns', 'recompute_provider_rating_stats',
    'enforce_booking_update_rules', 'enforce_rating_response_rules', 'check_rating_comment_profanity',
    'set_updated_at', 'sync_service_provider_location', 'refresh_service_popularity',
    'touch_push_subscription_updated_at'
  ] LOOP
    FOR sig IN SELECT p.oid::regprocedure FROM pg_proc p
               WHERE p.pronamespace = 'public'::regnamespace AND p.proname = fname LOOP
      EXECUTE format('ALTER FUNCTION %s SET SCHEMA private', sig);
    END LOOP;
  END LOOP;
END $$;

-- Bodies are resolved by name at run time: point the calls at the new schema.
DO $$
DECLARE
  r record;
  pat constant text := 'public\.(is_admin|admin_mfa_satisfied|is_chat_participant|is_regular_member|has_applied_to_job|is_poster_of_job|enforce_insert_rate_limit|audit_admin_change)\(';
BEGIN
  FOR r IN SELECT p.oid FROM pg_proc p
           WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)
             AND p.prokind = 'f' AND p.prosrc ~ pat LOOP
    EXECUTE regexp_replace(pg_get_functiondef(r.oid), pat, 'private.\1(', 'g');
  END LOOP;
END $$;

-- 2. search_path ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.sync_service_provider_location()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.latitude IS NOT NULL AND NEW.longitude IS NOT NULL THEN
    NEW.location := public.st_setsrid(public.st_makepoint(NEW.longitude, NEW.latitude), 4326);
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE sig regprocedure;
BEGIN
  FOR sig IN
    SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)
      AND p.prokind = 'f'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
      AND p.proname NOT LIKE 'st\_%'  -- local PostGIS stand-ins (test harness only)
      AND (p.proconfig IS NULL
           OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%')
           OR 'search_path=public' = ANY (p.proconfig))
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = %L', sig, '');
  END LOOP;
END $$;

-- Statement trigger on bookings that refreshes the (owner-only) materialized view: it runs as the
-- owner, so members need no privilege on the view (they used to rely on MAINTAIN, revoked below).
DO $$
BEGIN
  IF to_regprocedure('private.refresh_service_popularity()') IS NOT NULL THEN
    ALTER FUNCTION private.refresh_service_popularity() SECURITY DEFINER;
  END IF;
END $$;

-- 3. Grants --------------------------------------------------------------------------------------
-- Functions: private ones are not callable over the API; policies need the RLS helpers.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA private TO service_role;
GRANT EXECUTE ON FUNCTION
  private.is_admin(), private.admin_mfa_satisfied(), private.is_chat_participant(text),
  private.is_regular_member(), private.has_applied_to_job(uuid, uuid), private.is_poster_of_job(uuid, uuid)
TO anon, authenticated;

-- RPCs the app calls: members only (each checks auth.uid() itself).
REVOKE EXECUTE ON FUNCTION public.get_my_profile(), public.get_provider_id_documents(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_profile(), public.get_provider_id_documents(uuid[]) TO authenticated, service_role;
-- Referral codes are resolved by the server (/api/referrals) only.
REVOKE EXECUTE ON FUNCTION public.resolve_referral_code(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_referral_code(text) TO service_role;
DO $$
BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN  -- Supabase's RLS event trigger
    REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- Tables: no API role ever needs these.
REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
-- anon only reads.
REVOKE INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
-- ... and only public listing data.
REVOKE SELECT ON public.admin_audit_log, public.ads, public.bookings, public.category_suggestions,
  public.chat_messages, public.chats, public.job_applications, public.promoted_ads,
  public.push_subscribers, public.push_subscriptions, public.referrals, public.transactions
FROM anon;
REVOKE SELECT (rejection_reason, cv_url) ON public.service_providers FROM anon;
-- Server-only (service role): the audit trail, Web Push endpoints/keys, paid promotions.
REVOKE ALL ON public.admin_audit_log, public.push_subscriptions, public.promoted_ads FROM anon, authenticated;
-- Unused by the app and exposes booking revenue per category.
REVOKE ALL ON public.service_popularity FROM anon, authenticated;
-- Read-only for members: written by the server or by triggers.
REVOKE INSERT, UPDATE, DELETE ON public.ads, public.transactions, public.referrals, public.public_provider_cards
FROM authenticated;

-- New objects: the same defaults.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE INSERT, UPDATE, DELETE ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- 4. FORCE RLS -----------------------------------------------------------------------------------
DO $$
DECLARE t regclass;
BEGIN
  FOR t IN SELECT c.oid::regclass FROM pg_class c
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
             AND pg_has_role(c.relowner, 'MEMBER') LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- 5. Policies ------------------------------------------------------------------------------------
-- Drop every permissive policy on these tables (restrictive ones are kept), then recreate.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT schemaname, tablename, policyname FROM pg_policies
           WHERE permissive = 'PERMISSIVE'
             AND ((schemaname = 'public' AND tablename IN (
                    'ads', 'bookings', 'category_suggestions', 'chat_messages', 'chats', 'community_ads',
                    'companies', 'job_applications', 'job_postings', 'professional_profiles', 'profiles',
                    'promoted_ads', 'provider_services', 'push_subscribers', 'push_subscriptions', 'ratings',
                    'referrals', 'service_categories', 'service_providers', 'transactions', 'admin_audit_log'))
                  OR (schemaname = 'storage' AND tablename = 'objects'
                      AND coalesce(qual, '') || coalesce(with_check, '') ~
                          '(provider-media|id-verification|provider-documents|chat-images)'))
  LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I', r.policyname, r.schemaname, r.tablename);
  END LOOP;
END $$;

-- profiles: anyone sees non-admin members (columns are limited by grants); owners edit their row.
CREATE POLICY profiles_select ON public.profiles FOR SELECT TO anon, authenticated
  USING (role <> 'admin' OR id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY profiles_update ON public.profiles FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()) AND role IN ('client', 'provider'));

-- service_providers: approved listings are public; owners manage theirs (verification fields are
-- guarded by triggers); admins moderate.
CREATE POLICY service_providers_select ON public.service_providers FOR SELECT TO anon, authenticated
  USING (verification_status = 'approved' OR user_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY service_providers_insert ON public.service_providers FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY service_providers_update ON public.service_providers FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT private.is_admin()))
  WITH CHECK (user_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- provider_services: categories of approved providers are public.
CREATE POLICY provider_services_select ON public.provider_services FOR SELECT TO anon, authenticated
  USING (
    provider_id = (SELECT auth.uid()) OR (SELECT private.is_admin())
    OR EXISTS (SELECT 1 FROM public.service_providers sp
               WHERE sp.user_id = provider_services.provider_id AND sp.verification_status = 'approved'));
CREATE POLICY provider_services_insert ON public.provider_services FOR INSERT TO authenticated
  WITH CHECK (provider_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY provider_services_update ON public.provider_services FOR UPDATE TO authenticated
  USING (provider_id = (SELECT auth.uid()) OR (SELECT private.is_admin()))
  WITH CHECK (provider_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY provider_services_delete ON public.provider_services FOR DELETE TO authenticated
  USING (provider_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- professional_profiles: a member publishes one on purpose, so it is public; owners manage it.
CREATE POLICY professional_profiles_select ON public.professional_profiles FOR SELECT TO anon, authenticated
  USING (true);
CREATE POLICY professional_profiles_insert ON public.professional_profiles FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY professional_profiles_update ON public.professional_profiles FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT private.is_admin()))
  WITH CHECK (user_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY professional_profiles_delete ON public.professional_profiles FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- companies: a public business directory; owners manage theirs.
CREATE POLICY companies_select ON public.companies FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY companies_insert ON public.companies FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()));
CREATE POLICY companies_update ON public.companies FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()) OR (SELECT private.is_admin()))
  WITH CHECK (owner_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY companies_delete ON public.companies FOR DELETE TO authenticated
  USING (owner_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- job_postings: open postings are public; a posting can only name a company its poster owns.
CREATE POLICY job_postings_select ON public.job_postings FOR SELECT TO anon, authenticated
  USING (status = 'open' OR posted_by = (SELECT auth.uid())
         OR private.has_applied_to_job(id, (SELECT auth.uid())) OR (SELECT private.is_admin()));
CREATE POLICY job_postings_insert ON public.job_postings FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_admin()) OR (
    posted_by = (SELECT auth.uid())
    AND (company_id IS NULL OR EXISTS (SELECT 1 FROM public.companies c
                                       WHERE c.id = job_postings.company_id AND c.owner_id = (SELECT auth.uid())))));
CREATE POLICY job_postings_update ON public.job_postings FOR UPDATE TO authenticated
  USING (posted_by = (SELECT auth.uid()) OR (SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()) OR (
    posted_by = (SELECT auth.uid())
    AND (company_id IS NULL OR EXISTS (SELECT 1 FROM public.companies c
                                       WHERE c.id = job_postings.company_id AND c.owner_id = (SELECT auth.uid())))));
CREATE POLICY job_postings_delete ON public.job_postings FOR DELETE TO authenticated
  USING (posted_by = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- job_applications: the applicant and the posting's author only.
CREATE POLICY job_applications_select ON public.job_applications FOR SELECT TO authenticated
  USING (applicant_id = (SELECT auth.uid()) OR private.is_poster_of_job(job_id, (SELECT auth.uid()))
         OR (SELECT private.is_admin()));
CREATE POLICY job_applications_insert ON public.job_applications FOR INSERT TO authenticated
  WITH CHECK (applicant_id = (SELECT auth.uid()));
CREATE POLICY job_applications_update ON public.job_applications FOR UPDATE TO authenticated
  USING (private.is_poster_of_job(job_id, (SELECT auth.uid())) OR (SELECT private.is_admin()))
  WITH CHECK (private.is_poster_of_job(job_id, (SELECT auth.uid())) OR (SELECT private.is_admin()));
CREATE POLICY job_applications_delete ON public.job_applications FOR DELETE TO authenticated
  USING ((SELECT private.is_admin()));

-- community_ads: open ads are public; posters manage theirs.
CREATE POLICY community_ads_select ON public.community_ads FOR SELECT TO anon, authenticated
  USING (status = 'open' OR poster_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY community_ads_insert ON public.community_ads FOR INSERT TO authenticated
  WITH CHECK (poster_id = (SELECT auth.uid()));
CREATE POLICY community_ads_update ON public.community_ads FOR UPDATE TO authenticated
  USING (poster_id = (SELECT auth.uid()) OR (SELECT private.is_admin()))
  WITH CHECK (poster_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY community_ads_delete ON public.community_ads FOR DELETE TO authenticated
  USING (poster_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- category_suggestions: submitters see theirs; admins review.
CREATE POLICY category_suggestions_select ON public.category_suggestions FOR SELECT TO authenticated
  USING (submitted_by = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY category_suggestions_insert ON public.category_suggestions FOR INSERT TO authenticated
  WITH CHECK (submitted_by = (SELECT auth.uid()));
CREATE POLICY category_suggestions_update ON public.category_suggestions FOR UPDATE TO authenticated
  USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));

-- bookings: the two parties (status transitions are enforced by enforce_booking_update_rules).
CREATE POLICY bookings_select ON public.bookings FOR SELECT TO authenticated
  USING (client_id = (SELECT auth.uid()) OR provider_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY bookings_insert ON public.bookings FOR INSERT TO authenticated
  WITH CHECK (client_id = (SELECT auth.uid())
              AND EXISTS (SELECT 1 FROM public.service_providers sp
                          WHERE sp.user_id = bookings.provider_id AND sp.verification_status = 'approved'));
CREATE POLICY bookings_update ON public.bookings FOR UPDATE TO authenticated
  USING (client_id = (SELECT auth.uid()) OR provider_id = (SELECT auth.uid()) OR (SELECT private.is_admin()))
  WITH CHECK (client_id = (SELECT auth.uid()) OR provider_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- chats / chat_messages: participants only; a message is always sent as yourself.
CREATE POLICY chats_select ON public.chats FOR SELECT TO authenticated
  USING (participant_one_id = (SELECT auth.uid()) OR participant_two_id = (SELECT auth.uid()));
CREATE POLICY chats_insert ON public.chats FOR INSERT TO authenticated
  WITH CHECK (participant_one_id = (SELECT auth.uid()) OR participant_two_id = (SELECT auth.uid()));
CREATE POLICY chat_messages_select ON public.chat_messages FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.chats c WHERE c.id = chat_messages.chat_id
                 AND (c.participant_one_id = (SELECT auth.uid()) OR c.participant_two_id = (SELECT auth.uid()))));
CREATE POLICY chat_messages_insert ON public.chat_messages FOR INSERT TO authenticated
  WITH CHECK ((sender_id = (SELECT auth.uid()) OR (SELECT private.is_admin()))
              AND EXISTS (SELECT 1 FROM public.chats c WHERE c.id = chat_messages.chat_id
                          AND (c.participant_one_id = (SELECT auth.uid()) OR c.participant_two_id = (SELECT auth.uid()))));

-- ratings: public reviews; only the client of a completed booking rates, once (UNIQUE booking_id),
-- never themselves; the provider may answer (column limits in enforce_rating_response_rules).
ALTER TABLE public.ratings ADD CONSTRAINT ratings_not_self CHECK (client_id <> provider_id) NOT VALID;
CREATE POLICY ratings_select ON public.ratings FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY ratings_insert ON public.ratings FOR INSERT TO authenticated
  WITH CHECK (client_id = (SELECT auth.uid()) AND client_id <> provider_id
              AND EXISTS (SELECT 1 FROM public.bookings b
                          WHERE b.id = ratings.booking_id AND b.client_id = (SELECT auth.uid())
                            AND b.provider_id = ratings.provider_id AND b.status = 'completed'));
CREATE POLICY ratings_update ON public.ratings FOR UPDATE TO authenticated
  USING (provider_id = (SELECT auth.uid()) OR (SELECT private.is_admin()))
  WITH CHECK (provider_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- referrals / transactions: the parties read; writes come from the server.
CREATE POLICY referrals_select ON public.referrals FOR SELECT TO authenticated
  USING (referrer_id = (SELECT auth.uid()) OR referred_id = (SELECT auth.uid()));
CREATE POLICY transactions_select ON public.transactions FOR SELECT TO authenticated
  USING (provider_id = (SELECT auth.uid())
         OR EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = transactions.booking_id AND b.client_id = (SELECT auth.uid())));

-- service_categories: public reference data; admins edit.
CREATE POLICY service_categories_select ON public.service_categories FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY service_categories_insert ON public.service_categories FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY service_categories_update ON public.service_categories FOR UPDATE TO authenticated
  USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY service_categories_delete ON public.service_categories FOR DELETE TO authenticated
  USING ((SELECT private.is_admin()));

-- push_subscribers: owner only.
CREATE POLICY push_subscribers_select ON public.push_subscribers FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY push_subscribers_insert ON public.push_subscribers FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY push_subscribers_update ON public.push_subscribers FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY push_subscribers_delete ON public.push_subscribers FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- ads (legacy, unused by the app): readable by members, written by nobody but the server.
CREATE POLICY ads_select ON public.ads FOR SELECT TO authenticated
  USING (status = 'active' OR provider_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- admin_audit_log, promoted_ads, push_subscriptions: no policy on purpose (service role only).

-- storage.objects: one permissive policy per operation for the four buckets.
CREATE POLICY objects_select ON storage.objects FOR SELECT TO anon, authenticated
  USING (
    bucket_id = 'provider-media'
    OR (bucket_id IN ('id-verification', 'provider-documents')
        AND ((storage.foldername(name))[1] = (SELECT auth.uid())::text OR (SELECT private.is_admin())))
    OR (bucket_id = 'provider-documents'  -- CVs attached to a published professional profile
        AND EXISTS (SELECT 1 FROM public.professional_profiles pp
                    WHERE pp.cv_url = objects.name
                      AND coalesce(pp.headline, '') <> '' AND coalesce(pp.bio, '') <> ''))
    OR (bucket_id = 'chat-images' AND private.is_chat_participant((storage.foldername(name))[1])));
CREATE POLICY objects_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    (bucket_id IN ('provider-media', 'id-verification', 'provider-documents')
     AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
    OR (bucket_id = 'chat-images' AND private.is_chat_participant((storage.foldername(name))[1])));
CREATE POLICY objects_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id IN ('provider-media', 'id-verification', 'provider-documents')
         AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
  WITH CHECK (bucket_id IN ('provider-media', 'id-verification', 'provider-documents')
              AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
CREATE POLICY objects_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id IN ('provider-media', 'id-verification', 'provider-documents')
         AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

-- 6. public_provider_cards: caller's RLS applies (profiles RLS already hides admin accounts).
CREATE OR REPLACE VIEW public.public_provider_cards WITH (security_invoker = true) AS
SELECT sp.user_id AS provider_id,
       p.full_name AS provider_name,
       sp.business_name, sp.description_fr, sp.description_en, sp.banner_url, sp.city, sp.neighborhood_id,
       sp.has_fixed_pricing, sp.base_price, sp.currency, sp.rate_unit, sp.languages, sp.is_verified,
       sp.average_rating, sp.review_count,
       COALESCE(cat.category_slugs, ARRAY[]::text[]) AS category_slugs,
       sp.created_at,
       COALESCE(cat.subcategories, ARRAY[]::text[]) AS subcategories,
       COALESCE(cat.custom_descriptions, ARRAY[]::text[]) AS custom_descriptions
FROM public.service_providers sp
JOIN public.profiles p ON p.id = sp.user_id
LEFT JOIN (
  SELECT ps.provider_id,
         array_agg(DISTINCT sc.slug) FILTER (WHERE sc.slug IS NOT NULL) AS category_slugs,
         array_agg(DISTINCT ps.subcategory) FILTER (WHERE ps.subcategory IS NOT NULL) AS subcategories,
         array_agg(DISTINCT ps.custom_description) FILTER (WHERE ps.custom_description IS NOT NULL) AS custom_descriptions
  FROM public.provider_services ps
  JOIN public.service_categories sc ON sc.id = ps.category_id
  GROUP BY ps.provider_id
) cat ON cat.provider_id = sp.user_id
WHERE sp.is_verified = true OR sp.verification_status = 'approved';

-- 7. spatial_ref_sys: refuse writes from the API roles ------------------------------------------
CREATE OR REPLACE FUNCTION private.refuse_api_writes()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'read-only reference table' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.refuse_api_writes() FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF to_regclass('public.spatial_ref_sys') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS refuse_api_writes ON public.spatial_ref_sys;
    CREATE TRIGGER refuse_api_writes
      BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.spatial_ref_sys
      FOR EACH STATEMENT EXECUTE FUNCTION private.refuse_api_writes();
  END IF;
END $$;

-- 8. Buckets and indexes -------------------------------------------------------------------------
-- Images are re-encoded to JPEG on the device; documents may also be PDF.
UPDATE storage.buckets SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'application/pdf']
WHERE id IN ('id-verification', 'provider-documents');
UPDATE storage.buckets SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
WHERE id = 'provider-media';
UPDATE storage.buckets SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic']
WHERE id = 'chat-images';

CREATE INDEX IF NOT EXISTS admin_audit_log_admin_id_idx ON public.admin_audit_log (admin_id);
CREATE INDEX IF NOT EXISTS ads_provider_id_idx ON public.ads (provider_id);
CREATE INDEX IF NOT EXISTS ads_target_category_idx ON public.ads (target_category);
CREATE INDEX IF NOT EXISTS bookings_category_id_idx ON public.bookings (category_id);
CREATE INDEX IF NOT EXISTS bookings_provider_id_idx ON public.bookings (provider_id);
CREATE INDEX IF NOT EXISTS category_suggestions_provider_id_idx ON public.category_suggestions (provider_id);
CREATE INDEX IF NOT EXISTS chat_messages_chat_id_idx ON public.chat_messages (chat_id, created_at);
CREATE INDEX IF NOT EXISTS chats_booking_id_idx ON public.chats (booking_id);
CREATE INDEX IF NOT EXISTS chats_community_ad_id_idx ON public.chats (community_ad_id);
CREATE INDEX IF NOT EXISTS chats_participant_two_id_idx ON public.chats (participant_two_id);
CREATE INDEX IF NOT EXISTS community_ads_category_id_idx ON public.community_ads (category_id);
CREATE INDEX IF NOT EXISTS job_postings_category_id_idx ON public.job_postings (category_id);
CREATE INDEX IF NOT EXISTS job_postings_company_id_idx ON public.job_postings (company_id);
CREATE INDEX IF NOT EXISTS profiles_referred_by_idx ON public.profiles (referred_by);
CREATE INDEX IF NOT EXISTS provider_services_category_id_idx ON public.provider_services (category_id);
CREATE INDEX IF NOT EXISTS ratings_client_id_idx ON public.ratings (client_id);
CREATE INDEX IF NOT EXISTS ratings_provider_id_idx ON public.ratings (provider_id);
CREATE INDEX IF NOT EXISTS referrals_referrer_id_idx ON public.referrals (referrer_id);
CREATE INDEX IF NOT EXISTS service_categories_parent_category_id_idx ON public.service_categories (parent_category_id);
CREATE INDEX IF NOT EXISTS transactions_booking_id_idx ON public.transactions (booking_id);
CREATE INDEX IF NOT EXISTS transactions_provider_id_idx ON public.transactions (provider_id);
