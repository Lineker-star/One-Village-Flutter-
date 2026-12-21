-- Provider identity verification (KYC): ID card front and back, a selfie and the device's GPS
-- location are required to offer services.
--
--   * A member registering as a provider must supply the ID number, both sides of the ID card, a
--     selfie and a GPS fix. The three images must be real files in the member's own folder of the
--     private id-verification bucket. The capture time is set by the database, not the client.
--   * An admin cannot approve a provider whose verification is incomplete. Admin-assisted
--     registrations made by the server (service role) are exempt and recorded in audit_log.
--   * Once a provider is approved, the identity fields can be completed (empty -> value) but not
--     replaced or cleared by the provider; changing a verified identity goes through an admin.
--   * The new columns are private like id_card_*: SELECT is granted per column on this table, so
--     they are not readable through the API. The owner and admins with 2FA read them through
--     get_provider_kyc().

ALTER TABLE public.service_providers
  ADD COLUMN IF NOT EXISTS selfie_url text,
  ADD COLUMN IF NOT EXISTS kyc_latitude double precision,
  ADD COLUMN IF NOT EXISTS kyc_longitude double precision,
  ADD COLUMN IF NOT EXISTS kyc_accuracy_m real,
  ADD COLUMN IF NOT EXISTS kyc_captured_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_providers_kyc_coords_check') THEN
    ALTER TABLE public.service_providers ADD CONSTRAINT service_providers_kyc_coords_check
      CHECK ((kyc_latitude IS NULL OR kyc_latitude BETWEEN -90 AND 90)
         AND (kyc_longitude IS NULL OR kyc_longitude BETWEEN -180 AND 180)
         AND (kyc_accuracy_m IS NULL OR kyc_accuracy_m BETWEEN 0 AND 100000)) NOT VALID;
  END IF;
END $$;

-- Explicit, although SELECT on this table is only ever granted per column.
REVOKE SELECT (selfie_url, kyc_latitude, kyc_longitude, kyc_accuracy_m, kyc_captured_at)
  ON public.service_providers FROM anon, authenticated;

CREATE OR REPLACE FUNCTION private.provider_kyc_missing(r public.service_providers)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN coalesce(btrim(r.id_card_number), '') = '' THEN 'id_number' END,
    CASE WHEN coalesce(r.id_card_front_url, '') = '' THEN 'id_front' END,
    CASE WHEN coalesce(r.id_card_back_url, '') = '' THEN 'id_back' END,
    CASE WHEN coalesce(r.selfie_url, '') = '' THEN 'selfie' END,
    CASE WHEN r.kyc_latitude IS NULL OR r.kyc_longitude IS NULL THEN 'gps' END
  ], NULL);
$$;

CREATE OR REPLACE FUNCTION private.enforce_provider_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_missing text[];
  v_path text;
BEGIN
  -- Approval: only with a complete verification, when an admin approves through the API.
  IF TG_OP = 'UPDATE' AND NEW.verification_status = 'approved'
     AND OLD.verification_status IS DISTINCT FROM 'approved'
     AND (SELECT auth.uid()) IS NOT NULL THEN
    v_missing := private.provider_kyc_missing(NEW);
    IF cardinality(v_missing) > 0 THEN
      RAISE EXCEPTION 'Verification incomplete (missing: %). Ask the provider to complete it before approval.',
        array_to_string(v_missing, ', ') USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Everything below applies to members acting on their own row (admins and the server are exempt).
  IF NOT private.is_regular_member() THEN
    RETURN NEW;
  END IF;

  -- GPS capture time comes from the database clock.
  IF NEW.kyc_latitude IS NOT NULL AND (TG_OP = 'INSERT'
      OR NEW.kyc_latitude IS DISTINCT FROM OLD.kyc_latitude
      OR NEW.kyc_longitude IS DISTINCT FROM OLD.kyc_longitude) THEN
    NEW.kyc_captured_at := now();
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.kyc_captured_at := OLD.kyc_captured_at;
  ELSE
    NEW.kyc_captured_at := NULL;
  END IF;

  -- The images must be files the member uploaded to their own private folder.
  FOREACH v_path IN ARRAY ARRAY[NEW.id_card_front_url, NEW.id_card_back_url, NEW.selfie_url] LOOP
    CONTINUE WHEN v_path IS NULL OR v_path = '';
    IF split_part(v_path, '/', 1) <> NEW.user_id::text
       OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'id-verification' AND o.name = v_path) THEN
      RAISE EXCEPTION 'Identity documents must be uploaded to your own private folder.' USING ERRCODE = '42501';
    END IF;
  END LOOP;

  IF TG_OP = 'INSERT' THEN
    v_missing := private.provider_kyc_missing(NEW);
    IF cardinality(v_missing) > 0 THEN
      RAISE EXCEPTION 'Identity verification required (missing: %).', array_to_string(v_missing, ', ')
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: never clear an identity field; once approved, never replace one.
  IF (OLD.id_card_number IS NOT NULL AND NEW.id_card_number IS NULL)
     OR (OLD.id_card_front_url IS NOT NULL AND NEW.id_card_front_url IS NULL)
     OR (OLD.id_card_back_url IS NOT NULL AND NEW.id_card_back_url IS NULL)
     OR (OLD.selfie_url IS NOT NULL AND NEW.selfie_url IS NULL)
     OR (OLD.kyc_latitude IS NOT NULL AND NEW.kyc_latitude IS NULL) THEN
    RAISE EXCEPTION 'Identity documents cannot be removed.' USING ERRCODE = '42501';
  END IF;
  IF OLD.verification_status = 'approved' AND (
        (OLD.id_card_number IS NOT NULL AND NEW.id_card_number IS DISTINCT FROM OLD.id_card_number)
     OR (OLD.id_card_front_url IS NOT NULL AND NEW.id_card_front_url IS DISTINCT FROM OLD.id_card_front_url)
     OR (OLD.id_card_back_url IS NOT NULL AND NEW.id_card_back_url IS DISTINCT FROM OLD.id_card_back_url)
     OR (OLD.selfie_url IS NOT NULL AND NEW.selfie_url IS DISTINCT FROM OLD.selfie_url)
     OR (OLD.kyc_latitude IS NOT NULL AND (NEW.kyc_latitude IS DISTINCT FROM OLD.kyc_latitude
                                           OR NEW.kyc_longitude IS DISTINCT FROM OLD.kyc_longitude))) THEN
    RAISE EXCEPTION 'A verified identity cannot be changed. Contact One Village support.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_provider_identity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.provider_kyc_missing(public.service_providers) FROM PUBLIC, anon, authenticated;

-- "trg_a_..." sorts before the other service_providers triggers, so it sees the client's values.
DROP TRIGGER IF EXISTS trg_a_enforce_provider_identity ON public.service_providers;
CREATE TRIGGER trg_a_enforce_provider_identity BEFORE INSERT OR UPDATE ON public.service_providers
  FOR EACH ROW EXECUTE FUNCTION private.enforce_provider_identity();

-- Owner, or an admin whose session passed 2FA: the full verification record, and what is missing.
CREATE OR REPLACE FUNCTION public.get_provider_kyc(p_user_ids uuid[])
RETURNS TABLE (
  user_id uuid,
  id_card_number text,
  id_card_front_url text,
  id_card_back_url text,
  selfie_url text,
  kyc_latitude double precision,
  kyc_longitude double precision,
  kyc_accuracy_m real,
  kyc_captured_at timestamptz,
  listed_latitude double precision,
  listed_longitude double precision,
  missing text[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sp.user_id, sp.id_card_number::text, sp.id_card_front_url, sp.id_card_back_url, sp.selfie_url,
         sp.kyc_latitude, sp.kyc_longitude, sp.kyc_accuracy_m, sp.kyc_captured_at,
         sp.latitude::double precision, sp.longitude::double precision,
         private.provider_kyc_missing(sp)
  FROM public.service_providers sp
  WHERE sp.user_id = ANY (p_user_ids)
    AND (SELECT auth.uid()) IS NOT NULL
    AND (sp.user_id = (SELECT auth.uid())
         OR ((SELECT private.is_admin()) AND coalesce((SELECT auth.jwt()) ->> 'aal', '') = 'aal2'));
$$;

REVOKE ALL ON FUNCTION public.get_provider_kyc(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_provider_kyc(uuid[]) TO authenticated, service_role;

-- Storage: a verified provider's ID images and selfie cannot be overwritten (same path, new bytes)
-- or deleted, except by an admin. Before approval the provider can still retake them.
CREATE OR REPLACE FUNCTION private.kyc_file_locked(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.service_providers sp
    WHERE sp.verification_status = 'approved'
      AND p_name IN (sp.id_card_front_url, sp.id_card_back_url, sp.selfie_url));
$$;
REVOKE ALL ON FUNCTION private.kyc_file_locked(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.kyc_file_locked(text) TO authenticated, service_role;

DROP POLICY IF EXISTS objects_kyc_locked_update ON storage.objects;
CREATE POLICY objects_kyc_locked_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'id-verification' OR (SELECT private.is_admin()) OR NOT private.kyc_file_locked(name));
DROP POLICY IF EXISTS objects_kyc_locked_delete ON storage.objects;
CREATE POLICY objects_kyc_locked_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'id-verification' OR (SELECT private.is_admin()) OR NOT private.kyc_file_locked(name));
