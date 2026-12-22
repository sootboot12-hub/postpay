// PostPay Data & Auth Layer — Powered by Supabase (@supabase/supabase-js)
// Automatically uses Supabase when credentials are provided via .env (/api/config)
// or via the in-app "Connect Supabase" modal. Falls back to an isolated local
// preview store before Supabase credentials are entered so every workflow is testable immediately.

export const SOCIAL_NETWORKS = [
  {
    id: 'instagram',
    name: 'Instagram',
    short: 'IG',
    placeholder: 'https://www.instagram.com/reel/...',
    defaultRate: 120,
    hosts: ['instagram.com', 'instagr.am'],
    color: '#C13584',
    bg: '#FCEBF4',
  },
  {
    id: 'x',
    name: 'X (Twitter)',
    short: 'X',
    placeholder: 'https://x.com/username/status/...',
    defaultRate: 65,
    hosts: ['x.com', 'twitter.com'],
    color: '#141816',
    bg: '#ECEEEB',
  },
  {
    id: 'youtube',
    name: 'YouTube',
    short: 'YT',
    placeholder: 'https://youtube.com/shorts/...',
    defaultRate: 250,
    hosts: ['youtube.com', 'youtu.be'],
    color: '#C41E1E',
    bg: '#FDECEC',
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    short: 'IN',
    placeholder: 'https://www.linkedin.com/posts/...',
    defaultRate: 110,
    hosts: ['linkedin.com', 'lnkd.in'],
    color: '#0A66C2',
    bg: '#E8F2FC',
  },
  {
    id: 'facebook',
    name: 'Facebook',
    short: 'FB',
    placeholder: 'https://www.facebook.com/.../posts/...',
    defaultRate: 70,
    hosts: ['facebook.com', 'fb.watch', 'fb.com'],
    color: '#1877F2',
    bg: '#EAF3FE',
  },
  {
    id: 'reddit',
    name: 'Reddit',
    short: 'RD',
    placeholder: 'https://www.reddit.com/r/.../comments/...',
    defaultRate: 90,
    hosts: ['reddit.com', 'redd.it'],
    color: '#D93A00',
    bg: '#FEEFE8',
  },
  {
    id: 'threads',
    name: 'Threads',
    short: 'TH',
    placeholder: 'https://www.threads.net/@username/post/...',
    defaultRate: 55,
    hosts: ['threads.net', 'threads.com'],
    color: '#1F2421',
    bg: '#EFEFEF',
  },
  {
    id: 'telegram',
    name: 'Telegram',
    short: 'TG',
    placeholder: 'https://t.me/channel_name/123',
    defaultRate: 85,
    hosts: ['t.me', 'telegram.me'],
    color: '#0077B5',
    bg: '#E6F5FC',
  },
];

export const NETWORK_MAP = Object.fromEntries(SOCIAL_NETWORKS.map((n) => [n.id, n]));

export const UPI_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const REFERRAL_COMMISSION_RATE = 0.005; // 0.5%

export function isValidEmail(value) {
  return EMAIL_REGEX.test(String(value || '').trim());
}

export function computeReferralCommission(payoutAmount) {
  const paise = Math.round(Number(payoutAmount || 0) * 100);
  if (!Number.isFinite(paise) || paise <= 0) return 0;
  // Exact integer half-away-from-zero 0.5% (5 / 1000), matching PostgreSQL numeric round(x * 0.005, 2)
  const commPaise = Math.max(1, Math.floor((paise * 5 + 500) / 1000));
  return commPaise / 100;
}

export function normalizeReferralCode(code) {
  return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 16);
}

export function isValidHttpUrl(value) {
  try {
    const parsed = new URL(String(value || '').trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isValidUpiId(value) {
  return UPI_REGEX.test(String(value || '').trim());
}

export function matchesNetworkHost(networkId, urlStr) {
  const net = NETWORK_MAP[networkId];
  if (!net || !isValidHttpUrl(urlStr)) return true;
  const host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, '');
  return net.hosts.some((h) => host === h || host.endsWith('.' + h));
}

export function normalizePostUrl(urlStr) {
  const raw = String(urlStr || '').trim();
  if (!isValidHttpUrl(raw)) return '';
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname
      .toLowerCase()
      .replace(/^(www\.|m\.|mobile\.|mbasic\.|old\.|new\.|amp\.|touch\.)+/i, '');
    const path = parsed.pathname.replace(/\/+$/, '');

    // X / Twitter
    if (host === 'x.com' || host === 'twitter.com') {
      const m = path.match(/\/status(?:es)?\/([0-9]+)/i);
      return m ? `x.com/status/${m[1]}` : `x.com${path.toLowerCase()}`;
    }

    // Instagram
    if (host === 'instagram.com' || host === 'instagr.am') {
      const m = path.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
      return m ? `instagram.com/${m[1]}` : `instagram.com${path}`;
    }

    // YouTube / Shorts / youtu.be
    if (host === 'youtu.be') {
      const m = path.match(/^\/([A-Za-z0-9_-]{6,})/i);
      if (m) return `youtube.com/${m[1]}`;
    } else if (host === 'youtube.com') {
      const m = path.match(/\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{6,})/i);
      if (m) return `youtube.com/${m[1]}`;
      const v = parsed.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{6,}$/.test(v)) return `youtube.com/${v}`;
      return `youtube.com${path}`;
    }

    // Reddit / redd.it
    if (host === 'redd.it') {
      const m = path.match(/^\/([A-Za-z0-9]+)/i);
      if (m) return `reddit.com/${m[1].toLowerCase()}`;
    } else if (host === 'reddit.com') {
      const m = path.match(/\/comments\/([A-Za-z0-9]+)/i);
      if (m) return `reddit.com/${m[1].toLowerCase()}`;
      return `reddit.com${path.toLowerCase()}`;
    }

    // Threads
    if (host === 'threads.net' || host === 'threads.com') {
      return `threads.net${path}`;
    }

    // Telegram
    if (host === 't.me' || host === 'telegram.me' || host === 'telegram.dog') {
      return `t.me${path.toLowerCase()}`;
    }

    // Facebook
    if (host === 'facebook.com' || host === 'fb.com' || host === 'fb.watch') {
      const idParam =
        parsed.searchParams.get('story_fbid') ||
        parsed.searchParams.get('fbid') ||
        parsed.searchParams.get('v');
      return idParam
        ? `facebook.com${path.toLowerCase()}?id=${idParam}`
        : `facebook.com${path.toLowerCase()}`;
    }

    return `${host}${path}`;
  } catch {
    return '';
  }
}

const STORAGE_KEYS = {
  sbConfig: 'postpay_supabase_config_v1',
  posterKey: 'postpay_poster_key_v1',
  demoData: 'postpay_demo_data_v1',
  demoAuth: 'postpay_demo_auth_v1',
  demoUsers: 'postpay_demo_users_v1',
  pendingRef: 'postpay_pending_ref_v1',
};

function makeLocalReferralCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'PP-';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function makeUuid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getOrCreateLocalPosterKey() {
  let key = localStorage.getItem(STORAGE_KEYS.posterKey);
  if (!key) {
    key = 'poster_' + makeUuid().slice(0, 12);
    localStorage.setItem(STORAGE_KEYS.posterKey, key);
  }
  return key;
}

function rotateLocalPosterKey() {
  const key = 'poster_' + makeUuid().slice(0, 12);
  try {
    localStorage.setItem(STORAGE_KEYS.posterKey, key);
  } catch {}
  return key;
}

function readDemoUsers() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.demoUsers);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeDemoUsers(users) {
  try {
    localStorage.setItem(STORAGE_KEYS.demoUsers, JSON.stringify(users));
  } catch {}
}

export const SAMPLE_CAMPAIGNS = [
  {
    advertiser_name: 'Kova Brew Co.',
    title: 'Cold Brew Concentrate Launch Drop',
    target_url: 'https://kovabrew.in/launch',
    brief:
      'Share our launch link with a short honest caption or morning coffee clip. Keep post public for 48h and include #KovaBrew.',
    networks: { instagram: 120, x: 65, youtube: 240, threads: 55 },
    total_budget: 12000,
    remaining_budget: 10940,
    status: 'active',
  },
  {
    advertiser_name: 'FinLedger India',
    title: 'Free GST Invoice Maker for Freelancers',
    target_url: 'https://finledger.app/gst-free',
    brief:
      'Highlight zero-watermark GST invoicing for Indian freelancers & creators. Include the link in your post or pinned comment.',
    networks: { linkedin: 110, x: 75, reddit: 95, telegram: 85 },
    total_budget: 8500,
    remaining_budget: 7820,
    status: 'active',
  },
  {
    advertiser_name: 'AeroStep Running',
    title: 'Monsoon Trail Shoes — Early Bird 30% Off',
    target_url: 'https://aerostep.store/monsoon',
    brief:
      'Ideal for running, gym, and lifestyle accounts. Mention the 30% early bird offer and link directly to the collection.',
    networks: { instagram: 150, youtube: 300, facebook: 70 },
    total_budget: 15000,
    remaining_budget: 14550,
    status: 'active',
  },
];

function createDefaultDemoState() {
  const now = Date.now();
  const campaigns = SAMPLE_CAMPAIGNS.map((c, idx) => ({
    id: makeUuid(),
    advertiser_id: null,
    ...c,
    created_at: new Date(now - (idx + 1) * 3600 * 1000 * 6).toISOString(),
    updated_at: new Date(now - (idx + 1) * 3600 * 1000 * 6).toISOString(),
  }));

  const submissions = [
    {
      id: makeUuid(),
      campaign_id: campaigns[0].id,
      poster_key: 'demo_creator_ananya',
      poster_name: 'Ananya Verma',
      poster_upi_id: 'ananya.verma@okicici',
      network: 'instagram',
      post_url: 'https://www.instagram.com/reel/C8kovaDemo01/',
      payout_amount: 120,
      status: 'paid',
      payout_ref: 'UTR421988103452',
      notes: 'Verified live reel + link in bio',
      created_at: new Date(now - 3600 * 1000 * 4).toISOString(),
      reviewed_at: new Date(now - 3600 * 1000 * 2).toISOString(),
    },
    {
      id: makeUuid(),
      campaign_id: campaigns[1].id,
      poster_key: 'demo_creator_rohan',
      poster_name: 'Rohan Kulkarni',
      poster_upi_id: 'rohank@ybl',
      network: 'x',
      post_url: 'https://x.com/rohank_builds/status/18429001122',
      payout_amount: 75,
      status: 'pending',
      payout_ref: '',
      notes: '',
      created_at: new Date(now - 1000 * 60 * 38).toISOString(),
      reviewed_at: null,
    },
  ];

  return {
    campaigns,
    submissions,
    profiles: {},
    referralEarnings: [],
  };
}

function readDemoState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.demoData);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore corrupted local storage
  }
  const initial = createDefaultDemoState();
  localStorage.setItem(STORAGE_KEYS.demoData, JSON.stringify(initial));
  return initial;
}

function writeDemoState(state) {
  localStorage.setItem(STORAGE_KEYS.demoData, JSON.stringify(state));
}

export class PostPayStore {
  constructor() {
    this.mode = 'demo'; // 'supabase' | 'demo'
    this.supabase = null;
    this.config = { supabaseUrl: '', supabaseAnonKey: '', source: 'none' };
    this.schemaReady = false;
    this.schemaError = null;
    this.user = null;
    this.realtimeChannel = null;
    this.listeners = new Set();
    this._suppressAuthEmit = false;
  }

  isAuthenticated() {
    return Boolean(this.user && this.user.id);
  }

  getUserEmail() {
    return this.user?.email || '';
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emitChange(reason = 'update') {
    for (const fn of this.listeners) {
      try {
        fn(reason);
      } catch (err) {
        console.error('Store listener error:', err);
      }
    }
  }

  getPosterKey() {
    if (this.user && this.user.id) return this.user.id;
    return getOrCreateLocalPosterKey();
  }

  getPendingReferralCode() {
    try {
      return normalizeReferralCode(localStorage.getItem(STORAGE_KEYS.pendingRef) || '');
    } catch {
      return '';
    }
  }

  setPendingReferralCode(code) {
    const clean = normalizeReferralCode(code);
    try {
      if (clean) localStorage.setItem(STORAGE_KEYS.pendingRef, clean);
      else localStorage.removeItem(STORAGE_KEYS.pendingRef);
    } catch {}
    return clean;
  }

  clearPendingReferralCode() {
    try {
      localStorage.removeItem(STORAGE_KEYS.pendingRef);
    } catch {}
  }

  async init() {
    // 1. Check browser-saved override first, then server /api/config (.env)
    let saved = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.sbConfig);
      if (raw) saved = JSON.parse(raw);
    } catch {
      saved = null;
    }

    let envConfig = { supabaseUrl: '', supabaseAnonKey: '', configured: false };
    const isLocalHost =
      typeof location !== 'undefined' &&
      (location.hostname === 'localhost' || location.hostname === '127.0.0.1');

    if (isLocalHost) {
      try {
        const res = await fetch('/api/config', { cache: 'no-store' });
        if (res.ok) envConfig = await res.json();
      } catch {
        // Fallback to static config.json below
      }
    }

    if (!envConfig.configured) {
      try {
        const res = await fetch('./config.json', { cache: 'no-store' });
        if (res.ok) {
          const staticCfg = await res.json();
          if (staticCfg.supabaseUrl && staticCfg.supabaseAnonKey) {
            envConfig = { ...staticCfg, configured: true };
          }
        }
      } catch {
        // No static config.json present
      }
    }

    if (saved && saved.supabaseUrl && saved.supabaseAnonKey) {
      await this.connectSupabase(saved.supabaseUrl, saved.supabaseAnonKey, {
        persist: false,
        source: 'browser',
      });
    } else if (envConfig.configured) {
      await this.connectSupabase(envConfig.supabaseUrl, envConfig.supabaseAnonKey, {
        persist: false,
        source: 'env',
      });
    } else {
      this.mode = 'demo';
      this.schemaReady = true;
      this.schemaError = null;
      try {
        const rawUser = localStorage.getItem(STORAGE_KEYS.demoAuth);
        this.user = rawUser ? JSON.parse(rawUser) : null;
      } catch {
        this.user = null;
      }
    }

    return this.getStatus();
  }

  getStatus() {
    return {
      mode: this.mode,
      schemaReady: this.schemaReady,
      schemaError: this.schemaError,
      supabaseUrl: this.config.supabaseUrl,
      source: this.config.source,
      user: this.user,
      posterKey: this.getPosterKey(),
    };
  }

  async connectSupabase(url, anonKey, { persist = true, source = 'browser' } = {}) {
    const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
    const cleanKey = String(anonKey || '').trim();

    if (!isValidHttpUrl(cleanUrl)) {
      throw new Error('Enter a valid Supabase Project URL (e.g. https://xxxx.supabase.co).');
    }
    if (cleanKey.length < 20) {
      throw new Error('Enter a valid Supabase Publishable / Anon API key.');
    }
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      await new Promise((resolve, reject) => {
        const existing = document.querySelector('script[data-sb-cdn]');
        if (existing) {
          existing.addEventListener('load', resolve, { once: true });
          existing.addEventListener('error', () => reject(new Error('Supabase SDK failed to load.')), { once: true });
          return;
        }
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';
        s.dataset.sbCdn = '1';
        s.onload = resolve;
        s.onerror = () => reject(new Error('Supabase SDK failed to load. Check network or server setup.'));
        document.head.appendChild(s);
      });
    }
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      throw new Error('Supabase SDK failed to load. Refresh the page or check server setup.');
    }

    this.disconnectRealtime();

    const client = window.supabase.createClient(cleanUrl, cleanKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });

    // Verify connectivity and whether schema tables exist
    const { error: probeError } = await client.from('postpay_campaigns').select('id').limit(1);

    this.supabase = client;
    this.mode = 'supabase';
    this.config = { supabaseUrl: cleanUrl, supabaseAnonKey: cleanKey, source };

    if (persist) {
      localStorage.setItem(
        STORAGE_KEYS.sbConfig,
        JSON.stringify({ supabaseUrl: cleanUrl, supabaseAnonKey: cleanKey })
      );
    }

    if (probeError) {
      const msg = probeError.message || String(probeError);
      const isMissingTable =
        probeError.code === '42P01' ||
        probeError.code === 'PGRST205' ||
        /relation .* does not exist/i.test(msg) ||
        /could not find the table/i.test(msg);

      if (isMissingTable) {
        this.schemaReady = false;
        this.schemaError =
          'Connected to Supabase, but the PostPay tables are not created yet. Copy & run supabase/schema.sql in your Supabase SQL Editor.';
      } else {
        this.schemaReady = false;
        this.schemaError = `Supabase connection error: ${msg}`;
      }
    } else {
      this.schemaReady = true;
      this.schemaError = null;
      this.subscribeRealtime();
    }

    // Load active Supabase Auth session if any
    try {
      const { data } = await client.auth.getSession();
      this.user = data?.session?.user || null;
      client.auth.onAuthStateChange((event, session) => {
        const nextUser = session?.user || null;
        const prevId = this.user?.id || null;
        const nextId = nextUser?.id || null;
        this.user = nextUser;
        if (this._suppressAuthEmit || event === 'INITIAL_SESSION') return;
        if (prevId !== nextId || event === 'SIGNED_OUT' || event === 'SIGNED_IN') {
          this.emitChange('auth');
        }
      });
    } catch {
      this.user = null;
    }

    this.emitChange('connection');
    return this.getStatus();
  }

  disconnectSupabase() {
    this.disconnectRealtime();
    localStorage.removeItem(STORAGE_KEYS.sbConfig);
    this.supabase = null;
    this.user = null;
    this.mode = 'demo';
    this.schemaReady = true;
    this.schemaError = null;
    this.config = { supabaseUrl: '', supabaseAnonKey: '', source: 'none' };
    this.emitChange('connection');
  }

  subscribeRealtime() {
    if (!this.supabase) return;
    this.disconnectRealtime();
    // Subscribe to campaign changes (low volume); submissions refresh on action/tab switch
    // so thousands of concurrent posters don't amplify realtime traffic.
    this.realtimeChannel = this.supabase
      .channel('postpay-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'postpay_campaigns' },
        () => this.emitChange('realtime:campaigns')
      )
      .subscribe();
  }

  disconnectRealtime() {
    if (this.supabase && this.realtimeChannel) {
      try {
        this.supabase.removeChannel(this.realtimeChannel);
      } catch {
        // ignore
      }
    }
    this.realtimeChannel = null;
  }

  // -------------------- Account Auth (Supabase Auth + Demo Fallback) --------------------

  async _linkGuestDataInSupabase(guestKey) {
    if (!this.supabase || !this.user?.id || !guestKey || guestKey === this.user.id) return null;
    try {
      const { data, error } = await this.supabase.rpc('postpay_link_guest_account', {
        p_guest_key: guestKey,
      });
      if (error) return null;
      if (this.user.email) {
        await this.supabase
          .from('postpay_poster_profiles')
          .update({ email: this.user.email })
          .eq('poster_key', this.user.id)
          .eq('email', '');
      }
      return data;
    } catch {
      return null;
    }
  }

  _linkGuestDataInDemo(guestKey, user) {
    if (!user?.id || !guestKey || guestKey === user.id) return;
    const state = readDemoState();
    const guestProf = state.profiles[guestKey];
    const userProf = state.profiles[user.id];
    if (guestProf && !userProf) {
      state.profiles[user.id] = {
        ...guestProf,
        user_id: user.id,
        poster_key: user.id,
        email: user.email || guestProf.email || '',
      };
      delete state.profiles[guestKey];
    } else if (guestProf && userProf) {
      userProf.is_premium = Boolean(userProf.is_premium || guestProf.is_premium);
      userProf.premium_since = userProf.premium_since || guestProf.premium_since || null;
      userProf.referred_by_code = userProf.referred_by_code || guestProf.referred_by_code || null;
      userProf.referred_by_poster_key =
        userProf.referred_by_poster_key || guestProf.referred_by_poster_key || null;
      delete state.profiles[guestKey];
    }
    for (const p of Object.values(state.profiles)) {
      if (p.referred_by_poster_key === guestKey) p.referred_by_poster_key = user.id;
    }
    for (const s of state.submissions || []) {
      if (s.poster_key === guestKey) {
        s.poster_key = user.id;
        s.user_id = user.id;
      }
      if (s.referred_by_poster_key === guestKey) s.referred_by_poster_key = user.id;
    }
    for (const e of state.referralEarnings || []) {
      if (e.referrer_poster_key === guestKey) e.referrer_poster_key = user.id;
      if (e.poster_key === guestKey) e.poster_key = user.id;
    }
    writeDemoState(state);
  }

  async signUp(emailOrOpts, passwordArg) {
    const opts =
      typeof emailOrOpts === 'object' && emailOrOpts !== null
        ? emailOrOpts
        : { email: emailOrOpts, password: passwordArg };
    const cleanEmail = String(opts.email || '').trim().toLowerCase();
    const cleanPassword = String(opts.password || '');
    const cleanName = String(opts.full_name || '').trim();
    const cleanUpi = String(opts.upi_id || '').trim().toLowerCase();
    const cleanApp = String(opts.upi_app || 'Google Pay').trim();

    if (!isValidEmail(cleanEmail)) {
      throw new Error('Enter a valid email address.');
    }
    if (cleanPassword.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }
    if ((cleanName || cleanUpi) && (!cleanName || cleanName.length < 2 || !isValidUpiId(cleanUpi))) {
      throw new Error('Enter both your name and a valid UPI ID (or leave both blank for now).');
    }

    const guestKey = getOrCreateLocalPosterKey();

    if (this.mode === 'supabase' && this.supabase) {
      this._suppressAuthEmit = true;
      try {
        const { data, error } = await this.supabase.auth.signUp({
          email: cleanEmail,
          password: cleanPassword,
          options: cleanName ? { data: { full_name: cleanName } } : undefined,
        });
        if (error) {
          if (/already registered|already exists/i.test(error.message)) {
            throw new Error('An account with this email already exists. Try logging in instead.');
          }
          throw new Error(error.message);
        }

        const session = data?.session || null;
        this.user = session?.user || data?.user || null;

        if (session && this.user?.id) {
          await this._linkGuestDataInSupabase(guestKey);
          if (cleanName && cleanUpi) {
            await this.savePosterProfile({
              full_name: cleanName,
              upi_id: cleanUpi,
              upi_app: cleanApp,
              phone: '',
            });
          }
        }

        return {
          user: this.user,
          session,
          needsConfirmation: !session,
        };
      } finally {
        this._suppressAuthEmit = false;
        this.emitChange('auth');
      }
    }

    // Local preview/demo auth
    const users = readDemoUsers();
    if (users[cleanEmail]) {
      throw new Error('An account with this email already exists. Try logging in instead.');
    }
    const demoUser = {
      id: makeUuid(),
      email: cleanEmail,
      user_metadata: cleanName ? { full_name: cleanName } : {},
      created_at: new Date().toISOString(),
    };
    users[cleanEmail] = { ...demoUser, password: cleanPassword };
    writeDemoUsers(users);
    localStorage.setItem(STORAGE_KEYS.demoAuth, JSON.stringify(demoUser));
    this.user = demoUser;
    this._linkGuestDataInDemo(guestKey, demoUser);
    if (cleanName && cleanUpi) {
      await this.savePosterProfile({
        full_name: cleanName,
        upi_id: cleanUpi,
        upi_app: cleanApp,
        phone: '',
      });
    }
    this.emitChange('auth');
    return { user: demoUser, session: { user: demoUser }, needsConfirmation: false };
  }

  async signIn(emailOrOpts, passwordArg) {
    const opts =
      typeof emailOrOpts === 'object' && emailOrOpts !== null
        ? emailOrOpts
        : { email: emailOrOpts, password: passwordArg };
    const cleanEmail = String(opts.email || '').trim().toLowerCase();
    const cleanPassword = String(opts.password || '');

    if (!isValidEmail(cleanEmail)) {
      throw new Error('Enter a valid email address.');
    }
    if (!cleanPassword) {
      throw new Error('Enter your password.');
    }

    const guestKey = getOrCreateLocalPosterKey();

    if (this.mode === 'supabase' && this.supabase) {
      this._suppressAuthEmit = true;
      try {
        const { data, error } = await this.supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: cleanPassword,
        });
        if (error) {
          if (/invalid login credentials/i.test(error.message)) {
            throw new Error('Incorrect email or password.');
          }
          throw new Error(error.message);
        }
        this.user = data?.user || data?.session?.user || null;
        if (this.user?.id) {
          await this._linkGuestDataInSupabase(guestKey);
        }
        return { user: this.user, session: data?.session || null };
      } finally {
        this._suppressAuthEmit = false;
        this.emitChange('auth');
      }
    }

    const users = readDemoUsers();
    const match = users[cleanEmail];
    if (!match || match.password !== cleanPassword) {
      throw new Error('Incorrect email or password.');
    }
    const { password: _ignored, ...demoUser } = match;
    localStorage.setItem(STORAGE_KEYS.demoAuth, JSON.stringify(demoUser));
    this.user = demoUser;
    this._linkGuestDataInDemo(guestKey, demoUser);
    this.emitChange('auth');
    return { user: demoUser, session: { user: demoUser } };
  }

  async signOut() {
    this._suppressAuthEmit = true;
    try {
      if (this.mode === 'supabase' && this.supabase) {
        await this.supabase.auth.signOut();
      } else {
        localStorage.removeItem(STORAGE_KEYS.demoAuth);
      }
      this.user = null;
      rotateLocalPosterKey();
    } finally {
      this._suppressAuthEmit = false;
      this.emitChange('auth');
    }
  }

  // -------------------- Campaigns (Advertisers) --------------------

  async listCampaigns() {
    if (this.mode === 'supabase') {
      if (!this.schemaReady) return [];
      const { data, error } = await this.supabase
        .from('postpay_campaigns')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data || []).map((c) => ({
        ...c,
        total_budget: Number(c.total_budget),
        remaining_budget: Number(c.remaining_budget),
      }));
    }
    const state = readDemoState();
    return [...state.campaigns].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }

  async createCampaign(input) {
    const advertiser_name = String(input.advertiser_name || '').trim();
    const title = String(input.title || '').trim();
    const target_url = String(input.target_url || '').trim();
    const brief = String(input.brief || '').trim();
    const generation_prompt = String(input.generation_prompt || '').trim();
    const total_budget = Number(input.total_budget);
    const networks = {};

    for (const [netId, rateRaw] of Object.entries(input.networks || {})) {
      const rate = Number(rateRaw);
      if (!NETWORK_MAP[netId]) continue;
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new Error(`Enter a valid ₹ payout rate (> 0) for ${NETWORK_MAP[netId].name}.`);
      }
      networks[netId] = Math.round(rate * 100) / 100;
    }

    if (advertiser_name.length < 2) throw new Error('Enter your brand or advertiser name.');
    if (title.length < 3) throw new Error('Enter a clear campaign title (at least 3 characters).');
    if (!isValidHttpUrl(target_url)) {
      throw new Error('Enter a valid website link starting with https:// or http://');
    }
    const rateValues = Object.values(networks);
    if (rateValues.length === 0) {
      throw new Error('Select at least one preferred social network and set its payout per post.');
    }
    if (!Number.isFinite(total_budget) || total_budget <= 0) {
      throw new Error('Enter a valid total budget greater than ₹0.');
    }
    const maxRate = Math.max(...rateValues);
    if (maxRate > total_budget) {
      throw new Error(
        `Total budget (₹${total_budget}) must be at least your highest network payout (₹${maxRate}).`
      );
    }

    const row = {
      advertiser_id: this.user?.id || null,
      advertiser_name,
      title,
      target_url,
      brief,
      generation_prompt,
      networks,
      total_budget: Math.round(total_budget * 100) / 100,
      remaining_budget: Math.round(total_budget * 100) / 100,
      status: 'active',
    };

    if (this.mode === 'supabase') {
      if (!this.schemaReady) {
        throw new Error('Run supabase/schema.sql in your Supabase SQL Editor first.');
      }
      const { data, error } = await this.supabase.from('postpay_campaigns').insert(row).select().single();
      if (error) throw new Error(error.message);
      this.emitChange('campaigns');
      return {
        ...data,
        total_budget: Number(data.total_budget),
        remaining_budget: Number(data.remaining_budget),
      };
    }

    const state = readDemoState();
    const created = {
      id: makeUuid(),
      ...row,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    state.campaigns.unshift(created);
    writeDemoState(state);
    this.emitChange('campaigns');
    return created;
  }

  async updateCampaign(campaignId, input) {
    if (!campaignId) throw new Error('Campaign ID is required.');

    const advertiser_name = String(input.advertiser_name || '').trim();
    const title = String(input.title || '').trim();
    const target_url = String(input.target_url || '').trim();
    const brief = String(input.brief || '').trim();
    const generation_prompt = String(input.generation_prompt || '').trim();
    const total_budget = Math.round(Number(input.total_budget) * 100) / 100;
    const networks = {};

    for (const [netId, rateRaw] of Object.entries(input.networks || {})) {
      const rate = Number(rateRaw);
      if (!NETWORK_MAP[netId]) continue;
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new Error(`Enter a valid ₹ payout rate (> 0) for ${NETWORK_MAP[netId].name}.`);
      }
      networks[netId] = Math.round(rate * 100) / 100;
    }

    if (advertiser_name.length < 2) throw new Error('Enter your brand or advertiser name.');
    if (title.length < 3) throw new Error('Enter a clear ad title (at least 3 characters).');
    if (!isValidHttpUrl(target_url)) {
      throw new Error('Enter a valid website link starting with https:// or http://');
    }
    const rateValues = Object.values(networks);
    if (rateValues.length === 0) {
      throw new Error('Select at least one preferred social network and set its payout per post.');
    }
    if (!Number.isFinite(total_budget) || total_budget <= 0) {
      throw new Error('Enter a valid total budget greater than ₹0.');
    }
    const maxRate = Math.max(...rateValues);
    const minRate = Math.min(...rateValues);
    if (maxRate > total_budget) {
      throw new Error(
        `Total budget (₹${total_budget}) must be at least your highest network payout (₹${maxRate}).`
      );
    }

    // Fetch current campaign to preserve already-spent budget accurately
    let existing = null;
    if (this.mode === 'supabase') {
      if (!this.schemaReady) {
        throw new Error('Run supabase/schema.sql in your Supabase SQL Editor first.');
      }
      const { data, error } = await this.supabase
        .from('postpay_campaigns')
        .select('*')
        .eq('id', campaignId)
        .single();
      if (error || !data) throw new Error(error?.message || 'Ad not found.');
      existing = {
        ...data,
        total_budget: Number(data.total_budget),
        remaining_budget: Number(data.remaining_budget),
      };
    } else {
      const state = readDemoState();
      existing = state.campaigns.find((c) => c.id === campaignId);
      if (!existing) throw new Error('Ad not found.');
    }

    const spent = Math.max(0, Math.round((existing.total_budget - existing.remaining_budget) * 100) / 100);
    if (total_budget < spent) {
      throw new Error(
        `Total budget cannot be lower than ₹${spent} already spent on approved/paid posts.`
      );
    }

    const remaining_budget = Math.round((total_budget - spent) * 100) / 100;
    let status = existing.status;
    if (status === 'completed' && remaining_budget >= minRate) {
      status = 'active';
    } else if (status === 'active' && remaining_budget < minRate) {
      status = 'completed';
    }

    const patch = {
      advertiser_name,
      title,
      target_url,
      brief,
      generation_prompt,
      networks,
      total_budget,
      remaining_budget,
      status,
    };

    if (this.mode === 'supabase') {
      const { data, error } = await this.supabase
        .from('postpay_campaigns')
        .update(patch)
        .eq('id', campaignId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      this.emitChange('campaigns');
      return {
        ...data,
        total_budget: Number(data.total_budget),
        remaining_budget: Number(data.remaining_budget),
      };
    }

    const state = readDemoState();
    const target = state.campaigns.find((c) => c.id === campaignId);
    Object.assign(target, patch, { updated_at: new Date().toISOString() });
    writeDemoState(state);
    this.emitChange('campaigns');
    return target;
  }

  async updateCampaignStatus(campaignId, status) {
    if (!['active', 'paused', 'completed'].includes(status)) {
      throw new Error('Invalid campaign status.');
    }
    if (this.mode === 'supabase') {
      const { data, error } = await this.supabase
        .from('postpay_campaigns')
        .update({ status })
        .eq('id', campaignId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      this.emitChange('campaigns');
      return data;
    }

    const state = readDemoState();
    const campaign = state.campaigns.find((c) => c.id === campaignId);
    if (!campaign) throw new Error('Campaign not found.');
    campaign.status = status;
    campaign.updated_at = new Date().toISOString();
    writeDemoState(state);
    this.emitChange('campaigns');
    return campaign;
  }

  async seedSampleCampaignsInSupabase() {
    if (this.mode !== 'supabase' || !this.schemaReady) {
      throw new Error('Connect Supabase and run schema.sql first.');
    }
    const rows = SAMPLE_CAMPAIGNS.map((c) => ({
      advertiser_id: this.user?.id || null,
      advertiser_name: c.advertiser_name,
      title: c.title,
      target_url: c.target_url,
      brief: c.brief,
      networks: c.networks,
      total_budget: c.total_budget,
      remaining_budget: c.total_budget,
      status: 'active',
    }));
    const { data, error } = await this.supabase.from('postpay_campaigns').insert(rows).select();
    if (error) throw new Error(error.message);
    this.emitChange('campaigns');
    return data;
  }

  // -------------------- Poster UPI Settings --------------------

  async getPosterProfile() {
    const posterKey = this.getPosterKey();
    if (this.mode === 'supabase') {
      if (!this.schemaReady) return null;
      if (this.user && this.user.id) {
        const { data, error } = await this.supabase
          .from('postpay_poster_profiles')
          .select('*')
          .or(`poster_key.eq.${posterKey},user_id.eq.${this.user.id}`)
          .limit(1)
          .maybeSingle();
        if (error) throw new Error(error.message);
        return data;
      }
      const { data, error } = await this.supabase
        .from('postpay_poster_profiles')
        .select('*')
        .eq('poster_key', posterKey)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    }
    const state = readDemoState();
    return state.profiles[posterKey] || null;
  }

  async savePosterProfile({ full_name, upi_id, upi_app, phone }) {
    const cleanName = String(full_name || '').trim();
    const cleanUpi = String(upi_id || '').trim().toLowerCase();
    const cleanApp = String(upi_app || 'Google Pay').trim();
    const cleanPhone = String(phone || '').trim();

    if (cleanName.length < 2) throw new Error('Enter the account holder full name.');
    if (!isValidUpiId(cleanUpi)) {
      throw new Error('Enter a valid UPI ID (e.g. yourname@okicici, yourname@ybl, yourname@paytm).');
    }

    const posterKey = this.getPosterKey();
    const record = {
      user_id: this.user?.id || null,
      poster_key: posterKey,
      email: this.user?.email || '',
      full_name: cleanName,
      upi_id: cleanUpi,
      upi_app: cleanApp,
      phone: cleanPhone,
    };

    if (this.mode === 'supabase') {
      if (!this.schemaReady) {
        throw new Error('Run supabase/schema.sql in your Supabase SQL Editor first.');
      }
      let { data, error } = await this.supabase
        .from('postpay_poster_profiles')
        .upsert(record, { onConflict: 'poster_key' })
        .select()
        .single();
      if (error) throw new Error(error.message);

      // Auto-claim pending invite link & unlock PostPay Premium when saving UPI
      const pendingCode = this.getPendingReferralCode();
      if (pendingCode && !data.referred_by_poster_key && data.referral_code !== pendingCode) {
        try {
          data = await this.claimReferral(pendingCode);
          this.clearPendingReferralCode();
        } catch {
          // Keep saved profile even if referral code was invalid or self-referral
        }
      }

      this.emitChange('profile');
      return data;
    }

    const state = readDemoState();
    const prev = state.profiles[posterKey] || {};
    let saved = {
      id: prev.id || makeUuid(),
      referral_code: prev.referral_code || makeLocalReferralCode(),
      referred_by_code: prev.referred_by_code || null,
      referred_by_poster_key: prev.referred_by_poster_key || null,
      is_premium: Boolean(prev.is_premium),
      premium_since: prev.premium_since || null,
      ...record,
      updated_at: new Date().toISOString(),
    };
    state.profiles[posterKey] = saved;
    writeDemoState(state);

    const pendingCode = this.getPendingReferralCode();
    if (pendingCode && !saved.referred_by_poster_key && saved.referral_code !== pendingCode) {
      try {
        saved = await this.claimReferral(pendingCode);
        this.clearPendingReferralCode();
      } catch {}
    }

    this.emitChange('profile');
    return saved;
  }

  // -------------------- Referrals (0.5% Commission) & PostPay Premium --------------------

  async lookupReferralCode(code) {
    const clean = normalizeReferralCode(code);
    if (!clean || clean.length < 4) return null;

    if (this.mode === 'supabase') {
      if (!this.schemaReady) return null;
      const { data, error } = await this.supabase.rpc('postpay_lookup_referral_code', {
        p_code: clean,
      });
      if (error) return null;
      return data || null;
    }

    const state = readDemoState();
    const match = Object.values(state.profiles || {}).find(
      (p) => normalizeReferralCode(p.referral_code) === clean
    );
    return match ? { referral_code: match.referral_code, referrer_name: match.full_name } : null;
  }

  async claimReferral(code) {
    const clean = normalizeReferralCode(code);
    if (!clean || clean.length < 4) {
      throw new Error('Enter a valid invite code (e.g. PP-XXXXXX).');
    }
    const posterKey = this.getPosterKey();

    if (this.mode === 'supabase') {
      if (!this.schemaReady) {
        throw new Error('Run supabase/schema.sql in your Supabase SQL Editor first.');
      }
      const { data, error } = await this.supabase.rpc('postpay_claim_referral', {
        p_poster_key: posterKey,
        p_referral_code: clean,
      });
      if (error) throw new Error(error.message);
      this.clearPendingReferralCode();
      this.emitChange('profile');
      return data;
    }

    const state = readDemoState();
    const poster = state.profiles[posterKey];
    if (!poster) throw new Error('Save your UPI profile first to unlock PostPay Premium.');
    if (poster.referred_by_poster_key) {
      if (poster.referred_by_code === clean) return poster;
      throw new Error('Referral invite already claimed on your account.');
    }
    const referrer = Object.values(state.profiles).find(
      (p) => normalizeReferralCode(p.referral_code) === clean
    );
    if (!referrer) throw new Error(`Referral code ${clean} not found.`);
    if (referrer.poster_key === poster.poster_key || referrer.upi_id === poster.upi_id) {
      throw new Error('You cannot use your own referral code.');
    }
    poster.referred_by_code = referrer.referral_code;
    poster.referred_by_poster_key = referrer.poster_key;
    poster.is_premium = true;
    poster.premium_since = poster.premium_since || new Date().toISOString();
    writeDemoState(state);
    this.clearPendingReferralCode();
    this.emitChange('profile');
    return poster;
  }

  async getReferralSummary() {
    const posterKey = this.getPosterKey();
    if (this.mode === 'supabase') {
      if (!this.schemaReady) {
        return { invited_count: 0, earned_amount: 0, paid_amount: 0, pending_amount: 0, earnings: [] };
      }
      const { data, error } = await this.supabase.rpc('postpay_get_referral_summary', {
        p_poster_key: posterKey,
      });
      if (error) {
        return { invited_count: 0, earned_amount: 0, paid_amount: 0, pending_amount: 0, earnings: [] };
      }
      return {
        invited_count: Number(data?.invited_count || 0),
        earned_amount: Number(data?.earned_amount || 0),
        paid_amount: Number(data?.paid_amount || 0),
        pending_amount: Number(data?.pending_amount || 0),
        earnings: Array.isArray(data?.earnings)
          ? data.earnings.map((e) => ({
              ...e,
              post_payout_amount: Number(e.post_payout_amount || 0),
              commission_amount: Number(e.commission_amount || 0),
            }))
          : [],
      };
    }

    const state = readDemoState();
    const invited_count = Object.values(state.profiles || {}).filter(
      (p) => p.referred_by_poster_key === posterKey
    ).length;
    const earnings = (state.referralEarnings || [])
      .filter((e) => e.referrer_poster_key === posterKey)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const earned_amount = earnings
      .filter((e) => e.status === 'earned' || e.status === 'paid')
      .reduce((s, e) => s + Number(e.commission_amount || 0), 0);
    const paid_amount = earnings
      .filter((e) => e.status === 'paid')
      .reduce((s, e) => s + Number(e.commission_amount || 0), 0);
    const pending_amount = earnings
      .filter((e) => e.status === 'pending')
      .reduce((s, e) => s + Number(e.commission_amount || 0), 0);
    return { invited_count, earned_amount, paid_amount, pending_amount, earnings };
  }

  async listAllReferralEarnings(limit = 200) {
    if (this.mode === 'supabase') {
      if (!this.schemaReady) return [];
      const { data, error } = await this.supabase
        .from('postpay_referral_earnings')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) return [];
      return (data || []).map((e) => ({
        ...e,
        post_payout_amount: Number(e.post_payout_amount || 0),
        commission_amount: Number(e.commission_amount || 0),
      }));
    }
    const state = readDemoState();
    return [...(state.referralEarnings || [])].sort(
      (a, b) => new Date(b.created_at) - new Date(a.created_at)
    );
  }

  async payReferralEarning(earningId, payoutRef = '') {
    if (this.mode === 'supabase') {
      const { data, error } = await this.supabase.rpc('postpay_pay_referral_earning', {
        p_earning_id: earningId,
        p_payout_ref: String(payoutRef || '').trim(),
      });
      if (error) throw new Error(error.message);
      this.emitChange('submissions');
      return data;
    }
    const state = readDemoState();
    const row = (state.referralEarnings || []).find((e) => e.id === earningId);
    if (!row) throw new Error('Referral earning not found.');
    row.status = 'paid';
    row.payout_ref = String(payoutRef || '').trim() || row.payout_ref;
    row.paid_at = new Date().toISOString();
    writeDemoState(state);
    this.emitChange('submissions');
    return row;
  }

  // -------------------- Submissions & Payouts --------------------

  // Fast scoped query for Poster view: fetches ONLY this user's own submissions
  async listMySubmissions() {
    const posterKey = this.getPosterKey();
    if (this.mode === 'supabase') {
      if (!this.schemaReady) return [];
      let query = this.supabase
        .from('postpay_submissions')
        .select('*, campaign:postpay_campaigns(id, advertiser_name, title, target_url)')
        .order('created_at', { ascending: false })
        .limit(100);
      if (this.user && this.user.id) {
        query = query.or(`poster_key.eq.${posterKey},user_id.eq.${this.user.id}`);
      } else {
        query = query.eq('poster_key', posterKey);
      }
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      return (data || []).map((s) => ({
        ...s,
        payout_amount: Number(s.payout_amount),
      }));
    }
    const all = await this.listSubmissions();
    return all.filter((s) => s.poster_key === posterKey || (this.user?.id && s.user_id === this.user.id));
  }

  // O(1) indexed duplicate check against PostgreSQL partial unique index
  async checkDuplicatePostUrl(urlStr) {
    const norm = normalizePostUrl(urlStr);
    if (!norm) return null;
    if (this.mode === 'supabase') {
      if (!this.schemaReady) return null;
      const { data, error } = await this.supabase
        .from('postpay_submissions')
        .select('id, status')
        .eq('normalized_post_url', norm)
        .neq('status', 'rejected')
        .limit(1);
      if (error) return null;
      return data && data[0] ? data[0] : null;
    }
    const state = readDemoState();
    return (
      state.submissions.find(
        (s) =>
          s.status !== 'rejected' &&
          ((s.normalized_post_url && s.normalized_post_url === norm) ||
            normalizePostUrl(s.post_url) === norm)
      ) || null
    );
  }

  // Full submissions list (loaded on demand in Advertiser Review & Pay view)
  async listSubmissions(limit = 200) {
    if (this.mode === 'supabase') {
      if (!this.schemaReady) return [];
      const { data, error } = await this.supabase
        .from('postpay_submissions')
        .select('*, campaign:postpay_campaigns(id, advertiser_name, title, target_url)')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw new Error(error.message);
      return (data || []).map((s) => ({
        ...s,
        payout_amount: Number(s.payout_amount),
      }));
    }

    const state = readDemoState();
    const byId = Object.fromEntries(state.campaigns.map((c) => [c.id, c]));
    return [...state.submissions]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .map((s) => {
        const c = byId[s.campaign_id];
        return {
          ...s,
          payout_amount: Number(s.payout_amount),
          campaign: c
            ? {
                id: c.id,
                advertiser_name: c.advertiser_name,
                title: c.title,
                target_url: c.target_url,
              }
            : null,
        };
      });
  }

  async submitPost({ campaign_id, network, post_url, poster_name, poster_upi_id }) {
    const cleanUrl = String(post_url || '').trim();
    const cleanName = String(poster_name || '').trim();
    const cleanUpi = String(poster_upi_id || '').trim().toLowerCase();

    if (!campaign_id) throw new Error('Choose an advertiser campaign first.');
    if (!network || !NETWORK_MAP[network]) throw new Error('Select a social network.');
    if (!isValidHttpUrl(cleanUrl)) {
      throw new Error('Enter a valid posted link starting with https:// or http://');
    }
    if (!cleanName || !isValidUpiId(cleanUpi)) {
      throw new Error('Save your UPI payout settings before submitting a post link.');
    }

    const posterKey = this.getPosterKey();

    if (this.mode === 'supabase') {
      if (!this.schemaReady) {
        throw new Error('Run supabase/schema.sql in your Supabase SQL Editor first.');
      }
      const { data, error } = await this.supabase.rpc('postpay_submit_social_post', {
        p_campaign_id: campaign_id,
        p_poster_key: posterKey,
        p_poster_name: cleanName,
        p_poster_upi_id: cleanUpi,
        p_network: network,
        p_post_url: cleanUrl,
        p_referral_code: this.getPendingReferralCode() || '',
      });
      if (error) {
        if (error.code === '23505') {
          throw new Error(
            'Duplicate link detected: this post link has already been submitted and cannot be paid twice.'
          );
        }
        throw new Error(error.message);
      }
      this.emitChange('submissions');
      return data;
    }

    const state = readDemoState();
    const campaign = state.campaigns.find((c) => c.id === campaign_id);
    if (!campaign) throw new Error('Campaign not found.');
    if (campaign.status !== 'active') {
      throw new Error(`This campaign is currently ${campaign.status}.`);
    }
    const rate = Number(campaign.networks?.[network]);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error(`${NETWORK_MAP[network].name} is not enabled for this advertiser.`);
    }
    const posterProfile = state.profiles?.[posterKey] || null;
    const refProfile = posterProfile?.referred_by_poster_key
      ? state.profiles?.[posterProfile.referred_by_poster_key]
      : null;
    const validRef =
      refProfile && refProfile.poster_key !== posterKey && refProfile.upi_id !== cleanUpi
        ? refProfile
        : null;
    const refCommission = validRef ? computeReferralCommission(rate) : 0;
    const totalCost = Math.round((rate + refCommission) * 100) / 100;

    if (campaign.remaining_budget < totalCost) {
      throw new Error(
        refCommission > 0
          ? `Campaign remaining budget (₹${campaign.remaining_budget}) is too low for ₹${totalCost} (₹${rate} payout + ₹${refCommission} referral bonus).`
          : `Campaign remaining budget (₹${campaign.remaining_budget}) is too low for ₹${rate}.`
      );
    }
    const normUrl = normalizePostUrl(cleanUrl);
    const duplicate = state.submissions.find(
      (s) =>
        s.status !== 'rejected' &&
        ((s.normalized_post_url && s.normalized_post_url === normUrl) ||
          normalizePostUrl(s.post_url) === normUrl)
    );
    if (duplicate) {
      throw new Error(
        `Duplicate link detected: this post has already been submitted (status: ${duplicate.status}). Same link cannot be paid twice.`
      );
    }

    const sub = {
      id: makeUuid(),
      campaign_id,
      user_id: null,
      poster_key: posterKey,
      poster_name: cleanName,
      poster_upi_id: cleanUpi,
      network,
      post_url: cleanUrl,
      normalized_post_url: normUrl,
      payout_amount: rate,
      status: 'pending',
      payout_ref: '',
      notes: '',
      is_premium_poster: Boolean(posterProfile?.is_premium),
      referred_by_poster_key: validRef ? validRef.poster_key : null,
      referral_commission: refCommission,
      created_at: new Date().toISOString(),
      reviewed_at: null,
    };
    state.submissions.unshift(sub);
    if (validRef && refCommission > 0) {
      state.referralEarnings = state.referralEarnings || [];
      state.referralEarnings.unshift({
        id: makeUuid(),
        submission_id: sub.id,
        campaign_id,
        referrer_poster_key: validRef.poster_key,
        referrer_code: validRef.referral_code,
        referrer_name: validRef.full_name,
        referrer_upi_id: validRef.upi_id,
        poster_key: posterKey,
        poster_name: cleanName,
        network,
        post_payout_amount: rate,
        commission_rate: REFERRAL_COMMISSION_RATE,
        commission_amount: refCommission,
        status: 'pending',
        payout_ref: '',
        advertiser_name: campaign.advertiser_name,
        campaign_title: campaign.title,
        created_at: new Date().toISOString(),
      });
    }
    writeDemoState(state);
    this.emitChange('submissions');
    return sub;
  }

  async reviewSubmission(submissionId, action, payoutRef = '', notes = '') {
    if (!['approve', 'pay', 'reject'].includes(action)) {
      throw new Error('Invalid review action.');
    }

    if (this.mode === 'supabase') {
      const { data, error } = await this.supabase.rpc('postpay_review_submission', {
        p_submission_id: submissionId,
        p_action: action,
        p_payout_ref: String(payoutRef || '').trim(),
        p_notes: String(notes || '').trim(),
      });
      if (error) throw new Error(error.message);
      this.emitChange('submissions');
      return data;
    }

    const state = readDemoState();
    const sub = state.submissions.find((s) => s.id === submissionId);
    if (!sub) throw new Error('Submission not found.');
    const campaign = state.campaigns.find((c) => c.id === sub.campaign_id);
    if (!campaign) throw new Error('Campaign not found.');

    const totalCost =
      Math.round((Number(sub.payout_amount || 0) + Number(sub.referral_commission || 0)) * 100) / 100;

    if (action === 'reject') {
      if (sub.status === 'paid') throw new Error('Paid submissions cannot be rejected.');
      if (sub.status === 'approved') {
        campaign.remaining_budget = Math.min(
          campaign.total_budget,
          Math.round((campaign.remaining_budget + totalCost) * 100) / 100
        );
        if (campaign.status === 'completed') campaign.status = 'active';
      }
      sub.status = 'rejected';
      sub.notes = String(notes || '').trim() || sub.notes;
      sub.reviewed_at = new Date().toISOString();
      const refRow = (state.referralEarnings || []).find((e) => e.submission_id === sub.id);
      if (refRow && refRow.status !== 'paid') refRow.status = 'cancelled';
    } else {
      if (sub.status === 'paid') {
        throw new Error('This submission has already been paid and cannot be paid again.');
      }
      if (sub.status === 'rejected') {
        throw new Error('Rejected submissions cannot be approved or paid.');
      }
      if (sub.status === 'pending') {
        if (campaign.remaining_budget < totalCost) {
          throw new Error(
            sub.referral_commission > 0
              ? `Insufficient remaining budget (₹${campaign.remaining_budget}) for ₹${totalCost} total (₹${sub.payout_amount} payout + ₹${sub.referral_commission} referral bonus).`
              : `Insufficient remaining budget (₹${campaign.remaining_budget}) for ₹${sub.payout_amount} payout.`
          );
        }
        campaign.remaining_budget =
          Math.round((campaign.remaining_budget - totalCost) * 100) / 100;
        const rates = Object.values(campaign.networks).map(Number).filter((r) => r > 0);
        const minRate = rates.length ? Math.min(...rates) : 0;
        if (campaign.remaining_budget < minRate) {
          campaign.status = 'completed';
        }
      }
      sub.status = action === 'pay' ? 'paid' : 'approved';
      if (action === 'pay' && String(payoutRef || '').trim()) {
        sub.payout_ref = String(payoutRef).trim();
      }
      if (String(notes || '').trim()) sub.notes = String(notes).trim();
      sub.reviewed_at = new Date().toISOString();
      if (action === 'pay') {
        const refRow = (state.referralEarnings || []).find((e) => e.submission_id === sub.id);
        if (refRow && refRow.status === 'pending') {
          refRow.status = 'earned';
          refRow.earned_at = new Date().toISOString();
        }
      }
    }

    writeDemoState(state);
    this.emitChange('submissions');
    return sub;
  }

  async generatePost({ campaign_id, network, style = 'random', variation = 1 }) {
    if (!campaign_id) throw new Error('Choose an offer first.');
    const cleanNet = String(network || 'instagram').trim().toLowerCase();

    if (this.mode === 'supabase') {
      if (!this.supabase) throw new Error('Supabase client is not connected.');
      const { data, error } = await this.supabase.functions.invoke('postpay-generate-post', {
        body: {
          campaign_id,
          network: cleanNet,
          style,
          poster_key: this.getPosterKey(),
          variation,
        },
      });
      if (error) {
        let detail = error.message || 'Could not generate post.';
        try {
          if (error.context && typeof error.context.json === 'function') {
            const ctxBody = await error.context.json();
            if (ctxBody?.error) detail = ctxBody.error;
          }
        } catch {
          // keep default message
        }
        throw new Error(detail);
      }
      if (!data || !data.post_text) {
        throw new Error(data?.error || 'AI returned an empty draft. Please try again.');
      }
      return data;
    }

    // Preview fallback when offline/not connected
    const state = readDemoState();
    const camp = state.campaigns.find((c) => c.id === campaign_id);
    if (!camp) throw new Error('Campaign not found.');
    const netName = NETWORK_MAP[cleanNet]?.name || cleanNet;
    const post_text = `Just checked out ${camp.title} by ${camp.advertiser_name} — genuinely worth a look if you're on ${netName}! ${camp.brief ? camp.brief + ' ' : ''}\n\n${camp.target_url}`;
    return { post_text, network: cleanNet, style, model: 'preview' };
  }

  resetDemoData() {
    localStorage.removeItem(STORAGE_KEYS.demoData);
    readDemoState();
    this.emitChange('reset');
  }
}
