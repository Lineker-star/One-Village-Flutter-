-- A rejected provider who has fixed their file can put it back in the review queue.
--
-- Until now only an admin could change verification_status, so a rejected provider stayed rejected
-- until someone in the team happened to look again. public.request_provider_review() moves the
-- caller's OWN listing from 'rejected' to 'pending' (and clears the rejection reason), and nothing
-- else:
--   * never from 'pending' or 'approved' (it returns the current status unchanged);
--   * never for a suspended account (rejection_reason starting with "Compte suspendu");
--   * only when the identity verification is complete (same rule as private.provider_kyc_missing);
--   * is_verified stays false: approval is still an admin decision.
--
-- The verification-column guard keeps refusing every other change by a non-admin. Its one new
-- exception is unlocked only by a transaction-local setting that this function sets; PostgREST
-- clients cannot set it, and the guard re-checks the same conditions itself.

CREATE OR REPLACE FUNCTION private.protect_service_provider_verification_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  is_admin BOOLEAN;
BEGIN
  IF NEW.is_verified IS DISTINCT FROM OLD.is_verified
     OR NEW.verification_status IS DISTINCT FROM OLD.verification_status
     OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
  THEN
    -- The provider's own "check my file again" request (public.request_provider_review).
    IF current_setting('ov.provider_review_request', true) = 'on'
       AND OLD.user_id = (SELECT auth.uid())
       AND OLD.verification_status = 'rejected'
       AND NEW.verification_status = 'pending'
       AND NOT coalesce(OLD.is_verified, false)
       AND NOT coalesce(NEW.is_verified, false)
       AND NEW.rejection_reason IS NULL
       AND coalesce(OLD.rejection_reason, '') NOT LIKE 'Compte suspendu%'
       AND cardinality(private.provider_kyc_missing(NEW)) = 0
    THEN
      RETURN NEW;
    END IF;

    SELECT (profiles.role = 'admin') INTO is_admin
    FROM public.profiles
    WHERE profiles.id = auth.uid();

    IF is_admin IS NOT TRUE THEN
      RAISE EXCEPTION 'Only admins can change verification status, is_verified, or rejection_reason.'
        USING ERRCODE = '42501'; -- insufficient_privilege
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.request_provider_review()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  r public.service_providers;
  v_missing text[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO r FROM public.service_providers WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No provider listing for this account.' USING ERRCODE = 'P0002';
  END IF;
  IF r.verification_status <> 'rejected' THEN
    RETURN r.verification_status;
  END IF;
  IF coalesce(r.rejection_reason, '') LIKE 'Compte suspendu%' THEN
    RAISE EXCEPTION 'This account is suspended.' USING ERRCODE = '42501';
  END IF;
  v_missing := private.provider_kyc_missing(r);
  IF cardinality(v_missing) > 0 THEN
    RAISE EXCEPTION 'Identity verification required (missing: %).', array_to_string(v_missing, ', ')
      USING ERRCODE = '23514';
  END IF;

  PERFORM set_config('ov.provider_review_request', 'on', true);
  UPDATE public.service_providers
     SET verification_status = 'pending', is_verified = false, rejection_reason = NULL
   WHERE user_id = v_uid;
  PERFORM set_config('ov.provider_review_request', '', true);
  RETURN 'pending';
END;
$function$;

REVOKE ALL ON FUNCTION public.request_provider_review() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_provider_review() TO authenticated;

COMMENT ON FUNCTION public.request_provider_review() IS
  'A rejected provider with a complete identity verification puts their own listing back to pending. Approval stays an admin decision.';
