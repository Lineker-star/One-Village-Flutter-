-- Site analytics for the admin console: visits, page views, downloads and installs.
--
-- Privacy by design: no cookies, no IP addresses, no user ids are stored. The server only adds
-- 1 to daily counters (analytics_daily). Unique visitors are counted with a keyed hash of
-- (day, IP, browser) or (day, member), computed on the server with a secret that changes every
-- day, so the same person can't be followed from one day to the next. Those hashes are kept
-- only long enough to count a day's uniques (analytics_daily_uniques, purged after 2 days).
--
-- Only the server (service role) reads or writes these tables. Members, visitors and the browser
-- have no access at all.

CREATE TABLE IF NOT EXISTS public.analytics_daily (
  day date NOT NULL,
  metric text NOT NULL CHECK (metric ~ '^[a-z_]{1,40}$'),
  dim text NOT NULL DEFAULT '' CHECK (char_length(dim) <= 80),
  n bigint NOT NULL DEFAULT 0 CHECK (n >= 0),
  PRIMARY KEY (day, metric, dim)
);

CREATE TABLE IF NOT EXISTS public.analytics_daily_uniques (
  day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('visitors', 'members')),
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{32}$'),
  PRIMARY KEY (day, kind, hash)
);

ALTER TABLE public.analytics_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_daily FORCE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_daily_uniques ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_daily_uniques FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.analytics_daily, public.analytics_daily_uniques FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.analytics_daily, public.analytics_daily_uniques TO service_role;

COMMENT ON TABLE public.analytics_daily IS 'Daily anonymous counters (visits, views, downloads, installs) by metric and dimension. Server only.';
COMMENT ON TABLE public.analytics_daily_uniques IS 'Daily-keyed hashes used only to count unique visitors and members per day; purged after 2 days. Server only.';

-- Records one event: adds 1 to each counter in p_items ([{"m": metric, "d": dim}, ...]) and, for
-- each hash in p_uniques ([{"k": "visitors"|"members", "h": hash}, ...]) not yet seen that day,
-- adds 1 to the matching unique counter. Also purges hashes older than 2 days.
CREATE OR REPLACE FUNCTION public.analytics_record(p_day date, p_items jsonb, p_uniques jsonb DEFAULT '[]'::jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  it jsonb;
  inserted int;
BEGIN
  IF p_day IS NULL OR p_day < current_date - 2 OR p_day > current_date + 1 THEN
    RAISE EXCEPTION 'analytics_record: day out of range';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 20
     OR jsonb_typeof(p_uniques) <> 'array' OR jsonb_array_length(p_uniques) > 2 THEN
    RAISE EXCEPTION 'analytics_record: bad input';
  END IF;

  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.analytics_daily AS a (day, metric, dim, n)
    VALUES (p_day, it->>'m', coalesce(it->>'d', ''), 1)
    ON CONFLICT (day, metric, dim) DO UPDATE SET n = a.n + 1;
  END LOOP;

  FOR it IN SELECT * FROM jsonb_array_elements(p_uniques) LOOP
    INSERT INTO public.analytics_daily_uniques (day, kind, hash)
    VALUES (p_day, it->>'k', it->>'h')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    IF inserted > 0 THEN
      INSERT INTO public.analytics_daily AS a (day, metric, dim, n)
      VALUES (p_day, it->>'k', '', 1)
      ON CONFLICT (day, metric, dim) DO UPDATE SET n = a.n + 1;
    END IF;
  END LOOP;

  DELETE FROM public.analytics_daily_uniques WHERE day < p_day - 2;
END;
$$;

-- Daily engagement counts from the app's own tables, for the admin console (server only).
-- Days are in Cameroon time. Admin accounts are left out of sign-ups.
CREATE OR REPLACE FUNCTION public.analytics_activity(p_from date, p_to date)
RETURNS TABLE (day date, metric text, n bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH b AS (
    SELECT (p_from::timestamp AT TIME ZONE 'Africa/Douala') AS t0,
           ((p_to + 1)::timestamp AT TIME ZONE 'Africa/Douala') AS t1
  )
  SELECT (x.created_at AT TIME ZONE 'Africa/Douala')::date, x.metric, count(*)::bigint
  FROM (
    SELECT p.created_at, 'signups'::text AS metric FROM public.profiles p, b
      WHERE p.created_at >= b.t0 AND p.created_at < b.t1 AND p.role IS DISTINCT FROM 'admin'
    UNION ALL
    SELECT sp.created_at, 'provider_signups' FROM public.profiles sp, b
      WHERE sp.created_at >= b.t0 AND sp.created_at < b.t1 AND sp.role = 'provider'
    UNION ALL
    SELECT m.created_at, 'messages' FROM public.chat_messages m, b WHERE m.created_at >= b.t0 AND m.created_at < b.t1
    UNION ALL
    SELECT c.created_at, 'chats' FROM public.chats c, b WHERE c.created_at >= b.t0 AND c.created_at < b.t1
    UNION ALL
    SELECT k.created_at, 'bookings' FROM public.bookings k, b WHERE k.created_at >= b.t0 AND k.created_at < b.t1
    UNION ALL
    SELECT r.created_at, 'reviews' FROM public.ratings r, b WHERE r.created_at >= b.t0 AND r.created_at < b.t1
    UNION ALL
    SELECT a.created_at, 'requests' FROM public.community_ads a, b WHERE a.created_at >= b.t0 AND a.created_at < b.t1
    UNION ALL
    SELECT j.created_at, 'jobs' FROM public.job_postings j, b WHERE j.created_at >= b.t0 AND j.created_at < b.t1
    UNION ALL
    SELECT ja.created_at, 'applications' FROM public.job_applications ja, b WHERE ja.created_at >= b.t0 AND ja.created_at < b.t1
    UNION ALL
    SELECT ps.created_at, 'push_subscriptions' FROM public.push_subscriptions ps, b WHERE ps.created_at >= b.t0 AND ps.created_at < b.t1
  ) x
  GROUP BY 1, 2
  UNION ALL
  -- One question can try several keys before one answers: count answers, not attempts.
  SELECT u.day, 'ai_answers', sum(u.requests - u.failures)::bigint
  FROM public.ai_usage_daily u
  WHERE u.day BETWEEN p_from AND p_to
  GROUP BY u.day;
$$;

REVOKE ALL ON FUNCTION public.analytics_record(date, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analytics_activity(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_record(date, jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.analytics_activity(date, date) TO service_role;
