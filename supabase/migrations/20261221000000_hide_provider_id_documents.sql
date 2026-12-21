-- Security hardening: provider ID-card data is no longer readable through the public API.
--
-- Before: the SELECT policy on service_providers lets anyone (including anonymous visitors) read
-- every column of an approved provider's row, including id_card_number, id_card_front_url and
-- id_card_back_url. RLS filters rows, not columns, so the fix is column privileges:
--
--   * anon / authenticated keep SELECT on every column EXCEPT the three id_card_* columns;
--   * the provider (for their own row) and an admin who has passed 2FA (aal2) read them through
--     public.get_provider_id_documents(), a SECURITY DEFINER function with its own checks.
--
-- INSERT / UPDATE privileges are unchanged, so registration and the settings page still write these
-- columns. RLS policies are unchanged. service_role (server) keeps full access.
--
-- NOTE for future migrations: a column added to service_providers is NOT readable by anon /
-- authenticated until it is added to the GRANT below.

REVOKE SELECT ON public.service_providers FROM anon, authenticated;

GRANT SELECT (
  user_id, business_name, description_fr, description_en, banner_url, location, address_text,
  city, is_verified, verification_status, social_links, has_fixed_pricing, base_price, currency,
  created_at, neighborhood_id, latitude, longitude, rate_unit, languages, rejection_reason,
  cv_url, average_rating, review_count
) ON public.service_providers TO anon, authenticated;

-- Returns the ID documents for the given providers: each row only if the caller is that provider,
-- or the caller is an admin whose session passed the TOTP step (aal2).
CREATE OR REPLACE FUNCTION public.get_provider_id_documents(p_user_ids uuid[])
RETURNS TABLE (user_id uuid, id_card_number text, id_card_front_url text, id_card_back_url text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sp.user_id, sp.id_card_number::text, sp.id_card_front_url::text, sp.id_card_back_url::text
  FROM public.service_providers sp
  WHERE sp.user_id = ANY (p_user_ids)
    AND (SELECT auth.uid()) IS NOT NULL
    AND (
      sp.user_id = (SELECT auth.uid())
      OR (
        COALESCE((SELECT auth.jwt()) ->> 'aal', '') = 'aal2'
        AND EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = (SELECT auth.uid()) AND p.role = 'admin'
        )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.get_provider_id_documents(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_provider_id_documents(uuid[]) TO authenticated, service_role;
