-- Provider location on the profile map, private by default (finding F-39).
--
-- Before: anyone, signed in or not, could read every approved provider's exact coordinates and
-- street address straight from public.service_providers. Nothing in the app used them.
--
-- Now latitude, longitude, location and address_text are no longer readable through the API. The
-- provider still writes them (INSERT/UPDATE are unchanged). The map position comes from the server
-- (GET /api/providers/:id/location, service role), which returns:
--   - to the provider themself: the exact point and address;
--   - to a signed-in member, when the provider chose show_exact_location: the exact point and address;
--   - to everyone else: the centre of the ~1.1 km grid square the provider is in, no address.
-- show_exact_location (default false) is the provider's own choice, made from their dashboard.

ALTER TABLE public.service_providers
  ADD COLUMN IF NOT EXISTS show_exact_location boolean NOT NULL DEFAULT false;

REVOKE SELECT (latitude, longitude, location, address_text) ON public.service_providers FROM PUBLIC, anon, authenticated;
GRANT SELECT (show_exact_location) ON public.service_providers TO anon, authenticated;
GRANT UPDATE (show_exact_location) ON public.service_providers TO authenticated;

COMMENT ON COLUMN public.service_providers.show_exact_location IS
  'The provider chose to show their exact pin and address to signed-in members (default: approximate ~1 km area only).';
