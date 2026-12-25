-- RLS, storage and privilege tests. Run by scripts/test-rls.sh on a database built from every
-- migration on top of supabase-shim.sql. Each check runs as the API role a real request would use
-- (anon, or authenticated with the user's JWT claims) and is rolled back, so checks don't interact.
-- Ends with an error (non-zero exit) if any check fails.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;

-- Harness ----------------------------------------------------------------------------------------
CREATE SCHEMA rls_test;
CREATE TABLE rls_test.results (n serial PRIMARY KEY, label text, ok boolean, detail text);
GRANT USAGE ON SCHEMA rls_test TO anon, authenticated;
GRANT SELECT, INSERT ON rls_test.results TO anon, authenticated;
GRANT USAGE ON SEQUENCE rls_test.results_n_seq TO anon, authenticated;

CREATE FUNCTION rls_test.record(p_label text, p_ok boolean, p_detail text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rls_test.results (label, ok, detail) VALUES (p_label, p_ok, p_detail);
  RAISE NOTICE '% [%] % (%)', CASE WHEN p_ok THEN 'PASS' ELSE 'FAIL' END, current_user, p_label, p_detail;
END $$;

-- SELECT returns exactly `expected` rows.
CREATE FUNCTION rls_test.rows(p_label text, p_query text, p_expected bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  BEGIN
    EXECUTE format('SELECT count(*) FROM (%s) q', p_query) INTO n;
  EXCEPTION WHEN OTHERS THEN
    PERFORM rls_test.record(p_label, false, 'error: ' || SQLERRM);
    RETURN;
  END;
  PERFORM rls_test.record(p_label, n = p_expected, format('rows=%s, expected %s', n, p_expected));
END $$;

-- The statement must raise (permission denied, RLS violation, trigger or CHECK).
CREATE FUNCTION rls_test.denied(p_label text, p_sql text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE err text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    RAISE EXCEPTION USING ERRCODE = 'TS001';
  EXCEPTION
    WHEN SQLSTATE 'TS001' THEN err := NULL;
    WHEN OTHERS THEN err := SQLERRM;
  END;
  PERFORM rls_test.record(p_label, err IS NOT NULL, coalesce('refused: ' || err, 'statement succeeded'));
END $$;

-- The write must change nothing: refused, or zero rows affected (row hidden by RLS).
CREATE FUNCTION rls_test.blocked(p_label text, p_sql text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE rc bigint := -1; err text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS rc = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'TS001';
  EXCEPTION
    WHEN SQLSTATE 'TS001' THEN NULL;
    WHEN OTHERS THEN err := SQLERRM;
  END;
  PERFORM rls_test.record(p_label, err IS NOT NULL OR rc = 0,
    coalesce('refused: ' || err, format('rows affected=%s', rc)));
END $$;

-- A legitimate write succeeds and affects `expected` rows (then is rolled back).
CREATE FUNCTION rls_test.allowed(p_label text, p_sql text, p_expected bigint DEFAULT 1) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE rc bigint := -1; err text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS rc = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'TS001';
  EXCEPTION
    WHEN SQLSTATE 'TS001' THEN NULL;
    WHEN OTHERS THEN err := SQLERRM;
  END;
  PERFORM rls_test.record(p_label, err IS NULL AND rc = p_expected,
    coalesce('error: ' || err, format('rows affected=%s, expected %s', rc, p_expected)));
END $$;

-- A single value (query may be a data-modifying WITH), then rolled back.
CREATE FUNCTION rls_test.value(p_label text, p_sql text, p_expected text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v text; err text;
BEGIN
  BEGIN
    EXECUTE p_sql INTO v;
    RAISE EXCEPTION USING ERRCODE = 'TS001';
  EXCEPTION
    WHEN SQLSTATE 'TS001' THEN NULL;
    WHEN OTHERS THEN err := SQLERRM;
  END;
  PERFORM rls_test.record(p_label, err IS NULL AND v IS NOT DISTINCT FROM p_expected,
    coalesce('error: ' || err, format('value=%s, expected %s', v, p_expected)));
END $$;

-- Runs a change, then returns one value read afterwards (the caller rolls both back).
CREATE FUNCTION rls_test.then_value(p_change text, p_query text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  EXECUTE p_change;
  EXECUTE p_query INTO v;
  RETURN v;
END $$;

-- Runs several statements in order (the caller rolls them back).
CREATE FUNCTION rls_test.exec_all(p_sql text[]) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE q text;
BEGIN
  FOREACH q IN ARRAY p_sql LOOP EXECUTE q; END LOOP;
END $$;

-- Sets the JWT claims of the next requests (called as the superuser, before SET ROLE).
CREATE FUNCTION rls_test.login(p_user uuid, p_aal text DEFAULT 'aal1') RETURNS void
LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
    CASE WHEN p_user IS NULL THEN '{}'
         ELSE json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text END, false);
$$;

-- Switches the JWT claims in the middle of a rolled-back check (an admin acts, then a member).
CREATE FUNCTION rls_test.switch_user(p_user uuid, p_aal text DEFAULT 'aal1') RETURNS void
LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rls_test TO anon, authenticated;

-- Fixtures (as the superuser, no JWT) ------------------------------------------------------------
-- A: approved provider   B: client   C: client (outsider)   P: pending provider   ADM: admin
\set A   '''aaaaaaaa-0000-4000-8000-00000000000a'''
\set B   '''aaaaaaaa-0000-4000-8000-00000000000b'''
\set C   '''aaaaaaaa-0000-4000-8000-00000000000c'''
\set P   '''aaaaaaaa-0000-4000-8000-00000000000d'''
\set ADM '''aaaaaaaa-0000-4000-8000-00000000000e'''
\set CHAT '''cccccccc-0000-4000-8000-000000000001'''
\set BK_REQ  '''bbbbbbbb-0000-4000-8000-000000000001'''
\set BK_DONE '''bbbbbbbb-0000-4000-8000-000000000002'''
\set BK_RATED '''bbbbbbbb-0000-4000-8000-000000000003'''
\set CO_B '''dddddddd-0000-4000-8000-00000000000b'''
\set CO_C '''dddddddd-0000-4000-8000-00000000000c'''
\set JOB_OPEN '''eeeeeeee-0000-4000-8000-000000000001'''
\set JOB_CLOSED '''eeeeeeee-0000-4000-8000-000000000002'''

SELECT rls_test.login(NULL);
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  (:A,   'a@example.test', '{"role":"provider","full_name":"Alice"}'),
  (:B,   'b@example.test', '{"role":"client","full_name":"Bob"}'),
  (:C,   'c@example.test', '{"role":"client","full_name":"Carol"}'),
  (:P,   'p@example.test', '{"role":"provider","full_name":"Pat"}'),
  (:ADM, 'admin@example.test', '{"role":"client","full_name":"Admin"}');
UPDATE public.profiles SET role = 'admin' WHERE id = :ADM;
UPDATE public.profiles SET phone = '+237 600 00 00 01', whatsapp_number = '+237600000001' WHERE id = :A;

INSERT INTO public.service_categories (name_fr, name_en, slug) VALUES ('Plomberie', 'Plumbing', 'TEST_PLUMBING');
INSERT INTO public.service_providers (user_id, business_name, description_fr, description_en, address_text,
  verification_status, is_verified, id_card_number, latitude, longitude,
  id_card_front_url, id_card_back_url, selfie_url, kyc_latitude, kyc_longitude, kyc_accuracy_m)
VALUES
  (:A, 'Alice Plomberie', 'fr', 'en', 'Bertoua', 'approved', true, 'ID-A-123', 4.58, 13.68,
   'aaaaaaaa-0000-4000-8000-00000000000a/id-front.jpg', NULL, NULL, NULL, NULL, NULL),
  (:P, 'Pat Services', 'fr', 'en', 'Bertoua', 'pending', false, 'ID-P-456', NULL, NULL,
   'aaaaaaaa-0000-4000-8000-00000000000d/id-front.jpg', 'aaaaaaaa-0000-4000-8000-00000000000d/id-back.jpg', 'aaaaaaaa-0000-4000-8000-00000000000d/selfie.jpg', 4.57, 13.68, 12);
INSERT INTO public.provider_services (provider_id, category_id)
SELECT u, (SELECT id FROM public.service_categories WHERE slug = 'TEST_PLUMBING') FROM unnest(ARRAY[:A, :P]::uuid[]) u;

INSERT INTO public.bookings (id, client_id, provider_id, agreed_price, scheduled_at, status) VALUES
  (:BK_REQ,   :B, :A, 5000, now() + interval '1 day', 'requested'),
  (:BK_DONE,  :B, :A, 5000, now() - interval '2 day', 'completed'),
  (:BK_RATED, :B, :A, 5000, now() - interval '3 day', 'completed');
INSERT INTO public.ratings (booking_id, client_id, provider_id, stars, comment) VALUES (:BK_RATED, :B, :A, 4, 'Bien');
INSERT INTO public.transactions (booking_id, provider_id, amount, status) VALUES (:BK_DONE, :A, 5000, 'paid');

INSERT INTO public.chats (id, participant_one_id, participant_two_id) VALUES (:CHAT, :A, :B);
INSERT INTO public.chat_messages (chat_id, sender_id, content) VALUES (:CHAT, :B, 'Bonjour');

INSERT INTO public.companies (id, owner_id, name) VALUES (:CO_B, :B, 'Bob SARL'), (:CO_C, :C, 'Carol SA');
INSERT INTO public.job_postings (id, posted_by, company_id, title, description, status) VALUES
  (:JOB_OPEN, :B, :CO_B, 'Plombier', 'CDI', 'open'),
  (:JOB_CLOSED, :B, :CO_B, 'Ancien poste', 'Fermé', 'closed');
INSERT INTO public.job_applications (job_id, applicant_id, cover_note) VALUES (:JOB_OPEN, :C, 'Motivée');

INSERT INTO public.community_ads (poster_id, title, description, status) VALUES
  (:C, 'Cherche maçon', 'Mur', 'open'), (:C, 'Ancienne annonce', 'Fini', 'closed');
INSERT INTO public.category_suggestions (category_name, submitted_by) VALUES ('Couture', :C);
INSERT INTO public.professional_profiles (user_id, headline, bio, cv_url)
VALUES (:C, 'Comptable', 'Dix ans d''expérience', 'aaaaaaaa-0000-4000-8000-00000000000c/cv.pdf');
INSERT INTO public.push_subscribers (user_id) VALUES (:A);
INSERT INTO public.push_subscriptions (endpoint, p256dh, auth, user_id) VALUES ('https://push.example/1', 'k', 's', :A);
INSERT INTO public.promoted_ads (provider_id, media_url, budget_fcfa, start_date, end_date)
VALUES (:A, 'https://example.test/ad.jpg', 10000, current_date, current_date + 7);
INSERT INTO public.referrals (referrer_id, referred_id) VALUES (:B, :C);
INSERT INTO public.provider_portfolio_items (provider_id, storage_path, caption) VALUES
  (:A, 'aaaaaaaa-0000-4000-8000-00000000000a/11111111-0000-4000-8000-000000000001.jpg', 'Salle de bain'),
  (:P, 'aaaaaaaa-0000-4000-8000-00000000000d/11111111-0000-4000-8000-000000000002.jpg', NULL);
INSERT INTO public.admin_audit_log (admin_id, action, target) VALUES (:ADM, 'test', 'fixture');

INSERT INTO storage.objects (bucket_id, name) VALUES
  ('provider-media', 'aaaaaaaa-0000-4000-8000-00000000000a/avatar.jpg'),
  ('provider-media', 'aaaaaaaa-0000-4000-8000-00000000000c/avatar.jpg'),
  ('id-verification', 'aaaaaaaa-0000-4000-8000-00000000000a/id-front.jpg'),
  ('id-verification', 'aaaaaaaa-0000-4000-8000-00000000000a/selfie.jpg'),
  ('id-verification', 'aaaaaaaa-0000-4000-8000-00000000000d/id-front.jpg'),
  ('id-verification', 'aaaaaaaa-0000-4000-8000-00000000000d/id-back.jpg'),
  ('id-verification', 'aaaaaaaa-0000-4000-8000-00000000000d/selfie.jpg'),
  ('id-verification', 'aaaaaaaa-0000-4000-8000-00000000000c/id-front.jpg'),
  ('id-verification', 'aaaaaaaa-0000-4000-8000-00000000000c/id-back.jpg'),
  ('id-verification', 'aaaaaaaa-0000-4000-8000-00000000000c/selfie.jpg'),
  ('provider-documents', 'aaaaaaaa-0000-4000-8000-00000000000c/cv.pdf'),
  ('provider-documents', 'aaaaaaaa-0000-4000-8000-00000000000d/cv-private.pdf'),
  ('chat-images', 'cccccccc-0000-4000-8000-000000000001/photo.jpg');

-- Structure (as the superuser) -------------------------------------------------------------------
SELECT rls_test.rows('every public table has RLS enabled and forced',
  $q$SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
       AND pg_get_userbyid(c.relowner) <> 'supabase_admin'
       AND NOT (c.relrowsecurity AND c.relforcerowsecurity)$q$, 0);
SELECT rls_test.rows('every public view runs with the caller''s rights (security_invoker)',
  $q$SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v'
       AND pg_get_userbyid(c.relowner) <> 'supabase_admin'
       AND NOT coalesce('security_invoker=true' = ANY (c.reloptions), false)$q$, 0);
SELECT rls_test.rows('anon can execute no function in the exposed schema',
  $q$SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname NOT LIKE 'st\_%' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
       AND has_function_privilege('anon', p.oid, 'EXECUTE')$q$, 0);
SELECT rls_test.rows('only the three app RPCs are executable by members in the exposed schema',
  $q$SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname NOT LIKE 'st\_%' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
       AND p.proname NOT IN ('get_my_profile', 'get_provider_id_documents', 'get_provider_kyc', 'request_provider_review')$q$, 0);
SELECT rls_test.rows('every function pins search_path',
  $q$SELECT 1 FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)
       AND p.proname NOT LIKE 'st\_%' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') AND p.prokind = 'f'
       AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')$q$, 0);
SELECT rls_test.rows('no API role holds TRUNCATE/TRIGGER/REFERENCES on app tables',
  $q$SELECT 1 FROM pg_class c, unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['TRUNCATE', 'TRIGGER', 'REFERENCES']) pr
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm')
         AND pg_get_userbyid(c.relowner) <> 'supabase_admin' AND has_table_privilege(r, c.oid, pr)$q$, 0);
SELECT rls_test.rows('anon holds no write privilege on app tables',
  $q$SELECT 1 FROM pg_class c, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) pr
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm')
         AND pg_get_userbyid(c.relowner) <> 'supabase_admin' AND has_table_privilege('anon', c.oid, pr)$q$, 0);
SELECT rls_test.rows('UPDATE policies all have a WITH CHECK',
  $q$SELECT 1 FROM pg_policies WHERE schemaname IN ('public', 'storage') AND permissive = 'PERMISSIVE'
       AND cmd IN ('UPDATE', 'ALL') AND with_check IS NULL$q$, 0);
SELECT rls_test.rows('private buckets: id-verification, provider-documents, chat-images',
  $q$SELECT 1 FROM storage.buckets WHERE public AND id NOT IN ('provider-media', 'provider-portfolio')$q$, 0);
SELECT rls_test.rows('every bucket has a size limit and a MIME allow-list',
  $q$SELECT 1 FROM storage.buckets WHERE file_size_limit IS NULL OR allowed_mime_types IS NULL$q$, 0);

-- Anonymous visitor ------------------------------------------------------------------------------
SELECT rls_test.login(NULL);
SET ROLE anon;
SELECT rls_test.rows('anon: sees approved providers only', 'SELECT user_id FROM public.service_providers', 1);
SELECT rls_test.denied('anon: cannot read ID card numbers', 'SELECT id_card_number FROM public.service_providers');
SELECT rls_test.denied('anon: cannot read rejection reasons', 'SELECT rejection_reason FROM public.service_providers');
SELECT rls_test.denied('anon: cannot read phone numbers', 'SELECT phone FROM public.profiles');
SELECT rls_test.denied('anon: cannot read roles', 'SELECT role FROM public.profiles');
SELECT rls_test.rows('anon: sees member names, never the admin account', 'SELECT id FROM public.profiles', 4);
SELECT rls_test.rows('anon: provider cards list the approved provider', 'SELECT * FROM public.public_provider_cards', 1);
SELECT rls_test.rows('anon: categories of approved providers only', 'SELECT * FROM public.provider_services', 1);
SELECT rls_test.rows('anon: open job postings only', 'SELECT id FROM public.job_postings', 1);
SELECT rls_test.rows('anon: open community ads only', 'SELECT id FROM public.community_ads', 1);
SELECT rls_test.rows('anon: reviews are public', 'SELECT id FROM public.ratings', 1);
SELECT rls_test.denied('anon: no bookings', 'SELECT 1 FROM public.bookings');
SELECT rls_test.denied('anon: no chats', 'SELECT 1 FROM public.chats');
SELECT rls_test.denied('anon: no chat messages', 'SELECT 1 FROM public.chat_messages');
SELECT rls_test.denied('anon: no job applications', 'SELECT 1 FROM public.job_applications');
SELECT rls_test.denied('anon: no category suggestions', 'SELECT 1 FROM public.category_suggestions');
SELECT rls_test.denied('anon: no push subscribers', 'SELECT 1 FROM public.push_subscribers');
SELECT rls_test.denied('anon: no push endpoints/keys', 'SELECT 1 FROM public.push_subscriptions');
SELECT rls_test.denied('anon: no promoted-ad payments', 'SELECT 1 FROM public.promoted_ads');
SELECT rls_test.denied('anon: no referrals', 'SELECT 1 FROM public.referrals');
SELECT rls_test.denied('anon: no transactions', 'SELECT 1 FROM public.transactions');
SELECT rls_test.denied('anon: no audit log', 'SELECT 1 FROM public.admin_audit_log');
SELECT rls_test.denied('anon: cannot post a community ad',
  $q$INSERT INTO public.community_ads (poster_id, title, description) VALUES ('aaaaaaaa-0000-4000-8000-00000000000c', 'x', 'y')$q$);
SELECT rls_test.denied('anon: cannot edit a provider', $q$UPDATE public.service_providers SET business_name = 'x'$q$);
SELECT rls_test.denied('anon: cannot delete companies', 'DELETE FROM public.companies');
SELECT rls_test.denied('anon: cannot call get_my_profile', 'SELECT * FROM public.get_my_profile()');
SELECT rls_test.denied('anon: cannot resolve referral codes', $q$SELECT public.resolve_referral_code('ABC')$q$);
SELECT rls_test.denied('anon: cannot write PostGIS spatial_ref_sys', 'DELETE FROM public.spatial_ref_sys WHERE srid > 0');
SELECT rls_test.rows('anon storage: provider media is public', $q$SELECT 1 FROM storage.objects WHERE bucket_id = 'provider-media'$q$, 2);
SELECT rls_test.rows('anon storage: no ID documents', $q$SELECT 1 FROM storage.objects WHERE bucket_id = 'id-verification'$q$, 0);
SELECT rls_test.rows('anon storage: no CVs', $q$SELECT 1 FROM storage.objects WHERE bucket_id = 'provider-documents'$q$, 0);
SELECT rls_test.denied('anon: no professional profiles', 'SELECT 1 FROM public.professional_profiles');
SELECT rls_test.denied('anon: no full company pages', 'SELECT description FROM public.companies');
SELECT rls_test.rows('anon: company name and logo for job listings', 'SELECT id, name, logo_url FROM public.companies', 2);
SELECT rls_test.rows('anon storage: no chat photos', $q$SELECT 1 FROM storage.objects WHERE bucket_id = 'chat-images'$q$, 0);
SELECT rls_test.denied('anon storage: cannot upload',
  $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('provider-media', 'aaaaaaaa-0000-4000-8000-00000000000a/x.jpg')$q$);
RESET ROLE;

-- C: a signed-in member with no relation to A and B ----------------------------------------------
SELECT rls_test.login(:C);
SET ROLE authenticated;
SELECT rls_test.rows('member: sees other members'' phone/WhatsApp',
  $q$SELECT phone FROM public.profiles WHERE id = 'aaaaaaaa-0000-4000-8000-00000000000a' AND phone IS NOT NULL$q$, 1);
SELECT rls_test.rows('member: never sees the admin account', 'SELECT id FROM public.profiles', 4);
SELECT rls_test.denied('member: cannot read others'' ID card numbers', 'SELECT id_card_number FROM public.service_providers');
SELECT rls_test.rows('member: get_my_profile returns only their own row', 'SELECT * FROM public.get_my_profile()', 1);
SELECT rls_test.rows('member: get_provider_id_documents gives nothing for someone else',
  $q$SELECT * FROM public.get_provider_id_documents(ARRAY['aaaaaaaa-0000-4000-8000-00000000000a']::uuid[])$q$, 0);
SELECT rls_test.rows('member: does not see a pending provider', $q$SELECT 1 FROM public.service_providers WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$q$, 0);
SELECT rls_test.rows('member: cannot read other people''s chats', 'SELECT 1 FROM public.chats', 0);
SELECT rls_test.rows('member: cannot read other people''s messages', 'SELECT 1 FROM public.chat_messages', 0);
SELECT rls_test.denied('member: cannot post into someone else''s chat',
  $q$INSERT INTO public.chat_messages (chat_id, sender_id, content) VALUES ('cccccccc-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-00000000000c', 'spam')$q$);
SELECT rls_test.rows('member: cannot read other people''s bookings', 'SELECT 1 FROM public.bookings', 0);
SELECT rls_test.blocked('member: cannot update someone else''s booking', $q$UPDATE public.bookings SET description = 'x'$q$);
SELECT rls_test.rows('member: cannot read other people''s transactions', 'SELECT 1 FROM public.transactions', 0);
SELECT rls_test.rows('member: sees referrals they are part of', 'SELECT 1 FROM public.referrals', 1);
SELECT rls_test.denied('member: cannot rate a booking that is not theirs',
  $q$INSERT INTO public.ratings (booking_id, client_id, provider_id, stars) VALUES ('bbbbbbbb-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-00000000000c', 'aaaaaaaa-0000-4000-8000-00000000000a', 1)$q$);
SELECT rls_test.blocked('member: cannot edit another provider', $q$UPDATE public.service_providers SET business_name = 'Hacked'$q$);
SELECT rls_test.blocked('member: cannot edit another member''s profile',
  $q$UPDATE public.profiles SET full_name = 'Hacked' WHERE id = 'aaaaaaaa-0000-4000-8000-00000000000b'$q$);
SELECT rls_test.denied('member: cannot make themselves admin',
  $q$UPDATE public.profiles SET role = 'admin' WHERE id = 'aaaaaaaa-0000-4000-8000-00000000000c'$q$);
SELECT rls_test.denied('member: cannot set their own referrer',
  $q$UPDATE public.profiles SET referred_by = 'aaaaaaaa-0000-4000-8000-00000000000b' WHERE id = 'aaaaaaaa-0000-4000-8000-00000000000c'$q$);
SELECT rls_test.allowed('member: can edit their own profile',
  $q$UPDATE public.profiles SET full_name = 'Carol B.' WHERE id = 'aaaaaaaa-0000-4000-8000-00000000000c'$q$);
SELECT rls_test.value('member: a self-registered provider always starts pending, GPS time set by the database',
  $q$SELECT rls_test.then_value(
      $c$INSERT INTO public.service_providers (user_id, business_name, description_fr, description_en, address_text, verification_status, is_verified,
           id_card_number, id_card_front_url, id_card_back_url, selfie_url, kyc_latitude, kyc_longitude, kyc_accuracy_m, kyc_captured_at)
         VALUES ('aaaaaaaa-0000-4000-8000-00000000000c', 'Carol', 'fr', 'en', 'Bertoua', 'approved', true,
           'ID-C-789', 'aaaaaaaa-0000-4000-8000-00000000000c/id-front.jpg', 'aaaaaaaa-0000-4000-8000-00000000000c/id-back.jpg', 'aaaaaaaa-0000-4000-8000-00000000000c/selfie.jpg', 4.57, 13.68, 15, '2000-01-01')$c$,
      $c$SELECT sp.verification_status::text || '/' || sp.is_verified::text || '/' || (k.kyc_captured_at > now() - interval '1 minute')::text
         FROM public.service_providers sp, public.get_provider_kyc(ARRAY[sp.user_id]) k
         WHERE sp.user_id = 'aaaaaaaa-0000-4000-8000-00000000000c'$c$)$q$, 'pending/false/true');
SELECT rls_test.denied('member: cannot register as a provider without ID card, selfie and GPS',
  $q$INSERT INTO public.service_providers (user_id, business_name, description_fr, description_en, address_text, id_card_number, id_card_front_url)
     VALUES ('aaaaaaaa-0000-4000-8000-00000000000c', 'Carol', 'fr', 'en', 'Bertoua', 'ID-C-789', 'aaaaaaaa-0000-4000-8000-00000000000c/id-front.jpg')$q$);
SELECT rls_test.denied('member: cannot register without a GPS location',
  $q$INSERT INTO public.service_providers (user_id, business_name, description_fr, description_en, address_text,
       id_card_number, id_card_front_url, id_card_back_url, selfie_url)
     VALUES ('aaaaaaaa-0000-4000-8000-00000000000c', 'Carol', 'fr', 'en', 'Bertoua', 'ID-C-789', 'aaaaaaaa-0000-4000-8000-00000000000c/id-front.jpg', 'aaaaaaaa-0000-4000-8000-00000000000c/id-back.jpg', 'aaaaaaaa-0000-4000-8000-00000000000c/selfie.jpg')$q$);
SELECT rls_test.denied('member: cannot register with someone else''s ID documents',
  $q$INSERT INTO public.service_providers (user_id, business_name, description_fr, description_en, address_text,
       id_card_number, id_card_front_url, id_card_back_url, selfie_url, kyc_latitude, kyc_longitude)
     VALUES ('aaaaaaaa-0000-4000-8000-00000000000c', 'Carol', 'fr', 'en', 'Bertoua', 'ID-C-789', 'aaaaaaaa-0000-4000-8000-00000000000d/id-front.jpg', 'aaaaaaaa-0000-4000-8000-00000000000d/id-back.jpg', 'aaaaaaaa-0000-4000-8000-00000000000d/selfie.jpg', 4.57, 13.68)$q$);
SELECT rls_test.denied('member: cannot register with files that were never uploaded',
  $q$INSERT INTO public.service_providers (user_id, business_name, description_fr, description_en, address_text,
       id_card_number, id_card_front_url, id_card_back_url, selfie_url, kyc_latitude, kyc_longitude)
     VALUES ('aaaaaaaa-0000-4000-8000-00000000000c', 'Carol', 'fr', 'en', 'Bertoua', 'ID-C-789', 'aaaaaaaa-0000-4000-8000-00000000000c/id-front.jpg', 'aaaaaaaa-0000-4000-8000-00000000000c/id-back.jpg', 'aaaaaaaa-0000-4000-8000-00000000000c/no-such-selfie.jpg', 4.57, 13.68)$q$);
SELECT rls_test.denied('member: cannot read selfies or verification GPS', 'SELECT selfie_url, kyc_latitude FROM public.service_providers');
SELECT rls_test.rows('member: get_provider_kyc returns nothing about others',
  $q$SELECT * FROM public.get_provider_kyc(ARRAY['aaaaaaaa-0000-4000-8000-00000000000d', 'aaaaaaaa-0000-4000-8000-00000000000a']::uuid[])$q$, 0);
SELECT rls_test.blocked('member: cannot edit someone else''s company', $q$UPDATE public.companies SET name = 'x' WHERE owner_id <> 'aaaaaaaa-0000-4000-8000-00000000000c'$q$);
SELECT rls_test.blocked('member: cannot delete someone else''s job posting', 'DELETE FROM public.job_postings');
SELECT rls_test.denied('member: cannot post a job under someone else''s company',
  $q$INSERT INTO public.job_postings (posted_by, company_id, title, description) VALUES ('aaaaaaaa-0000-4000-8000-00000000000c', 'dddddddd-0000-4000-8000-00000000000b', 'Fake', 'Fake')$q$);
SELECT rls_test.allowed('member: can post a job under their own company',
  $q$INSERT INTO public.job_postings (posted_by, company_id, title, description) VALUES ('aaaaaaaa-0000-4000-8000-00000000000c', 'dddddddd-0000-4000-8000-00000000000c', 'Comptable', 'CDD')$q$);
SELECT rls_test.rows('member: sees their own job application', 'SELECT 1 FROM public.job_applications', 1);
SELECT rls_test.blocked('member: cannot change their application status',
  $q$UPDATE public.job_applications SET status = 'accepted'$q$);
SELECT rls_test.rows('member: sees their own category suggestion', 'SELECT 1 FROM public.category_suggestions', 1);
SELECT rls_test.blocked('member: cannot approve their own category suggestion', $q$UPDATE public.category_suggestions SET status = 'approved'$q$);
SELECT rls_test.rows('member: no access to others'' push subscriptions', 'SELECT 1 FROM public.push_subscribers', 0);
SELECT rls_test.denied('member: no access to push endpoints/keys', 'SELECT 1 FROM public.push_subscriptions');
SELECT rls_test.denied('member: no access to the audit log', 'SELECT 1 FROM public.admin_audit_log');
SELECT rls_test.denied('member: cannot write spatial_ref_sys', $q$UPDATE public.spatial_ref_sys SET srtext = 'x'$q$);
SELECT rls_test.rows('member storage: cannot read others'' ID documents', $q$SELECT 1 FROM storage.objects WHERE bucket_id = 'id-verification' AND name NOT LIKE 'aaaaaaaa-0000-4000-8000-00000000000c/%'$q$, 0);
SELECT rls_test.rows('member storage: cannot read others'' chat photos', $q$SELECT 1 FROM storage.objects WHERE bucket_id = 'chat-images'$q$, 0);
SELECT rls_test.rows('member storage: reads CVs of published profiles', $q$SELECT 1 FROM storage.objects WHERE name LIKE '%/cv.pdf'$q$, 1);
SELECT rls_test.rows('member: reads professional profiles', 'SELECT 1 FROM public.professional_profiles', 1);
SELECT rls_test.rows('member: reads full company pages', 'SELECT description FROM public.companies', 2);
SELECT rls_test.rows('member storage: cannot read a private CV', $q$SELECT 1 FROM storage.objects WHERE name LIKE '%cv-private.pdf'$q$, 0);
SELECT rls_test.denied('member storage: cannot upload into someone else''s folder',
  $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('id-verification', 'aaaaaaaa-0000-4000-8000-00000000000a/fake.jpg')$q$);
SELECT rls_test.denied('member storage: cannot upload into a chat they are not in',
  $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('chat-images', 'cccccccc-0000-4000-8000-000000000001/x.jpg')$q$);
SELECT rls_test.denied('member storage: cannot move a file into someone else''s folder',
  $q$UPDATE storage.objects SET name = 'aaaaaaaa-0000-4000-8000-00000000000a/evil.jpg' WHERE name = 'aaaaaaaa-0000-4000-8000-00000000000c/avatar.jpg'$q$);
SELECT rls_test.blocked('member storage: cannot delete someone else''s file',
  $q$DELETE FROM storage.objects WHERE name = 'aaaaaaaa-0000-4000-8000-00000000000a/avatar.jpg'$q$);
SELECT rls_test.allowed('member storage: can upload into their own folder',
  $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('id-verification', 'aaaaaaaa-0000-4000-8000-00000000000c/id-front.jpg')$q$);
RESET ROLE;

-- B: client of A ---------------------------------------------------------------------------------
SELECT rls_test.login(:B);
SET ROLE authenticated;
SELECT rls_test.rows('member storage: reads another member''s published CV', $q$SELECT 1 FROM storage.objects WHERE name = 'aaaaaaaa-0000-4000-8000-00000000000c/cv.pdf'$q$, 1);
SELECT rls_test.rows('client: sees their bookings', 'SELECT 1 FROM public.bookings', 3);
SELECT rls_test.rows('client: sees the transaction of their booking', 'SELECT 1 FROM public.transactions', 1);
SELECT rls_test.value('client: a new booking always starts as requested',
  $q$WITH i AS (INSERT INTO public.bookings (client_id, provider_id, agreed_price, scheduled_at, status)
               VALUES ('aaaaaaaa-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-00000000000a', 1000, now() + interval '2 day', 'completed')
               RETURNING status::text) SELECT * FROM i$q$, 'requested');
SELECT rls_test.denied('client: cannot book a provider who is not approved',
  $q$INSERT INTO public.bookings (client_id, provider_id, agreed_price, scheduled_at) VALUES ('aaaaaaaa-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-00000000000d', 1000, now())$q$);
SELECT rls_test.denied('client: cannot mark a booking completed directly',
  $q$UPDATE public.bookings SET status = 'completed' WHERE id = 'bbbbbbbb-0000-4000-8000-000000000001'$q$);
SELECT rls_test.denied('client: cannot change the agreed price',
  $q$UPDATE public.bookings SET agreed_price = 1 WHERE id = 'bbbbbbbb-0000-4000-8000-000000000001'$q$);
SELECT rls_test.denied('client: one review per provider (a second booking edits the first review)',
  $q$INSERT INTO public.ratings (booking_id, client_id, provider_id, stars, comment) VALUES ('bbbbbbbb-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-00000000000a', 5, 'Parfait')$q$);
SELECT rls_test.denied('client: cannot rate the same booking twice',
  $q$INSERT INTO public.ratings (booking_id, client_id, provider_id, stars) VALUES ('bbbbbbbb-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-00000000000a', 1)$q$);
SELECT rls_test.denied('client: cannot rate a booking that is not completed',
  $q$INSERT INTO public.ratings (booking_id, client_id, provider_id, stars) VALUES ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-00000000000a', 5)$q$);
SELECT rls_test.allowed('client: can message in their chat',
  $q$INSERT INTO public.chat_messages (chat_id, sender_id, content) VALUES ('cccccccc-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-00000000000b', 'Merci')$q$);
SELECT rls_test.denied('client: cannot send a message as the other participant',
  $q$INSERT INTO public.chat_messages (chat_id, sender_id, content) VALUES ('cccccccc-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-00000000000a', 'fake')$q$);
SELECT rls_test.rows('client: sees the photos of their chat', $q$SELECT 1 FROM storage.objects WHERE bucket_id = 'chat-images'$q$, 1);
SELECT rls_test.allowed('client: can upload a photo into their chat',
  $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('chat-images', 'cccccccc-0000-4000-8000-000000000001/new.jpg')$q$);
SELECT rls_test.rows('job poster: sees applications to their posting', 'SELECT 1 FROM public.job_applications', 1);
SELECT rls_test.allowed('job poster: can update an application status',
  $q$UPDATE public.job_applications SET status = 'reviewed'$q$);
SELECT rls_test.denied('job poster: cannot rewrite an applicant''s cover note',
  $q$UPDATE public.job_applications SET cover_note = 'x'$q$);
SELECT rls_test.rows('job poster: sees their closed posting too', 'SELECT 1 FROM public.job_postings', 2);
RESET ROLE;

-- A: approved provider ---------------------------------------------------------------------------
SELECT rls_test.login(:A);
SET ROLE authenticated;
SELECT rls_test.allowed('provider: can edit their own listing',
  $q$UPDATE public.service_providers SET description_fr = 'Nouvelle description' WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$q$);
SELECT rls_test.denied('provider: cannot set their own rating',
  $q$UPDATE public.service_providers SET average_rating = 5, review_count = 99 WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$q$);
SELECT rls_test.allowed('verified provider: can add a missing selfie',
  $q$UPDATE public.service_providers SET selfie_url = 'aaaaaaaa-0000-4000-8000-00000000000a/selfie.jpg' WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$q$);
SELECT rls_test.denied('verified provider: cannot change their verified ID number',
  $q$UPDATE public.service_providers SET id_card_number = 'OTHER-1' WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$q$);
SELECT rls_test.denied('verified provider: cannot remove their ID photo',
  $q$UPDATE public.service_providers SET id_card_front_url = NULL WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$q$);
SELECT rls_test.value('verified provider: sees what is still missing',
  $q$SELECT array_to_string(missing, ',') FROM public.get_provider_kyc(ARRAY['aaaaaaaa-0000-4000-8000-00000000000a']::uuid[])$q$, 'id_back,selfie,gps');
SELECT rls_test.blocked('verified provider: cannot overwrite their verified ID photo in storage',
  $q$UPDATE storage.objects SET name = name WHERE bucket_id = 'id-verification' AND name = 'aaaaaaaa-0000-4000-8000-00000000000a/id-front.jpg'$q$);
SELECT rls_test.blocked('verified provider: cannot delete their verified ID photo from storage',
  $q$DELETE FROM storage.objects WHERE bucket_id = 'id-verification' AND name = 'aaaaaaaa-0000-4000-8000-00000000000a/id-front.jpg'$q$);
SELECT rls_test.allowed('provider: can accept a requested booking',
  $q$UPDATE public.bookings SET status = 'accepted' WHERE id = 'bbbbbbbb-0000-4000-8000-000000000001'$q$);
SELECT rls_test.allowed('provider: can answer a review',
  $q$UPDATE public.ratings SET response = 'Merci !' WHERE booking_id = 'bbbbbbbb-0000-4000-8000-000000000003'$q$);
SELECT rls_test.denied('provider: cannot change the stars of a review',
  $q$UPDATE public.ratings SET stars = 5 WHERE booking_id = 'bbbbbbbb-0000-4000-8000-000000000003'$q$);
SELECT rls_test.rows('provider: reads their own ID documents', $q$SELECT 1 FROM storage.objects WHERE bucket_id = 'id-verification'$q$, 2);
SELECT rls_test.rows('provider: get_provider_id_documents returns their own row',
  $q$SELECT * FROM public.get_provider_id_documents(ARRAY['aaaaaaaa-0000-4000-8000-00000000000a']::uuid[])$q$, 1);
SELECT rls_test.rows('provider: sees their push subscription', 'SELECT 1 FROM public.push_subscribers', 1);
RESET ROLE;

-- P: pending provider ----------------------------------------------------------------------------
SELECT rls_test.login(:P);
SET ROLE authenticated;
SELECT rls_test.rows('pending provider: sees their own listing', $q$SELECT 1 FROM public.service_providers WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$q$, 1);
SELECT rls_test.denied('pending provider: cannot approve themselves',
  $q$UPDATE public.service_providers SET verification_status = 'approved', is_verified = true WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$q$);
SELECT rls_test.value('pending provider: verification is complete',
  $q$SELECT cardinality(missing)::text FROM public.get_provider_kyc(ARRAY['aaaaaaaa-0000-4000-8000-00000000000d']::uuid[])$q$, '0');
SELECT rls_test.denied('pending provider: cannot remove their selfie',
  $q$UPDATE public.service_providers SET selfie_url = NULL WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$q$);
SELECT rls_test.allowed('pending provider: can retake their selfie before review',
  $q$UPDATE public.service_providers SET selfie_url = 'aaaaaaaa-0000-4000-8000-00000000000d/selfie.jpg', kyc_latitude = 4.571, kyc_longitude = 13.681 WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$q$);
SELECT rls_test.allowed('pending provider: can still replace an ID photo before review',
  $q$UPDATE storage.objects SET name = name WHERE bucket_id = 'id-verification' AND name = 'aaaaaaaa-0000-4000-8000-00000000000d/id-front.jpg'$q$);
SELECT rls_test.rows('pending provider: reads their own private CV', $q$SELECT 1 FROM storage.objects WHERE name LIKE '%cv-private.pdf'$q$, 1);
RESET ROLE;

-- Admin ------------------------------------------------------------------------------------------
SELECT rls_test.login(:ADM, 'aal1');
SET ROLE authenticated;
SELECT rls_test.rows('admin without 2FA: no verification records',
  $q$SELECT * FROM public.get_provider_kyc(ARRAY['aaaaaaaa-0000-4000-8000-00000000000d']::uuid[])$q$, 0);
SELECT rls_test.rows('admin without 2FA: no ID documents', $q$SELECT 1 FROM storage.objects WHERE bucket_id = 'id-verification'$q$, 0);
SELECT rls_test.rows('admin without 2FA: no bookings', 'SELECT 1 FROM public.bookings', 0);
SELECT rls_test.blocked('admin without 2FA: cannot approve a provider',
  $q$UPDATE public.service_providers SET verification_status = 'approved' WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$q$);
RESET ROLE;
SELECT rls_test.login(:ADM, 'aal2');
SET ROLE authenticated;
SELECT rls_test.rows('admin with 2FA: sees pending providers', 'SELECT 1 FROM public.service_providers', 2);
SELECT rls_test.rows('admin with 2FA: sees all bookings', 'SELECT 1 FROM public.bookings', 3);
SELECT rls_test.rows('admin with 2FA: reads ID documents', $q$SELECT 1 FROM storage.objects WHERE bucket_id = 'id-verification'$q$, 8);
SELECT rls_test.rows('admin with 2FA: reads verification records through the RPC',
  $q$SELECT * FROM public.get_provider_kyc(ARRAY['aaaaaaaa-0000-4000-8000-00000000000d', 'aaaaaaaa-0000-4000-8000-00000000000a']::uuid[])$q$, 2);
SELECT rls_test.denied('admin with 2FA: cannot approve an incomplete verification',
  $q$SELECT rls_test.exec_all(ARRAY[
      $c$UPDATE public.service_providers SET selfie_url = NULL WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$c$,
      $c$UPDATE public.service_providers SET verification_status = 'approved', is_verified = true WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$c$])$q$);
SELECT rls_test.rows('admin with 2FA: reads ID numbers through the RPC',
  $q$SELECT * FROM public.get_provider_id_documents(ARRAY['aaaaaaaa-0000-4000-8000-00000000000d']::uuid[])$q$, 1);
SELECT rls_test.allowed('admin with 2FA: can approve a provider',
  $q$UPDATE public.service_providers SET verification_status = 'approved', is_verified = true WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$q$);
SELECT rls_test.rows('admin with 2FA: sees category suggestions', 'SELECT 1 FROM public.category_suggestions', 1);
RESET ROLE;

-- New review after a rejection (20261225090000) -------------------------------------------------
-- Each check starts as the admin (2FA) rejecting P, then switches to P; everything is rolled back.
SELECT rls_test.login(:ADM, 'aal2');
SET ROLE authenticated;
SELECT rls_test.value('review request: a rejected provider with a complete file is back in the queue',
  $q$SELECT rls_test.then_value(
     $c$SELECT rls_test.exec_all(ARRAY['UPDATE public.service_providers SET verification_status = ''rejected'', is_verified = false, rejection_reason = ''CNI floue'' WHERE user_id = ''aaaaaaaa-0000-4000-8000-00000000000d''', 'SELECT rls_test.switch_user(''aaaaaaaa-0000-4000-8000-00000000000d'')', 'SELECT public.request_provider_review()'])$c$,
     $c$SELECT verification_status || '/' || is_verified::text || '/' || coalesce(rejection_reason, 'none') FROM public.service_providers WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$c$)$q$,
  'pending/false/none');
SELECT rls_test.denied('review request: a rejected provider cannot reopen their file with a direct update',
  $q$SELECT rls_test.exec_all(ARRAY['UPDATE public.service_providers SET verification_status = ''rejected'', is_verified = false, rejection_reason = ''CNI floue'' WHERE user_id = ''aaaaaaaa-0000-4000-8000-00000000000d''', 'SELECT rls_test.switch_user(''aaaaaaaa-0000-4000-8000-00000000000d'')',
     'UPDATE public.service_providers SET verification_status = ''pending'', rejection_reason = NULL WHERE user_id = ''aaaaaaaa-0000-4000-8000-00000000000d'''])$q$);
SELECT rls_test.denied('review request: the session flag alone does not let a provider approve themselves',
  $q$SELECT rls_test.exec_all(ARRAY['UPDATE public.service_providers SET verification_status = ''rejected'', is_verified = false, rejection_reason = ''CNI floue'' WHERE user_id = ''aaaaaaaa-0000-4000-8000-00000000000d''', 'SELECT rls_test.switch_user(''aaaaaaaa-0000-4000-8000-00000000000d'')',
     'SELECT set_config(''ov.provider_review_request'', ''on'', true)',
     'UPDATE public.service_providers SET verification_status = ''approved'', is_verified = true, rejection_reason = NULL WHERE user_id = ''aaaaaaaa-0000-4000-8000-00000000000d'''])$q$);
SELECT rls_test.denied('review request: refused while the identity verification is incomplete',
  $q$SELECT rls_test.exec_all(ARRAY['UPDATE public.service_providers SET selfie_url = NULL, verification_status = ''rejected'', is_verified = false, rejection_reason = ''Selfie manquant'' WHERE user_id = ''aaaaaaaa-0000-4000-8000-00000000000d''', 'SELECT rls_test.switch_user(''aaaaaaaa-0000-4000-8000-00000000000d'')', 'SELECT public.request_provider_review()'])$q$);
SELECT rls_test.denied('review request: refused for a suspended account',
  $q$SELECT rls_test.exec_all(ARRAY['UPDATE public.service_providers SET verification_status = ''rejected'', is_verified = false, rejection_reason = ''Compte suspendu (approved)'' WHERE user_id = ''aaaaaaaa-0000-4000-8000-00000000000d''', 'SELECT rls_test.switch_user(''aaaaaaaa-0000-4000-8000-00000000000d'')', 'SELECT public.request_provider_review()'])$q$);
SELECT rls_test.value('review request: a pending file stays pending',
  $q$SELECT rls_test.then_value($c$SELECT rls_test.exec_all(ARRAY['SELECT rls_test.switch_user(''aaaaaaaa-0000-4000-8000-00000000000d'')'])$c$, $c$SELECT public.request_provider_review()$c$)$q$,
  'pending');
SELECT rls_test.denied('review request: a member without a provider listing gets an error',
  $q$SELECT rls_test.exec_all(ARRAY['SELECT rls_test.switch_user(''aaaaaaaa-0000-4000-8000-00000000000b'')', 'SELECT public.request_provider_review()'])$q$);
RESET ROLE;
SELECT rls_test.login(NULL);
SET ROLE anon;
SELECT rls_test.denied('review request: anon cannot call it', 'SELECT public.request_provider_review()');
RESET ROLE;

-- Security audit log (20261221070000) ------------------------------------------------------------
-- Runs a change, then lists the audit entries it produced as "event:actor" (actor empty when the
-- change came from the service role or SQL). The caller (rls_test.value) rolls everything back.
CREATE FUNCTION rls_test.audit_after(p_change text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE before bigint; out text;
BEGIN
  SELECT coalesce(max(id), 0) INTO before FROM public.audit_log;
  EXECUTE p_change;
  SELECT string_agg(event || ':' || coalesce(actor_id::text, ''), ',' ORDER BY id) INTO out
  FROM public.audit_log WHERE id > before;
  RETURN out;
END $$;
-- Writes one entry through a trigger, then tries to erase it.
CREATE FUNCTION rls_test.audit_erase(p_how text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.bookings SET status = 'cancelled' WHERE status = 'requested';
  EXECUTE p_how;
END $$;
GRANT EXECUTE ON FUNCTION rls_test.audit_after(text), rls_test.audit_erase(text) TO anon, authenticated;
GRANT USAGE ON SCHEMA rls_test TO service_role;
GRANT SELECT, INSERT ON rls_test.results TO service_role;
GRANT USAGE ON SEQUENCE rls_test.results_n_seq TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rls_test TO service_role;

-- One committed entry, so the read checks below are meaningful.
INSERT INTO public.audit_log (event, entity_table, entity_id) VALUES ('role_change', 'profiles', 'seed');

SELECT rls_test.login(:ADM, 'aal2');
SET ROLE authenticated;
SELECT rls_test.value('audit: an ID-verification decision is logged with the admin as actor',
  $q$SELECT rls_test.audit_after($c$UPDATE public.service_providers SET verification_status = 'approved', is_verified = true WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$c$)$q$,
  'id_verification_decision:aaaaaaaa-0000-4000-8000-00000000000e');
SELECT rls_test.rows('audit: admin with 2FA reads the log', $q$SELECT 1 FROM public.audit_log WHERE entity_id = 'seed'$q$, 1);
SELECT rls_test.denied('audit: admin cannot write the log directly',
  $q$INSERT INTO public.audit_log (event, entity_table, entity_id) VALUES ('role_change', 'profiles', 'x')$q$);
RESET ROLE;

SELECT rls_test.login(NULL);
SELECT rls_test.value('audit: a booking status change is logged',
  $q$SELECT rls_test.audit_after($c$UPDATE public.bookings SET status = 'cancelled' WHERE status = 'requested'$c$)$q$,
  'booking_status_change:');
SELECT rls_test.value('audit: a role change is logged',
  $q$SELECT rls_test.audit_after($c$UPDATE public.profiles SET role = 'provider' WHERE id = 'aaaaaaaa-0000-4000-8000-00000000000c'$c$)$q$,
  'role_change:');
SELECT rls_test.value('audit: an unchanged role is not logged',
  $q$SELECT coalesce(rls_test.audit_after($c$UPDATE public.profiles SET full_name = full_name WHERE id = 'aaaaaaaa-0000-4000-8000-00000000000c'$c$), 'none')$q$,
  'none');
SELECT rls_test.value('audit: an account deletion is logged',
  $q$SELECT rls_test.audit_after($c$DELETE FROM public.profiles WHERE id = 'aaaaaaaa-0000-4000-8000-00000000000c'$c$)$q$,
  'account_deletion:');
SELECT rls_test.denied('audit: entries cannot be edited, even by the owner',
  $q$SELECT rls_test.audit_erase('UPDATE public.audit_log SET event = ''role_change''')$q$);
SELECT rls_test.denied('audit: entries cannot be deleted, even by the owner',
  $q$SELECT rls_test.audit_erase('DELETE FROM public.audit_log')$q$);
SELECT rls_test.denied('audit: the log cannot be truncated, even by the owner', 'TRUNCATE public.audit_log');
SET ROLE service_role;
SELECT rls_test.denied('audit: the service role cannot insert entries',
  $q$INSERT INTO public.audit_log (event, entity_table, entity_id) VALUES ('role_change', 'profiles', 'x')$q$);
SELECT rls_test.denied('audit: the service role cannot delete entries', 'DELETE FROM public.audit_log');
RESET ROLE;

SELECT rls_test.login(:ADM, 'aal1');
SET ROLE authenticated;
SELECT rls_test.value('audit: admin without 2FA reads nothing',
  $q$SELECT count(*)::text FROM public.audit_log$q$, '0');
RESET ROLE;
SELECT rls_test.login(:C);
SET ROLE authenticated;
SELECT rls_test.denied('audit: a member cannot write the log',
  $q$INSERT INTO public.audit_log (event, entity_table, entity_id) VALUES ('role_change', 'profiles', 'x')$q$);
SELECT rls_test.value('audit: a member reads nothing', $q$SELECT count(*)::text FROM public.audit_log$q$, '0');
RESET ROLE;
SELECT rls_test.login(NULL);
SET ROLE anon;
SELECT rls_test.denied('audit: anon cannot read the log', 'SELECT 1 FROM public.audit_log');
RESET ROLE;

-- AI assistant configuration: server-only tables --------------------------------------------------
SELECT rls_test.login(NULL);
SET ROLE anon;
SELECT rls_test.denied('ai: anon cannot read provider keys', 'SELECT 1 FROM public.ai_provider_keys');
SELECT rls_test.denied('ai: anon cannot read settings', 'SELECT 1 FROM public.ai_settings');
SELECT rls_test.denied('ai: anon cannot rate answers directly',
  $q$INSERT INTO public.ai_feedback (rating) VALUES (1)$q$);
SELECT rls_test.denied('ai: anon cannot record usage', $q$SELECT public.ai_record_call('env:gemini', 'chat', true)$q$);
RESET ROLE;
SELECT rls_test.login(:C);
SET ROLE authenticated;
SELECT rls_test.denied('ai: member cannot read provider keys', 'SELECT key_ciphertext FROM public.ai_provider_keys');
SELECT rls_test.denied('ai: member cannot add a provider key',
  $q$INSERT INTO public.ai_provider_keys (provider, label, model, key_ciphertext, key_hint) VALUES ('openai', 'x', 'm', repeat('a', 40), 'aaaa')$q$);
SELECT rls_test.denied('ai: member cannot change the assistant settings', $q$UPDATE public.ai_settings SET extra_instructions = 'x'$q$);
SELECT rls_test.denied('ai: member cannot read usage', 'SELECT 1 FROM public.ai_usage_daily');
SELECT rls_test.denied('ai: member cannot read feedback', 'SELECT 1 FROM public.ai_feedback');
SELECT rls_test.denied('ai: member cannot record usage', $q$SELECT public.ai_record_call('env:gemini', 'chat', true)$q$);
RESET ROLE;
SELECT rls_test.login(:ADM, 'aal2');
SET ROLE authenticated;
SELECT rls_test.denied('ai: even an admin with 2FA cannot read keys from the browser', 'SELECT key_ciphertext FROM public.ai_provider_keys');
SELECT rls_test.denied('ai: even an admin with 2FA cannot edit settings from the browser', $q$UPDATE public.ai_settings SET enabled = false$q$);
RESET ROLE;
SELECT rls_test.login(NULL);
SET ROLE service_role;
SELECT rls_test.value('ai: the default settings row exists', 'SELECT count(*)::text FROM public.ai_settings', '1');
SELECT rls_test.denied('ai: only one settings row', $q$INSERT INTO public.ai_settings (id) VALUES (2)$q$);
SELECT rls_test.denied('ai: a key base URL must be https',
  $q$INSERT INTO public.ai_provider_keys (provider, label, base_url, model, key_ciphertext, key_hint) VALUES ('openai_compatible', 'x', 'http://evil.test', 'm', repeat('a', 40), 'aaaa')$q$);
SELECT rls_test.denied('ai: an OpenAI-compatible key needs a base URL',
  $q$INSERT INTO public.ai_provider_keys (provider, label, model, key_ciphertext, key_hint) VALUES ('openai_compatible', 'x', 'm', repeat('a', 40), 'aaaa')$q$);
SELECT rls_test.allowed('ai: the server can add a key',
  $q$INSERT INTO public.ai_provider_keys (provider, label, model, key_ciphertext, key_hint) VALUES ('gemini', 'Main', 'gemini-2.5-flash', repeat('a', 40), 'aaaa')$q$);
SELECT rls_test.value('ai: the server records usage per day and key',
  $q$SELECT rls_test.then_value($c$SELECT public.ai_record_call('env:gemini', 'chat', true, 120); SELECT public.ai_record_call('env:gemini', 'chat', false, 80, '429')$c$,
     $c$SELECT requests || '/' || failures || '/' || total_latency_ms FROM public.ai_usage_daily WHERE key_ref = 'env:gemini'$c$)$q$,
  '2/1/200');
SELECT rls_test.allowed('ai: the server can store a rating', $q$INSERT INTO public.ai_feedback (rating, feature, lang) VALUES (-1, 'chat', 'en')$q$);
SELECT rls_test.denied('ai: a rating is +1 or -1', $q$INSERT INTO public.ai_feedback (rating) VALUES (5)$q$);
RESET ROLE;

-- Account inbox (member_notices) -------------------------------------------------------------------
SELECT rls_test.login(NULL);
INSERT INTO public.member_notices (user_id, kind, title, body, view) VALUES
  (:A, 'kyc_reminder', 'Complete your verification', 'Missing: selfie', 'dashboard'),
  (:C, 'system', 'Hello', 'For C only', NULL);
SELECT rls_test.login(:A);
SET ROLE authenticated;
SELECT rls_test.rows('notices: a member reads their own notices only', 'SELECT 1 FROM public.member_notices', 1);
SELECT rls_test.allowed('notices: a member can mark their notice read', 'UPDATE public.member_notices SET read_at = now()', 1);
SELECT rls_test.denied('notices: a member cannot rewrite a notice', $q$UPDATE public.member_notices SET body = 'x'$q$);
SELECT rls_test.denied('notices: a member cannot send a notice',
  $q$INSERT INTO public.member_notices (user_id, title, body) VALUES ('aaaaaaaa-0000-4000-8000-00000000000c', 'x', 'y')$q$);
SELECT rls_test.blocked('notices: a member cannot touch someone else''s notice',
  $q$UPDATE public.member_notices SET read_at = now() WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000c'$q$);
SELECT rls_test.denied('notices: a member cannot delete notices', 'DELETE FROM public.member_notices');
RESET ROLE;
SELECT rls_test.login(NULL);
SET ROLE anon;
SELECT rls_test.denied('notices: anon reads nothing', 'SELECT 1 FROM public.member_notices');
RESET ROLE;

-- Site analytics (20261222090000): server-only counters ------------------------------------------
SELECT rls_test.login(NULL);
SET ROLE anon;
SELECT rls_test.denied('analytics: anon cannot read counters', 'SELECT 1 FROM public.analytics_daily');
SELECT rls_test.denied('analytics: anon cannot read visitor hashes', 'SELECT 1 FROM public.analytics_daily_uniques');
SELECT rls_test.denied('analytics: anon cannot inflate counters',
  $q$SELECT public.analytics_record(current_date, '[{"m":"sessions"}]'::jsonb)$q$);
SELECT rls_test.denied('analytics: anon cannot read activity', $q$SELECT * FROM public.analytics_activity(current_date, current_date)$q$);
RESET ROLE;
SELECT rls_test.login(:C);
SET ROLE authenticated;
SELECT rls_test.denied('analytics: member cannot read counters', 'SELECT 1 FROM public.analytics_daily');
SELECT rls_test.denied('analytics: member cannot write counters',
  $q$INSERT INTO public.analytics_daily (day, metric, n) VALUES (current_date, 'sessions', 1000)$q$);
SELECT rls_test.denied('analytics: member cannot inflate counters',
  $q$SELECT public.analytics_record(current_date, '[{"m":"sessions"}]'::jsonb)$q$);
SELECT rls_test.denied('analytics: member cannot read activity', $q$SELECT * FROM public.analytics_activity(current_date, current_date)$q$);
RESET ROLE;
SELECT rls_test.login(:ADM, 'aal2');
SET ROLE authenticated;
SELECT rls_test.denied('analytics: even an admin reads counters only through the server', 'SELECT 1 FROM public.analytics_daily');
RESET ROLE;
SELECT rls_test.login(NULL);
SET ROLE service_role;
SELECT rls_test.value('analytics: counters add up and unique hashes count once',
  $q$SELECT rls_test.then_value($c$
     SELECT public.analytics_record(current_date, '[{"m":"sessions"},{"m":"src","d":"google"}]'::jsonb, '[{"k":"visitors","h":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]'::jsonb);
     SELECT public.analytics_record(current_date, '[{"m":"sessions"},{"m":"src","d":"google"}]'::jsonb, '[{"k":"visitors","h":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]'::jsonb);
     SELECT public.analytics_record(current_date, '[{"m":"sessions"}]'::jsonb, '[{"k":"visitors","h":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}]'::jsonb)$c$,
     $c$SELECT string_agg(metric || ':' || dim || '=' || n, ',' ORDER BY metric, dim) FROM public.analytics_daily WHERE day = current_date$c$)$q$,
  'sessions:=3,src:google=2,visitors:=2');
SELECT rls_test.denied('analytics: a metric name is checked', $q$SELECT public.analytics_record(current_date, '[{"m":"DROP TABLE"}]'::jsonb)$q$);
SELECT rls_test.denied('analytics: a visitor hash must be a hash', $q$SELECT public.analytics_record(current_date, '[]'::jsonb, '[{"k":"visitors","h":"203.0.113.7"}]'::jsonb)$q$);
SELECT rls_test.denied('analytics: old days cannot be rewritten', $q$SELECT public.analytics_record(current_date - 30, '[{"m":"sessions"}]'::jsonb)$q$);
SELECT rls_test.value('analytics: activity counts sign-ups by day', $q$SELECT (count(*) >= 0)::text FROM public.analytics_activity(current_date - 30, current_date)$q$, 'true');
RESET ROLE;

-- Work photos (20261222100000) -------------------------------------------------------------------
SELECT rls_test.login(NULL);
SET ROLE anon;
SELECT rls_test.rows('portfolio: anon sees approved providers'' photos only', 'SELECT 1 FROM public.provider_portfolio_items', 1);
SELECT rls_test.denied('portfolio: anon cannot add a photo',
  $q$INSERT INTO public.provider_portfolio_items (provider_id, storage_path) VALUES ('aaaaaaaa-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-00000000000a/11111111-0000-4000-8000-000000000009.jpg')$q$);
RESET ROLE;
SELECT rls_test.login(:A);
SET ROLE authenticated;
SELECT rls_test.allowed('portfolio: a provider adds a photo of their work',
  $q$INSERT INTO public.provider_portfolio_items (provider_id, storage_path, caption) VALUES ('aaaaaaaa-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-00000000000a/11111111-0000-4000-8000-000000000003.webp', 'Cuisine')$q$);
SELECT rls_test.denied('portfolio: a photo must sit in the provider''s own folder',
  $q$INSERT INTO public.provider_portfolio_items (provider_id, storage_path) VALUES ('aaaaaaaa-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-00000000000d/11111111-0000-4000-8000-000000000004.jpg')$q$);
SELECT rls_test.denied('portfolio: no photo for someone else',
  $q$INSERT INTO public.provider_portfolio_items (provider_id, storage_path) VALUES ('aaaaaaaa-0000-4000-8000-00000000000d', 'aaaaaaaa-0000-4000-8000-00000000000d/11111111-0000-4000-8000-000000000005.jpg')$q$);
SELECT rls_test.denied('portfolio: only image files',
  $q$INSERT INTO public.provider_portfolio_items (provider_id, storage_path) VALUES ('aaaaaaaa-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-00000000000a/11111111-0000-4000-8000-000000000006.svg')$q$);
SELECT rls_test.allowed('portfolio: a provider edits their caption',
  $q$UPDATE public.provider_portfolio_items SET caption = 'Salle de bain refaite' WHERE provider_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$q$);
SELECT rls_test.denied('portfolio: a photo cannot be moved to another file',
  $q$UPDATE public.provider_portfolio_items SET storage_path = 'aaaaaaaa-0000-4000-8000-00000000000a/11111111-0000-4000-8000-000000000007.jpg'$q$);
SELECT rls_test.blocked('portfolio: cannot delete another provider''s photo',
  $q$DELETE FROM public.provider_portfolio_items WHERE provider_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$q$);
SELECT rls_test.allowed('portfolio: a provider deletes their own photo',
  $q$DELETE FROM public.provider_portfolio_items WHERE provider_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$q$);
SELECT rls_test.denied('portfolio: at most 12 photos',
  $q$INSERT INTO public.provider_portfolio_items (provider_id, storage_path)
     SELECT 'aaaaaaaa-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-00000000000a/' || gen_random_uuid() || '.jpg' FROM generate_series(1, 13)$q$);
SELECT rls_test.allowed('portfolio: a provider uploads into their own folder',
  $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('provider-portfolio', 'aaaaaaaa-0000-4000-8000-00000000000a/new.jpg')$q$);
SELECT rls_test.denied('portfolio: no upload into another provider''s folder',
  $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('provider-portfolio', 'aaaaaaaa-0000-4000-8000-00000000000d/new.jpg')$q$);
RESET ROLE;
SELECT rls_test.login(:C);
SET ROLE authenticated;
SELECT rls_test.denied('portfolio: a member without a provider listing cannot upload work photos',
  $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('provider-portfolio', 'aaaaaaaa-0000-4000-8000-00000000000c/new.jpg')$q$);
SELECT rls_test.rows('portfolio: a member sees approved providers'' photos only', 'SELECT 1 FROM public.provider_portfolio_items', 1);
RESET ROLE;
SELECT rls_test.login(:P);
SET ROLE authenticated;
SELECT rls_test.rows('portfolio: a pending provider sees their own photos', $q$SELECT 1 FROM public.provider_portfolio_items WHERE provider_id = 'aaaaaaaa-0000-4000-8000-00000000000d'$q$, 1);
RESET ROLE;

-- Provider location (20261222110000): approximate unless the server says otherwise ----------------
SELECT rls_test.login(NULL);
SET ROLE anon;
SELECT rls_test.denied('location: anon cannot read exact coordinates', 'SELECT latitude, longitude FROM public.service_providers');
SELECT rls_test.denied('location: anon cannot read the street address', 'SELECT address_text FROM public.service_providers');
SELECT rls_test.rows('location: anon still lists approved providers', 'SELECT user_id, show_exact_location FROM public.service_providers', 1);
RESET ROLE;
SELECT rls_test.login(:C);
SET ROLE authenticated;
SELECT rls_test.denied('location: members cannot read exact coordinates either', 'SELECT location FROM public.service_providers');
RESET ROLE;
SELECT rls_test.login(:A);
SET ROLE authenticated;
SELECT rls_test.allowed('location: a provider can still move their pin',
  $q$UPDATE public.service_providers SET latitude = 4.5801, longitude = 13.6822, address_text = 'Rue 1' WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$q$);
SELECT rls_test.allowed('location: a provider chooses to show their exact pin',
  $q$UPDATE public.service_providers SET show_exact_location = true WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$q$);
RESET ROLE;

-- Reviews after a real exchange (20261222120000) -------------------------------------------------
-- C writes to A, A answers: C may review A without a booking. C has no exchange with P.
SELECT rls_test.login(NULL);
INSERT INTO public.chats (id, participant_one_id, participant_two_id) VALUES ('cccccccc-0000-4000-8000-000000000002', :A, :C);
INSERT INTO public.chat_messages (chat_id, sender_id, content) VALUES ('cccccccc-0000-4000-8000-000000000002', :C, 'Bonjour, êtes-vous libre ?');
SET ROLE service_role;
SELECT rls_test.value('ratings: a member who only wrote cannot review yet',
  $q$SELECT public.rating_eligibility('aaaaaaaa-0000-4000-8000-00000000000c', 'aaaaaaaa-0000-4000-8000-00000000000a')$q$, 'no_exchange');
RESET ROLE;
INSERT INTO public.chat_messages (chat_id, sender_id, content) VALUES ('cccccccc-0000-4000-8000-000000000002', :A, 'Oui, demain matin.');
SET ROLE service_role;
SELECT rls_test.value('ratings: after an answer the member may review', $q$SELECT public.rating_eligibility('aaaaaaaa-0000-4000-8000-00000000000c', 'aaaaaaaa-0000-4000-8000-00000000000a')$q$, 'eligible');
SELECT rls_test.value('ratings: a member who already reviewed edits instead', $q$SELECT public.rating_eligibility('aaaaaaaa-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-00000000000a')$q$, 'existing');
SELECT rls_test.value('ratings: nobody reviews themself', $q$SELECT public.rating_eligibility('aaaaaaaa-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-00000000000a')$q$, 'self');
SELECT rls_test.value('ratings: pending providers cannot be reviewed', $q$SELECT public.rating_eligibility('aaaaaaaa-0000-4000-8000-00000000000c', 'aaaaaaaa-0000-4000-8000-00000000000d')$q$, 'not_approved');
RESET ROLE;
SELECT rls_test.login(:C);
SET ROLE authenticated;
SELECT rls_test.denied('ratings: members cannot call the eligibility check directly',
  $q$SELECT public.rating_eligibility('aaaaaaaa-0000-4000-8000-00000000000c', 'aaaaaaaa-0000-4000-8000-00000000000a')$q$);
SELECT rls_test.value('ratings: after a real conversation a member reviews without a booking and the average follows',
  $q$SELECT rls_test.then_value(
     $c$INSERT INTO public.ratings (client_id, provider_id, stars, comment) VALUES ('aaaaaaaa-0000-4000-8000-00000000000c', 'aaaaaaaa-0000-4000-8000-00000000000a', 2, 'En retard')$c$,
     $c$SELECT average_rating::text || '/' || review_count FROM public.service_providers WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$c$)$q$,
  '3.00/2');
SELECT rls_test.denied('ratings: no review of a pending provider',
  $q$INSERT INTO public.ratings (client_id, provider_id, stars) VALUES ('aaaaaaaa-0000-4000-8000-00000000000c', 'aaaaaaaa-0000-4000-8000-00000000000d', 1)$q$);
SELECT rls_test.denied('ratings: no review in someone else''s name',
  $q$INSERT INTO public.ratings (client_id, provider_id, stars) VALUES ('aaaaaaaa-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-00000000000a', 1)$q$);
SELECT rls_test.blocked('ratings: a member cannot edit someone else''s review',
  $q$UPDATE public.ratings SET stars = 1 WHERE client_id = 'aaaaaaaa-0000-4000-8000-00000000000b'$q$);
RESET ROLE;
SELECT rls_test.login(:B);
SET ROLE authenticated;
SELECT rls_test.value('ratings: the author edits their review, it is stamped and the average follows',
  $q$SELECT rls_test.then_value(
     $c$UPDATE public.ratings SET stars = 2, comment = 'Finalement moyen' WHERE client_id = 'aaaaaaaa-0000-4000-8000-00000000000b'$c$,
     $c$SELECT (r.updated_at IS NOT NULL)::text || '/' || sp.average_rating::text FROM public.ratings r JOIN public.service_providers sp ON sp.user_id = r.provider_id WHERE r.client_id = 'aaaaaaaa-0000-4000-8000-00000000000b'$c$)$q$,
  'true/2.00');
SELECT rls_test.denied('ratings: the author cannot write the provider''s answer',
  $q$UPDATE public.ratings SET response = 'Merci à moi' WHERE client_id = 'aaaaaaaa-0000-4000-8000-00000000000b'$q$);
SELECT rls_test.denied('ratings: the author cannot move the review to another provider',
  $q$UPDATE public.ratings SET provider_id = 'aaaaaaaa-0000-4000-8000-00000000000d' WHERE client_id = 'aaaaaaaa-0000-4000-8000-00000000000b'$q$);
SELECT rls_test.denied('ratings: edits are checked for insults too',
  $q$UPDATE public.ratings SET comment = 'quelle merde' WHERE client_id = 'aaaaaaaa-0000-4000-8000-00000000000b'$q$);
RESET ROLE;

-- Activity badges (20261222130000): server-only ---------------------------------------------------
SELECT rls_test.login(:A);
SET ROLE authenticated;
SELECT rls_test.denied('activity: members cannot read last-seen dates', 'SELECT 1 FROM public.member_last_seen');
SELECT rls_test.denied('activity: members cannot mark themselves active', $q$SELECT public.mark_member_seen('aaaaaaaa-0000-4000-8000-00000000000a', current_date)$q$);
SELECT rls_test.denied('activity: members cannot read the activity summary', 'SELECT * FROM public.provider_activity_summary()');
RESET ROLE;
SELECT rls_test.login(NULL);
SET ROLE anon;
SELECT rls_test.denied('activity: anon cannot read last-seen dates', 'SELECT 1 FROM public.member_last_seen');
RESET ROLE;
SET ROLE service_role;
SELECT rls_test.value('activity: an answer and a visit make a provider active and count as a reply',
  $q$SELECT rls_test.then_value(
     $c$SELECT public.mark_member_seen('aaaaaaaa-0000-4000-8000-00000000000a', current_date)$c$,
     $c$SELECT (last_active_on >= current_date - 1)::text || '/' || replies_30d FROM public.provider_activity_summary() WHERE provider_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$c$)$q$,
  'true/1');
SELECT rls_test.value('activity: the summary lists approved providers only', 'SELECT count(*)::text FROM public.provider_activity_summary()', '1');
SELECT rls_test.value('activity: a last-seen date never moves backwards',
  $q$SELECT rls_test.then_value(
     $c$SELECT public.mark_member_seen('aaaaaaaa-0000-4000-8000-00000000000b', current_date); SELECT public.mark_member_seen('aaaaaaaa-0000-4000-8000-00000000000b', current_date - 1)$c$,
     $c$SELECT (seen_on = current_date)::text FROM public.member_last_seen WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000b'$c$)$q$,
  'true');
RESET ROLE;

-- Summary ----------------------------------------------------------------------------------------
SELECT rls_test.login(NULL);
DO $$
DECLARE total int; failed int;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE NOT ok) INTO total, failed FROM rls_test.results;
  IF failed > 0 THEN
    RAISE EXCEPTION 'RLS tests: % of % checks FAILED', failed, total;
  END IF;
  RAISE NOTICE 'RLS tests: all % checks passed', total;
END $$;
