-- Security hardening: phone numbers and referral data on profiles are no longer world-readable.
--
-- Before: "Public profiles are readable by everyone" (USING (true)) let anonymous visitors read
-- every column of every profile — phone, whatsapp_number, referral_code, referred_by, ...
-- The row policy stays (names and avatars are shown across the app); what each role can read is now
-- limited per column:
--
--   anon           id, role, full_name, avatar_url, bio, city, neighborhood, created_at
--   authenticated  the above + phone, whatsapp_number (signed-in members contact providers,
--                  ad posters and chat peers by phone / WhatsApp)
--   own row only   preferred_language, referral_code, referred_by, role_confirmed and everything
--                  else, through public.get_my_profile()
--
-- `role` stays readable: many RLS policies look up profiles.role as the calling user (including
-- anon), and they would fail with "permission denied" without it.
--
-- UPDATE privileges and the UPDATE policy are unchanged. service_role (server) keeps full access.
-- NOTE for future migrations: a new profiles column is NOT readable by anon / authenticated until it
-- is added to a GRANT below (or returned by get_my_profile(), which returns the whole row).

REVOKE SELECT ON public.profiles FROM anon, authenticated;

GRANT SELECT (id, role, full_name, avatar_url, bio, city, neighborhood, created_at)
  ON public.profiles TO anon, authenticated;

GRANT SELECT (phone, whatsapp_number) ON public.profiles TO authenticated;

-- The caller's own full profile row.
CREATE OR REPLACE FUNCTION public.get_my_profile()
RETURNS SETOF public.profiles
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.* FROM public.profiles p WHERE p.id = (SELECT auth.uid());
$$;

REVOKE ALL ON FUNCTION public.get_my_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_profile() TO authenticated, service_role;

-- Resolves a referral code (typed in at onboarding) to the referrer's id without making the
-- referral_code column readable. Signed-in members only.
CREATE OR REPLACE FUNCTION public.resolve_referral_code(p_code text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id FROM public.profiles p
  WHERE (SELECT auth.uid()) IS NOT NULL
    AND p.referral_code = upper(trim(p_code))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_referral_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_referral_code(text) TO authenticated, service_role;
