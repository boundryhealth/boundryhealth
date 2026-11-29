-- Boundry UK (boundry.space) — Supabase Schema, RLS & Private Analytics Views
-- Paste this entire script into Supabase Dashboard -> SQL Editor -> New Query -> Run.
-- Security model:
--   * Client uses ONLY VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.
--   * Browser can INSERT anonymous events and subscribe, and invoke token-based confirm/unsubscribe RPCs.
--   * Browser CANNOT read analytics_events, newsletter_subscribers, or dashboard views.

create extension if not exists pgcrypto;

-- 1. Anonymous analytics events (no PII stored)
create table if not exists public.analytics_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  event_type text not null check (
    event_type in (
      'page_view',
      'search',
      'filter_change',
      'csv_export',
      'cluster_select',
      'ai_referral'
    )
  ),
  target text not null check (char_length(target) between 1 and 160),
  source_page text not null default '/' check (char_length(source_page) between 1 and 160),
  session_id text not null check (char_length(session_id) between 3 and 64),
  ai_referrer text check (ai_referrer is null or char_length(ai_referrer) <= 80),
  meta jsonb not null default '{}'::jsonb
);

create index if not exists idx_analytics_events_created_at on public.analytics_events (created_at desc);
create index if not exists idx_analytics_events_type on public.analytics_events (event_type);
create index if not exists idx_analytics_events_session on public.analytics_events (session_id);

alter table public.analytics_events enable row level security;

revoke all on table public.analytics_events from anon, authenticated;
grant insert on table public.analytics_events to anon, authenticated;

drop policy if exists "Allow anon insert-only analytics events" on public.analytics_events;
create policy "Allow anon insert-only analytics events"
  on public.analytics_events
  for insert
  to anon, authenticated
  with check (
    event_type in (
      'page_view',
      'search',
      'filter_change',
      'csv_export',
      'cluster_select',
      'ai_referral'
    )
    and char_length(target) between 1 and 160
    and char_length(session_id) between 3 and 64
  );

-- 2. Email subscribers (double opt-in + one-click unsubscribe)
create table if not exists public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (
    email ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' and char_length(email) <= 160
  ),
  list_preference text not null check (list_preference in ('Jobs', 'Forecast', 'Both')),
  consent_timestamp timestamptz not null default now(),
  source_page text not null default '/' check (char_length(source_page) between 1 and 160),
  confirmed boolean not null default false,
  confirmed_at timestamptz,
  confirmation_token uuid not null default gen_random_uuid(),
  unsubscribe_token uuid not null default gen_random_uuid(),
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_subscribers_confirm_token on public.newsletter_subscribers (confirmation_token);
create index if not exists idx_subscribers_unsub_token on public.newsletter_subscribers (unsubscribe_token);
create index if not exists idx_subscribers_active on public.newsletter_subscribers (confirmed, unsubscribed_at);

alter table public.newsletter_subscribers enable row level security;

revoke all on table public.newsletter_subscribers from anon, authenticated;
grant insert on table public.newsletter_subscribers to anon, authenticated;

drop policy if exists "Allow anon insert unconfirmed subscriber" on public.newsletter_subscribers;
create policy "Allow anon insert unconfirmed subscriber"
  on public.newsletter_subscribers
  for insert
  to anon, authenticated
  with check (
    confirmed = false
    and confirmed_at is null
    and unsubscribed_at is null
    and list_preference in ('Jobs', 'Forecast', 'Both')
  );

-- 3. Secure RPCs for double opt-in, preference update & one-click unsubscribe (without exposing emails)
create or replace function public.subscribe_newsletter(
  p_email text,
  p_list_preference text,
  p_source_page text default '/'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_pref text := case
    when p_list_preference in ('Jobs', 'Forecast', 'Both') then p_list_preference
    else 'Both'
  end;
  v_source text := left(coalesce(nullif(trim(p_source_page), ''), '/'), 160);
  v_existing public.newsletter_subscribers%rowtype;
begin
  if v_email !~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' or char_length(v_email) > 160 then
    return jsonb_build_object('ok', false, 'error', 'Please enter a valid email address.');
  end if;

  select * into v_existing from public.newsletter_subscribers where email = v_email;

  if not found then
    insert into public.newsletter_subscribers (email, list_preference, source_page, confirmed)
    values (v_email, v_pref, v_source, false);
    return jsonb_build_object('ok', true, 'status', 'pending_confirmation');
  end if;

  update public.newsletter_subscribers
  set
    list_preference = v_pref,
    consent_timestamp = now(),
    source_page = v_source,
    unsubscribed_at = null,
    confirmation_token = case when confirmed then confirmation_token else gen_random_uuid() end
  where id = v_existing.id;

  if v_existing.confirmed and v_existing.unsubscribed_at is null then
    return jsonb_build_object('ok', true, 'status', 'already_confirmed_updated');
  end if;

  return jsonb_build_object('ok', true, 'status', 'pending_confirmation');
end;
$$;

create or replace function public.confirm_subscription(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pref text;
begin
  update public.newsletter_subscribers
  set confirmed = true,
      confirmed_at = coalesce(confirmed_at, now()),
      unsubscribed_at = null
  where confirmation_token = p_token
  returning list_preference into v_pref;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Invalid or expired confirmation link.');
  end if;

  return jsonb_build_object('ok', true, 'list_preference', v_pref);
end;
$$;

create or replace function public.unsubscribe_by_token(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.newsletter_subscribers
  set unsubscribed_at = now()
  where unsubscribe_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Invalid unsubscribe link.');
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.subscribe_newsletter(text, text, text) from public;
revoke all on function public.confirm_subscription(uuid) from public;
revoke all on function public.unsubscribe_by_token(uuid) from public;
grant execute on function public.subscribe_newsletter(text, text, text) to anon, authenticated;
grant execute on function public.confirm_subscription(uuid) to anon, authenticated;
grant execute on function public.unsubscribe_by_token(uuid) to anon, authenticated;

-- 4. Private owner-only SQL dashboard views (run in Supabase SQL Editor; blocked from browser)
create or replace view public.v_weekly_visitors_and_signups as
with weekly_events as (
  select
    date_trunc('week', created_at)::date as week_start,
    count(*) filter (where event_type = 'page_view') as page_views,
    count(distinct session_id) as unique_visitors,
    count(*) filter (where event_type = 'csv_export') as csv_exports,
    count(*) filter (where event_type = 'search') as searches
  from public.analytics_events
  group by 1
),
weekly_signups as (
  select
    date_trunc('week', created_at)::date as week_start,
    count(*) as new_signups,
    count(*) filter (where confirmed and unsubscribed_at is null) as confirmed_signups
  from public.newsletter_subscribers
  group by 1
)
select
  coalesce(e.week_start, s.week_start) as week_start,
  coalesce(e.unique_visitors, 0) as unique_visitors,
  coalesce(e.page_views, 0) as page_views,
  coalesce(e.searches, 0) as searches,
  coalesce(e.csv_exports, 0) as csv_exports,
  coalesce(s.new_signups, 0) as new_signups,
  coalesce(s.confirmed_signups, 0) as confirmed_signups,
  case
    when coalesce(e.unique_visitors, 0) > 0
      then round((coalesce(s.new_signups, 0)::numeric / e.unique_visitors) * 100, 2)
    else 0
  end as signups_per_100_visitors
from weekly_events e
full outer join weekly_signups s on e.week_start = s.week_start
order by week_start desc;

create or replace view public.v_top_searches_30d as
select
  lower(trim(target)) as search_term,
  count(*) as search_count,
  count(distinct session_id) as unique_searchers
from public.analytics_events
where event_type = 'search'
  and created_at >= now() - interval '30 days'
group by 1
order by search_count desc
limit 25;

create or replace view public.v_top_clusters_clicked_30d as
select
  target as cluster_name,
  count(*) as clicks,
  count(distinct session_id) as unique_visitors
from public.analytics_events
where event_type = 'cluster_select'
  and created_at >= now() - interval '30 days'
group by 1
order by clicks desc
limit 20;

create or replace view public.v_ai_tool_referrals_30d as
select
  coalesce(ai_referrer, 'direct') as referrer_source,
  count(*) as visits,
  count(distinct session_id) as unique_visitors
from public.analytics_events
where event_type in ('page_view', 'ai_referral')
  and created_at >= now() - interval '30 days'
group by 1
order by visits desc;

revoke all on public.v_weekly_visitors_and_signups from anon, authenticated;
revoke all on public.v_top_searches_30d from anon, authenticated;
revoke all on public.v_top_clusters_clicked_30d from anon, authenticated;
revoke all on public.v_ai_tool_referrals_30d from anon, authenticated;
