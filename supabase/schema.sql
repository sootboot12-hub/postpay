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
