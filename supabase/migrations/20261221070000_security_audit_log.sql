-- Security audit log (Phase 9).
--
-- An append-only record of security-relevant changes, written only by triggers:
--   role_change               profiles.role changed
--   id_verification_decision  service_providers.verification_status / is_verified / rejection_reason changed
--   booking_status_change     bookings.status changed
--   account_deletion          a profile row was deleted (also fires when the auth user is deleted)
--
-- No API role can insert, change or delete rows, the service role included; UPDATE, DELETE and
-- TRUNCATE are refused by triggers as well. Admins who passed 2FA can read it. Entries keep ids and
-- the changed values only, never names, e-mails, phone numbers or ID numbers.

CREATE TABLE IF NOT EXISTS public.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  event text NOT NULL CHECK (event IN ('role_change', 'id_verification_decision',
                                       'booking_status_change', 'account_deletion')),
  actor_id uuid,     -- auth.uid() of the caller; NULL for the service role, the dashboard or SQL
  actor_role text,   -- JWT role of the caller (authenticated, service_role), or the database role
  entity_table text NOT NULL,
  entity_id text NOT NULL,
  old_value jsonb,
  new_value jsonb
);
-- No foreign keys on purpose: entries outlive the rows and accounts they describe.
CREATE INDEX IF NOT EXISTS audit_log_occurred_idx ON public.audit_log (occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_entity_idx ON public.audit_log (entity_table, entity_id);

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.audit_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.audit_log TO authenticated, service_role;

DROP POLICY IF EXISTS audit_log_select ON public.audit_log;
CREATE POLICY audit_log_select ON public.audit_log FOR SELECT TO authenticated
  USING ((SELECT private.is_admin()) AND (SELECT private.admin_mfa_satisfied()));
-- service_role bypasses RLS: the admin console reads the log through the server.

-- Append-only, even for roles that bypass grants.
CREATE OR REPLACE FUNCTION private.audit_log_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;

DROP TRIGGER IF EXISTS audit_log_no_update_delete ON public.audit_log;
CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION private.audit_log_append_only();
DROP TRIGGER IF EXISTS audit_log_no_truncate ON public.audit_log;
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON public.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION private.audit_log_append_only();

-- One writer for every audited table. SECURITY DEFINER so the insert works whoever made the change.
CREATE OR REPLACE FUNCTION private.audit_security_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event text;
  v_id text;
  v_old jsonb;
  v_new jsonb;
  v_claims jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
BEGIN
  IF TG_TABLE_NAME = 'profiles' AND TG_OP = 'UPDATE' THEN
    IF OLD.role IS NOT DISTINCT FROM NEW.role THEN RETURN NULL; END IF;
    v_event := 'role_change';
    v_id := NEW.id::text;
    v_old := jsonb_build_object('role', OLD.role);
    v_new := jsonb_build_object('role', NEW.role);
  ELSIF TG_TABLE_NAME = 'profiles' AND TG_OP = 'DELETE' THEN
    v_event := 'account_deletion';
    v_id := OLD.id::text;
    v_old := jsonb_build_object('role', OLD.role);
  ELSIF TG_TABLE_NAME = 'service_providers' THEN
    IF OLD.verification_status IS NOT DISTINCT FROM NEW.verification_status
       AND OLD.is_verified IS NOT DISTINCT FROM NEW.is_verified
       AND OLD.rejection_reason IS NOT DISTINCT FROM NEW.rejection_reason THEN
      RETURN NULL;
    END IF;
    v_event := 'id_verification_decision';
    v_id := NEW.user_id::text;
    v_old := jsonb_build_object('verification_status', OLD.verification_status, 'is_verified', OLD.is_verified,
                                'rejection_reason', OLD.rejection_reason);
    v_new := jsonb_build_object('verification_status', NEW.verification_status, 'is_verified', NEW.is_verified,
                                'rejection_reason', NEW.rejection_reason);
  ELSIF TG_TABLE_NAME = 'bookings' THEN
    IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NULL; END IF;
    v_event := 'booking_status_change';
    v_id := NEW.id::text;
    v_old := jsonb_build_object('status', OLD.status);
    v_new := jsonb_build_object('status', NEW.status);
  ELSE
    RETURN NULL;
  END IF;

  INSERT INTO public.audit_log (event, actor_id, actor_role, entity_table, entity_id, old_value, new_value)
  VALUES (v_event, nullif(v_claims ->> 'sub', '')::uuid, coalesce(v_claims ->> 'role', session_user::text),
          TG_TABLE_NAME, v_id, v_old, v_new);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.audit_security_event() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.audit_log_append_only() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS audit_role_change ON public.profiles;
CREATE TRIGGER audit_role_change AFTER UPDATE OF role ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.audit_security_event();
DROP TRIGGER IF EXISTS audit_account_deletion ON public.profiles;
CREATE TRIGGER audit_account_deletion AFTER DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.audit_security_event();
DROP TRIGGER IF EXISTS audit_id_verification ON public.service_providers;
CREATE TRIGGER audit_id_verification
  AFTER UPDATE OF verification_status, is_verified, rejection_reason ON public.service_providers
  FOR EACH ROW EXECUTE FUNCTION private.audit_security_event();
DROP TRIGGER IF EXISTS audit_booking_status ON public.bookings;
CREATE TRIGGER audit_booking_status AFTER UPDATE OF status ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION private.audit_security_event();
