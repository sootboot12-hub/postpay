// PostPay Production Data & Auth Layer — Powered by Supabase (@supabase/supabase-js)
// Strictly production-only: real Supabase Auth accounts, owner-scoped queries,
// and server-enforced RLS & RPCs. No mock/demo fallback.

export const SOCIAL_NETWORKS = [
  {
    id: 'instagram',
    name: 'Instagram',
    headlineName: 'Instagram',
    short: 'IG',
    placeholder: 'https://www.instagram.com/reel/...',
    defaultRate: 120,
    hosts: ['instagram.com', 'instagr.am'],
    color: '#C13584',
    bg: '#FCEBF4',
    svgPath:
      'M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077',
  },
  {
    id: 'x',
    name: 'X (Twitter)',
    headlineName: 'X',
    short: 'X',
    placeholder: 'https://x.com/username/status/...',
    defaultRate: 65,
    hosts: ['x.com', 'twitter.com'],
    color: '#141816',
    bg: '#ECEEEB',
    svgPath:
      'M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z',
  },
  {
    id: 'youtube',
    name: 'YouTube',
    headlineName: 'YouTube',
    short: 'YT',
    placeholder: 'https://youtube.com/shorts/...',
    defaultRate: 250,
    hosts: ['youtube.com', 'youtu.be'],
    color: '#C41E1E',
    bg: '#FDECEC',
    svgPath:
      'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z',
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    headlineName: 'LinkedIn',
    short: 'IN',
    placeholder: 'https://www.linkedin.com/posts/...',
    defaultRate: 110,
    hosts: ['linkedin.com', 'lnkd.in'],
    color: '#0A66C2',
    bg: '#E8F2FC',
    svgPath:
      'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z',
  },
  {
    id: 'facebook',
    name: 'Facebook',
    headlineName: 'Facebook',
    short: 'FB',
    placeholder: 'https://www.facebook.com/.../posts/...',
    defaultRate: 70,
    hosts: ['facebook.com', 'fb.watch', 'fb.com'],
    color: '#1877F2',
    bg: '#EAF3FE',
    svgPath:
      'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z',
  },
  {
    id: 'reddit',
    name: 'Reddit',
    headlineName: 'Reddit',
    short: 'RD',
    placeholder: 'https://www.reddit.com/r/.../comments/...',
    defaultRate: 90,
    hosts: ['reddit.com', 'redd.it'],
    color: '#D93A00',
    bg: '#FEEFE8',
    svgPath:
      'M12 0C5.373 0 0 5.373 0 12c0 3.314 1.343 6.314 3.515 8.485l-2.286 2.286C.775 23.225 1.097 24 1.738 24H12c6.627 0 12-5.373 12-12S18.627 0 12 0Zm4.388 3.199c1.104 0 1.999.895 1.999 1.999 0 1.105-.895 2-1.999 2-.946 0-1.739-.657-1.947-1.539v.002c-1.147.162-2.032 1.15-2.032 2.341v.007c1.776.067 3.4.567 4.686 1.363.473-.363 1.064-.58 1.707-.58 1.547 0 2.802 1.254 2.802 2.802 0 1.117-.655 2.081-1.601 2.531-.088 3.256-3.637 5.876-7.997 5.876-4.361 0-7.905-2.617-7.998-5.87-.954-.447-1.614-1.415-1.614-2.538 0-1.548 1.255-2.802 2.803-2.802.645 0 1.239.218 1.712.585 1.275-.79 2.881-1.291 4.64-1.365v-.01c0-1.663 1.263-3.034 2.88-3.207.188-.911.993-1.595 1.959-1.595Zm-8.085 8.376c-.784 0-1.459.78-1.506 1.797-.047 1.016.64 1.429 1.426 1.429.786 0 1.371-.369 1.418-1.385.047-1.017-.553-1.841-1.338-1.841Zm7.406 0c-.786 0-1.385.824-1.338 1.841.047 1.017.634 1.385 1.418 1.385.785 0 1.473-.413 1.426-1.429-.046-1.017-.721-1.797-1.506-1.797Zm-3.703 4.013c-.974 0-1.907.048-2.77.135-.147.015-.241.168-.183.305.483 1.154 1.622 1.964 2.953 1.964 1.33 0 2.47-.81 2.953-1.964.057-.137-.037-.29-.184-.305-.863-.087-1.795-.135-2.769-.135Z',
  },
  {
    id: 'threads',
    name: 'Threads',
    headlineName: 'Threads',
    short: 'TH',
    placeholder: 'https://www.threads.net/@username/post/...',
    defaultRate: 55,
    hosts: ['threads.net', 'threads.com'],
    color: '#1F2421',
    bg: '#EFEFEF',
    svgPath:
      'M18.263 11.097c-.03-3.486-1.92-5.586-5.111-5.586-2.13 0-3.922.963-4.863 2.499l2.062 1.438c.535-.843 1.272-1.543 2.628-1.543 1.528 0 2.318.85 2.544 2.431a15 15 0 0 0-2.236-.173c-4.125 0-6.068 1.867-6.068 4.336s1.943 3.99 4.804 3.99c3.139 0 5.013-2.115 5.781-4.735.798.361 1.348 1.204 1.348 2.47 0 3.387-3.907 5.232-7.22 5.232-4.885 0-8.077-3.207-8.077-8.424 0-6.392 4.223-10.487 9.9-10.487 3.808 0 5.69 1.671 6.97 3.914l2.108-1.475C21.44 2.078 18.331 0 13.663 0 6.227 0 1.168 5.277 1.168 12.934c0 7 4.953 11.066 10.856 11.066 4.878 0 9.809-2.846 9.809-7.716 0-2.545-1.46-4.231-3.569-5.187m-6.33 4.855c-1.077 0-2.026-.512-2.026-1.453 0-1.483 1.822-1.934 3.606-1.934.678 0 1.34.045 1.927.173-.422 1.927-1.671 3.215-3.508 3.214Z',
  },
  {
    id: 'telegram',
    name: 'Telegram',
    headlineName: 'Telegram',
    short: 'TG',
    placeholder: 'https://t.me/channel_name/123',
    defaultRate: 85,
    hosts: ['t.me', 'telegram.me'],
    color: '#0077B5',
    bg: '#E6F5FC',
    svgPath:
      'M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z',
  },
];

export const NETWORK_MAP = Object.fromEntries(SOCIAL_NETWORKS.map((n) => [n.id, n]));

export const UPI_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;
export const USERNAME_REGEX = /^[a-z0-9_][a-z0-9._]{2,23}$/;
export const REFERRAL_COMMISSION_RATE = 0.005;
const INTERNAL_AUTH_DOMAIN = 'u.tunl.ac';

export function normalizeUsername(value) {
  return String(value || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

export function isValidUsername(value) {
  return USERNAME_REGEX.test(normalizeUsername(value));
}

function usernameToAuthEmail(usernameOrEmail, { allowEmail = false } = {}) {
  const raw = String(usernameOrEmail || '').trim().toLowerCase();
  if (allowEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
    return raw;
  }
  const clean = normalizeUsername(raw);
  if (!USERNAME_REGEX.test(clean)) return '';
  return `${clean}@${INTERNAL_AUTH_DOMAIN}`;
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

export function detectNetworkFromUrl(urlStr) {
  if (!isValidHttpUrl(urlStr)) return null;
  const host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, '');
  for (const net of SOCIAL_NETWORKS) {
    if (net.hosts.some((h) => host === h || host.endsWith('.' + h))) return net.id;
  }
  return null;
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

    if (host === 'x.com' || host === 'twitter.com') {
      const m = path.match(/\/status(?:es)?\/([0-9]+)/i);
      return m ? `x.com/status/${m[1]}` : `x.com${path.toLowerCase()}`;
    }
    if (host === 'instagram.com' || host === 'instagr.am') {
      const m = path.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
      return m ? `instagram.com/${m[1]}` : `instagram.com${path}`;
    }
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
    if (host === 'redd.it') {
      const m = path.match(/^\/([A-Za-z0-9]+)/i);
      if (m) return `reddit.com/${m[1].toLowerCase()}`;
    } else if (host === 'reddit.com') {
      const m = path.match(/\/comments\/([A-Za-z0-9]+)/i);
      if (m) return `reddit.com/${m[1].toLowerCase()}`;
      return `reddit.com${path.toLowerCase()}`;
    }
    if (host === 'threads.net' || host === 'threads.com') {
      return `threads.net${path}`;
    }
    if (host === 't.me' || host === 'telegram.me' || host === 'telegram.dog') {
      return `t.me${path.toLowerCase()}`;
    }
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
  pendingRef: 'postpay_pending_ref_v1',
};

function isRealSupabaseUser(user) {
  return Boolean(
    user &&
      user.id &&
      !user.is_anonymous &&
      typeof user.email === 'string' &&
      user.email.toLowerCase().endsWith(`@${INTERNAL_AUTH_DOMAIN}`)
  );
}

export class PostPayStore {
  constructor() {
    this.supabase = null;
    this.ready = false;
    this.user = null;
    this.realtimeChannel = null;
    this.listeners = new Set();
    this._suppressAuthEmit = false;
  }

  isAuthenticated() {
    return isRealSupabaseUser(this.user);
  }

  getUserId() {
    return this.isAuthenticated() ? this.user.id : null;
  }

  getUsername() {
    if (!this.isAuthenticated()) return '';
    const metaUser = normalizeUsername(this.user.user_metadata?.username || '');
    if (metaUser) return metaUser;
    const email = String(this.user.email || '').toLowerCase();
    if (email.endsWith(`@${INTERNAL_AUTH_DOMAIN}`)) {
      return email.slice(0, -(INTERNAL_AUTH_DOMAIN.length + 1));
    }
    return email.split('@')[0] || '';
  }

  getUserEmail() {
    return this.isAuthenticated() ? this.user.email || '' : '';
  }

  _requireAuth(message = 'Please log in first.') {
    if (!this.supabase || !this.ready) {
      throw new Error('Service is unavailable. Please refresh and try again.');
    }
    if (!this.isAuthenticated()) {
      throw new Error(message);
    }
    return this.user.id;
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
    // Purge legacy demo/guest localStorage keys from older builds
    try {
      for (const k of [
        'postpay_demo_data_v1',
        'postpay_demo_auth_v1',
        'postpay_demo_users_v1',
        'postpay_poster_key_v1',
        'postpay_supabase_config_v1',
      ]) {
        localStorage.removeItem(k);
      }
    } catch {}

    let cfg = null;
    const isLocalHost =
      typeof location !== 'undefined' &&
      (location.hostname === 'localhost' || location.hostname === '127.0.0.1');

    if (isLocalHost) {
      try {
        const res = await fetch('/api/config', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data?.configured && data.supabaseUrl && data.supabaseAnonKey) cfg = data;
        }
      } catch {}
    }

    if (!cfg) {
      const res = await fetch(new URL('./config.json', import.meta.url), { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data?.supabaseUrl && data.supabaseAnonKey) cfg = data;
      }
    }

    if (!cfg || !isValidHttpUrl(cfg.supabaseUrl) || String(cfg.supabaseAnonKey || '').length < 20) {
      throw new Error('PostPay backend configuration is missing.');
    }

    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';
        s.onload = resolve;
        s.onerror = () => reject(new Error('Could not load backend SDK.'));
        document.head.appendChild(s);
      });
    }

    const client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      db: {
        schema: 'tunl',
      },
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });

    this.supabase = client;
    this.ready = true;

    try {
      const { data } = await client.auth.getSession();
      let rawUser = data?.session?.user || null;
      if (rawUser && !isRealSupabaseUser(rawUser)) {
        await client.auth.signOut();
        this.user = null;
      } else {
        if (rawUser && rawUser.app_metadata?.app !== 'tunl') {
          try {
            const { data: refData } = await client.auth.refreshSession();
            if (refData?.user) rawUser = refData.user;
          } catch {}
        }
        this.user = rawUser;
      }

      client.auth.onAuthStateChange((event, session) => {
        const rawNext = session?.user || null;
        const nextUser = isRealSupabaseUser(rawNext) ? rawNext : null;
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

    this.subscribeRealtime();
    return { ready: this.ready, user: this.user };
  }

  subscribeRealtime() {
    if (!this.supabase) return;
    this.disconnectRealtime();
    this.realtimeChannel = this.supabase
      .channel('tunl-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'tunl', table: 'campaigns' },
        () => this.emitChange('realtime:campaigns')
      )
      .subscribe();
  }

  disconnectRealtime() {
    if (this.supabase && this.realtimeChannel) {
      try {
        this.supabase.removeChannel(this.realtimeChannel);
      } catch {}
    }
    this.realtimeChannel = null;
  }

  // -------------------- Account Auth (Brute-Force-Hardened Username + Password) --------------------

  async _invokeAuthGateway(action, username, password) {
    if (!this.supabase) throw new Error('Service is unavailable.');
    const { data, error } = await this.supabase.functions.invoke('postpay-auth', {
      body: { action, username, password },
    });
    if (error) {
      let detail = error.message || 'Authentication failed.';
      try {
        if (error.context && typeof error.context.json === 'function') {
          const ctxBody = await error.context.json();
          if (ctxBody?.error) detail = ctxBody.error;
        }
      } catch {}
      throw new Error(detail);
    }
    if (!data?.access_token || !data?.refresh_token) {
      throw new Error(data?.error || 'Could not establish session.');
    }
    return data;
  }

  async continueWithPassword({ username, password }) {
    if (!this.supabase) throw new Error('Service is unavailable.');
    const cleanUser = normalizeUsername(username);
    const cleanPassword = String(password || '');

    if (!isValidUsername(cleanUser)) {
      throw new Error('Username must be 3–24 characters (letters, numbers, _ or .).');
    }
    if (!cleanPassword) {
      throw new Error('Enter your password.');
    }

    this._suppressAuthEmit = true;
    try {
      const payload = await this._invokeAuthGateway('continue', cleanUser, cleanPassword);
      const { data: sessData, error: sessErr } = await this.supabase.auth.setSession({
        access_token: payload.access_token,
        refresh_token: payload.refresh_token,
      });
      if (sessErr) throw new Error(sessErr.message);
      const u = sessData?.user || payload.user || null;
      this.user = isRealSupabaseUser(u) ? u : null;
      return {
        user: this.user,
        session: sessData?.session || null,
        mode: payload.mode === 'signup' ? 'signup' : 'login',
      };
    } finally {
      this._suppressAuthEmit = false;
      this.emitChange('auth');
    }
  }

  async signUp({ username, password }) {
    if (!this.supabase) throw new Error('Service is unavailable.');
    const cleanUser = normalizeUsername(username);
    const cleanPassword = String(password || '');

    if (!isValidUsername(cleanUser)) {
      throw new Error('Username must be 3–24 characters (letters, numbers, _ or .).');
    }
    if (cleanPassword.length < 8 || !/[a-zA-Z]/.test(cleanPassword) || !/[0-9]/.test(cleanPassword)) {
      throw new Error('Password must be 8+ characters with letters and numbers.');
    }

    this._suppressAuthEmit = true;
    try {
      const payload = await this._invokeAuthGateway('signup', cleanUser, cleanPassword);
      const { data: sessData, error: sessErr } = await this.supabase.auth.setSession({
        access_token: payload.access_token,
        refresh_token: payload.refresh_token,
      });
      if (sessErr) throw new Error(sessErr.message);
      const u = sessData?.user || payload.user || null;
      this.user = isRealSupabaseUser(u) ? u : null;
      return { user: this.user, session: sessData?.session || null };
    } finally {
      this._suppressAuthEmit = false;
      this.emitChange('auth');
    }
  }

  async signIn({ username, password }) {
    if (!this.supabase) throw new Error('Service is unavailable.');
    const cleanUser = normalizeUsername(username);
    const cleanPassword = String(password || '');

    if (!isValidUsername(cleanUser)) {
      throw new Error('Enter a valid username (3–24 characters).');
    }
    if (!cleanPassword) {
      throw new Error('Enter your password.');
    }

    this._suppressAuthEmit = true;
    try {
      const payload = await this._invokeAuthGateway('login', cleanUser, cleanPassword);
      const { data: sessData, error: sessErr } = await this.supabase.auth.setSession({
        access_token: payload.access_token,
        refresh_token: payload.refresh_token,
      });
      if (sessErr) throw new Error(sessErr.message);
      const u = sessData?.user || payload.user || null;
      this.user = isRealSupabaseUser(u) ? u : null;
      return { user: this.user, session: sessData?.session || null };
    } finally {
      this._suppressAuthEmit = false;
      this.emitChange('auth');
    }
  }

  async signOut() {
    this._suppressAuthEmit = true;
    try {
      if (this.supabase) await this.supabase.auth.signOut();
      this.user = null;
    } finally {
      this._suppressAuthEmit = false;
      this.emitChange('auth');
    }
  }

  // -------------------- Campaigns (Public Active Feed vs. Owner Dashboard) --------------------

  // Public Jobs feed: active campaigns with remaining budget > 0 only
  async listCampaigns() {
    if (!this.supabase || !this.ready) return [];
    const { data, error } = await this.supabase
      .from('campaigns')
      .select(
        'id, advertiser_id, advertiser_name, title, target_url, brief, networks, total_budget, remaining_budget, status, created_at, updated_at'
      )
      .eq('status', 'active')
      .gt('remaining_budget', 0)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []).map((c) => ({
      ...c,
      total_budget: Number(c.total_budget),
      remaining_budget: Number(c.remaining_budget),
    }));
  }

  // Advertiser Dashboard: ONLY campaigns owned by the signed-in user
  async listMyCampaigns() {
    if (!this.supabase || !this.ready || !this.isAuthenticated()) return [];
    const { data, error } = await this.supabase
      .from('campaigns')
      .select('*')
      .eq('advertiser_id', this.user.id)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []).map((c) => ({
      ...c,
      total_budget: Number(c.total_budget),
      remaining_budget: Number(c.remaining_budget),
    }));
  }

  async createCampaign(input) {
    const uid = this._requireAuth('Log in to publish an ad.');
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
        throw new Error(`Enter a valid ₹ payout (> 0) for ${NETWORK_MAP[netId].name}.`);
      }
      networks[netId] = Math.round(rate * 100) / 100;
    }

    if (advertiser_name.length < 2) throw new Error('Enter your brand or name.');
    if (title.length < 3) throw new Error('Enter a clear title (at least 3 characters).');
    if (!isValidHttpUrl(target_url)) throw new Error('Enter a valid link starting with https://');
    const rateValues = Object.values(networks);
    if (rateValues.length === 0) throw new Error('Select at least one app and payout rate.');
    if (!Number.isFinite(total_budget) || total_budget <= 0) {
      throw new Error('Enter a valid budget greater than ₹0.');
    }
    const maxRate = Math.max(...rateValues);
    if (maxRate > total_budget) {
      throw new Error(`Budget (₹${total_budget}) must be at least ₹${maxRate}.`);
    }

    const row = {
      advertiser_id: uid,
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

    const { data, error } = await this.supabase.from('campaigns').insert(row).select().single();
    if (error) throw new Error(error.message);
    this.emitChange('campaigns');
    return {
      ...data,
      total_budget: Number(data.total_budget),
      remaining_budget: Number(data.remaining_budget),
    };
  }

  async updateCampaign(campaignId, input) {
    const uid = this._requireAuth('Log in to edit your ad.');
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
        throw new Error(`Enter a valid ₹ payout (> 0) for ${NETWORK_MAP[netId].name}.`);
      }
      networks[netId] = Math.round(rate * 100) / 100;
    }

    if (advertiser_name.length < 2) throw new Error('Enter your brand or name.');
    if (title.length < 3) throw new Error('Enter a clear title (at least 3 characters).');
    if (!isValidHttpUrl(target_url)) throw new Error('Enter a valid link starting with https://');
    const rateValues = Object.values(networks);
    if (rateValues.length === 0) throw new Error('Select at least one app and payout rate.');
    if (!Number.isFinite(total_budget) || total_budget <= 0) {
      throw new Error('Enter a valid budget greater than ₹0.');
    }
    const maxRate = Math.max(...rateValues);
    const minRate = Math.min(...rateValues);
    if (maxRate > total_budget) {
      throw new Error(`Budget (₹${total_budget}) must be at least ₹${maxRate}.`);
    }

    const { data: existing, error: fetchErr } = await this.supabase
      .from('campaigns')
      .select('*')
      .eq('id', campaignId)
      .eq('advertiser_id', uid)
      .single();
    if (fetchErr || !existing) throw new Error('Ad not found or you do not own it.');

    const spent = Math.max(
      0,
      Math.round((Number(existing.total_budget) - Number(existing.remaining_budget)) * 100) / 100
    );
    if (total_budget < spent) {
      throw new Error(`Total budget cannot be lower than ₹${spent} already spent.`);
    }

    const remaining_budget = Math.round((total_budget - spent) * 100) / 100;
    let status = existing.status;
    if (status === 'completed' && remaining_budget >= minRate) status = 'active';
    else if (status === 'active' && remaining_budget < minRate) status = 'completed';

    const { data, error } = await this.supabase
      .from('campaigns')
      .update({
        advertiser_name,
        title,
        target_url,
        brief,
        generation_prompt,
        networks,
        total_budget,
        remaining_budget,
        status,
      })
      .eq('id', campaignId)
      .eq('advertiser_id', uid)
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

  async updateCampaignStatus(campaignId, status) {
    const uid = this._requireAuth('Log in to manage your ad.');
    if (!['active', 'paused', 'completed'].includes(status)) {
      throw new Error('Invalid campaign status.');
    }
    const { data, error } = await this.supabase
      .from('campaigns')
      .update({ status })
      .eq('id', campaignId)
      .eq('advertiser_id', uid)
      .select()
      .single();
    if (error) throw new Error(error.message);
    this.emitChange('campaigns');
    return data;
  }

  // -------------------- Poster UPI Profile (Owner Only) --------------------

  async getPosterProfile() {
    if (!this.supabase || !this.ready || !this.isAuthenticated()) return null;
    const { data, error } = await this.supabase
      .from('poster_profiles')
      .select('*')
      .eq('user_id', this.user.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }

  async savePosterProfile({ full_name = '', upi_id, upi_app = 'UPI', phone = '' }) {
    const uid = this._requireAuth('Log in to save your UPI ID.');
    const cleanUpi = String(upi_id || '').trim().toLowerCase();
    if (!isValidUpiId(cleanUpi)) {
      throw new Error('Enter a valid UPI ID (e.g. yourname@okicici, yourname@ybl, yourname@paytm).');
    }

    const fallbackName = this.getUsername() || cleanUpi.split('@')[0] || 'poster';
    const rawName = String(full_name || '').trim();
    const cleanName = rawName.length >= 2 ? rawName : fallbackName.length >= 2 ? fallbackName : 'poster';
    const cleanApp = String(upi_app || 'UPI').trim() || 'UPI';
    const cleanPhone = String(phone || '').trim();

    const record = {
      user_id: uid,
      poster_key: uid,
      email: this.getUserEmail(),
      full_name: cleanName,
      upi_id: cleanUpi,
      upi_app: cleanApp,
      phone: cleanPhone,
    };

    let { data, error } = await this.supabase
      .from('poster_profiles')
      .upsert(record, { onConflict: 'poster_key' })
      .select()
      .single();
    if (error) throw new Error(error.message);

    const pendingCode = this.getPendingReferralCode();
    if (pendingCode && !data.referred_by_poster_key && data.referral_code !== pendingCode) {
      try {
        data = await this.claimReferral(pendingCode);
        this.clearPendingReferralCode();
      } catch {}
    }

    this.emitChange('profile');
    return data;
  }

  // -------------------- Referrals (0.5%) & Premium --------------------

  async lookupReferralCode(code) {
    const clean = normalizeReferralCode(code);
    if (!clean || clean.length < 4 || !this.supabase || !this.ready) return null;
    const { data, error } = await this.supabase.rpc('lookup_referral_code', {
      p_code: clean,
    });
    if (error) return null;
    return data || null;
  }

  async claimReferral(code) {
    const uid = this._requireAuth('Log in to claim an invite code.');
    const clean = normalizeReferralCode(code);
    if (!clean || clean.length < 4) throw new Error('Enter a valid invite code (e.g. PP-XXXXXX).');

    const { data, error } = await this.supabase.rpc('claim_referral', {
      p_poster_key: uid,
      p_referral_code: clean,
    });
    if (error) throw new Error(error.message);
    this.clearPendingReferralCode();
    this.emitChange('profile');
    return data;
  }

  async getReferralSummary() {
    const empty = { invited_count: 0, earned_amount: 0, paid_amount: 0, pending_amount: 0, earnings: [] };
    if (!this.supabase || !this.ready || !this.isAuthenticated()) return empty;
    const { data, error } = await this.supabase.rpc('get_referral_summary', {
      p_poster_key: this.user.id,
    });
    if (error) return empty;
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

  // Only referral earnings belonging to campaigns owned by the signed-in advertiser
  async listAdvertiserReferralEarnings(myCampaignIds = [], limit = 200) {
    if (!this.supabase || !this.ready || !this.isAuthenticated() || myCampaignIds.length === 0) {
      return [];
    }
    const { data, error } = await this.supabase
      .from('referral_earnings')
      .select('*')
      .in('campaign_id', myCampaignIds)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) return [];
    return (data || []).map((e) => ({
      ...e,
      post_payout_amount: Number(e.post_payout_amount || 0),
      commission_amount: Number(e.commission_amount || 0),
    }));
  }

  async payReferralEarning(earningId, payoutRef = '') {
    this._requireAuth('Log in as the advertiser to mark referral bonuses paid.');
    const { data, error } = await this.supabase.rpc('pay_referral_earning', {
      p_earning_id: earningId,
      p_payout_ref: String(payoutRef || '').trim(),
    });
    if (error) throw new Error(error.message);
    this.emitChange('submissions');
    return data;
  }

  // -------------------- Submissions & Payouts --------------------

  async listMySubmissions() {
    if (!this.supabase || !this.ready || !this.isAuthenticated()) return [];
    const { data, error } = await this.supabase
      .from('submissions')
      .select('*, campaign:campaigns(id, advertiser_name, title, target_url)')
      .eq('user_id', this.user.id)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return (data || []).map((s) => ({
      ...s,
      payout_amount: Number(s.payout_amount),
    }));
  }

  async checkDuplicatePostUrl(urlStr) {
    if (!this.supabase || !this.ready || !this.isAuthenticated()) return null;
    if (!isValidHttpUrl(urlStr)) return null;
    const { data, error } = await this.supabase.rpc('check_duplicate_post_url', {
      p_url: String(urlStr).trim(),
    });
    if (error || !data) return null;
    return data;
  }

  // Only submissions belonging to campaigns owned by the signed-in advertiser
  async listAdvertiserSubmissions(myCampaignIds = [], limit = 200) {
    if (!this.supabase || !this.ready || !this.isAuthenticated() || myCampaignIds.length === 0) {
      return [];
    }
    const { data, error } = await this.supabase
      .from('submissions')
      .select('*, campaign:campaigns(id, advertiser_name, title, target_url)')
      .in('campaign_id', myCampaignIds)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data || []).map((s) => ({
      ...s,
      payout_amount: Number(s.payout_amount),
    }));
  }

  async submitPost({ campaign_id, network, post_url, poster_name, poster_upi_id }) {
    const uid = this._requireAuth('Log in before submitting a post.');
    const cleanUrl = String(post_url || '').trim();
    const cleanName = String(poster_name || '').trim();
    const cleanUpi = String(poster_upi_id || '').trim().toLowerCase();

    if (!campaign_id) throw new Error('Choose a job first.');
    if (!network || !NETWORK_MAP[network]) throw new Error('Select a social app.');
    if (!isValidHttpUrl(cleanUrl)) throw new Error('Enter a valid post link starting with https://');
    if (!cleanName || !isValidUpiId(cleanUpi)) {
      throw new Error('Add your name and valid UPI ID before claiming.');
    }

    const { data, error } = await this.supabase.rpc('submit_social_post', {
      p_campaign_id: campaign_id,
      p_poster_key: uid,
      p_poster_name: cleanName,
      p_poster_upi_id: cleanUpi,
      p_network: network,
      p_post_url: cleanUrl,
      p_referral_code: this.getPendingReferralCode() || '',
    });
    if (error) {
      if (error.code === '23505') {
        throw new Error('This post link was already submitted and cannot be paid twice.');
      }
      throw new Error(error.message);
    }
    this.emitChange('submissions');
    return data;
  }

  async reviewSubmission(submissionId, action, payoutRef = '', notes = '') {
    this._requireAuth('Log in as the advertiser to review submissions.');
    if (!['approve', 'pay', 'reject'].includes(action)) {
      throw new Error('Invalid review action.');
    }
    const { data, error } = await this.supabase.rpc('review_submission', {
      p_submission_id: submissionId,
      p_action: action,
      p_payout_ref: String(payoutRef || '').trim(),
      p_notes: String(notes || '').trim(),
    });
    if (error) throw new Error(error.message);
    this.emitChange('submissions');
    return data;
  }

  async generatePost({ campaign_id, network, style = 'random', variation = 1 }) {
    this._requireAuth('Log in to generate a post draft.');
    if (!campaign_id) throw new Error('Choose a job first.');
    const cleanNet = String(network || 'instagram').trim().toLowerCase();

    const { data, error } = await this.supabase.functions.invoke('postpay-generate-post', {
      body: {
        campaign_id,
        network: cleanNet,
        style,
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
      } catch {}
      throw new Error(detail);
    }
    if (!data || !data.post_text) {
      throw new Error(data?.error || 'Could not generate a draft right now.');
    }
    return data;
  }

  async matchPostUrl(postUrl) {
    this._requireAuth('Log in to check your post link.');
    const cleanUrl = String(postUrl || '').trim();
    if (!isValidHttpUrl(cleanUrl)) {
      throw new Error('Paste a valid post link starting with https://');
    }
    const { data, error } = await this.supabase.functions.invoke('postpay-match-post', {
      body: { post_url: cleanUrl },
    });
    if (error) {
      let detail = error.message || 'Could not inspect link.';
      try {
        if (error.context && typeof error.context.json === 'function') {
          const ctxBody = await error.context.json();
          if (ctxBody?.error) detail = ctxBody.error;
        }
      } catch {}
      throw new Error(detail);
    }
    return data;
  }
}
