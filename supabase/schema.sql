-- ============================================================================
-- PostPay — Social Post-to-Earn Platform (Supabase PostgreSQL Schema)
-- Tables & RPCs are namespaced with `postpay_` so they coexist safely in
-- shared Supabase projects.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Advertiser Campaigns
-- ----------------------------------------------------------------------------
create table if not exists public.postpay_campaigns (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid references auth.users(id) on delete set null,
  advertiser_name text not null check (char_length(trim(advertiser_name)) >= 2),
  title text not null check (char_length(trim(title)) >= 3),
  target_url text not null check (target_url ~* '^https?://'),
  brief text not null default '',
  generation_prompt text not null default '',
  -- JSONB map of preferred social networks -> payout per post in INR (₹)
  -- Example: {"instagram": 120, "x": 65, "youtube": 240, "linkedin": 110}
  networks jsonb not null,
  total_budget numeric(12, 2) not null check (total_budget > 0),
  remaining_budget numeric(12, 2) not null check (remaining_budget >= 0 and remaining_budget <= total_budget),
  status text not null default 'active' check (status in ('active', 'paused', 'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_postpay_campaigns_status_created
  on public.postpay_campaigns (status, created_at desc);

-- ----------------------------------------------------------------------------
-- 2. Poster Payout Profiles (UPI Settings)
-- ----------------------------------------------------------------------------
create table if not exists public.postpay_poster_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete cascade,
  poster_key text unique not null check (char_length(trim(poster_key)) >= 4),
  full_name text not null check (char_length(trim(full_name)) >= 2),
  upi_id text not null check (upi_id ~* '^[a-z0-9._-]{2,128}@[a-z]{2,64}$'),
  upi_app text not null default 'Google Pay',
  phone text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_postpay_poster_profiles_key
  on public.postpay_poster_profiles (poster_key);

-- ----------------------------------------------------------------------------
-- 3. Poster Social Link Submissions & UPI Payout Ledger
-- ----------------------------------------------------------------------------
create table if not exists public.postpay_submissions (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.postpay_campaigns(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  poster_key text not null,
  poster_name text not null,
  poster_upi_id text not null check (poster_upi_id ~* '^[a-z0-9._-]{2,128}@[a-z]{2,64}$'),
  network text not null,
  post_url text not null check (post_url ~* '^https?://'),
  normalized_post_url text not null default '',
  payout_amount numeric(12, 2) not null check (payout_amount > 0),
  status text not null default 'pending' check (status in ('pending', 'approved', 'paid', 'rejected')),
  payout_ref text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  constraint uq_postpay_submission_campaign_post_url unique (campaign_id, post_url)
);

create index if not exists idx_postpay_submissions_campaign
  on public.postpay_submissions (campaign_id, created_at desc);

create index if not exists idx_postpay_submissions_poster_key
  on public.postpay_submissions (poster_key, created_at desc);

-- Global partial unique index: one canonical social post link can never be
-- submitted or paid twice across active/pending/approved/paid submissions.
create unique index if not exists uq_postpay_submissions_normalized_active
  on public.postpay_submissions (normalized_post_url)
  where status <> 'rejected' and normalized_post_url <> '';

-- ----------------------------------------------------------------------------
-- 3b. Canonical Social Post URL Normalizer (Anti-Duplicate / Anti-Double-Pay)
--     Strips tracking params (?igsh, ?s, ?si, ?utm_*), mobile subdomains,
--     protocol differences, trailing slashes, and normalizes platform aliases
--     (twitter.com -> x.com, youtu.be -> youtube.com, instagr.am -> instagram.com,
--     redd.it -> reddit.com, threads.com -> threads.net, telegram.me -> t.me).
-- ----------------------------------------------------------------------------
create or replace function public.postpay_normalize_post_url(p_url text)
returns text
language plpgsql
immutable
as $$
declare
  v_raw text;
  v_no_proto text;
  v_no_hash text;
  v_host text;
  v_path_query text;
  v_path text;
  v_query text;
  v_match text[];
begin
  v_raw := trim(coalesce(p_url, ''));
  if v_raw = '' then
    return '';
  end if;

  v_no_hash := split_part(v_raw, '#', 1);
  v_no_proto := regexp_replace(v_no_hash, '^https?://', '', 'i');

  if position('/' in v_no_proto) > 0 then
    v_host := lower(split_part(v_no_proto, '/', 1));
    v_path_query := substr(v_no_proto, position('/' in v_no_proto));
  else
    v_host := lower(v_no_proto);
    v_path_query := '/';
  end if;

  -- Strip common subdomains
  v_host := regexp_replace(v_host, '^(www\.|m\.|mobile\.|mbasic\.|old\.|new\.|amp\.|touch\.)+', '', 'i');

  v_path := split_part(v_path_query, '?', 1);
  v_query := case when position('?' in v_path_query) > 0 then split_part(v_path_query, '?', 2) else '' end;
  v_path := regexp_replace(v_path, '/+$', '');

  -- X / Twitter: canonicalize by numeric tweet status ID
  if v_host in ('x.com', 'twitter.com') then
    v_match := regexp_match(v_path, '/status(?:es)?/([0-9]+)', 'i');
    if v_match is not null then
      return 'x.com/status/' || v_match[1];
    end if;
    return 'x.com' || lower(v_path);
  end if;

  -- Instagram: canonicalize reel / reels / p / tv shortcode (case-sensitive shortcodes -> lowercase safe for dedup)
  if v_host in ('instagram.com', 'instagr.am') then
    v_match := regexp_match(v_path, '/(?:reel|reels|p|tv)/([A-Za-z0-9_-]+)', 'i');
    if v_match is not null then
      return 'instagram.com/' || v_match[1];
    end if;
    return 'instagram.com' || v_path;
  end if;

  -- YouTube / Shorts / youtu.be: canonicalize by video ID
  if v_host = 'youtu.be' then
    v_match := regexp_match(v_path, '^/([A-Za-z0-9_-]{6,})', 'i');
    if v_match is not null then
      return 'youtube.com/' || v_match[1];
    end if;
  elsif v_host = 'youtube.com' then
    v_match := regexp_match(v_path, '/(?:shorts|embed|live)/([A-Za-z0-9_-]{6,})', 'i');
    if v_match is not null then
      return 'youtube.com/' || v_match[1];
    end if;
    v_match := regexp_match(v_query, '(?:^|&)v=([A-Za-z0-9_-]{6,})', 'i');
    if v_match is not null then
      return 'youtube.com/' || v_match[1];
    end if;
    return 'youtube.com' || v_path;
  end if;

  -- Reddit / redd.it: canonicalize by submission ID
  if v_host = 'redd.it' then
    v_match := regexp_match(v_path, '^/([A-Za-z0-9]+)', 'i');
    if v_match is not null then
      return 'reddit.com/' || lower(v_match[1]);
    end if;
  elsif v_host = 'reddit.com' then
    v_match := regexp_match(v_path, '/comments/([A-Za-z0-9]+)', 'i');
    if v_match is not null then
      return 'reddit.com/' || lower(v_match[1]);
    end if;
    return 'reddit.com' || lower(v_path);
  end if;

  -- Threads alias
  if v_host in ('threads.net', 'threads.com') then
    return 'threads.net' || v_path;
  end if;

  -- Telegram alias
  if v_host in ('t.me', 'telegram.me', 'telegram.dog') then
    return 't.me' || lower(v_path);
  end if;

  -- Facebook: preserve meaningful fbid/story_fbid/v query params if present
  if v_host in ('facebook.com', 'fb.com', 'fb.watch') then
    v_match := regexp_match(v_query, '(?:^|&)(?:story_fbid|fbid|v)=([A-Za-z0-9_-]+)', 'i');
    if v_match is not null then
      return 'facebook.com' || lower(v_path) || '?id=' || v_match[1];
    end if;
    return 'facebook.com' || lower(v_path);
  end if;

  -- LinkedIn & generic URLs: strip tracking query params and trailing slash
  return v_host || v_path;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Updated-at Trigger
-- ----------------------------------------------------------------------------
create or replace function public.postpay_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_postpay_campaigns_updated_at on public.postpay_campaigns;
create trigger trg_postpay_campaigns_updated_at
  before update on public.postpay_campaigns
  for each row execute function public.postpay_set_updated_at();

drop trigger if exists trg_postpay_poster_profiles_updated_at on public.postpay_poster_profiles;
create trigger trg_postpay_poster_profiles_updated_at
  before update on public.postpay_poster_profiles
  for each row execute function public.postpay_set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Atomic RPC: Submit a Posted Social Link
-- ----------------------------------------------------------------------------
create or replace function public.postpay_submit_social_post(
  p_campaign_id uuid,
  p_poster_key text,
  p_poster_name text,
  p_poster_upi_id text,
  p_network text,
  p_post_url text
)
returns public.postpay_submissions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_campaign public.postpay_campaigns%rowtype;
  v_rate numeric(12, 2);
  v_clean_url text;
  v_norm_url text;
  v_clean_upi text;
  v_existing public.postpay_submissions%rowtype;
  v_submission public.postpay_submissions%rowtype;
begin
  v_clean_url := trim(p_post_url);
  v_clean_upi := lower(trim(p_poster_upi_id));

  if v_clean_upi !~* '^[a-z0-9._-]{2,128}@[a-z]{2,64}$' then
    raise exception 'Invalid UPI ID format. Use format like name@okaxis or name@ybl.';
  end if;

  if v_clean_url !~* '^https?://' then
    raise exception 'Posted link must start with http:// or https://';
  end if;

  v_norm_url := public.postpay_normalize_post_url(v_clean_url);
  if v_norm_url = '' then
    raise exception 'Enter a valid social post link.';
  end if;

  -- Check for duplicate canonical post link across all non-rejected submissions
  select * into v_existing
  from public.postpay_submissions
  where normalized_post_url = v_norm_url
    and status <> 'rejected'
  limit 1;

  if found then
    raise exception 'Duplicate link detected: this post has already been submitted (status: %). Same link cannot be paid twice.', v_existing.status;
  end if;

  select * into v_campaign
  from public.postpay_campaigns
  where id = p_campaign_id
  for share;

  if not found then
    raise exception 'Campaign not found.';
  end if;

  if v_campaign.status <> 'active' then
    raise exception 'This campaign is currently % and not accepting new posts.', v_campaign.status;
  end if;

  if not (v_campaign.networks ? p_network) then
    raise exception 'Selected social network (%) is not enabled for this campaign.', p_network;
  end if;

  v_rate := (v_campaign.networks ->> p_network)::numeric(12, 2);

  if v_rate is null or v_rate <= 0 then
    raise exception 'Invalid payout rate configured for %.', p_network;
  end if;

  if v_campaign.remaining_budget < v_rate then
    raise exception 'Campaign budget remaining (₹%) is lower than the ₹% payout for %.',
      v_campaign.remaining_budget, v_rate, p_network;
  end if;

  insert into public.postpay_submissions (
    campaign_id,
    user_id,
    poster_key,
    poster_name,
    poster_upi_id,
    network,
    post_url,
    normalized_post_url,
    payout_amount,
    status
  )
  values (
    p_campaign_id,
    auth.uid(),
    trim(p_poster_key),
    trim(p_poster_name),
    v_clean_upi,
    p_network,
    v_clean_url,
    v_norm_url,
    v_rate,
    'pending'
  )
  returning * into v_submission;

  return v_submission;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Atomic RPC: Review Submission & Deduct Budget Safely
--    p_action: 'approve' | 'pay' | 'reject'
-- ----------------------------------------------------------------------------
create or replace function public.postpay_review_submission(
  p_submission_id uuid,
  p_action text,
  p_payout_ref text default '',
  p_notes text default ''
)
returns public.postpay_submissions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.postpay_submissions%rowtype;
  v_campaign public.postpay_campaigns%rowtype;
  v_min_rate numeric(12, 2);
  v_new_remaining numeric(12, 2);
  v_new_campaign_status text;
begin
  if p_action not in ('approve', 'pay', 'reject') then
    raise exception 'Invalid action: %. Expected approve, pay, or reject.', p_action;
  end if;

  select * into v_sub
  from public.postpay_submissions
  where id = p_submission_id
  for update;

  if not found then
    raise exception 'Submission not found.';
  end if;

  select * into v_campaign
  from public.postpay_campaigns
  where id = v_sub.campaign_id
  for update;

  if p_action = 'reject' then
    if v_sub.status = 'paid' then
      raise exception 'Cannot reject a submission that has already been paid.';
    end if;

    if v_sub.status = 'approved' then
      update public.postpay_campaigns
      set remaining_budget = least(total_budget, remaining_budget + v_sub.payout_amount),
          status = case when status = 'completed' then 'active' else status end
      where id = v_campaign.id;
    end if;

    update public.postpay_submissions
    set status = 'rejected',
        notes = coalesce(nullif(trim(p_notes), ''), notes),
        reviewed_at = now()
    where id = v_sub.id
    returning * into v_sub;

    return v_sub;
  end if;

  if v_sub.status = 'paid' then
    raise exception 'This submission has already been paid and cannot be paid again.';
  elsif v_sub.status = 'rejected' then
    raise exception 'Rejected submissions cannot be approved or paid.';
  end if;

  -- Belt-and-suspenders guard: ensure no OTHER paid/approved row exists for the same normalized link
  if v_sub.normalized_post_url <> '' and exists (
    select 1 from public.postpay_submissions
    where normalized_post_url = v_sub.normalized_post_url
      and id <> v_sub.id
      and status in ('approved', 'paid')
  ) then
    raise exception 'Another submission for this exact post link has already been approved or paid.';
  end if;

  if v_sub.status = 'pending' then
    if v_campaign.remaining_budget < v_sub.payout_amount then
      raise exception 'Insufficient remaining campaign budget (₹%) to cover ₹% payout.',
        v_campaign.remaining_budget, v_sub.payout_amount;
    end if;

    v_new_remaining := v_campaign.remaining_budget - v_sub.payout_amount;

    select min(value::numeric) into v_min_rate
    from jsonb_each_text(v_campaign.networks);

    v_new_campaign_status := v_campaign.status;
    if v_min_rate is not null and v_new_remaining < v_min_rate then
      v_new_campaign_status := 'completed';
    end if;

    update public.postpay_campaigns
    set remaining_budget = v_new_remaining,
        status = v_new_campaign_status
    where id = v_campaign.id;
  end if;

  update public.postpay_submissions
  set status = case when p_action = 'pay' then 'paid' else 'approved' end,
      payout_ref = case when p_action = 'pay' then coalesce(nullif(trim(p_payout_ref), ''), payout_ref) else payout_ref end,
      notes = coalesce(nullif(trim(p_notes), ''), notes),
      reviewed_at = now()
  where id = v_sub.id
  returning * into v_sub;

  return v_sub;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. Row Level Security (RLS)
-- ----------------------------------------------------------------------------
alter table public.postpay_campaigns enable row level security;
alter table public.postpay_poster_profiles enable row level security;
alter table public.postpay_submissions enable row level security;

drop policy if exists "postpay_campaigns_select_all" on public.postpay_campaigns;
create policy "postpay_campaigns_select_all"
  on public.postpay_campaigns for select
  using (true);

drop policy if exists "postpay_campaigns_insert_all" on public.postpay_campaigns;
create policy "postpay_campaigns_insert_all"
  on public.postpay_campaigns for insert
  with check (true);

drop policy if exists "postpay_campaigns_update_all" on public.postpay_campaigns;
create policy "postpay_campaigns_update_all"
  on public.postpay_campaigns for update
  using (true)
  with check (true);

drop policy if exists "postpay_poster_profiles_select_all" on public.postpay_poster_profiles;
create policy "postpay_poster_profiles_select_all"
  on public.postpay_poster_profiles for select
  using (true);

drop policy if exists "postpay_poster_profiles_insert_all" on public.postpay_poster_profiles;
create policy "postpay_poster_profiles_insert_all"
  on public.postpay_poster_profiles for insert
  with check (true);

drop policy if exists "postpay_poster_profiles_update_all" on public.postpay_poster_profiles;
create policy "postpay_poster_profiles_update_all"
  on public.postpay_poster_profiles for update
  using (true)
  with check (true);

drop policy if exists "postpay_submissions_select_all" on public.postpay_submissions;
create policy "postpay_submissions_select_all"
  on public.postpay_submissions for select
  using (true);

drop policy if exists "postpay_submissions_insert_all" on public.postpay_submissions;
create policy "postpay_submissions_insert_all"
  on public.postpay_submissions for insert
  with check (true);

drop policy if exists "postpay_submissions_update_all" on public.postpay_submissions;
create policy "postpay_submissions_update_all"
  on public.postpay_submissions for update
  using (true)
  with check (true);

grant execute on function public.postpay_submit_social_post(uuid, text, text, text, text, text) to anon, authenticated;
grant execute on function public.postpay_review_submission(uuid, text, text, text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 8. Enable Supabase Realtime on PostPay Tables
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'postpay_campaigns'
  ) then
    alter publication supabase_realtime add table public.postpay_campaigns;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'postpay_submissions'
  ) then
    alter publication supabase_realtime add table public.postpay_submissions;
  end if;
end $$;

-- ============================================================================
-- PostPay — Referral System (0.5% Commission per Post) & PostPay Premium
-- ============================================================================

-- 1. Referral code generator (clean 6-char uppercase code: PP-XXXXXX)
create or replace function public.postpay_make_referral_code(p_seed text default '')
returns text
language plpgsql
set search_path = public, extensions
as $$
declare
  v_chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text := '';
  v_i int;
begin
  v_bytes := digest(coalesce(p_seed, '') || ':' || gen_random_uuid()::text || ':' || clock_timestamp()::text, 'sha256');
  for v_i in 0..5 loop
    v_code := v_code || substr(v_chars, (get_byte(v_bytes, v_i) % length(v_chars)) + 1, 1);
  end loop;
  return 'PP-' || v_code;
end;
$$;

-- 2. Extend postpay_poster_profiles with referral code, referrer link, and PostPay Premium
alter table public.postpay_poster_profiles
  add column if not exists referral_code text,
  add column if not exists referred_by_code text,
  add column if not exists referred_by_poster_key text,
  add column if not exists is_premium boolean not null default false,
  add column if not exists premium_since timestamptz;

-- Backfill existing profiles with unique referral codes
update public.postpay_poster_profiles
set referral_code = public.postpay_make_referral_code(poster_key)
where referral_code is null or trim(referral_code) = '';

create unique index if not exists uq_postpay_poster_profiles_referral_code
  on public.postpay_poster_profiles (referral_code)
  where referral_code is not null;

create index if not exists idx_postpay_poster_profiles_referred_by
  on public.postpay_poster_profiles (referred_by_poster_key);

-- Auto-assign referral_code on insert if omitted
create or replace function public.postpay_ensure_referral_code()
returns trigger
language plpgsql
as $$
declare
  v_try int := 0;
  v_cand text;
begin
  if new.referral_code is null or trim(new.referral_code) = '' then
    loop
      v_try := v_try + 1;
      v_cand := public.postpay_make_referral_code(coalesce(new.poster_key, '') || ':' || v_try::text);
      exit when not exists (
        select 1 from public.postpay_poster_profiles where referral_code = v_cand
      ) or v_try >= 10;
    end loop;
    new.referral_code := v_cand;
  else
    new.referral_code := upper(trim(new.referral_code));
  end if;
  return new;
end;
$$;

drop trigger if exists trg_postpay_poster_profiles_ref_code on public.postpay_poster_profiles;
create trigger trg_postpay_poster_profiles_ref_code
  before insert on public.postpay_poster_profiles
  for each row execute function public.postpay_ensure_referral_code();

-- 3. Extend postpay_submissions with Premium priority flag & referral metadata
alter table public.postpay_submissions
  add column if not exists is_premium_poster boolean not null default false,
  add column if not exists referred_by_poster_key text,
  add column if not exists referral_commission numeric(12, 2) not null default 0;

-- 4. Referral Earnings Ledger (0.5% per post by invited poster)
create table if not exists public.postpay_referral_earnings (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid unique not null references public.postpay_submissions(id) on delete cascade,
  campaign_id uuid not null references public.postpay_campaigns(id) on delete cascade,
  referrer_poster_key text not null,
  referrer_code text not null,
  referrer_name text not null default '',
  referrer_upi_id text not null default '',
  poster_key text not null,
  poster_name text not null default '',
  network text not null default '',
  post_payout_amount numeric(12, 2) not null check (post_payout_amount > 0),
  commission_rate numeric(6, 4) not null default 0.0050 check (commission_rate > 0 and commission_rate <= 0.25),
  commission_amount numeric(12, 2) not null check (commission_amount >= 0),
  status text not null default 'pending' check (status in ('pending', 'earned', 'paid', 'cancelled')),
  payout_ref text not null default '',
  created_at timestamptz not null default now(),
  earned_at timestamptz,
  paid_at timestamptz
);

create index if not exists idx_postpay_ref_earnings_referrer
  on public.postpay_referral_earnings (referrer_poster_key, created_at desc);

create index if not exists idx_postpay_ref_earnings_status
  on public.postpay_referral_earnings (status, created_at desc);

alter table public.postpay_referral_earnings enable row level security;

drop policy if exists "postpay_ref_earnings_select_all" on public.postpay_referral_earnings;
create policy "postpay_ref_earnings_select_all"
  on public.postpay_referral_earnings for select
  using (true);

drop policy if exists "postpay_ref_earnings_insert_all" on public.postpay_referral_earnings;
create policy "postpay_ref_earnings_insert_all"
  on public.postpay_referral_earnings for insert
  with check (true);

drop policy if exists "postpay_ref_earnings_update_all" on public.postpay_referral_earnings;
create policy "postpay_ref_earnings_update_all"
  on public.postpay_referral_earnings for update
  using (true)
  with check (true);

-- 5. RPC: Claim a referral code & unlock PostPay Premium (blocks self-referral)
create or replace function public.postpay_claim_referral(
  p_poster_key text,
  p_referral_code text
)
returns public.postpay_poster_profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := upper(trim(coalesce(p_referral_code, '')));
  v_key text := trim(coalesce(p_poster_key, ''));
  v_poster public.postpay_poster_profiles%rowtype;
  v_referrer public.postpay_poster_profiles%rowtype;
begin
  if v_code = '' then
    raise exception 'Enter a valid referral code (e.g. PP-XXXXXX).';
  end if;

  select * into v_poster
  from public.postpay_poster_profiles
  where poster_key = v_key
  for update;

  if not found then
    raise exception 'Save your UPI profile first to unlock PostPay Premium.';
  end if;

  if v_poster.referred_by_poster_key is not null and v_poster.referred_by_poster_key <> '' then
    if v_poster.referred_by_code = v_code then
      return v_poster;
    end if;
    raise exception 'Referral invite already claimed on your account.';
  end if;

  select * into v_referrer
  from public.postpay_poster_profiles
  where upper(referral_code) = v_code
  limit 1;

  if not found then
    raise exception 'Referral code % not found.', v_code;
  end if;

  if v_referrer.poster_key = v_poster.poster_key or lower(v_referrer.upi_id) = lower(v_poster.upi_id) then
    raise exception 'You cannot use your own referral code.';
  end if;

  update public.postpay_poster_profiles
  set referred_by_code = v_referrer.referral_code,
      referred_by_poster_key = v_referrer.poster_key,
      is_premium = true,
      premium_since = coalesce(premium_since, now())
  where id = v_poster.id
  returning * into v_poster;

  return v_poster;
end;
$$;

-- 6. Upgrade postpay_submit_social_post: attaches 0.5% referral commission & Premium flag atomically
drop function if exists public.postpay_submit_social_post(uuid, text, text, text, text, text);
create or replace function public.postpay_submit_social_post(
  p_campaign_id uuid,
  p_poster_key text,
  p_poster_name text,
  p_poster_upi_id text,
  p_network text,
  p_post_url text,
  p_referral_code text default ''
)
returns public.postpay_submissions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_campaign public.postpay_campaigns%rowtype;
  v_poster public.postpay_poster_profiles%rowtype;
  v_referrer public.postpay_poster_profiles%rowtype;
  v_rate numeric(12, 2);
  v_clean_url text;
  v_norm_url text;
  v_clean_upi text;
  v_clean_key text;
  v_clean_ref text;
  v_commission numeric(12, 2) := 0;
  v_is_premium boolean := false;
  v_ref_key text := null;
  v_existing public.postpay_submissions%rowtype;
  v_submission public.postpay_submissions%rowtype;
begin
  v_clean_url := trim(p_post_url);
  v_clean_upi := lower(trim(p_poster_upi_id));
  v_clean_key := trim(p_poster_key);
  v_clean_ref := upper(trim(coalesce(p_referral_code, '')));

  if v_clean_upi !~* '^[a-z0-9._-]{2,128}@[a-z]{2,64}$' then
    raise exception 'Invalid UPI ID format. Use format like name@okaxis or name@ybl.';
  end if;

  if v_clean_url !~* '^https?://' then
    raise exception 'Posted link must start with http:// or https://';
  end if;

  v_norm_url := public.postpay_normalize_post_url(v_clean_url);
  if v_norm_url = '' then
    raise exception 'Enter a valid social post link.';
  end if;

  select * into v_existing
  from public.postpay_submissions
  where normalized_post_url = v_norm_url
    and status <> 'rejected'
  limit 1;

  if found then
    raise exception 'Duplicate link detected: this post has already been submitted (status: %). Same link cannot be paid twice.', v_existing.status;
  end if;

  select * into v_campaign
  from public.postpay_campaigns
  where id = p_campaign_id
  for share;

  if not found then
    raise exception 'Campaign not found.';
  end if;

  if v_campaign.status <> 'active' then
    raise exception 'This campaign is currently % and not accepting new posts.', v_campaign.status;
  end if;

  if not (v_campaign.networks ? p_network) then
    raise exception 'Selected social network (%) is not enabled for this campaign.', p_network;
  end if;

  v_rate := (v_campaign.networks ->> p_network)::numeric(12, 2);

  if v_rate is null or v_rate <= 0 then
    raise exception 'Invalid payout rate configured for %.', p_network;
  end if;

  -- Check poster profile & bind referral code if supplied and unbound BEFORE budget check
  select * into v_poster
  from public.postpay_poster_profiles
  where poster_key = v_clean_key
  limit 1;

  if found then
    if (v_poster.referred_by_poster_key is null or v_poster.referred_by_poster_key = '') and v_clean_ref <> '' then
      begin
        v_poster := public.postpay_claim_referral(v_clean_key, v_clean_ref);
      exception when others then
        -- Invalid or self-referral code does not block submitting the post
        null;
      end;
    end if;

    v_is_premium := coalesce(v_poster.is_premium, false);

    if v_poster.referred_by_poster_key is not null and v_poster.referred_by_poster_key <> '' then
      select * into v_referrer
      from public.postpay_poster_profiles
      where poster_key = v_poster.referred_by_poster_key
      limit 1;

      if found and v_referrer.poster_key <> v_clean_key and lower(v_referrer.upi_id) <> v_clean_upi then
        v_ref_key := v_referrer.poster_key;
        v_commission := greatest(0.01, round(v_rate * 0.005, 2));
      end if;
    end if;
  end if;

  if v_campaign.remaining_budget < (v_rate + v_commission) then
    if v_commission > 0 then
      raise exception 'Campaign budget remaining (₹%) is lower than ₹% total (₹% payout + ₹% referral bonus) for %.',
        v_campaign.remaining_budget, (v_rate + v_commission), v_rate, v_commission, p_network;
    else
      raise exception 'Campaign budget remaining (₹%) is lower than the ₹% payout for %.',
        v_campaign.remaining_budget, v_rate, p_network;
    end if;
  end if;

  insert into public.postpay_submissions (
    campaign_id,
    user_id,
    poster_key,
    poster_name,
    poster_upi_id,
    network,
    post_url,
    normalized_post_url,
    payout_amount,
    status,
    is_premium_poster,
    referred_by_poster_key,
    referral_commission
  )
  values (
    p_campaign_id,
    auth.uid(),
    v_clean_key,
    trim(p_poster_name),
    v_clean_upi,
    p_network,
    v_clean_url,
    v_norm_url,
    v_rate,
    'pending',
    v_is_premium,
    v_ref_key,
    v_commission
  )
  returning * into v_submission;

  if v_ref_key is not null and v_commission > 0 then
    insert into public.postpay_referral_earnings (
      submission_id,
      campaign_id,
      referrer_poster_key,
      referrer_code,
      referrer_name,
      referrer_upi_id,
      poster_key,
      poster_name,
      network,
      post_payout_amount,
      commission_rate,
      commission_amount,
      status
    )
    values (
      v_submission.id,
      p_campaign_id,
      v_referrer.poster_key,
      coalesce(v_referrer.referral_code, ''),
      coalesce(v_referrer.full_name, ''),
      lower(coalesce(v_referrer.upi_id, '')),
      v_clean_key,
      trim(p_poster_name),
      p_network,
      v_rate,
      0.0050,
      v_commission,
      'pending'
    )
    on conflict (submission_id) do nothing;
  end if;

  return v_submission;
end;
$$;

-- 7. Upgrade postpay_review_submission: settles or cancels 0.5% referral commission atomically
create or replace function public.postpay_review_submission(
  p_submission_id uuid,
  p_action text,
  p_payout_ref text default '',
  p_notes text default ''
)
returns public.postpay_submissions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.postpay_submissions%rowtype;
  v_campaign public.postpay_campaigns%rowtype;
  v_min_rate numeric(12, 2);
  v_total_cost numeric(12, 2);
  v_new_remaining numeric(12, 2);
  v_new_campaign_status text;
begin
  if p_action not in ('approve', 'pay', 'reject') then
    raise exception 'Invalid action: %. Expected approve, pay, or reject.', p_action;
  end if;

  select * into v_sub
  from public.postpay_submissions
  where id = p_submission_id
  for update;

  if not found then
    raise exception 'Submission not found.';
  end if;

  select * into v_campaign
  from public.postpay_campaigns
  where id = v_sub.campaign_id
  for update;

  -- Total cost deducted from advertiser budget = poster payout + 0.5% referral bonus
  v_total_cost := v_sub.payout_amount + coalesce(v_sub.referral_commission, 0);

  if p_action = 'reject' then
    if v_sub.status = 'paid' then
      raise exception 'Cannot reject a submission that has already been paid.';
    end if;

    if v_sub.status = 'approved' then
      update public.postpay_campaigns
      set remaining_budget = least(total_budget, remaining_budget + v_total_cost),
          status = case when status = 'completed' then 'active' else status end
      where id = v_campaign.id;
    end if;

    update public.postpay_submissions
    set status = 'rejected',
        notes = coalesce(nullif(trim(p_notes), ''), notes),
        reviewed_at = now()
    where id = v_sub.id
    returning * into v_sub;

    update public.postpay_referral_earnings
    set status = 'cancelled'
    where submission_id = v_sub.id
      and status <> 'paid';

    return v_sub;
  end if;

  if v_sub.status = 'paid' then
    raise exception 'This submission has already been paid and cannot be paid again.';
  elsif v_sub.status = 'rejected' then
    raise exception 'Rejected submissions cannot be approved or paid.';
  end if;

  if v_sub.normalized_post_url <> '' and exists (
    select 1 from public.postpay_submissions
    where normalized_post_url = v_sub.normalized_post_url
      and id <> v_sub.id
      and status in ('approved', 'paid')
  ) then
    raise exception 'Another submission for this exact post link has already been approved or paid.';
  end if;

  if v_sub.status = 'pending' then
    if v_campaign.remaining_budget < v_total_cost then
      if coalesce(v_sub.referral_commission, 0) > 0 then
        raise exception 'Insufficient remaining campaign budget (₹%) to cover ₹% total (₹% payout + ₹% referral bonus).',
          v_campaign.remaining_budget, v_total_cost, v_sub.payout_amount, v_sub.referral_commission;
      else
        raise exception 'Insufficient remaining campaign budget (₹%) to cover ₹% payout.',
          v_campaign.remaining_budget, v_sub.payout_amount;
      end if;
    end if;

    v_new_remaining := v_campaign.remaining_budget - v_total_cost;

    select min(value::numeric) into v_min_rate
    from jsonb_each_text(v_campaign.networks);

    v_new_campaign_status := v_campaign.status;
    if v_min_rate is not null and v_new_remaining < v_min_rate then
      v_new_campaign_status := 'completed';
    end if;

    update public.postpay_campaigns
    set remaining_budget = v_new_remaining,
        status = v_new_campaign_status
    where id = v_campaign.id;
  end if;

  update public.postpay_submissions
  set status = case when p_action = 'pay' then 'paid' else 'approved' end,
      payout_ref = case when p_action = 'pay' then coalesce(nullif(trim(p_payout_ref), ''), payout_ref) else payout_ref end,
      notes = coalesce(nullif(trim(p_notes), ''), notes),
      reviewed_at = now()
  where id = v_sub.id
  returning * into v_sub;

  -- When the poster's post is paid, the referrer officially earns the 0.5% commission!
  if p_action = 'pay' then
    update public.postpay_referral_earnings
    set status = 'earned',
        earned_at = coalesce(earned_at, now())
    where submission_id = v_sub.id
      and status = 'pending';
  end if;

  return v_sub;
end;
$$;

-- 8. RPC: Mark a referral commission as paid out to the referrer's UPI
create or replace function public.postpay_pay_referral_earning(
  p_earning_id uuid,
  p_payout_ref text default ''
)
returns public.postpay_referral_earnings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.postpay_referral_earnings%rowtype;
begin
  select * into v_row
  from public.postpay_referral_earnings
  where id = p_earning_id
  for update;

  if not found then
    raise exception 'Referral earning not found.';
  end if;

  if v_row.status = 'cancelled' then
    raise exception 'Cancelled referral earnings cannot be paid.';
  elsif v_row.status = 'paid' then
    return v_row;
  elsif v_row.status <> 'earned' then
    raise exception 'Referral bonus can only be paid after the invited post is marked paid.';
  end if;

  update public.postpay_referral_earnings
  set status = 'paid',
      payout_ref = coalesce(nullif(trim(p_payout_ref), ''), payout_ref),
      earned_at = coalesce(earned_at, now()),
      paid_at = now()
  where id = v_row.id
  returning * into v_row;

  return v_row;
end;
$$;

-- 9. RPC: Lookup public invite preview by code (for invite landing banner)
create or replace function public.postpay_lookup_referral_code(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row record;
begin
  select referral_code, full_name
  into v_row
  from public.postpay_poster_profiles
  where upper(referral_code) = upper(trim(coalesce(p_code, '')))
  limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'referral_code', v_row.referral_code,
    'referrer_name', v_row.full_name
  );
end;
$$;

-- 10. RPC: Single-call referral dashboard summary for a poster
create or replace function public.postpay_get_referral_summary(p_poster_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_key text := trim(coalesce(p_poster_key, ''));
  v_invited_count int := 0;
  v_earned numeric(12, 2) := 0;
  v_paid numeric(12, 2) := 0;
  v_pending numeric(12, 2) := 0;
  v_earnings jsonb := '[]'::jsonb;
begin
  if v_key = '' then
    return jsonb_build_object(
      'invited_count', 0,
      'earned_amount', 0,
      'paid_amount', 0,
      'pending_amount', 0,
      'earnings', '[]'::jsonb
    );
  end if;

  select count(*) into v_invited_count
  from public.postpay_poster_profiles
  where referred_by_poster_key = v_key;

  select
    coalesce(sum(case when status in ('earned', 'paid') then commission_amount else 0 end), 0),
    coalesce(sum(case when status = 'paid' then commission_amount else 0 end), 0),
    coalesce(sum(case when status = 'pending' then commission_amount else 0 end), 0)
  into v_earned, v_paid, v_pending
  from public.postpay_referral_earnings
  where referrer_poster_key = v_key;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into v_earnings
  from (
    select
      e.id,
      e.submission_id,
      e.campaign_id,
      e.poster_name,
      e.network,
      e.post_payout_amount,
      e.commission_rate,
      e.commission_amount,
      e.status,
      e.payout_ref,
      e.created_at,
      e.earned_at,
      e.paid_at,
      c.advertiser_name,
      c.title as campaign_title
    from public.postpay_referral_earnings e
    left join public.postpay_campaigns c on c.id = e.campaign_id
    where e.referrer_poster_key = v_key
    order by e.created_at desc
    limit 60
  ) t;

  return jsonb_build_object(
    'invited_count', v_invited_count,
    'earned_amount', v_earned,
    'paid_amount', v_paid,
    'pending_amount', v_pending,
    'earnings', v_earnings
  );
end;
$$;

grant execute on function public.postpay_claim_referral(text, text) to anon, authenticated;
grant execute on function public.postpay_submit_social_post(uuid, text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.postpay_review_submission(uuid, text, text, text) to anon, authenticated;
grant execute on function public.postpay_pay_referral_earning(uuid, text) to anon, authenticated;
grant execute on function public.postpay_lookup_referral_code(text) to anon, authenticated;
grant execute on function public.postpay_get_referral_summary(text) to anon, authenticated;

-- ============================================================================
-- PostPay — Account Sign Up / Log In & Guest-to-User Data Migration
-- ============================================================================

alter table public.postpay_poster_profiles
  add column if not exists email text not null default '';

create index if not exists idx_postpay_poster_profiles_user_id
  on public.postpay_poster_profiles (user_id);

create index if not exists idx_postpay_campaigns_advertiser_id
  on public.postpay_campaigns (advertiser_id, created_at desc);

-- Atomically migrates any prior guest browser records (poster_key = p_guest_key)
-- to the newly signed-up / signed-in Supabase Auth account (auth.uid()).
create or replace function public.postpay_link_guest_account(
  p_guest_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_uid_text text;
  v_guest text := trim(coalesce(p_guest_key, ''));
  v_guest_prof public.postpay_poster_profiles%rowtype;
  v_user_prof public.postpay_poster_profiles%rowtype;
  v_subs_moved int := 0;
  v_refs_moved int := 0;
begin
  if v_uid is null then
    raise exception 'Authentication required to link account.';
  end if;

  v_uid_text := v_uid::text;
  if v_guest = '' or v_guest = v_uid_text then
    return jsonb_build_object('linked', false, 'reason', 'noop');
  end if;

  select * into v_guest_prof
  from public.postpay_poster_profiles
  where poster_key = v_guest
  for update;

  select * into v_user_prof
  from public.postpay_poster_profiles
  where user_id = v_uid or poster_key = v_uid_text
  for update;

  if v_guest_prof.id is not null and v_user_prof.id is null then
    update public.postpay_poster_profiles
    set user_id = v_uid,
        poster_key = v_uid_text
    where id = v_guest_prof.id;
  elsif v_guest_prof.id is not null and v_user_prof.id is not null then
    -- Merge Premium / referral binding if the signed-in profile did not have it yet
    update public.postpay_poster_profiles
    set is_premium = v_user_prof.is_premium or v_guest_prof.is_premium,
        premium_since = coalesce(v_user_prof.premium_since, v_guest_prof.premium_since),
        referred_by_code = coalesce(v_user_prof.referred_by_code, v_guest_prof.referred_by_code),
        referred_by_poster_key = coalesce(v_user_prof.referred_by_poster_key, v_guest_prof.referred_by_poster_key)
    where id = v_user_prof.id;

    delete from public.postpay_poster_profiles where id = v_guest_prof.id;
  end if;

  -- Migrate poster references on profiles that were referred by this guest
  update public.postpay_poster_profiles
  set referred_by_poster_key = v_uid_text
  where referred_by_poster_key = v_guest;

  -- Migrate submissions created under the guest poster_key
  update public.postpay_submissions
  set poster_key = v_uid_text,
      user_id = coalesce(user_id, v_uid)
  where poster_key = v_guest;
  get diagnostics v_subs_moved = row_count;

  update public.postpay_submissions
  set referred_by_poster_key = v_uid_text
  where referred_by_poster_key = v_guest;

  -- Migrate referral earnings ledger rows
  update public.postpay_referral_earnings
  set referrer_poster_key = v_uid_text
  where referrer_poster_key = v_guest;
  get diagnostics v_refs_moved = row_count;

  update public.postpay_referral_earnings
  set poster_key = v_uid_text
  where poster_key = v_guest;

  return jsonb_build_object(
    'linked', true,
    'submissions_moved', v_subs_moved,
    'referral_earnings_moved', v_refs_moved
  );
end;
$$;

grant execute on function public.postpay_link_guest_account(text) to authenticated;
