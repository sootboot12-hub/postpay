-- ============================================================================
-- PostPay — Production Security Hardening Migration
-- 1. Removes fake sample campaigns (Kova Brew, FinLedger, AeroStep)
-- 2. Enforces real authenticated user checks (blocks anon + anonymous JWTs)
-- 3. Locks all tables with strict owner-scoped RLS (no cross-advertiser access)
-- 4. Hardens all SECURITY DEFINER RPCs with auth.uid() & ownership enforcement
-- ============================================================================

-- 1. Delete fake seed campaigns (keep real campaigns like bibo run intact)
delete from public.postpay_campaigns
where id in (
  '29fbcbd9-f02e-4bd3-863a-b78186a1e748',
  '27cbede1-f099-4059-a9b7-165422587c08',
  'b37f5305-fdaf-483c-b815-e80ba6313a55'
);

-- 2. Helper: true only for a real non-anonymous Supabase Auth user
create or replace function public.postpay_is_real_user()
returns boolean
language sql
stable
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false;
$$;

-- 3. Trigger: prevent clients from directly tampering with server-controlled
--    Premium / referral fields on postpay_poster_profiles
create or replace function public.postpay_guard_poster_profile()
returns trigger
language plpgsql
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

drop trigger if exists trg_postpay_guard_poster_profile on public.postpay_poster_profiles;
create trigger trg_postpay_guard_poster_profile
  before insert or update on public.postpay_poster_profiles
  for each row execute function public.postpay_guard_poster_profile();

-- 4. Trigger: prevent clients from reassigning campaign ownership or tampering spent budget
create or replace function public.postpay_guard_campaign_write()
returns trigger
language plpgsql
as $$
declare
  v_spent numeric(12, 2);
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      if not public.postpay_is_real_user() then
        raise exception 'Log in to create an ad.';
      end if;
      new.advertiser_id := auth.uid();
      new.remaining_budget := new.total_budget;
      if new.status not in ('active', 'paused') then
        new.status := 'active';
      end if;
    elsif tg_op = 'UPDATE' then
      if not public.postpay_is_real_user() or old.advertiser_id is distinct from auth.uid() then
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

drop trigger if exists trg_postpay_guard_campaign_write on public.postpay_campaigns;
create trigger trg_postpay_guard_campaign_write
  before insert or update on public.postpay_campaigns
  for each row execute function public.postpay_guard_campaign_write();

-- 5. Strict Row Level Security (RLS) on ALL PostPay tables

-- 5a. postpay_campaigns
alter table public.postpay_campaigns enable row level security;

drop policy if exists "postpay_campaigns_select_all" on public.postpay_campaigns;
drop policy if exists "postpay_campaigns_insert_all" on public.postpay_campaigns;
drop policy if exists "postpay_campaigns_update_all" on public.postpay_campaigns;
drop policy if exists "postpay_campaigns_select_public_or_owner" on public.postpay_campaigns;
drop policy if exists "postpay_campaigns_insert_owner" on public.postpay_campaigns;
drop policy if exists "postpay_campaigns_update_owner" on public.postpay_campaigns;

create policy "postpay_campaigns_select_public_or_owner"
  on public.postpay_campaigns for select
  using (
    (status = 'active' and remaining_budget > 0)
    or (public.postpay_is_real_user() and advertiser_id = auth.uid())
  );

create policy "postpay_campaigns_insert_owner"
  on public.postpay_campaigns for insert
  to authenticated
  with check (
    public.postpay_is_real_user()
    and advertiser_id = auth.uid()
  );

create policy "postpay_campaigns_update_owner"
  on public.postpay_campaigns for update
  to authenticated
  using (
    public.postpay_is_real_user()
    and advertiser_id = auth.uid()
  )
  with check (
    public.postpay_is_real_user()
    and advertiser_id = auth.uid()
  );

-- 5b. postpay_poster_profiles (strictly private to own user_id)
alter table public.postpay_poster_profiles enable row level security;

drop policy if exists "postpay_poster_profiles_select_all" on public.postpay_poster_profiles;
drop policy if exists "postpay_poster_profiles_insert_all" on public.postpay_poster_profiles;
drop policy if exists "postpay_poster_profiles_update_all" on public.postpay_poster_profiles;
drop policy if exists "postpay_poster_profiles_select_own" on public.postpay_poster_profiles;
drop policy if exists "postpay_poster_profiles_insert_own" on public.postpay_poster_profiles;
drop policy if exists "postpay_poster_profiles_update_own" on public.postpay_poster_profiles;

create policy "postpay_poster_profiles_select_own"
  on public.postpay_poster_profiles for select
  to authenticated
  using (
    public.postpay_is_real_user()
    and user_id = auth.uid()
  );

create policy "postpay_poster_profiles_insert_own"
  on public.postpay_poster_profiles for insert
  to authenticated
  with check (
    public.postpay_is_real_user()
    and user_id = auth.uid()
    and poster_key = auth.uid()::text
  );

create policy "postpay_poster_profiles_update_own"
  on public.postpay_poster_profiles for update
  to authenticated
  using (
    public.postpay_is_real_user()
    and user_id = auth.uid()
  )
  with check (
    public.postpay_is_real_user()
    and user_id = auth.uid()
    and poster_key = auth.uid()::text
  );

-- 5c. postpay_submissions (readable ONLY by poster or campaign's owning advertiser; writes via RPC only)
alter table public.postpay_submissions enable row level security;

drop policy if exists "postpay_submissions_select_all" on public.postpay_submissions;
drop policy if exists "postpay_submissions_insert_all" on public.postpay_submissions;
drop policy if exists "postpay_submissions_update_all" on public.postpay_submissions;
drop policy if exists "postpay_submissions_select_own_or_advertiser" on public.postpay_submissions;

create policy "postpay_submissions_select_own_or_advertiser"
  on public.postpay_submissions for select
  to authenticated
  using (
    public.postpay_is_real_user()
    and (
      user_id = auth.uid()
      or exists (
        select 1
        from public.postpay_campaigns c
        where c.id = postpay_submissions.campaign_id
          and c.advertiser_id = auth.uid()
      )
    )
  );

-- 5d. postpay_referral_earnings (readable ONLY by referrer or campaign's owning advertiser; writes via RPC only)
alter table public.postpay_referral_earnings enable row level security;

drop policy if exists "postpay_ref_earnings_select_all" on public.postpay_referral_earnings;
drop policy if exists "postpay_ref_earnings_insert_all" on public.postpay_referral_earnings;
drop policy if exists "postpay_ref_earnings_update_all" on public.postpay_referral_earnings;
drop policy if exists "postpay_ref_earnings_select_referrer_or_advertiser" on public.postpay_referral_earnings;

create policy "postpay_ref_earnings_select_referrer_or_advertiser"
  on public.postpay_referral_earnings for select
  to authenticated
  using (
    public.postpay_is_real_user()
    and (
      referrer_poster_key = auth.uid()::text
      or exists (
        select 1
        from public.postpay_campaigns c
        where c.id = postpay_referral_earnings.campaign_id
          and c.advertiser_id = auth.uid()
      )
    )
  );

-- 6. Safe duplicate URL check RPC (returns ONLY duplicate status, zero PII)
create or replace function public.postpay_check_duplicate_post_url(p_url text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_norm text;
  v_status text;
begin
  if not public.postpay_is_real_user() then
    raise exception 'Authentication required.';
  end if;

  v_norm := public.postpay_normalize_post_url(p_url);
  if v_norm = '' then
    return null;
  end if;

  select status into v_status
  from public.postpay_submissions
  where normalized_post_url = v_norm
    and status <> 'rejected'
  limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object('duplicate', true, 'status', v_status);
end;
$$;

-- 7. Harden postpay_claim_referral (requires real user, binds strictly to auth.uid())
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
  v_uid uuid := auth.uid();
  v_key text;
  v_code text := upper(trim(coalesce(p_referral_code, '')));
  v_poster public.postpay_poster_profiles%rowtype;
  v_referrer public.postpay_poster_profiles%rowtype;
begin
  if not public.postpay_is_real_user() then
    raise exception 'Please log in to claim an invite code.';
  end if;

  v_key := v_uid::text;

  if v_code = '' then
    raise exception 'Enter a valid referral code (e.g. PP-XXXXXX).';
  end if;

  select * into v_poster
  from public.postpay_poster_profiles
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
  from public.postpay_poster_profiles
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

-- 8. Harden postpay_submit_social_post (requires real user, enforces auth.uid(), blocks self-submission)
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
  v_uid uuid := auth.uid();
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
  if not public.postpay_is_real_user() then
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
  from public.postpay_poster_profiles
  where user_id = v_uid or poster_key = v_clean_key
  limit 1;

  if found then
    if (v_poster.referred_by_poster_key is null or v_poster.referred_by_poster_key = '') and v_clean_ref <> '' then
      begin
        v_poster := public.postpay_claim_referral(v_clean_key, v_clean_ref);
      exception when others then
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

-- 9. Harden postpay_review_submission (STRICT campaign owner check)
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
  v_uid uuid := auth.uid();
  v_sub public.postpay_submissions%rowtype;
  v_campaign public.postpay_campaigns%rowtype;
  v_min_rate numeric(12, 2);
  v_total_cost numeric(12, 2);
  v_new_remaining numeric(12, 2);
  v_new_campaign_status text;
begin
  if not public.postpay_is_real_user() then
    raise exception 'Please log in as the advertiser to review submissions.';
  end if;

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

  if not found or v_campaign.advertiser_id is distinct from v_uid then
    raise exception 'Forbidden: only the advertiser who owns this ad can review or pay submissions.';
  end if;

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

-- 10. Harden postpay_pay_referral_earning (STRICT campaign owner check)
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
  v_uid uuid := auth.uid();
  v_row public.postpay_referral_earnings%rowtype;
  v_campaign public.postpay_campaigns%rowtype;
begin
  if not public.postpay_is_real_user() then
    raise exception 'Please log in as the advertiser to pay referral bonuses.';
  end if;

  select * into v_row
  from public.postpay_referral_earnings
  where id = p_earning_id
  for update;

  if not found then
    raise exception 'Referral earning not found.';
  end if;

  select * into v_campaign
  from public.postpay_campaigns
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

-- 11. Harden postpay_get_referral_summary (STRICTLY own auth.uid())
create or replace function public.postpay_get_referral_summary(p_poster_key text default '')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_key text;
  v_invited_count int := 0;
  v_earned numeric(12, 2) := 0;
  v_paid numeric(12, 2) := 0;
  v_pending numeric(12, 2) := 0;
  v_earnings jsonb := '[]'::jsonb;
begin
  if not public.postpay_is_real_user() then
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

-- 12. Revoke anon & guest-hijack RPC privileges; grant strictly to authenticated
revoke all on function public.postpay_claim_referral(text, text) from public, anon;
revoke all on function public.postpay_submit_social_post(uuid, text, text, text, text, text, text) from public, anon;
revoke all on function public.postpay_review_submission(uuid, text, text, text) from public, anon;
revoke all on function public.postpay_pay_referral_earning(uuid, text) from public, anon;
revoke all on function public.postpay_get_referral_summary(text) from public, anon;
revoke all on function public.postpay_check_duplicate_post_url(text) from public, anon;
drop function if exists public.postpay_link_guest_account(text);

grant execute on function public.postpay_claim_referral(text, text) to authenticated;
grant execute on function public.postpay_submit_social_post(uuid, text, text, text, text, text, text) to authenticated;
grant execute on function public.postpay_review_submission(uuid, text, text, text) to authenticated;
grant execute on function public.postpay_pay_referral_earning(uuid, text) to authenticated;
grant execute on function public.postpay_get_referral_summary(text) to authenticated;
grant execute on function public.postpay_check_duplicate_post_url(text) to authenticated;
grant execute on function public.postpay_lookup_referral_code(text) to anon, authenticated;
