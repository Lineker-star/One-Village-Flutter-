-- Admin console hardening + persistent promoted ads. Idempotent: safe to run more than once.
--
-- 1. Two-factor enforcement in the database. Existing policies grant admin rights from
--    profiles.role = 'admin' alone, so a stolen admin password would be enough to read ID cards
--    through the Supabase API, whatever the admin UI asks for. The RESTRICTIVE policies below are
--    ANDed with every existing policy: an admin account must hold an aal2 session (password + TOTP).
--    Clients, providers and signed-out visitors are unaffected.

CREATE OR REPLACE FUNCTION public.admin_mfa_satisfied()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT auth.jwt()) ->> 'aal', '') = 'aal2'
      OR NOT EXISTS (
           SELECT 1 FROM public.profiles p
           WHERE p.id = (SELECT auth.uid()) AND p.role = 'admin'
         );
$$;

REVOKE ALL ON FUNCTION public.admin_mfa_satisfied() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_mfa_satisfied() TO anon, authenticated, service_role;

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
      AND c.relname NOT IN ('profiles', 'spatial_ref_sys')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Admins need 2FA" ON public.%I', t.relname);
    EXECUTE format(
      'CREATE POLICY "Admins need 2FA" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
         USING ((SELECT public.admin_mfa_satisfied())) WITH CHECK ((SELECT public.admin_mfa_satisfied()))',
      t.relname);
  END LOOP;
END $$;

-- profiles stays readable: the console reads the caller's own role before asking for the code.
DROP POLICY IF EXISTS "Admins need 2FA to insert" ON public.profiles;
CREATE POLICY "Admins need 2FA to insert" ON public.profiles AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.admin_mfa_satisfied()));
DROP POLICY IF EXISTS "Admins need 2FA to update" ON public.profiles;
CREATE POLICY "Admins need 2FA to update" ON public.profiles AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.admin_mfa_satisfied()));
DROP POLICY IF EXISTS "Admins need 2FA to delete" ON public.profiles;
CREATE POLICY "Admins need 2FA to delete" ON public.profiles AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.admin_mfa_satisfied()));

-- ID cards, CVs and other private files.
DROP POLICY IF EXISTS "Admins need 2FA" ON storage.objects;
CREATE POLICY "Admins need 2FA" ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.admin_mfa_satisfied())) WITH CHECK ((SELECT public.admin_mfa_satisfied()));

-- 2. Promoted ads, previously an in-memory array lost on every server restart.
--    No policies on purpose: only server.ts (service role) touches this table.
CREATE TABLE IF NOT EXISTS public.promoted_ads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES public.service_providers(user_id) ON DELETE CASCADE,
  media_url text NOT NULL,
  media_type text NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'video')),
  placement text NOT NULL DEFAULT 'home',
  budget_fcfa numeric NOT NULL CHECK (budget_fcfa > 0),
  start_date date NOT NULL,
  end_date date NOT NULL CHECK (end_date >= start_date),
  status text NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN ('pending_payment', 'pending_approval', 'approved', 'rejected')),
  rejection_reason text,
  payment_method text,
  payment_phone text,
  impressions integer NOT NULL DEFAULT 0,
  clicks integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.promoted_ads ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS promoted_ads_live_idx ON public.promoted_ads (status, end_date);
CREATE INDEX IF NOT EXISTS promoted_ads_provider_idx ON public.promoted_ads (provider_id);
