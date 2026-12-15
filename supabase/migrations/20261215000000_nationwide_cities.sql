-- One Village goes nationwide: every user, listing, ad, company and job now belongs to a city/town
-- in Cameroon instead of being implicitly "Bertoua". Existing rows keep Bertoua (their real
-- location so far), new rows get whatever the user picked at sign-up / in the city picker.

-- 1. Profiles: where the user lives.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS city text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS neighborhood text;
UPDATE public.profiles SET city = 'Bertoua' WHERE city IS NULL;

-- 2. Listings that are location-bound.
ALTER TABLE public.community_ads ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT 'Bertoua';
ALTER TABLE public.companies     ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT 'Bertoua';
ALTER TABLE public.job_postings  ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT 'Bertoua';

-- service_providers.city already exists (default 'Bertoua'); make sure it's never null.
UPDATE public.service_providers SET city = 'Bertoua' WHERE city IS NULL OR btrim(city) = '';

-- 3. City lookups are now the primary discovery filter.
CREATE INDEX IF NOT EXISTS service_providers_city_idx ON public.service_providers (lower(city));
CREATE INDEX IF NOT EXISTS community_ads_city_idx     ON public.community_ads (lower(city));
CREATE INDEX IF NOT EXISTS job_postings_city_idx      ON public.job_postings (lower(city));
CREATE INDEX IF NOT EXISTS companies_city_idx         ON public.companies (lower(city));
CREATE INDEX IF NOT EXISTS profiles_city_idx          ON public.profiles (lower(city));

-- 4. Sign-up trigger: persist the city/neighborhood chosen on the registration form.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  requested_role TEXT;
  safe_role public.user_role;
  role_key_present BOOLEAN;
  requested_city TEXT;
BEGIN
  requested_role := NEW.raw_user_meta_data ->> 'role';
  IF requested_role IN ('client', 'provider') THEN
    safe_role := requested_role::public.user_role;
  ELSE
    safe_role := 'client';
  END IF;

  role_key_present := (COALESCE(NEW.raw_user_meta_data, '{}'::jsonb) ? 'role');

  -- Trim + cap length so arbitrary metadata can't bloat the column.
  requested_city := NULLIF(left(btrim(COALESCE(NEW.raw_user_meta_data ->> 'city', '')), 80), '');

  INSERT INTO public.profiles (id, role, full_name, phone, preferred_language, role_confirmed, city, neighborhood)
  VALUES (
    NEW.id,
    safe_role,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', ''),
    NEW.raw_user_meta_data ->> 'phone',
    COALESCE(NEW.raw_user_meta_data ->> 'preferred_language', 'fr'),
    COALESCE(role_key_present, FALSE),
    requested_city,
    NULLIF(left(btrim(COALESCE(NEW.raw_user_meta_data ->> 'neighborhood', '')), 80), '')
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$function$;
