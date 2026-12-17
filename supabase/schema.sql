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
      'ai_referral',
      'job_view',
      'job_apply'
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
      'ai_referral',
      'job_view',
      'job_apply'
    )
    and char_length(target) between 1 and 160
    and char_length(session_id) between 3 and 64
  );

-- 2. Email subscribers (one-click unified brief subscribe + one-click unsubscribe)
create table if not exists public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (
    email ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' and char_length(email) <= 160
  ),
  list_preference text not null check (list_preference in ('Jobs', 'Forecast', 'Both')),
  role_tag text check (
    role_tag is null or role_tag in (
      'Student / Recent Grad',
      'Industry / Lab / R&D',
      'Hiring / Recruiter / HR',
      'Investor / Market Observer'
    )
  ),
  consent_timestamp timestamptz not null default now(),
  source_page text not null default '/' check (char_length(source_page) between 1 and 160),
  confirmed boolean not null default false,
  confirmed_at timestamptz,
  confirmation_token uuid not null default gen_random_uuid(),
  unsubscribe_token uuid not null default gen_random_uuid(),
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.newsletter_subscribers
  add column if not exists role_tag text;

alter table public.newsletter_subscribers
  drop constraint if exists newsletter_subscribers_role_tag_check;

alter table public.newsletter_subscribers
  add constraint newsletter_subscribers_role_tag_check check (
    role_tag is null or role_tag in (
      'Student / Recent Grad',
      'Industry / Lab / R&D',
      'Hiring / Recruiter / HR',
      'Investor / Market Observer'
    )
  );

create index if not exists idx_subscribers_confirm_token on public.newsletter_subscribers (confirmation_token);
create index if not exists idx_subscribers_unsub_token on public.newsletter_subscribers (unsubscribe_token);
create index if not exists idx_subscribers_active on public.newsletter_subscribers (confirmed, unsubscribed_at);

alter table public.newsletter_subscribers enable row level security;

revoke all on table public.newsletter_subscribers from anon, authenticated;
drop policy if exists "Allow anon insert unconfirmed subscriber" on public.newsletter_subscribers;

-- 3. Secure RPCs for one-click subscribe, optional role tagging, legacy token confirm & one-click unsubscribe
create or replace function public.subscribe_newsletter(
  p_email text,
  p_list_preference text default 'Both',
  p_source_page text default '/'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_pref text := 'Both';
  v_source text := left(coalesce(nullif(trim(p_source_page), ''), '/'), 160);
  v_existing public.newsletter_subscribers%rowtype;
begin
  if v_email !~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' or char_length(v_email) > 160 then
    return jsonb_build_object('ok', false, 'error', 'Please enter a valid email address.');
  end if;

  select * into v_existing from public.newsletter_subscribers where email = v_email;

  if not found then
    insert into public.newsletter_subscribers (email, list_preference, source_page, confirmed, confirmed_at)
    values (v_email, v_pref, v_source, true, now());
    return jsonb_build_object('ok', true, 'status', 'subscribed');
  end if;

  update public.newsletter_subscribers
  set
    list_preference = v_pref,
    consent_timestamp = now(),
    source_page = v_source,
    confirmed = true,
    confirmed_at = coalesce(confirmed_at, now()),
    unsubscribed_at = null
  where id = v_existing.id;

  if v_existing.confirmed and v_existing.unsubscribed_at is null then
    return jsonb_build_object('ok', true, 'status', 'already_subscribed');
  end if;

  return jsonb_build_object('ok', true, 'status', 'subscribed');
end;
$$;

create or replace function public.set_subscriber_role(
  p_email text,
  p_role_tag text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_role text := trim(coalesce(p_role_tag, ''));
begin
  if v_role not in (
    'Student / Recent Grad',
    'Industry / Lab / R&D',
    'Hiring / Recruiter / HR',
    'Investor / Market Observer'
  ) then
    return jsonb_build_object('ok', false, 'error', 'Invalid subscriber role tag.');
  end if;

  update public.newsletter_subscribers
  set role_tag = v_role
  where email = v_email
    and unsubscribed_at is null;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Subscriber not found.');
  end if;

  return jsonb_build_object('ok', true, 'role_tag', v_role);
end;
$$;

create or replace function public.set_subscriber_role_by_token(
  p_token uuid,
  p_role_tag text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := trim(coalesce(p_role_tag, ''));
begin
  if v_role not in (
    'Student / Recent Grad',
    'Industry / Lab / R&D',
    'Hiring / Recruiter / HR',
    'Investor / Market Observer'
  ) then
    return jsonb_build_object('ok', false, 'error', 'Invalid subscriber role tag.');
  end if;

  update public.newsletter_subscribers
  set role_tag = v_role
  where confirmation_token = p_token
    and unsubscribed_at is null;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Invalid or expired subscriber link.');
  end if;

  return jsonb_build_object('ok', true, 'role_tag', v_role);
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
revoke all on function public.set_subscriber_role(text, text) from public;
revoke all on function public.set_subscriber_role_by_token(uuid, text) from public;
revoke all on function public.confirm_subscription(uuid) from public;
revoke all on function public.unsubscribe_by_token(uuid) from public;
grant execute on function public.subscribe_newsletter(text, text, text) to anon, authenticated;
grant execute on function public.set_subscriber_role(text, text) to anon, authenticated;
grant execute on function public.set_subscriber_role_by_token(uuid, text) to anon, authenticated;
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

create or replace view public.v_job_ctr_30d as
select
  coalesce(nullif(meta->>'jobId', ''), target) as job_id,
  max(nullif(meta->>'title', '')) as title,
  max(nullif(meta->>'employer', '')) as employer,
  max(nullif(meta->>'clusterName', '')) as cluster_name,
  max(nullif(meta->>'roleFamily', '')) as role_family,
  count(*) filter (where event_type = 'job_view') as job_views,
  count(*) filter (where event_type = 'job_apply') as apply_clicks,
  case
    when count(*) filter (where event_type = 'job_view') > 0
      then round(
        (count(*) filter (where event_type = 'job_apply')::numeric /
          count(*) filter (where event_type = 'job_view')) * 100,
        1
      )
    else 0
  end as ctr_pct
from public.analytics_events
where event_type in ('job_view', 'job_apply')
  and created_at >= now() - interval '30 days'
group by 1
order by apply_clicks desc, job_views desc
limit 50;

revoke all on public.v_weekly_visitors_and_signups from anon, authenticated;
revoke all on public.v_top_searches_30d from anon, authenticated;
revoke all on public.v_top_clusters_clicked_30d from anon, authenticated;
revoke all on public.v_ai_tool_referrals_30d from anon, authenticated;
revoke all on public.v_job_ctr_30d from anon, authenticated;

-- 5. Historical UK Market Rollups & Individual Job Lifecycle History (Owner / Edge Function only)
create table if not exists public.market_daily_rollups (
  snapshot_date date not null,
  role_family text not null check (char_length(role_family) between 1 and 80),
  cluster_id text not null check (char_length(cluster_id) between 1 and 80),
  cluster_name text not null check (char_length(cluster_name) between 1 and 120),
  open_roles integer not null default 0 check (open_roles >= 0),
  entry_roles integer not null default 0 check (entry_roles >= 0),
  disclosed_pay_count integer not null default 0 check (disclosed_pay_count >= 0),
  median_salary_gbp integer check (median_salary_gbp is null or (median_salary_gbp between 10000 and 500000)),
  mean_days_open numeric(6,1) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (snapshot_date, role_family, cluster_id)
);

create index if not exists idx_market_daily_rollups_date on public.market_daily_rollups (snapshot_date desc);
create index if not exists idx_market_daily_rollups_family_date on public.market_daily_rollups (role_family, snapshot_date desc);
create index if not exists idx_market_daily_rollups_cluster_date on public.market_daily_rollups (cluster_id, snapshot_date desc);

alter table public.market_daily_rollups enable row level security;
revoke all on table public.market_daily_rollups from anon, authenticated;

create table if not exists public.job_listing_history (
  job_key text primary key check (char_length(job_key) between 1 and 200),
  source_id text not null check (char_length(source_id) between 1 and 160),
  title text not null check (char_length(title) between 1 and 240),
  employer text not null check (char_length(employer) between 1 and 160),
  cluster_id text not null check (char_length(cluster_id) between 1 and 80),
  cluster_name text not null check (char_length(cluster_name) between 1 and 120),
  role_family text not null check (char_length(role_family) between 1 and 80),
  sub_sector text not null default 'Biotech' check (char_length(sub_sector) between 1 and 80),
  seniority text not null default 'Mid' check (char_length(seniority) between 1 and 60),
  salary_min_gbp integer check (salary_min_gbp is null or (salary_min_gbp between 10000 and 500000)),
  salary_max_gbp integer check (salary_max_gbp is null or (salary_max_gbp between 10000 and 500000)),
  posted_source text not null default 'Direct Career Page' check (char_length(posted_source) between 1 and 80),
  apply_url text,
  first_seen_date date not null,
  last_seen_date date not null,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

create index if not exists idx_job_history_last_seen on public.job_listing_history (last_seen_date desc, first_seen_date desc);
create index if not exists idx_job_history_family_seen on public.job_listing_history (role_family, last_seen_date desc);
create index if not exists idx_job_history_cluster_seen on public.job_listing_history (cluster_id, last_seen_date desc);
create index if not exists idx_job_history_active on public.job_listing_history (is_active);

alter table public.job_listing_history enable row level security;
revoke all on table public.job_listing_history from anon, authenticated;

-- 6. Weekly Market Intelligence Posts, Safe View Counter & Graph Storage
create table if not exists public.intelligence_posts (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$' and char_length(slug) between 2 and 140),
  title text not null check (char_length(title) between 2 and 180),
  summary text check (summary is null or char_length(summary) <= 400),
  body text not null check (char_length(body) between 10 and 20000),
  image_url text,
  image_path text,
  published boolean not null default true,
  published_at timestamptz not null default now(),
  views integer not null default 0 check (views >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_intelligence_posts_published
  on public.intelligence_posts (published, published_at desc);

alter table public.intelligence_posts enable row level security;

revoke all on table public.intelligence_posts from anon, authenticated;
grant select on table public.intelligence_posts to anon, authenticated;

drop policy if exists "Allow public read of published intelligence posts" on public.intelligence_posts;
create policy "Allow public read of published intelligence posts"
  on public.intelligence_posts
  for select
  to anon, authenticated
  using (published = true and published_at <= now());

create or replace function public.increment_intelligence_post_view(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_views integer;
begin
  update public.intelligence_posts
  set views = views + 1
  where id = p_post_id
    and published = true
    and published_at <= now()
  returning views into v_views;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Post not found.');
  end if;

  return jsonb_build_object('ok', true, 'views', v_views);
end;
$$;

revoke all on function public.increment_intelligence_post_view(uuid) from public;
grant execute on function public.increment_intelligence_post_view(uuid) to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'intelligence-images',
  'intelligence-images',
  true,
  5242880,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public read intelligence images" on storage.objects;
create policy "Public read intelligence images"
  on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'intelligence-images');
