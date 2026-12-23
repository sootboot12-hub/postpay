-- ============================================================================
-- tunl.ac (PostPay) — Dedicated `tunl` Schema & Account Isolation Migration
-- Separates all tunl.ac data, functions, and account records into the `tunl`
-- PostgreSQL schema inside the shared Supabase project, leaving `public`
-- exclusively for bibo.run.
--
-- Also enforces tamper-proof `app_metadata.app = 'tunl'` + `tunl.accounts`
-- membership so bibo.run sessions (anonymous OR future real accounts) and raw
-- GoTrue signups can never access tunl.ac data or RPCs.
-- ============================================================================

-- 1. Create dedicated `tunl` schema
create schema if not exists tunl;

-- 2. Tag existing tunl.ac users in auth.users with tamper-proof app_metadata
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"app": "tunl"}'::jsonb
where coalesce(is_anonymous, false) = false
  and lower(coalesce(email, '')) like '%@u.tunl.ac'
  and coalesce(raw_app_meta_data ->> 'app', '') <> 'tunl';

-- 3. Dedicated tunl.ac account registry inside the `tunl` schema
create table if not exists tunl.accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null check (username ~ '^[a-z0-9_][a-z0-9._]{2,23}$'),
  email text unique not null check (lower(email) like '%@u.tunl.ac'),
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  last_login_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_tunl_accounts_username
  on tunl.accounts (lower(username));

-- Backfill existing @u.tunl.ac users into tunl.accounts
insert into tunl.accounts (user_id, username, email, created_at, last_login_at)
select
  u.id,
  coalesce(
    nullif(lower(trim(u.raw_user_meta_data ->> 'username')), ''),
    split_part(lower(u.email), '@', 1)
  ),
  lower(u.email),
  coalesce(u.created_at, now()),
  u.last_sign_in_at
from auth.users u
where coalesce(u.is_anonymous, false) = false
  and lower(coalesce(u.email, '')) like '%@u.tunl.ac'
on conflict (user_id) do update
  set email = excluded.email,
      last_login_at = coalesce(excluded.last_login_at, tunl.accounts.last_login_at),
      updated_at = now();

-- 4. Atomically move & rename all PostPay tables from `public` -> `tunl` (zero data loss)
do $$
begin
  if to_regclass('public.postpay_campaigns') is not null and to_regclass('tunl.campaigns') is null then
    alter table public.postpay_campaigns set schema tunl;
    alter table tunl.postpay_campaigns rename to campaigns;
  end if;

  if to_regclass('public.postpay_poster_profiles') is not null and to_regclass('tunl.poster_profiles') is null then
    alter table public.postpay_poster_profiles set schema tunl;
    alter table tunl.postpay_poster_profiles rename to poster_profiles;
  end if;

  if to_regclass('public.postpay_submissions') is not null and to_regclass('tunl.submissions') is null then
    alter table public.postpay_submissions set schema tunl;
    alter table tunl.postpay_submissions rename to submissions;
  end if;

  if to_regclass('public.postpay_referral_earnings') is not null and to_regclass('tunl.referral_earnings') is null then
    alter table public.postpay_referral_earnings set schema tunl;
    alter table tunl.postpay_referral_earnings rename to referral_earnings;
  end if;

  if to_regclass('public.postpay_auth_guards') is not null and to_regclass('tunl.auth_guards') is null then
    alter table public.postpay_auth_guards set schema tunl;
    alter table tunl.postpay_auth_guards rename to auth_guards;
  end if;
end $$;

-- 5. Core helper functions inside `tunl` schema

-- Strictly true ONLY for an active tunl.ac account (blocks bibo.run anon users,
-- future bibo.run real users, suspended accounts, and raw GoTrue signups).
create or replace function tunl.is_real_user()
returns boolean
language sql
stable
security definer
set search_path = tunl
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and lower(coalesce(auth.jwt() ->> 'email', '')) like '%@u.tunl.ac'
     and exists (
       select 1
       from tunl.accounts a
       where a.user_id = auth.uid()
         and a.status = 'active'
     );
$$;

create or replace function tunl.set_updated_at()
returns trigger
language plpgsql
set search_path = tunl
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function tunl.normalize_post_url(p_url text)
returns text
language plpgsql
immutable
set search_path = tunl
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

  v_host := regexp_replace(v_host, '^(www\.|m\.|mobile\.|mbasic\.|old\.|new\.|amp\.|touch\.)+', '', 'i');

  v_path := split_part(v_path_query, '?', 1);
  v_query := case when position('?' in v_path_query) > 0 then split_part(v_path_query, '?', 2) else '' end;
  v_path := regexp_replace(v_path, '/+$', '');

  if v_host in ('x.com', 'twitter.com') then
    v_match := regexp_match(v_path, '/status(?:es)?/([0-9]+)', 'i');
    if v_match is not null then
      return 'x.com/status/' || v_match[1];
    end if;
    return 'x.com' || lower(v_path);
  end if;

  if v_host in ('instagram.com', 'instagr.am') then
    v_match := regexp_match(v_path, '/(?:reel|reels|p|tv)/([A-Za-z0-9_-]+)', 'i');
    if v_match is not null then
      return 'instagram.com/' || v_match[1];
    end if;
    return 'instagram.com' || v_path;
  end if;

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

  if v_host in ('threads.net', 'threads.com') then
    return 'threads.net' || v_path;
  end if;

  if v_host in ('t.me', 'telegram.me', 'telegram.dog') then
    return 't.me' || lower(v_path);
  end if;

  if v_host in ('facebook.com', 'fb.com', 'fb.watch') then
    v_match := regexp_match(v_query, '(?:^|&)(?:story_fbid|fbid|v)=([A-Za-z0-9_-]+)', 'i');
    if v_match is not null then
      return 'facebook.com' || lower(v_path) || '?id=' || v_match[1];
    end if;
    return 'facebook.com' || lower(v_path);
  end if;

  return v_host || v_path;
end;
$$;

create or replace function tunl.make_referral_code(p_seed text default '')
returns text
language plpgsql
set search_path = tunl, extensions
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

create or replace function tunl.ensure_referral_code()
returns trigger
language plpgsql
security definer
set search_path = tunl, extensions
as $$
declare
  v_try int := 0;
  v_cand text;
begin
  if new.referral_code is null or trim(new.referral_code) = '' then
    loop
      v_try := v_try + 1;
      v_cand := tunl.make_referral_code(coalesce(new.poster_key, '') || ':' || v_try::text);
      exit when not exists (
        select 1 from tunl.poster_profiles where referral_code = v_cand
      ) or v_try >= 10;
    end loop;
    new.referral_code := v_cand;
  else
    new.referral_code := upper(trim(new.referral_code));
  end if;
  return new;
end;
$$;

create or replace function tunl.guard_poster_profile()
returns trigger
language plpgsql
set search_path = tunl
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.user_id := auth.uid();
      new.poster_key := auth.uid()::text;
      new.is_premium := false;
      new.premium_since := null;
      new.referred_by_code := null;
      new.referred_by_poster_key := null;
    elsif tg_op = 'UPDATE' then
      new.user_id := old.user_id;
      new.poster_key := old.poster_key;
      new.referral_code := old.referral_code;
      new.is_premium := old.is_premium;
      new.premium_since := old.premium_since;
      new.referred_by_code := old.referred_by_code;
      new.referred_by_poster_key := old.referred_by_poster_key;
    end if;
  end if;
  return new;
end;
$$;

create or replace function tunl.guard_campaign_write()
returns trigger
language plpgsql
set search_path = tunl
as $$
declare
  v_spent numeric(12, 2);
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      if not tunl.is_real_user() then
        raise exception 'Log in to create an ad.';
      end if;
      new.advertiser_id := auth.uid();
      new.remaining_budget := new.total_budget;
      if new.status not in ('active', 'paused') then
        new.status := 'active';
      end if;
    elsif tg_op = 'UPDATE' then
      if not tunl.is_real_user() or old.advertiser_id is distinct from auth.uid() then
        raise exception 'You can only edit your own ads.';
      end if;
      new.advertiser_id := old.advertiser_id;
      v_spent := greatest(0, old.total_budget - old.remaining_budget);
      if new.total_budget < v_spent then
        raise exception 'Total budget cannot be lower than ₹% already spent.', v_spent;
      end if;
      new.remaining_budget := round((new.total_budget - v_spent)::numeric, 2);
    end if;
  end if;
  return new;
end;
$$;

-- 6. Client & Advertiser RPCs inside `tunl` schema

create or replace function tunl.lookup_referral_code(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = tunl
as $$
declare
  v_row record;
begin
  select referral_code, full_name
  into v_row
  from tunl.poster_profiles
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

create or replace function tunl.check_duplicate_post_url(p_url text)
returns jsonb
language plpgsql
stable
security definer
set search_path = tunl
as $$
declare
  v_norm text;
  v_status text;
begin
  if not tunl.is_real_user() then
    raise exception 'Authentication required.';
  end if;

  v_norm := tunl.normalize_post_url(p_url);
  if v_norm = '' then
    return null;
  end if;

  select status into v_status
  from tunl.submissions
  where normalized_post_url = v_norm
    and status <> 'rejected'
  limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object('duplicate', true, 'status', v_status);
end;
$$;

create or replace function tunl.claim_referral(
  p_poster_key text,
  p_referral_code text
)
returns tunl.poster_profiles
language plpgsql
security definer
set search_path = tunl
as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  v_code text := upper(trim(coalesce(p_referral_code, '')));
  v_poster tunl.poster_profiles%rowtype;
  v_referrer tunl.poster_profiles%rowtype;
begin
  if not tunl.is_real_user() then
    raise exception 'Please log in to claim an invite code.';
  end if;

  v_key := v_uid::text;

  if v_code = '' then
    raise exception 'Enter a valid referral code (e.g. PP-XXXXXX).';
  end if;

  select * into v_poster
  from tunl.poster_profiles
  where user_id = v_uid or poster_key = v_key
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
  from tunl.poster_profiles
  where upper(referral_code) = v_code
  limit 1;

  if not found then
    raise exception 'Referral code % not found.', v_code;
  end if;

  if v_referrer.user_id = v_uid
     or v_referrer.poster_key = v_poster.poster_key
     or lower(v_referrer.upi_id) = lower(v_poster.upi_id) then
    raise exception 'You cannot use your own referral code.';
  end if;

  update tunl.poster_profiles
  set referred_by_code = v_referrer.referral_code,
      referred_by_poster_key = v_referrer.poster_key,
      is_premium = true,
      premium_since = coalesce(premium_since, now())
  where id = v_poster.id
  returning * into v_poster;

  return v_poster;
end;
$$;

create or replace function tunl.submit_social_post(
  p_campaign_id uuid,
  p_poster_key text,
  p_poster_name text,
  p_poster_upi_id text,
  p_network text,
  p_post_url text,
  p_referral_code text default ''
)
returns tunl.submissions
language plpgsql
security definer
set search_path = tunl
as $$
declare
  v_uid uuid := auth.uid();
  v_campaign tunl.campaigns%rowtype;
  v_poster tunl.poster_profiles%rowtype;
  v_referrer tunl.poster_profiles%rowtype;
  v_rate numeric(12, 2);
  v_clean_url text;
  v_norm_url text;
  v_clean_upi text;
  v_clean_key text;
  v_clean_ref text;
  v_commission numeric(12, 2) := 0;
  v_is_premium boolean := false;
  v_ref_key text := null;
  v_existing tunl.submissions%rowtype;
  v_submission tunl.submissions%rowtype;
begin
  if not tunl.is_real_user() then
    raise exception 'Please log in before submitting a post.';
  end if;

  v_clean_key := v_uid::text;
  v_clean_url := trim(p_post_url);
  v_clean_upi := lower(trim(p_poster_upi_id));
  v_clean_ref := upper(trim(coalesce(p_referral_code, '')));

  if v_clean_upi !~* '^[a-z0-9._-]{2,128}@[a-z]{2,64}$' then
    raise exception 'Invalid UPI ID format. Use format like name@okaxis or name@ybl.';
  end if;

  if v_clean_url !~* '^https?://' then
    raise exception 'Posted link must start with http:// or https://';
  end if;

  v_norm_url := tunl.normalize_post_url(v_clean_url);
  if v_norm_url = '' then
    raise exception 'Enter a valid social post link.';
  end if;

  select * into v_existing
  from tunl.submissions
  where normalized_post_url = v_norm_url
    and status <> 'rejected'
  limit 1;

  if found then
    raise exception 'Duplicate link detected: this post has already been submitted (status: %). Same link cannot be paid twice.', v_existing.status;
  end if;

  select * into v_campaign
  from tunl.campaigns
  where id = p_campaign_id
  for share;

  if not found then
    raise exception 'Campaign not found.';
  end if;

  if v_campaign.advertiser_id is not null and v_campaign.advertiser_id = v_uid then
    raise exception 'You cannot submit posts to your own ad.';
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

  select * into v_poster
  from tunl.poster_profiles
  where user_id = v_uid or poster_key = v_clean_key
  limit 1;

  if found then
    if (v_poster.referred_by_poster_key is null or v_poster.referred_by_poster_key = '') and v_clean_ref <> '' then
      begin
        v_poster := tunl.claim_referral(v_clean_key, v_clean_ref);
      exception when others then
        null;
      end;
    end if;

    v_is_premium := coalesce(v_poster.is_premium, false);

    if v_poster.referred_by_poster_key is not null and v_poster.referred_by_poster_key <> '' then
      select * into v_referrer
      from tunl.poster_profiles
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

  insert into tunl.submissions (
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
    v_uid,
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
    insert into tunl.referral_earnings (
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

create or replace function tunl.review_submission(
  p_submission_id uuid,
  p_action text,
  p_payout_ref text default '',
  p_notes text default ''
)
returns tunl.submissions
language plpgsql
security definer
set search_path = tunl
as $$
declare
  v_uid uuid := auth.uid();
  v_sub tunl.submissions%rowtype;
  v_campaign tunl.campaigns%rowtype;
  v_min_rate numeric(12, 2);
  v_total_cost numeric(12, 2);
  v_new_remaining numeric(12, 2);
  v_new_campaign_status text;
begin
  if not tunl.is_real_user() then
    raise exception 'Please log in as the advertiser to review submissions.';
  end if;

  if p_action not in ('approve', 'pay', 'reject') then
    raise exception 'Invalid action: %. Expected approve, pay, or reject.', p_action;
  end if;

  select * into v_sub
  from tunl.submissions
  where id = p_submission_id
  for update;

  if not found then
    raise exception 'Submission not found.';
  end if;

  select * into v_campaign
  from tunl.campaigns
  where id = v_sub.campaign_id
  for update;

  if not found or v_campaign.advertiser_id is distinct from v_uid then
    raise exception 'Forbidden: only the advertiser who owns this ad can review or pay submissions.';
  end if;

  v_total_cost := v_sub.payout_amount + coalesce(v_sub.referral_commission, 0);

  if p_action = 'reject' then
    if v_sub.status = 'paid' then
      raise exception 'Cannot reject a submission that has already been paid.';
    end if;

    if v_sub.status = 'approved' then
      update tunl.campaigns
      set remaining_budget = least(total_budget, remaining_budget + v_total_cost),
          status = case when status = 'completed' then 'active' else status end
      where id = v_campaign.id;
    end if;

    update tunl.submissions
    set status = 'rejected',
        notes = coalesce(nullif(trim(p_notes), ''), notes),
        reviewed_at = now()
    where id = v_sub.id
    returning * into v_sub;

    update tunl.referral_earnings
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
    select 1 from tunl.submissions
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

    update tunl.campaigns
    set remaining_budget = v_new_remaining,
        status = v_new_campaign_status
    where id = v_campaign.id;
  end if;

  update tunl.submissions
  set status = case when p_action = 'pay' then 'paid' else 'approved' end,
      payout_ref = case when p_action = 'pay' then coalesce(nullif(trim(p_payout_ref), ''), payout_ref) else payout_ref end,
      notes = coalesce(nullif(trim(p_notes), ''), notes),
      reviewed_at = now()
  where id = v_sub.id
  returning * into v_sub;

  if p_action = 'pay' then
    update tunl.referral_earnings
    set status = 'earned',
        earned_at = coalesce(earned_at, now())
    where submission_id = v_sub.id
      and status = 'pending';
  end if;

  return v_sub;
end;
$$;

create or replace function tunl.pay_referral_earning(
  p_earning_id uuid,
  p_payout_ref text default ''
)
returns tunl.referral_earnings
language plpgsql
security definer
set search_path = tunl
as $$
declare
  v_uid uuid := auth.uid();
  v_row tunl.referral_earnings%rowtype;
  v_campaign tunl.campaigns%rowtype;
begin
  if not tunl.is_real_user() then
    raise exception 'Please log in as the advertiser to pay referral bonuses.';
  end if;

  select * into v_row
  from tunl.referral_earnings
  where id = p_earning_id
  for update;

  if not found then
    raise exception 'Referral earning not found.';
  end if;

  select * into v_campaign
  from tunl.campaigns
  where id = v_row.campaign_id;

  if not found or v_campaign.advertiser_id is distinct from v_uid then
    raise exception 'Forbidden: only the advertiser who owns this ad can mark referral bonuses paid.';
  end if;

  if v_row.status = 'cancelled' then
    raise exception 'Cancelled referral earnings cannot be paid.';
  elsif v_row.status = 'paid' then
    return v_row;
  elsif v_row.status <> 'earned' then
    raise exception 'Referral bonus can only be paid after the invited post is marked paid.';
  end if;

  update tunl.referral_earnings
  set status = 'paid',
      payout_ref = coalesce(nullif(trim(p_payout_ref), ''), payout_ref),
      earned_at = coalesce(earned_at, now()),
      paid_at = now()
  where id = v_row.id
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function tunl.get_referral_summary(p_poster_key text default '')
returns jsonb
language plpgsql
stable
security definer
set search_path = tunl
as $$
declare
  v_key text;
  v_invited_count int := 0;
  v_earned numeric(12, 2) := 0;
  v_paid numeric(12, 2) := 0;
  v_pending numeric(12, 2) := 0;
  v_earnings jsonb := '[]'::jsonb;
begin
  if not tunl.is_real_user() then
    return jsonb_build_object(
      'invited_count', 0,
      'earned_amount', 0,
      'paid_amount', 0,
      'pending_amount', 0,
      'earnings', '[]'::jsonb
    );
  end if;

  v_key := auth.uid()::text;

  select count(*) into v_invited_count
  from tunl.poster_profiles
  where referred_by_poster_key = v_key;

  select
    coalesce(sum(case when status in ('earned', 'paid') then commission_amount else 0 end), 0),
    coalesce(sum(case when status = 'paid' then commission_amount else 0 end), 0),
    coalesce(sum(case when status = 'pending' then commission_amount else 0 end), 0)
  into v_earned, v_paid, v_pending
  from tunl.referral_earnings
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
    from tunl.referral_earnings e
    left join tunl.campaigns c on c.id = e.campaign_id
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

-- 7. Service-role-only Auth Guard & Account Sync RPCs inside `tunl` schema

create or replace function tunl.auth_guard_check(p_keys text[])
returns jsonb
language plpgsql
security definer
set search_path = tunl
as $$
declare
  v_max_until timestamptz;
  v_retry_sec int;
begin
  select max(locked_until) into v_max_until
  from tunl.auth_guards
  where scope_key = any(p_keys)
    and locked_until is not null
    and locked_until > now();

  if v_max_until is not null then
    v_retry_sec := greatest(1, ceil(extract(epoch from (v_max_until - now())))::int);
    return jsonb_build_object('blocked', true, 'retry_after_sec', v_retry_sec);
  end if;

  return jsonb_build_object('blocked', false, 'retry_after_sec', 0);
end;
$$;

create or replace function tunl.auth_guard_hit(
  p_key text,
  p_window_sec int,
  p_t1 int,
  p_lock1_sec int,
  p_t2 int default 999999,
  p_lock2_sec int default 0,
  p_t3 int default 999999,
  p_lock3_sec int default 0
)
returns jsonb
language plpgsql
security definer
set search_path = tunl
as $$
declare
  v_row tunl.auth_guards%rowtype;
  v_now timestamptz := now();
  v_attempts int;
  v_window_start timestamptz;
  v_lock_until timestamptz := null;
  v_retry_sec int := 0;
begin
  select * into v_row
  from tunl.auth_guards
  where scope_key = p_key
  for update;

  if not found or v_row.window_started_at < (v_now - make_interval(secs => p_window_sec)) then
    v_attempts := 1;
    v_window_start := v_now;
  else
    v_attempts := v_row.attempts + 1;
    v_window_start := v_row.window_started_at;
  end if;

  if v_attempts >= p_t3 and p_lock3_sec > 0 then
    v_lock_until := v_now + make_interval(secs => p_lock3_sec);
  elsif v_attempts >= p_t2 and p_lock2_sec > 0 then
    v_lock_until := v_now + make_interval(secs => p_lock2_sec);
  elsif v_attempts >= p_t1 and p_lock1_sec > 0 then
    v_lock_until := v_now + make_interval(secs => p_lock1_sec);
  end if;

  insert into tunl.auth_guards (scope_key, attempts, window_started_at, locked_until)
  values (p_key, v_attempts, v_window_start, v_lock_until)
  on conflict (scope_key) do update
  set attempts = excluded.attempts,
      window_started_at = excluded.window_started_at,
      locked_until = coalesce(excluded.locked_until, tunl.auth_guards.locked_until);

  if v_lock_until is not null then
    v_retry_sec := greatest(1, ceil(extract(epoch from (v_lock_until - v_now)))::int);
  end if;

  return jsonb_build_object(
    'attempts', v_attempts,
    'blocked', v_lock_until is not null,
    'retry_after_sec', v_retry_sec
  );
end;
$$;

create or replace function tunl.auth_guard_clear(p_key text)
returns void
language plpgsql
security definer
set search_path = tunl
as $$
begin
  delete from tunl.auth_guards where scope_key = p_key;
end;
$$;

create or replace function tunl.auth_user_exists(p_email text)
returns boolean
language sql
stable
security definer
set search_path = auth, tunl
as $$
  select exists(
    select 1 from tunl.accounts where lower(email) = lower(trim(coalesce(p_email, '')))
  )
  or exists(
    select 1 from auth.users where lower(email) = lower(trim(coalesce(p_email, '')))
  );
$$;

create or replace function tunl.sync_account(
  p_user_id uuid,
  p_username text,
  p_email text
)
returns void
language plpgsql
security definer
set search_path = tunl
as $$
begin
  insert into tunl.accounts (user_id, username, email, last_login_at, updated_at)
  values (p_user_id, lower(trim(p_username)), lower(trim(p_email)), now(), now())
  on conflict (user_id) do update
    set username = excluded.username,
        email = excluded.email,
        last_login_at = now(),
        updated_at = now();
end;
$$;

-- 8. Reattach all triggers on `tunl.*` tables to `tunl.*` functions

drop trigger if exists trg_postpay_campaigns_updated_at on tunl.campaigns;
drop trigger if exists trg_tunl_campaigns_updated_at on tunl.campaigns;
create trigger trg_tunl_campaigns_updated_at
  before update on tunl.campaigns
  for each row execute function tunl.set_updated_at();

drop trigger if exists trg_postpay_guard_campaign_write on tunl.campaigns;
drop trigger if exists trg_tunl_guard_campaign_write on tunl.campaigns;
create trigger trg_tunl_guard_campaign_write
  before insert or update on tunl.campaigns
  for each row execute function tunl.guard_campaign_write();

drop trigger if exists trg_postpay_poster_profiles_updated_at on tunl.poster_profiles;
drop trigger if exists trg_tunl_poster_profiles_updated_at on tunl.poster_profiles;
create trigger trg_tunl_poster_profiles_updated_at
  before update on tunl.poster_profiles
  for each row execute function tunl.set_updated_at();

drop trigger if exists trg_postpay_guard_poster_profile on tunl.poster_profiles;
drop trigger if exists trg_tunl_guard_poster_profile on tunl.poster_profiles;
create trigger trg_tunl_guard_poster_profile
  before insert or update on tunl.poster_profiles
  for each row execute function tunl.guard_poster_profile();

drop trigger if exists trg_postpay_poster_profiles_ref_code on tunl.poster_profiles;
drop trigger if exists trg_tunl_poster_profiles_ref_code on tunl.poster_profiles;
create trigger trg_tunl_poster_profiles_ref_code
  before insert on tunl.poster_profiles
  for each row execute function tunl.ensure_referral_code();

drop trigger if exists trg_tunl_accounts_updated_at on tunl.accounts;
create trigger trg_tunl_accounts_updated_at
  before update on tunl.accounts
  for each row execute function tunl.set_updated_at();

-- 9. Strict Row Level Security (RLS) on ALL `tunl.*` tables

-- 9a. tunl.accounts (read-only own row; writes via service_role postpay-auth only)
alter table tunl.accounts enable row level security;
drop policy if exists "tunl_accounts_select_own" on tunl.accounts;
create policy "tunl_accounts_select_own"
  on tunl.accounts for select
  to authenticated
  using (
    tunl.is_real_user()
    and user_id = auth.uid()
  );

-- 9b. tunl.campaigns
alter table tunl.campaigns enable row level security;
drop policy if exists "postpay_campaigns_select_public_or_owner" on tunl.campaigns;
drop policy if exists "postpay_campaigns_insert_owner" on tunl.campaigns;
drop policy if exists "postpay_campaigns_update_owner" on tunl.campaigns;
drop policy if exists "tunl_campaigns_select_public_or_owner" on tunl.campaigns;
drop policy if exists "tunl_campaigns_insert_owner" on tunl.campaigns;
drop policy if exists "tunl_campaigns_update_owner" on tunl.campaigns;

create policy "tunl_campaigns_select_public_or_owner"
  on tunl.campaigns for select
  to anon, authenticated
  using (
    (status = 'active' and remaining_budget > 0)
    or (tunl.is_real_user() and advertiser_id = auth.uid())
  );

create policy "tunl_campaigns_insert_owner"
  on tunl.campaigns for insert
  to authenticated
  with check (
    tunl.is_real_user()
    and advertiser_id = auth.uid()
  );

create policy "tunl_campaigns_update_owner"
  on tunl.campaigns for update
  to authenticated
  using (
    tunl.is_real_user()
    and advertiser_id = auth.uid()
  )
  with check (
    tunl.is_real_user()
    and advertiser_id = auth.uid()
  );

-- 9c. tunl.poster_profiles
alter table tunl.poster_profiles enable row level security;
drop policy if exists "postpay_poster_profiles_select_own" on tunl.poster_profiles;
drop policy if exists "postpay_poster_profiles_insert_own" on tunl.poster_profiles;
drop policy if exists "postpay_poster_profiles_update_own" on tunl.poster_profiles;
drop policy if exists "tunl_poster_profiles_select_own" on tunl.poster_profiles;
drop policy if exists "tunl_poster_profiles_insert_own" on tunl.poster_profiles;
drop policy if exists "tunl_poster_profiles_update_own" on tunl.poster_profiles;

create policy "tunl_poster_profiles_select_own"
  on tunl.poster_profiles for select
  to authenticated
  using (
    tunl.is_real_user()
    and user_id = auth.uid()
  );

create policy "tunl_poster_profiles_insert_own"
  on tunl.poster_profiles for insert
  to authenticated
  with check (
    tunl.is_real_user()
    and user_id = auth.uid()
    and poster_key = auth.uid()::text
  );

create policy "tunl_poster_profiles_update_own"
  on tunl.poster_profiles for update
  to authenticated
  using (
    tunl.is_real_user()
    and user_id = auth.uid()
  )
  with check (
    tunl.is_real_user()
    and user_id = auth.uid()
    and poster_key = auth.uid()::text
  );

-- 9d. tunl.submissions
alter table tunl.submissions enable row level security;
drop policy if exists "postpay_submissions_select_own_or_advertiser" on tunl.submissions;
drop policy if exists "tunl_submissions_select_own_or_advertiser" on tunl.submissions;

create policy "tunl_submissions_select_own_or_advertiser"
  on tunl.submissions for select
  to authenticated
  using (
    tunl.is_real_user()
    and (
      user_id = auth.uid()
      or exists (
        select 1
        from tunl.campaigns c
        where c.id = tunl.submissions.campaign_id
          and c.advertiser_id = auth.uid()
      )
    )
  );

-- 9e. tunl.referral_earnings
alter table tunl.referral_earnings enable row level security;
drop policy if exists "postpay_ref_earnings_select_referrer_or_advertiser" on tunl.referral_earnings;
drop policy if exists "tunl_ref_earnings_select_referrer_or_advertiser" on tunl.referral_earnings;

create policy "tunl_ref_earnings_select_referrer_or_advertiser"
  on tunl.referral_earnings for select
  to authenticated
  using (
    tunl.is_real_user()
    and (
      referrer_poster_key = auth.uid()::text
      or exists (
        select 1
        from tunl.campaigns c
        where c.id = tunl.referral_earnings.campaign_id
          and c.advertiser_id = auth.uid()
      )
    )
  );

-- 9f. tunl.auth_guards (zero client policies — service_role only)
alter table tunl.auth_guards enable row level security;

-- 10. Least-privilege schema, table, and function grants on `tunl`
revoke all on schema tunl from public;
grant usage on schema tunl to anon, authenticated, service_role;

grant all on all tables in schema tunl to service_role;
grant all on all sequences in schema tunl to service_role;
grant all on all functions in schema tunl to service_role;

revoke all on tunl.accounts from public, anon, authenticated;
grant select on tunl.accounts to authenticated;

revoke all on tunl.campaigns from public, anon, authenticated;
grant select on tunl.campaigns to anon, authenticated;
grant insert, update on tunl.campaigns to authenticated;

revoke all on tunl.poster_profiles from public, anon, authenticated;
grant select, insert, update on tunl.poster_profiles to authenticated;

revoke all on tunl.submissions from public, anon, authenticated;
grant select on tunl.submissions to authenticated;

revoke all on tunl.referral_earnings from public, anon, authenticated;
grant select on tunl.referral_earnings to authenticated;

revoke all on tunl.auth_guards from public, anon, authenticated;

revoke all on all functions in schema tunl from public, anon, authenticated;

grant execute on function tunl.is_real_user() to anon, authenticated, service_role;
grant execute on function tunl.lookup_referral_code(text) to anon, authenticated, service_role;
grant execute on function tunl.claim_referral(text, text) to authenticated, service_role;
grant execute on function tunl.check_duplicate_post_url(text) to authenticated, service_role;
grant execute on function tunl.submit_social_post(uuid, text, text, text, text, text, text) to authenticated, service_role;
grant execute on function tunl.review_submission(uuid, text, text, text) to authenticated, service_role;
grant execute on function tunl.pay_referral_earning(uuid, text) to authenticated, service_role;
grant execute on function tunl.get_referral_summary(text) to authenticated, service_role;
grant execute on function tunl.normalize_post_url(text) to authenticated, service_role;
grant execute on function tunl.make_referral_code(text) to authenticated, service_role;
grant execute on function tunl.ensure_referral_code() to authenticated, service_role;
grant execute on function tunl.guard_poster_profile() to authenticated, service_role;
grant execute on function tunl.guard_campaign_write() to authenticated, service_role;
grant execute on function tunl.set_updated_at() to authenticated, service_role;

grant execute on function tunl.auth_guard_check(text[]) to service_role;
grant execute on function tunl.auth_guard_hit(text, int, int, int, int, int, int, int) to service_role;
grant execute on function tunl.auth_guard_clear(text) to service_role;
grant execute on function tunl.auth_user_exists(text) to service_role;
grant execute on function tunl.sync_account(uuid, text, text) to service_role;

-- 11. Remove all legacy `public.postpay_*` functions so `public` is 100% bibo.run-only
drop function if exists public.postpay_auth_guard_check(text[]);
drop function if exists public.postpay_auth_guard_hit(text, int, int, int, int, int, int, int);
drop function if exists public.postpay_auth_guard_clear(text);
drop function if exists public.postpay_auth_user_exists(text);
drop function if exists public.postpay_check_duplicate_post_url(text);
drop function if exists public.postpay_claim_referral(text, text);
drop function if exists public.postpay_ensure_referral_code();
drop function if exists public.postpay_get_referral_summary(text);
drop function if exists public.postpay_guard_campaign_write();
drop function if exists public.postpay_guard_poster_profile();
drop function if exists public.postpay_is_real_user();
drop function if exists public.postpay_lookup_referral_code(text);
drop function if exists public.postpay_make_referral_code(text);
drop function if exists public.postpay_normalize_post_url(text);
drop function if exists public.postpay_pay_referral_earning(uuid, text);
drop function if exists public.postpay_review_submission(uuid, text, text, text);
drop function if exists public.postpay_set_updated_at();
drop function if exists public.postpay_submit_social_post(uuid, text, text, text, text, text, text);
drop function if exists public.postpay_submit_social_post(uuid, text, text, text, text, text);

-- 12. Ensure Realtime publication tracks `tunl.campaigns` & `tunl.submissions`
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'tunl' and tablename = 'campaigns'
  ) then
    alter publication supabase_realtime add table tunl.campaigns;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'tunl' and tablename = 'submissions'
  ) then
    alter publication supabase_realtime add table tunl.submissions;
  end if;
end $$;

notify pgrst, 'reload schema';
