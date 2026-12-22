-- Members can rate a provider after a real exchange, not only after a completed booking.
--
-- Before: a review needed a completed booking. Production has never had a booking, so nobody could
-- leave a review. Most work is arranged in the chat or on WhatsApp.
--
-- Now a member may review a provider when at least one of these is true:
--   * they have a completed booking with the provider (as before); or
--   * they have a conversation with the provider in which both of them have written.
-- Rules that stay: never yourself; only approved providers; the provider may answer once.
-- New rules:
--   * One review per member and provider (UNIQUE client_id, provider_id). Production holds no
--     ratings, so the new constraint applies to everything. A second visit = edit the review.
--   * The author may edit their own stars and comment (updated_at is stamped); nothing else.
--   * The comment profanity check now also runs on edits, and the provider's average is recomputed
--     on edits and deletions too.
-- Eligibility is computed in one place, private.can_rate_provider(); the app asks the server, which
-- calls the service-role-only wrapper public.rating_eligibility().

ALTER TABLE public.ratings ALTER COLUMN booking_id DROP NOT NULL;
ALTER TABLE public.ratings ADD COLUMN IF NOT EXISTS updated_at timestamptz;
ALTER TABLE public.ratings ADD CONSTRAINT ratings_one_per_member_and_provider UNIQUE (client_id, provider_id);

-- Eligibility ------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.can_rate_provider(p_client uuid, p_provider uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_client IS NOT NULL AND p_provider IS NOT NULL AND p_client <> p_provider
    AND EXISTS (SELECT 1 FROM public.service_providers sp
                WHERE sp.user_id = p_provider AND sp.verification_status = 'approved')
    AND (
      EXISTS (SELECT 1 FROM public.bookings b
              WHERE b.client_id = p_client AND b.provider_id = p_provider AND b.status = 'completed')
      OR EXISTS (
        SELECT 1 FROM public.chats c
        WHERE ((c.participant_one_id = p_client AND c.participant_two_id = p_provider)
            OR (c.participant_one_id = p_provider AND c.participant_two_id = p_client))
          AND EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.chat_id = c.id AND m.sender_id = p_client)
          AND EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.chat_id = c.id AND m.sender_id = p_provider)
      )
    );
$$;
REVOKE ALL ON FUNCTION private.can_rate_provider(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.can_rate_provider(uuid, uuid) TO authenticated, service_role;

-- For the server: may this member review this provider, and how?
--   'existing' (they already have a review: edit it), 'eligible', 'no_exchange', 'self', 'not_approved'.
CREATE OR REPLACE FUNCTION public.rating_eligibility(p_client uuid, p_provider uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_client = p_provider THEN 'self'
    WHEN NOT EXISTS (SELECT 1 FROM public.service_providers sp
                     WHERE sp.user_id = p_provider AND sp.verification_status = 'approved') THEN 'not_approved'
    WHEN EXISTS (SELECT 1 FROM public.ratings r WHERE r.client_id = p_client AND r.provider_id = p_provider) THEN 'existing'
    WHEN private.can_rate_provider(p_client, p_provider) THEN 'eligible'
    ELSE 'no_exchange'
  END;
$$;
REVOKE ALL ON FUNCTION public.rating_eligibility(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rating_eligibility(uuid, uuid) TO service_role;

-- Policies ---------------------------------------------------------------------------------------
DROP POLICY IF EXISTS ratings_insert ON public.ratings;
CREATE POLICY ratings_insert ON public.ratings FOR INSERT TO authenticated
  WITH CHECK (
    client_id = (SELECT auth.uid())
    AND client_id <> provider_id
    AND private.can_rate_provider(client_id, provider_id)
    -- A booking, when given, must be the member's own completed booking with this provider.
    AND (booking_id IS NULL OR EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = ratings.booking_id AND b.client_id = (SELECT auth.uid())
        AND b.provider_id = ratings.provider_id AND b.status = 'completed'))
  );

DROP POLICY IF EXISTS ratings_update ON public.ratings;
CREATE POLICY ratings_update ON public.ratings FOR UPDATE TO authenticated
  USING (provider_id = (SELECT auth.uid()) OR client_id = (SELECT auth.uid()) OR (SELECT private.is_admin()))
  WITH CHECK (provider_id = (SELECT auth.uid()) OR client_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- Who may change what ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.enforce_rating_response_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (SELECT private.is_admin()) THEN
    RETURN NEW;
  END IF;

  IF NEW.client_id IS DISTINCT FROM OLD.client_id
     OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.booking_id IS DISTINCT FROM OLD.booking_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cet avis ne peut pas être déplacé.' USING ERRCODE = '42501';
  END IF;

  IF auth.uid() = OLD.client_id THEN
    -- The author edits their own stars and comment; the provider's answer stays as it is.
    IF NEW.response IS DISTINCT FROM OLD.response THEN
      RAISE EXCEPTION 'Seul le prestataire peut répondre à un avis.' USING ERRCODE = '42501';
    END IF;
    IF NEW.stars IS DISTINCT FROM OLD.stars OR NEW.comment IS DISTINCT FROM OLD.comment THEN
      NEW.updated_at := now();
    ELSE
      NEW.updated_at := OLD.updated_at;
    END IF;
    RETURN NEW;
  END IF;

  IF auth.uid() = OLD.provider_id THEN
    IF NEW.stars IS DISTINCT FROM OLD.stars OR NEW.comment IS DISTINCT FROM OLD.comment
       OR NEW.updated_at IS DISTINCT FROM OLD.updated_at THEN
      RAISE EXCEPTION 'Providers can only set their response text, not edit the review itself.' USING ERRCODE = '42501';
    END IF;
    IF OLD.response IS NOT NULL AND NEW.response IS DISTINCT FROM OLD.response THEN
      RAISE EXCEPTION 'A response has already been submitted for this rating and cannot be edited.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Only the author or the reviewed provider can change this rating.' USING ERRCODE = '42501';
END;
$$;

-- Profanity check on edits too.
DROP TRIGGER IF EXISTS trg_check_rating_comment_profanity ON public.ratings;
CREATE TRIGGER trg_check_rating_comment_profanity
  BEFORE INSERT OR UPDATE OF comment ON public.ratings
  FOR EACH ROW EXECUTE FUNCTION private.check_rating_comment_profanity();

-- Average and count follow inserts, star edits and deletions.
CREATE OR REPLACE FUNCTION private.recompute_provider_rating_stats()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_provider uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.provider_id ELSE NEW.provider_id END;
BEGIN
  UPDATE public.service_providers sp
     SET average_rating = COALESCE((SELECT round(avg(stars), 2) FROM public.ratings WHERE provider_id = target_provider), 5.0),
         review_count = (SELECT count(*) FROM public.ratings WHERE provider_id = target_provider)
   WHERE sp.user_id = target_provider;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_recompute_provider_rating_stats ON public.ratings;
CREATE TRIGGER trg_recompute_provider_rating_stats
  AFTER INSERT OR DELETE OR UPDATE OF stars ON public.ratings
  FOR EACH ROW EXECUTE FUNCTION private.recompute_provider_rating_stats();

COMMENT ON CONSTRAINT ratings_one_per_member_and_provider ON public.ratings IS
  'One review per member and provider; returning members edit their review.';
