-- Account inbox: messages from the One Village team to one member (for example "complete your
-- identity verification"). Shown in the app's notification centre on every device the member
-- signs in on, not only the device that was open when the message was sent.
--
-- Members read their own notices and can only mark them read. Notices are created by the server
-- (service role) from the admin console; members and the browser can never create or edit them.

CREATE TABLE IF NOT EXISTS public.member_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'system' CHECK (kind IN ('system', 'kyc_reminder')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  view text CHECK (view IS NULL OR view ~ '^[a-z_]{1,32}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  emailed_at timestamptz,
  created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS member_notices_user_idx ON public.member_notices (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS member_notices_kind_idx ON public.member_notices (kind, created_at DESC);
CREATE INDEX IF NOT EXISTS member_notices_created_by_idx ON public.member_notices (created_by);

ALTER TABLE public.member_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_notices FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.member_notices TO authenticated;
GRANT UPDATE (read_at) ON public.member_notices TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_notices TO service_role;

CREATE POLICY member_notices_select_own ON public.member_notices
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY member_notices_mark_read_own ON public.member_notices
  FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));

COMMENT ON TABLE public.member_notices IS 'Messages from the One Village team to one member. Members read their own and can only set read_at.';
