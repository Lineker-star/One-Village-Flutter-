-- Members only: professional profiles, CVs and full company pages.
--
-- Anonymous visitors could read every professional profile, every published CV and every
-- company page. These are now for signed-in members only. Anonymous visitors keep what the public
-- job listings need: a company's id, name and logo.

-- professional_profiles: signed-in members only.
REVOKE SELECT ON public.professional_profiles FROM anon;
DROP POLICY IF EXISTS professional_profiles_select ON public.professional_profiles;
CREATE POLICY professional_profiles_select ON public.professional_profiles FOR SELECT TO authenticated
  USING (true);

-- companies: anonymous visitors see only the name and logo shown next to a job posting.
REVOKE SELECT ON public.companies FROM anon;
GRANT SELECT (id, name, logo_url) ON public.companies TO anon;

-- storage: anonymous visitors read only the public provider-media bucket. CVs of published
-- profiles are readable by signed-in members. Separate policies per role also keep the
-- professional_profiles lookup out of anonymous queries, which no longer may read that table.
DROP POLICY IF EXISTS objects_select ON storage.objects;
DROP POLICY IF EXISTS objects_select_anon ON storage.objects;
CREATE POLICY objects_select_anon ON storage.objects FOR SELECT TO anon
  USING (bucket_id = 'provider-media');
CREATE POLICY objects_select ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'provider-media'
    OR (bucket_id IN ('id-verification', 'provider-documents')
        AND ((storage.foldername(name))[1] = (SELECT auth.uid())::text OR (SELECT private.is_admin())))
    OR (bucket_id = 'provider-documents'  -- CVs attached to a published professional profile
        AND EXISTS (SELECT 1 FROM public.professional_profiles pp
                    WHERE pp.cv_url = objects.name
                      AND coalesce(pp.headline, '') <> '' AND coalesce(pp.bio, '') <> ''))
    OR (bucket_id = 'chat-images' AND private.is_chat_participant((storage.foldername(name))[1])));
