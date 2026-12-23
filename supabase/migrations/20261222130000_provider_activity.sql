-- Activity signals that give active providers more visibility: the "Actif cette semaine" and
-- "Répond vite" badges, and a boost in the default ordering.
--
--   * public.member_last_seen keeps one date per member: the last Cameroon day they opened the app
--     signed in (written by the server on the daily visit ping). A date only, no time, no device,
--     no history. Server-only: no API role can read or write it.
--   * public.provider_activity_summary() gives, per approved provider:
--       last_active_on  latest of: last app visit, last message sent, last booking received,
--                       last work photo added;
--       replies_30d     how many times they answered a member in the last 30 days;
--       median_reply_minutes  the typical time to answer (minutes) over those replies.
--     Service role only. The server turns it into coarse badges; the dates and times themselves are
--     never sent to the browser.

CREATE TABLE IF NOT EXISTS public.member_last_seen (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  seen_on date NOT NULL
);
ALTER TABLE public.member_last_seen ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_last_seen FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_last_seen FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_last_seen TO service_role;
COMMENT ON TABLE public.member_last_seen IS
  'Last day a member opened the app signed in (date only). Server-only; feeds the provider "active this week" badge.';

-- The server records "seen today" with one call; never moves a date backwards.
CREATE OR REPLACE FUNCTION public.mark_member_seen(p_user uuid, p_day date)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.member_last_seen (user_id, seen_on)
  SELECT p_user, p_day
  WHERE p_day BETWEEN current_date - 2 AND current_date + 1
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user)
  ON CONFLICT (user_id) DO UPDATE SET seen_on = GREATEST(public.member_last_seen.seen_on, EXCLUDED.seen_on);
$$;
REVOKE ALL ON FUNCTION public.mark_member_seen(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_member_seen(uuid, date) TO service_role;

CREATE OR REPLACE FUNCTION public.provider_activity_summary()
RETURNS TABLE (provider_id uuid, last_active_on date, replies_30d integer, median_reply_minutes numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH prov AS (
    SELECT sp.user_id FROM public.service_providers sp WHERE sp.verification_status = 'approved'
  ),
  msgs AS (
    SELECT m.chat_id, m.sender_id, m.created_at,
           lag(m.sender_id) OVER w AS prev_sender,
           lag(m.created_at) OVER w AS prev_at
      FROM public.chat_messages m
     WHERE m.created_at > now() - interval '31 days'
    WINDOW w AS (PARTITION BY m.chat_id ORDER BY m.created_at, m.id)
  ),
  replies AS (
    -- A provider's message that follows the other person's message: an answer.
    SELECT ms.sender_id AS provider_id,
           extract(epoch FROM (ms.created_at - ms.prev_at)) / 60.0 AS minutes
      FROM msgs ms
      JOIN prov ON prov.user_id = ms.sender_id
     WHERE ms.prev_sender IS NOT NULL AND ms.prev_sender <> ms.sender_id
       AND ms.created_at > now() - interval '30 days'
  ),
  reply_stats AS (
    SELECT r.provider_id, count(*)::integer AS n,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY r.minutes)::numeric AS median_min
      FROM replies r GROUP BY r.provider_id
  ),
  last_msg AS (
    SELECT m.sender_id AS provider_id, max(m.created_at) AS at
      FROM public.chat_messages m JOIN prov ON prov.user_id = m.sender_id
     WHERE m.created_at > now() - interval '31 days'
     GROUP BY m.sender_id
  ),
  last_booking AS (
    SELECT b.provider_id, max(b.created_at) AS at
      FROM public.bookings b JOIN prov ON prov.user_id = b.provider_id
     WHERE b.created_at > now() - interval '31 days'
     GROUP BY b.provider_id
  ),
  last_photo AS (
    SELECT pi.provider_id, max(pi.created_at) AS at
      FROM public.provider_portfolio_items pi JOIN prov ON prov.user_id = pi.provider_id
     GROUP BY pi.provider_id
  )
  SELECT prov.user_id,
         GREATEST(
           ls.seen_on,
           (lm.at AT TIME ZONE 'Africa/Douala')::date,
           (lb.at AT TIME ZONE 'Africa/Douala')::date,
           (lp.at AT TIME ZONE 'Africa/Douala')::date
         ),
         COALESCE(rs.n, 0),
         round(rs.median_min, 1)
    FROM prov
    LEFT JOIN public.member_last_seen ls ON ls.user_id = prov.user_id
    LEFT JOIN last_msg lm ON lm.provider_id = prov.user_id
    LEFT JOIN last_booking lb ON lb.provider_id = prov.user_id
    LEFT JOIN last_photo lp ON lp.provider_id = prov.user_id
    LEFT JOIN reply_stats rs ON rs.provider_id = prov.user_id;
$$;
REVOKE ALL ON FUNCTION public.provider_activity_summary() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_activity_summary() TO service_role;
