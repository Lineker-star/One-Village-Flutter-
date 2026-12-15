-- Web Push (VAPID) device subscriptions. Written and read only by the server (service role) in
-- server.ts (/api/push/subscribe, /api/push/event, /api/admin/push/broadcast), so RLS is enabled
-- with no policies: the anon/authenticated roles cannot read anyone's endpoint keys.
create table if not exists public.push_subscriptions (
  endpoint    text primary key,
  p256dh      text,
  auth        text,
  user_id     uuid references public.profiles(id) on delete cascade,
  user_agent  text,
  city        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists push_subscriptions_user_id_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

-- In-app live alerts (booking requests / status changes) use Supabase Realtime; RLS on bookings
-- still limits each user to rows they are a party to.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'bookings'
  ) then
    alter publication supabase_realtime add table public.bookings;
  end if;
end $$;
