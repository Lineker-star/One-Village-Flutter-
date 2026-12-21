-- Security hardening: administrators are invisible to everyone who is not an administrator.
--
-- Before: profiles.role was readable by anyone (RLS policies across the schema look it up as the
-- calling user, so 20261221010000 had to keep it), which listed every admin account by name.
--
-- Now:
--   1. public.is_admin() (SECURITY DEFINER) answers "is the caller an admin?" without the caller
--      needing to read profiles.role. Every policy that inlined
--        EXISTS (SELECT 1 FROM profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin')
--      is rewritten in place (ALTER POLICY — no policy is dropped) to call it instead.
--   2. SELECT on profiles.role is revoked from anon and authenticated. Each user still reads their
--      own role through get_my_profile().
--   3. Admin profile rows are hidden from non-admins (the profiles SELECT policy), and admins are
--      excluded from the public_provider_cards view, so their names never appear in the app.

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = (SELECT auth.uid()) AND p.role = 'admin'
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;

-- 1. Rewrite the inline admin checks (public and storage policies).
DO $$
DECLARE
  pol record;
  pattern constant text :=
    '\(EXISTS \( SELECT 1\s+FROM (public\.)?profiles\s+WHERE \(\(profiles\.id = auth\.uid\(\)\) AND \(profiles\.role = ''admin''::(public\.)?user_role\)\)\)\)';
  new_qual text;
  new_check text;
  stmt text;
BEGIN
  -- Deparse with public on the path so unqualified names re-parse to the same objects.
  PERFORM set_config('search_path', 'public', true);
  FOR pol IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE schemaname IN ('public', 'storage')
      AND (coalesce(qual, '') ~ pattern OR coalesce(with_check, '') ~ pattern)
  LOOP
    new_qual := regexp_replace(pol.qual, pattern, '(SELECT public.is_admin())', 'g');
    new_check := regexp_replace(pol.with_check, pattern, '(SELECT public.is_admin())', 'g');
    stmt := format('ALTER POLICY %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
    IF new_qual IS NOT NULL THEN stmt := stmt || format(' USING (%s)', new_qual); END IF;
    IF new_check IS NOT NULL THEN stmt := stmt || format(' WITH CHECK (%s)', new_check); END IF;
    EXECUTE stmt;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname IN ('public', 'storage')
      AND coalesce(qual, '') || coalesce(with_check, '') ~ 'profiles\.role'
  ) THEN
    RAISE EXCEPTION 'A policy still reads profiles.role directly; aborting so nothing is half-applied.';
  END IF;
END $$;

-- 2. Nobody but the server and the owner (get_my_profile) reads role.
REVOKE SELECT (role) ON public.profiles FROM anon, authenticated;

-- 3a. Admin rows are visible only to the admin themself and to other admins.
ALTER POLICY "Public profiles are readable by everyone" ON public.profiles
  USING (role <> 'admin' OR id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

-- 3b. Admins never appear in the public provider directory.
CREATE OR REPLACE VIEW public.public_provider_cards AS
SELECT
    sp.user_id AS provider_id,
    p.full_name AS provider_name,
    sp.business_name,
    sp.description_fr,
    sp.description_en,
    sp.banner_url,
    sp.city,
    sp.neighborhood_id,
    sp.has_fixed_pricing,
    sp.base_price,
    sp.currency,
    sp.rate_unit,
    sp.languages,
    sp.is_verified,
    sp.average_rating,
    sp.review_count,
    COALESCE(cat.category_slugs, ARRAY[]::TEXT[]) AS category_slugs,
    sp.created_at,
    COALESCE(cat.subcategories, ARRAY[]::TEXT[]) AS subcategories,
    COALESCE(cat.custom_descriptions, ARRAY[]::TEXT[]) AS custom_descriptions
FROM public.service_providers sp
JOIN public.profiles p ON p.id = sp.user_id
LEFT JOIN (
    SELECT
        ps.provider_id,
        array_agg(DISTINCT sc.slug) FILTER (WHERE sc.slug IS NOT NULL) AS category_slugs,
        array_agg(DISTINCT ps.subcategory) FILTER (WHERE ps.subcategory IS NOT NULL) AS subcategories,
        array_agg(DISTINCT ps.custom_description) FILTER (WHERE ps.custom_description IS NOT NULL) AS custom_descriptions
    FROM public.provider_services ps
    JOIN public.service_categories sc ON sc.id = ps.category_id
    GROUP BY ps.provider_id
) cat ON cat.provider_id = sp.user_id
WHERE (sp.is_verified = TRUE OR sp.verification_status = 'approved')
  AND p.role <> 'admin';
