-- ============================================================================
-- PostPay — Server-Side Brute-Force Protection (Per-Account + Per-IP Guards)
-- Enforced inside the peppered `postpay-auth` Edge Function via service_role.
-- Direct GoTrue /auth/v1/token brute-force is cryptographically blocked because
-- passwords stored in GoTrue are HMAC-SHA256(POSTPAY_AUTH_PEPPER, email:pw).
-- ============================================================================

drop function if exists public.postpay_password_verification_hook(jsonb);
drop table if exists public.postpay_login_lockouts;

create table if not exists public.postpay_auth_guards (
  scope_key text primary key,
  attempts int not null default 0,
  window_started_at timestamptz not null default now(),
  locked_until timestamptz
);

alter table public.postpay_auth_guards enable row level security;
-- Zero policies: completely inaccessible to anon & authenticated clients.

create or replace function public.postpay_auth_guard_check(p_keys text[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max_until timestamptz;
  v_retry_sec int;
begin
  select max(locked_until) into v_max_until
  from public.postpay_auth_guards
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

create or replace function public.postpay_auth_guard_hit(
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
set search_path = public
as $$
declare
  v_row public.postpay_auth_guards%rowtype;
  v_now timestamptz := now();
  v_attempts int;
  v_window_start timestamptz;
  v_lock_until timestamptz := null;
  v_retry_sec int := 0;
begin
  select * into v_row
  from public.postpay_auth_guards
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

  insert into public.postpay_auth_guards (scope_key, attempts, window_started_at, locked_until)
  values (p_key, v_attempts, v_window_start, v_lock_until)
  on conflict (scope_key) do update
  set attempts = excluded.attempts,
      window_started_at = excluded.window_started_at,
      locked_until = coalesce(excluded.locked_until, postpay_auth_guards.locked_until);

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

create or replace function public.postpay_auth_guard_clear(p_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.postpay_auth_guards where scope_key = p_key;
end;
$$;

create or replace function public.postpay_auth_user_exists(p_email text)
returns boolean
language sql
stable
security definer
set search_path = auth, public
as $$
  select exists(
    select 1 from auth.users where lower(email) = lower(trim(coalesce(p_email, '')))
  );
$$;

revoke all on table public.postpay_auth_guards from public, anon, authenticated;
revoke all on function public.postpay_auth_guard_check(text[]) from public, anon, authenticated;
revoke all on function public.postpay_auth_guard_hit(text, int, int, int, int, int, int, int) from public, anon, authenticated;
revoke all on function public.postpay_auth_guard_clear(text) from public, anon, authenticated;
revoke all on function public.postpay_auth_user_exists(text) from public, anon, authenticated;

grant execute on function public.postpay_auth_guard_check(text[]) to service_role;
grant execute on function public.postpay_auth_guard_hit(text, int, int, int, int, int, int, int) to service_role;
grant execute on function public.postpay_auth_guard_clear(text) to service_role;
grant execute on function public.postpay_auth_user_exists(text) to service_role;
