// Supabase Edge Function: postpay-auth
// Production brute-force-hardened username + password auth gateway:
//  1. Peppers every password with HMAC-SHA256(POSTPAY_AUTH_PEPPER, email:pw) so
//     direct GoTrue /auth/v1/token brute-force is cryptographically impossible.
//  2. Enforces per-account escalating lockout in Postgres (defeats rotating IPs):
//     5 fails -> 5m, 8 fails -> 15m, 10+ fails -> 60m.
//  3. Enforces per-IP rate limits on both login (12/15m) and signup (5/hr).
//  4. Enforces 8+ char letters+numbers password strength + blocks common weak passwords.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const USERNAME_RE = /^[a-z0-9_][a-z0-9._]{2,23}$/;
const INTERNAL_DOMAIN = 'u.tunl.ac';

const BLOCKED_PASSWORDS = new Set([
  'password1',
  'password12',
  'password123',
  'qwerty12',
  'qwerty123',
  'abc12345',
  'abcd1234',
  '12345678a',
  'welcome1',
  'welcome123',
  'admin123',
  'letmein1',
  'iloveyou1',
  'pass1234',
  'postpay1',
  'postpay123',
]);

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function normalizeUsername(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

function validateStrongPassword(password: string, username: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 128) return 'Password is too long.';
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include both letters and numbers.';
  }
  const lower = password.toLowerCase();
  if (BLOCKED_PASSWORDS.has(lower)) {
    return 'That password is too common. Pick a stronger one.';
  }
  if (username && lower.includes(username) && password.length < username.length + 4) {
    return 'Avoid using your username as your password.';
  }
  return null;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function extractClientIp(req: Request): string {
  const cf = req.headers.get('cf-connecting-ip');
  if (cf) return cf.trim();
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  const real = req.headers.get('x-real-ip');
  if (real) return real.trim();
  return 'unknown';
}

function formatRetry(sec: number): string {
  if (sec <= 60) return `${Math.max(1, sec)}s`;
  const mins = Math.ceil(sec / 60);
  return `${mins} min`;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || req.headers.get('apikey') || '';
    const pepper = Deno.env.get('POSTPAY_AUTH_PEPPER') || '';

    if (!supabaseUrl || !serviceKey || !pepper) {
      return jsonResponse({ error: 'Auth service misconfigured.' }, 500);
    }

    const body = await req.json();
    const action = String(body?.action || 'continue').trim().toLowerCase();
    const rawUsername = String(body?.username || '').trim();
    const password = String(body?.password || '');

    if (action !== 'continue' && action !== 'signup' && action !== 'login') {
      return jsonResponse({ error: 'Invalid auth action.' }, 400);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      db: { schema: 'tunl' },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const authClient = createClient(supabaseUrl, anonKey || serviceKey, {
      db: { schema: 'tunl' },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    async function ensureTunlAccountSynced(
      userObj: { id?: string; email?: string; app_metadata?: Record<string, unknown> } | null | undefined,
      uname: string,
      emailAddr: string,
      derivedPw: string,
      currentSession: { access_token: string; refresh_token: string }
    ) {
      let sessionOut = currentSession;
      let userOut = userObj;
      if (userObj?.id) {
        if (userObj.app_metadata?.app !== 'tunl') {
          await admin.auth.admin.updateUserById(userObj.id, {
            app_metadata: { ...(userObj.app_metadata || {}), app: 'tunl' },
          });
          const { data: refreshed } = await authClient.auth.signInWithPassword({
            email: emailAddr,
            password: derivedPw,
          });
          if (refreshed?.session) {
            sessionOut = refreshed.session;
            userOut = refreshed.user || userObj;
          }
        }
        await admin.rpc('sync_account', {
          p_user_id: userObj.id,
          p_username: uname,
          p_email: emailAddr,
        });
      }
      return { session: sessionOut, user: userOut };
    }

    const clientIp = extractClientIp(req);
    const ipHash = (await hmacHex(pepper, `ip:${clientIp}`)).slice(0, 24);

    // -------------------- UNIFIED CONTINUE (LOGIN OR AUTO-CREATE) --------------------
    if (action === 'continue') {
      const username = normalizeUsername(rawUsername);
      if (!USERNAME_RE.test(username)) {
        return jsonResponse(
          { error: 'Username must be 3–24 characters (letters, numbers, _ or .).' },
          400
        );
      }
      if (!password) {
        return jsonResponse({ error: 'Enter a password.' }, 400);
      }

      const userGuardKey = `user:${username}`;
      const ipGuardKey = `ip_login:${ipHash}`;

      const { data: preCheck } = await admin.rpc('auth_guard_check', {
        p_keys: [userGuardKey, ipGuardKey],
      });
      if (preCheck?.blocked) {
        const retrySec = Number(preCheck.retry_after_sec || 300);
        return jsonResponse(
          { error: `Too many failed attempts. Try again in ${formatRetry(retrySec)}.` },
          429,
          { 'Retry-After': String(retrySec) }
        );
      }

      const authEmail = `${username}@${INTERNAL_DOMAIN}`;
      const derivedPassword = (await hmacHex(pepper, `pw:${authEmail}:${password}`)) + 'A1';

      // 1. Try logging in directly first (fast path for existing users)
      const { data: loginData, error: loginErr } = await authClient.auth.signInWithPassword({
        email: authEmail,
        password: derivedPassword,
      });

      if (!loginErr && loginData?.session) {
        await admin.rpc('auth_guard_clear', { p_key: userGuardKey });
        const synced = await ensureTunlAccountSynced(
          loginData.user,
          username,
          authEmail,
          derivedPassword,
          loginData.session
        );
        return jsonResponse({
          mode: 'login',
          access_token: synced.session.access_token,
          refresh_token: synced.session.refresh_token,
          user: synced.user,
        });
      }

      // 2. Check whether this username already exists
      const { data: exists } = await admin.rpc('auth_user_exists', {
        p_email: authEmail,
      });

      if (exists) {
        // Account exists -> wrong password; apply escalating per-account + per-IP lockouts
        const [{ data: uHit }, { data: ipHit }] = await Promise.all([
          admin.rpc('auth_guard_hit', {
            p_key: userGuardKey,
            p_window_sec: 3600,
            p_t1: 5,
            p_lock1_sec: 300,
            p_t2: 8,
            p_lock2_sec: 900,
            p_t3: 10,
            p_lock3_sec: 3600,
          }),
          admin.rpc('auth_guard_hit', {
            p_key: ipGuardKey,
            p_window_sec: 900,
            p_t1: 12,
            p_lock1_sec: 900,
            p_t2: 25,
            p_lock2_sec: 3600,
          }),
        ]);

        const retrySec = Math.max(
          Number(uHit?.retry_after_sec || 0),
          Number(ipHit?.retry_after_sec || 0)
        );
        if (retrySec > 0) {
          return jsonResponse(
            { error: `Too many failed attempts. Try again in ${formatRetry(retrySec)}.` },
            429,
            { 'Retry-After': String(retrySec) }
          );
        }

        return jsonResponse({ error: `Wrong password for @${username}.` }, 401);
      }

      // 3. Username does not exist -> validate strong password, check IP signup rate limit, auto-create
      const pwErr = validateStrongPassword(password, username);
      if (pwErr) return jsonResponse({ error: pwErr }, 400);

      const signupIpKey = `ip_signup:${ipHash}`;
      const { data: sCheck } = await admin.rpc('auth_guard_check', {
        p_keys: [signupIpKey],
      });
      if (sCheck?.blocked) {
        const retrySec = Number(sCheck.retry_after_sec || 1800);
        return jsonResponse(
          { error: `Too many new accounts from this network. Try again in ${formatRetry(retrySec)}.` },
          429,
          { 'Retry-After': String(retrySec) }
        );
      }

      const { data: sHit } = await admin.rpc('auth_guard_hit', {
        p_key: signupIpKey,
        p_window_sec: 3600,
        p_t1: 6,
        p_lock1_sec: 1800,
        p_t2: 10,
        p_lock2_sec: 7200,
      });
      if (sHit?.blocked) {
        const retrySec = Number(sHit.retry_after_sec || 1800);
        return jsonResponse(
          { error: `Too many new accounts from this network. Try again in ${formatRetry(retrySec)}.` },
          429,
          { 'Retry-After': String(retrySec) }
        );
      }

      const { data: createdData, error: createErr } = await admin.auth.admin.createUser({
        email: authEmail,
        password: derivedPassword,
        email_confirm: true,
        app_metadata: { app: 'tunl' },
        user_metadata: { username },
      });

      if (createErr) {
        if (/already been registered|already exists|duplicate/i.test(createErr.message)) {
          return jsonResponse({ error: `Wrong password for @${username}.` }, 401);
        }
        return jsonResponse({ error: createErr.message || 'Could not create account.' }, 400);
      }

      if (createdData?.user?.id) {
        await admin.rpc('sync_account', {
          p_user_id: createdData.user.id,
          p_username: username,
          p_email: authEmail,
        });
      }

      const { data: signInData, error: signInErr } = await authClient.auth.signInWithPassword({
        email: authEmail,
        password: derivedPassword,
      });
      if (signInErr || !signInData?.session) {
        return jsonResponse(
          { error: signInErr?.message || 'Account created — please try again.' },
          500
        );
      }

      return jsonResponse({
        mode: 'signup',
        access_token: signInData.session.access_token,
        refresh_token: signInData.session.refresh_token,
        user: signInData.user,
      });
    }

    // -------------------- SIGN UP --------------------
    if (action === 'signup') {
      const username = normalizeUsername(rawUsername);
      if (!USERNAME_RE.test(username)) {
        return jsonResponse(
          { error: 'Username must be 3–24 characters (letters, numbers, _ or .).' },
          400
        );
      }

      const pwErr = validateStrongPassword(password, username);
      if (pwErr) return jsonResponse({ error: pwErr }, 400);

      const signupIpKey = `ip_signup:${ipHash}`;
      const { data: checkRes } = await admin.rpc('auth_guard_check', {
        p_keys: [signupIpKey],
      });
      if (checkRes?.blocked) {
        const retrySec = Number(checkRes.retry_after_sec || 60);
        return jsonResponse(
          { error: `Too many signups. Try again in ${formatRetry(retrySec)}.` },
          429,
          { 'Retry-After': String(retrySec) }
        );
      }

      // Track signup rate per IP: 5 signups/hr -> 30m cooldown, 10+ -> 2h cooldown
      const { data: hitRes } = await admin.rpc('auth_guard_hit', {
        p_key: signupIpKey,
        p_window_sec: 3600,
        p_t1: 6,
        p_lock1_sec: 1800,
        p_t2: 10,
        p_lock2_sec: 7200,
      });
      if (hitRes?.blocked) {
        const retrySec = Number(hitRes.retry_after_sec || 1800);
        return jsonResponse(
          { error: `Too many signups from this network. Try again in ${formatRetry(retrySec)}.` },
          429,
          { 'Retry-After': String(retrySec) }
        );
      }

      const authEmail = `${username}@${INTERNAL_DOMAIN}`;
      const derivedPassword = (await hmacHex(pepper, `pw:${authEmail}:${password}`)) + 'A1';

      const { data: createdData, error: createErr } = await admin.auth.admin.createUser({
        email: authEmail,
        password: derivedPassword,
        email_confirm: true,
        app_metadata: { app: 'tunl' },
        user_metadata: { username },
      });

      if (createErr) {
        if (/already been registered|already exists|duplicate/i.test(createErr.message)) {
          return jsonResponse(
            { error: `Username @${username} is already taken. Try another or log in.` },
            409
          );
        }
        return jsonResponse({ error: createErr.message || 'Could not create account.' }, 400);
      }

      if (createdData?.user?.id) {
        await admin.rpc('sync_account', {
          p_user_id: createdData.user.id,
          p_username: username,
          p_email: authEmail,
        });
      }

      const { data: signInData, error: signInErr } = await authClient.auth.signInWithPassword({
        email: authEmail,
        password: derivedPassword,
      });
      if (signInErr || !signInData?.session) {
        return jsonResponse(
          { error: signInErr?.message || 'Account created — please log in.' },
          500
        );
      }

      return jsonResponse({
        access_token: signInData.session.access_token,
        refresh_token: signInData.session.refresh_token,
        user: signInData.user,
      });
    }

    // -------------------- LOG IN --------------------
    const username = normalizeUsername(rawUsername);
    if (!USERNAME_RE.test(username) || !password) {
      return jsonResponse({ error: 'Enter your username and password.' }, 400);
    }

    const userGuardKey = `user:${username}`;
    const ipGuardKey = `ip_login:${ipHash}`;

    const { data: preCheck } = await admin.rpc('auth_guard_check', {
      p_keys: [userGuardKey, ipGuardKey],
    });
    if (preCheck?.blocked) {
      const retrySec = Number(preCheck.retry_after_sec || 300);
      return jsonResponse(
        { error: `Too many failed attempts. Try again in ${formatRetry(retrySec)}.` },
        429,
        { 'Retry-After': String(retrySec) }
      );
    }

    const authEmail = `${username}@${INTERNAL_DOMAIN}`;
    const derivedPassword = (await hmacHex(pepper, `pw:${authEmail}:${password}`)) + 'A1';

    const { data: loginData, error: loginErr } = await authClient.auth.signInWithPassword({
      email: authEmail,
      password: derivedPassword,
    });

    if (loginErr || !loginData?.session) {
      // Escalating lockouts:
      //  - Per username (defeats rotating-IP botnets): 5 fails -> 5m, 8 -> 15m, 10+ -> 60m
      //  - Per IP (defeats credential stuffing): 12 fails/15m -> 15m, 25+ -> 60m
      const [{ data: uHit }, { data: ipHit }] = await Promise.all([
        admin.rpc('auth_guard_hit', {
          p_key: userGuardKey,
          p_window_sec: 3600,
          p_t1: 5,
          p_lock1_sec: 300,
          p_t2: 8,
          p_lock2_sec: 900,
          p_t3: 10,
          p_lock3_sec: 3600,
        }),
        admin.rpc('auth_guard_hit', {
          p_key: ipGuardKey,
          p_window_sec: 900,
          p_t1: 12,
          p_lock1_sec: 900,
          p_t2: 25,
          p_lock2_sec: 3600,
        }),
      ]);

      const retrySec = Math.max(
        Number(uHit?.retry_after_sec || 0),
        Number(ipHit?.retry_after_sec || 0)
      );
      if (retrySec > 0) {
        return jsonResponse(
          { error: `Too many failed attempts. Try again in ${formatRetry(retrySec)}.` },
          429,
          { 'Retry-After': String(retrySec) }
        );
      }

      return jsonResponse({ error: 'Incorrect username or password.' }, 401);
    }

    // Valid password -> reset account failure counter & sync tunl.accounts
    await admin.rpc('auth_guard_clear', { p_key: userGuardKey });
    const synced = await ensureTunlAccountSynced(
      loginData.user,
      username,
      authEmail,
      derivedPassword,
      loginData.session
    );

    return jsonResponse({
      access_token: synced.session.access_token,
      refresh_token: synced.session.refresh_token,
      user: synced.user,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: msg || 'Authentication failed.' }, 500);
  }
});
