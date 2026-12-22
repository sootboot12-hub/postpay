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
