import {
  PostPayStore,
  SOCIAL_NETWORKS,
  NETWORK_MAP,
  isValidHttpUrl,
  isValidUpiId,
  matchesNetworkHost,
  normalizePostUrl,
  normalizeReferralCode,
} from './supabase-store.js';

const store = new PostPayStore();

const NET_THEME = {
  instagram: { glow: '#E1306C', accent: '#FF5FA2' },
  x: { glow: '#64748B', accent: '#F4F6F5' },
  youtube: { glow: '#EF4444', accent: '#FF5C5C' },
  linkedin: { glow: '#2563EB', accent: '#60A5FA' },
  facebook: { glow: '#2563EB', accent: '#60A5FA' },
  reddit: { glow: '#F97316', accent: '#FF6B35' },
  threads: { glow: '#71717A', accent: '#F4F6F5' },
  telegram: { glow: '#0EA5E9', accent: '#38BDF8' },
};

const NETWORK_HOW_TO_COPY = {
  reddit: 'In Reddit, tap Share → Copy Link on your post.',
  instagram: 'In Instagram, tap Share (✈) → Copy Link on your post.',
  x: 'On X, tap Share → Copy link under your post.',
  youtube: 'On YouTube, tap Share → Copy link on your video.',
  linkedin: 'On LinkedIn, tap ⋯ → Copy link to post.',
  facebook: 'On Facebook, tap Share → Copy link on your post.',
  threads: 'On Threads, tap Share (✈) → Copy link on your post.',
  telegram: 'In Telegram, tap your message → Copy Link.',
};

const NETWORK_POST_HINT = {
  x: 'Tap below — your post is already filled in.',
  threads: 'Tap below — your post is already filled in.',
  telegram: 'Tap below to open Telegram and share your post.',
  reddit: 'Pick a community below — title & post are pre-filled.',
  instagram: 'Open Instagram, paste the caption, and share.',
  linkedin: 'Open LinkedIn, paste your post, and publish.',
  facebook: 'Open Facebook, paste your post, and publish.',
  youtube: 'Open YouTube, paste in your description, and publish.',
};

const state = {
  navTab: 'feed', // 'feed' | 'wallet' | 'advertise' | 'me'
  walletTab: 'posts', // 'posts' | 'refer'
  advTab: 'create', // 'create' | 'payouts' | 'campaigns'
  posterNetFilter: 'all',
  advSubFilter: 'all',
  feedJobs: [],
  activeFeedIndex: 0,
  hasSwipedFeed: false,
  flowOpen: false,
  flowCampaignId: '',
  flowNetworkId: '',
  flowStep: 1, // 1: Copy | 2: Open App | 3: Paste Link | 4: UPI | 5: Success
  flowAppOpened: false,
  flowDraftReady: false,
  flowDraftTitle: '',
  flowSubreddits: [],
  flowSelectedSubreddit: '',
  flowDuplicateErr: '',
  flowLastSubmitted: null,
  aiVariation: 0,
  aiRequestSeq: 0,
  selectedAdvNetworks: {
    instagram: 120,
    x: 65,
    youtube: 240,
  },
  editingCampaignId: null,
  payingSubmissionId: null,
  campaigns: [],
  myCampaigns: [],
  mySubmissions: [],
  submissions: [],
  allReferralEarnings: [],
  referralSummary: { invited_count: 0, earned_amount: 0, paid_amount: 0, pending_amount: 0, earnings: [] },
  pendingInviteInfo: null,
  advSubmissionsLoaded: false,
  profile: null,
  dupCheckSeq: 0,
  filterOpen: false,
  authOpen: false,
  authTab: 'signup',
  authContextNote: '',
  authHideSignupUpi: false,
  pendingAfterAuth: null,
};

// ---------------- Draft Cache ----------------

const DRAFT_CACHE_KEY = 'postpay_ai_drafts_v2';

function readDraftCache() {
  try {
    const raw = localStorage.getItem(DRAFT_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeDraftCache(cache) {
  try {
    const keys = Object.keys(cache);
    if (keys.length > 30) {
      keys
        .sort((a, b) => (cache[a].ts || 0) - (cache[b].ts || 0))
        .slice(0, keys.length - 30)
        .forEach((k) => delete cache[k]);
    }
    localStorage.setItem(DRAFT_CACHE_KEY, JSON.stringify(cache));
  } catch {}
}

function getCampaignFingerprint(camp) {
  if (!camp) return '';
  return `${camp.updated_at || ''}|${camp.title || ''}|${camp.target_url || ''}|${camp.generation_prompt || ''}`;
}

function getDraftCacheKey(campaignId, networkId) {
  return `${campaignId}::${networkId}`;
}

function getCachedDraft(camp, networkId) {
  if (!camp || !networkId) return null;
  const cache = readDraftCache();
  const entry = cache[getDraftCacheKey(camp.id, networkId)];
  if (!entry || entry.fp !== getCampaignFingerprint(camp)) return null;
  return entry;
}

function saveCachedDraft(camp, networkId, { post_text, title = '', subreddits = [] }) {
  if (!camp || !networkId) return;
  const cache = readDraftCache();
  cache[getDraftCacheKey(camp.id, networkId)] = {
    post_text,
    title: String(title || '').trim(),
    subreddits: Array.isArray(subreddits) ? subreddits : [],
    fp: getCampaignFingerprint(camp),
    used: false,
    ts: Date.now(),
  };
  writeDraftCache(cache);
}

function markCurrentDraftUsed(reason = 'copied') {
  const camp = state.campaigns.find((c) => c.id === state.flowCampaignId);
  const netId = state.flowNetworkId;
  if (!camp || !netId) return false;
  const cache = readDraftCache();
  const key = getDraftCacheKey(camp.id, netId);
  const entry = cache[key];
  if (!entry) return false;
  const wasUsed = Boolean(entry.used);
  entry.used = true;
  entry.usedReason = reason;
  entry.ts = Date.now();
  writeDraftCache(cache);
  return !wasUsed;
}

// ---------------- Helpers ----------------

function formatINR(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '₹0';
  const clean = Math.round(num * 100) / 100;
  return (
    '₹' +
    clean.toLocaleString('en-IN', {
      minimumFractionDigits: clean % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    })
  );
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getNetTheme(netId) {
  const t = NET_THEME[netId];
  if (t) return t;
  const net = NETWORK_MAP[netId];
  return { glow: net?.color || '#16d97a', accent: '#f6f8f7' };
}

function socialIconHtml(netId, extraClass = '') {
  const net = NETWORK_MAP[netId];
  if (!net || !net.svgPath) return '';
  const theme = getNetTheme(netId);
  const cls = extraClass ? `social-icon ${extraClass}` : 'social-icon';
  const styleAttr = extraClass.includes('hero-social-icon')
    ? ''
    : ` style="--net-accent:${escapeHtml(theme.accent)}"`;
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"${styleAttr}><path fill="currentColor" d="${net.svgPath}" /></svg>`;
}

function buildOpenSocialAppUrl(networkId, postText, targetUrl, opts = {}) {
  const text = String(postText || '').trim();
  const url = String(targetUrl || '').trim();
  const title = String(opts.title || '').trim();
  const subRaw = String(opts.subreddit || '').trim().replace(/^\/+/, '').replace(/^r\//i, '');
  switch (networkId) {
    case 'x':
      return text
        ? `https://x.com/intent/tweet?text=${encodeURIComponent(text)}`
        : 'https://x.com/compose/post';
    case 'threads':
      return text
        ? `https://www.threads.net/intent/post?text=${encodeURIComponent(text)}`
        : 'https://www.threads.net/';
    case 'telegram':
      return url
        ? `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`
        : 'https://t.me/';
    case 'reddit': {
      const base = subRaw
        ? `https://www.reddit.com/r/${encodeURIComponent(subRaw)}/submit`
        : 'https://www.reddit.com/submit';
      const params = new URLSearchParams({ type: 'TEXT' });
      if (title) params.set('title', title);
      if (text) params.set('text', text);
      return `${base}?${params.toString()}`;
    }
    case 'linkedin':
      return 'https://www.linkedin.com/feed/?shareActive=true';
    case 'facebook':
      return url
        ? `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`
        : 'https://www.facebook.com/';
    case 'youtube':
      return 'https://www.youtube.com/upload';
    case 'instagram':
    default:
      return 'https://www.instagram.com/';
  }
}

function safeHref(url) {
  return isValidHttpUrl(url) ? escapeHtml(url) : '#';
}

function displayUrl(url) {
  try {
    const u = new URL(url);
    const path = u.pathname === '/' ? '' : u.pathname;
    return u.hostname.replace(/^www\./, '') + path;
  } catch {
    return url;
  }
}

function relativeTime(iso) {
  if (!iso) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function buildUpiPayUri({ upiId, name, amount, note }) {
  const params = new URLSearchParams({
    pa: upiId,
    pn: name || 'PostPay Poster',
    am: Number(amount).toFixed(2),
    cu: 'INR',
    tn: note || 'PostPay Payout',
  });
  return `upi://pay?${params.toString()}`;
}

function buildReferralShareUrl(code) {
  const base = `${location.origin}${location.pathname}`;
  return `${base}?ref=${encodeURIComponent(code)}`;
}

function getMotionMs(varName, fallback) {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(varName));
  return Number.isFinite(v) ? v : fallback;
}

function showToast(message, type = 'success') {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);
  requestAnimationFrame(() => {
    void el.offsetHeight;
    el.classList.add('is-open');
  });
  const closeMs = getMotionMs('--toast-close', 220);
  setTimeout(() => {
    el.classList.remove('is-open');
    setTimeout(() => el.remove(), closeMs + 40);
  }, 2800);
}

function shakeInput(el) {
  if (!el) return;
  el.classList.add('is-error');
  el.classList.remove('is-shaking');
  void el.offsetWidth;
  el.classList.add('is-shaking');

  if (el._shakeTimer) clearTimeout(el._shakeTimer);
  el._shakeTimer = setTimeout(() => el.classList.remove('is-shaking'), 300);

  if (el._revertTimer) clearTimeout(el._revertTimer);
  el._revertTimer = setTimeout(() => {
    el._revertTimer = null;
    el.classList.remove('is-error');
  }, 3000);

  if (!el._shakeInputBound) {
    el._shakeInputBound = true;
    el.addEventListener('input', () => {
      if (el._revertTimer) {
        clearTimeout(el._revertTimer);
        el._revertTimer = null;
      }
      el.classList.remove('is-error', 'is-shaking');
    });
  }
}

function animatePanelReveal(el) {
  if (!el) return;
  el.classList.remove('tab-panel-enter');
  void el.offsetWidth;
  el.classList.add('tab-panel-enter');
}

function syncTabIndicator(bar, animate = true) {
  if (!bar) return;
  const indicator = bar.querySelector('.seg-tabs-indicator');
  const activeTab = bar.querySelector('.seg-tab.active');
  if (!indicator || !activeTab) return;
  if (bar.offsetParent === null || activeTab.offsetWidth === 0) return;

  const shouldAnimate = animate && bar.classList.contains('is-ready');
  if (!shouldAnimate) {
    const prev = indicator.style.transition;
    indicator.style.transition = 'none';
    indicator.style.transform = `translateX(${activeTab.offsetLeft}px)`;
    indicator.style.width = `${activeTab.offsetWidth}px`;
    void indicator.offsetWidth;
    indicator.style.transition = prev;
    bar.classList.add('is-ready');
  } else {
    indicator.style.transform = `translateX(${activeTab.offsetLeft}px)`;
    indicator.style.width = `${activeTab.offsetWidth}px`;
  }
}

function syncAllTabIndicators(animate = false) {
  document.querySelectorAll('.seg-tabs[data-tab-bar]').forEach((bar) => syncTabIndicator(bar, animate));
}

function setOverlayOpen(el, open) {
  if (!el) return;
  if (open) {
    el.inert = false;
    el.setAttribute('aria-hidden', 'false');
    void el.offsetHeight;
    el.dataset.state = 'open';
  } else {
    el.dataset.state = 'closed';
    el.setAttribute('aria-hidden', 'true');
    el.inert = true;
  }
}

function bindSheetDragToDismiss(backdropId, onClose) {
  const backdrop = document.getElementById(backdropId);
  const panel = backdrop?.querySelector('.sheet');
  if (!backdrop || !panel) return;

  let drag = null;
  const threshold = () =>
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sheet-threshold')) || 30;

  panel.addEventListener('pointerdown', (e) => {
    if (backdrop.dataset.state !== 'open') return;
    if (e.target.closest('button, a, input, textarea, select, label')) return;
    if (!e.target.closest('.sheet-handle, .sheet-header')) return;
    drag = { startY: e.clientY, t: performance.now(), d: 0, size: panel.offsetHeight || 400 };
    try {
      panel.setPointerCapture(e.pointerId);
    } catch {}
    panel.classList.add('is-dragging');
  });

  panel.addEventListener('pointermove', (e) => {
    if (!drag) return;
    let d = e.clientY - drag.startY;
    if (d < 0) d *= 0.2;
    drag.d = d;
    panel.style.translate = `0 ${d}px`;
  });

  const endDrag = () => {
    if (!drag) return;
    const v = drag.d / Math.max(1, performance.now() - drag.t);
    const shouldClose = drag.d > (drag.size * threshold()) / 100 || v > 0.6;
    panel.classList.remove('is-dragging');
    panel.style.translate = '';
    drag = null;
    if (shouldClose) onClose();
  };

  panel.addEventListener('pointerup', endDrag);
  panel.addEventListener('pointercancel', endDrag);
}

async function copyText(text, successMsg = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    if (successMsg) showToast(successMsg);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      if (successMsg) showToast(successMsg);
      return true;
    } catch {
      return false;
    }
  }
}

function hasSavedUpi() {
  return Boolean(state.profile && isValidUpiId(state.profile.upi_id));
}

// ---------------- Promo Card Social Rotator ----------------

let promoRotatorTimer = null;
function startPromoRotator() {
  clearInterval(promoRotatorTimer);
  const pill = document.getElementById('promo-social-pill');
  const track = document.getElementById('promo-social-track');
  if (!pill || !track || SOCIAL_NETWORKS.length < 2) return;

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let index = 0;
  let animTimer = null;

  const buildItem = (net, classes) => {
    const item = document.createElement('span');
    item.className = classes;
    const label = net.headlineName || net.name;
    item.innerHTML = `${socialIconHtml(net.id, 'hero-social-icon')}<span>${escapeHtml(label)}</span>`;
    return item;
  };

  const settle = (keepEl) => {
    clearTimeout(animTimer);
    animTimer = null;
    for (const child of Array.from(track.children)) {
      if (child !== keepEl) child.remove();
    }
    keepEl.className = 'hero-social-item is-active';
    track.style.width = '';
  };

  promoRotatorTimer = setInterval(() => {
    if (document.hidden || state.navTab !== 'feed' || state.flowOpen) return;
    if (!document.body.contains(track)) {
      clearInterval(promoRotatorTimer);
      return;
    }

    index = (index + 1) % SOCIAL_NETWORKS.length;
    const nextNet = SOCIAL_NETWORKS[index];
    const theme = getNetTheme(nextNet.id);
    const currentEl = track.querySelector('.hero-social-item.is-active') || track.firstElementChild;
    if (!currentEl) return;

    settle(currentEl);
    pill.style.setProperty('--net-color', theme.glow);
    pill.style.setProperty('--net-accent', theme.accent);

    if (reducedMotion?.matches) {
      track.replaceChildren(buildItem(nextNet, 'hero-social-item is-active'));
      return;
    }

    const currWidth = Math.ceil(currentEl.getBoundingClientRect().width);
    const nextEl = buildItem(nextNet, 'hero-social-item is-animating is-entering');
    track.appendChild(nextEl);
    const nextWidth = Math.ceil(nextEl.getBoundingClientRect().width);

    track.style.width = `${currWidth}px`;
    currentEl.classList.add('is-animating');
    void track.offsetWidth;

    track.style.width = `${nextWidth}px`;
    currentEl.classList.remove('is-active');
    currentEl.classList.add('is-leaving');
    nextEl.classList.remove('is-entering');
    nextEl.classList.add('is-active');

    animTimer = setTimeout(() => settle(nextEl), 320);
  }, 2400);
}

// ---------------- Data Refresh ----------------

let refreshInFlight = false;
let refreshQueued = null;
async function refreshData({ includeAllSubmissions = false } = {}) {
  if (refreshInFlight) {
    refreshQueued = {
      includeAllSubmissions: Boolean(refreshQueued?.includeAllSubmissions || includeAllSubmissions),
    };
    return;
  }
  refreshInFlight = true;
  try {
    const authed = store.isAuthenticated();
    const needAdvData = authed && (includeAllSubmissions || state.navTab === 'advertise');

    const [campaigns, mySubs, profile, refSummary, myCamps] = await Promise.all([
      store.listCampaigns(),
      authed ? store.listMySubmissions() : Promise.resolve([]),
      authed ? store.getPosterProfile() : Promise.resolve(null),
      authed
        ? store.getReferralSummary()
        : Promise.resolve({ invited_count: 0, earned_amount: 0, paid_amount: 0, pending_amount: 0, earnings: [] }),
      authed ? store.listMyCampaigns() : Promise.resolve([]),
    ]);

    state.campaigns = campaigns;
    state.mySubmissions = mySubs;
    state.profile = profile;
    state.referralSummary = refSummary;
    state.myCampaigns = myCamps;

    if (needAdvData) {
      const myIds = myCamps.map((c) => c.id);
      const [advSubs, advRefs] = await Promise.all([
        store.listAdvertiserSubmissions(myIds, 200),
        store.listAdvertiserReferralEarnings(myIds, 200),
      ]);
      state.submissions = advSubs;
      state.allReferralEarnings = advRefs;
      state.advSubmissionsLoaded = true;
    } else if (!authed) {
      state.submissions = [];
      state.allReferralEarnings = [];
      state.advSubmissionsLoaded = false;
    }
    renderAll();
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Could not load jobs', 'error');
  } finally {
    refreshInFlight = false;
    if (refreshQueued) {
      const next = refreshQueued;
      refreshQueued = null;
      await refreshData(next);
    }
  }
}

// ---------------- TikTok Feed Builder ----------------

function buildFeedJobs() {
  const active = state.campaigns.filter((c) => c.status === 'active' && Number(c.remaining_budget) > 0);
  const perCampaignQueues = [];

  for (const camp of active) {
    const entries = Object.entries(camp.networks || {})
      .map(([networkId, rawRate]) => ({
        campaign: camp,
        networkId,
        rate: Number(rawRate || 0),
        spots: Number(rawRate) > 0 ? Math.floor(Number(camp.remaining_budget) / Number(rawRate)) : 0,
      }))
      .filter((item) => item.rate > 0 && item.spots >= 1)
      .filter((item) => state.posterNetFilter === 'all' || item.networkId === state.posterNetFilter)
      .sort((a, b) => b.rate - a.rate);

    if (entries.length > 0) perCampaignQueues.push(entries);
  }

  // Round-robin interleave across campaigns so consecutive TikTok swipes feel varied
  const out = [];
  let added = true;
  while (added) {
    added = false;
    for (const q of perCampaignQueues) {
      if (q.length > 0) {
        out.push(q.shift());
        added = true;
      }
    }
  }
  return out;
}

let lastRenderedFeedKey = '';

function renderFeed() {
  const feedEl = document.getElementById('tiktok-feed');
  if (!feedEl) return;

  const jobs = buildFeedJobs();
  state.feedJobs = jobs;

  const feedKey =
    (store.getUserId() || 'guest') +
    '|' +
    state.posterNetFilter +
    '|' +
    jobs.map((j) => `${j.campaign.id}:${j.networkId}:${j.rate}:${j.spots}:${j.campaign.title}:${j.campaign.brief || ''}`).join(',');

  if (feedKey !== lastRenderedFeedKey) {
    lastRenderedFeedKey = feedKey;
    const currentUid = store.getUserId();

    const jobSlidesHtml = jobs
      .map((job, idx) => {
        const net = NETWORK_MAP[job.networkId] || { name: job.networkId, headlineName: job.networkId };
        const netLabel = net.headlineName || net.name;
        const theme = getNetTheme(job.networkId);
        const payStr = formatINR(job.rate);
        const spotsText = job.spots === 1 ? '1 spot left' : `${job.spots.toLocaleString('en-IN')} spots left`;
        const showCue = idx === 0 && !state.hasSwipedFeed;
        const isOwnAd = Boolean(currentUid && job.campaign.advertiser_id && job.campaign.advertiser_id === currentUid);

        return `
          <article
            class="job-slide"
            data-slide-idx="${idx}"
            style="--net-color:${escapeHtml(theme.glow)};--net-accent:${escapeHtml(theme.accent)}"
          >
            <div class="job-slide-center">
              <div class="card-net-pill">
                ${socialIconHtml(job.networkId)}
                <span>Post on ${escapeHtml(netLabel)}</span>
              </div>

              <div class="card-pay-block">
                <div class="card-pay-amount mono">${escapeHtml(payStr)}</div>
                <div class="card-pay-sub">paid on UPI</div>
              </div>

              <div class="card-meta-block">
                <div class="card-brand-line">${escapeHtml(job.campaign.advertiser_name)}</div>
                <h2 class="card-job-title">${escapeHtml(job.campaign.title)}</h2>
                ${job.campaign.brief ? `<p class="card-job-brief">${escapeHtml(job.campaign.brief)}</p>` : ''}
                <div class="card-url-row">
                  <span class="mono">${escapeHtml(displayUrl(job.campaign.target_url))}</span>
                  <span aria-hidden="true">·</span>
                  <span class="card-spots">${escapeHtml(spotsText)}</span>
                </div>
              </div>
            </div>

            <div class="job-slide-bottom">
              ${
                isOwnAd
                  ? `<button type="button" class="btn-primary-xl btn-own-ad" data-go-advertise="1"><span>Your ad · Manage →</span></button>`
                  : `<button
                      type="button"
                      class="btn-primary-xl"
                      data-start-job="${escapeHtml(job.campaign.id)}"
                      data-job-net="${escapeHtml(job.networkId)}"
                    >
                      <span>Start &amp; earn ${escapeHtml(payStr)} →</span>
                    </button>`
              }
              <div class="swipe-cue ${showCue ? '' : 'hidden'}" data-swipe-cue>
                <span>↑ Swipe up for more</span>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    const firstNet = SOCIAL_NETWORKS[0];
    const firstTheme = getNetTheme(firstNet.id);
    const promoSlideHtml = `
      <article class="job-slide job-slide-promo" data-slide-idx="${jobs.length}">
        <div class="job-slide-center">
          <div class="flow-step-kicker mono">${jobs.length === 0 ? 'NO OPEN JOBS RIGHT NOW' : 'ALL CAUGHT UP'}</div>
          <h2 class="promo-headline">
            <span class="promo-line">
              <span>Post on</span>
              <span class="hero-social-pill" id="promo-social-pill" style="--net-color:${escapeHtml(firstTheme.glow)};--net-accent:${escapeHtml(firstTheme.accent)}">
                <span class="hero-social-track" id="promo-social-track">
                  <span class="hero-social-item is-active">
                    ${socialIconHtml(firstNet.id, 'hero-social-icon')}
                    <span>${escapeHtml(firstNet.headlineName || firstNet.name)}</span>
                  </span>
                </span>
              </span>
            </span>
            <span class="promo-line">get paid on <span class="text-money">UPI</span></span>
          </h2>
          <p class="flow-sub">Want real people posting your link? Launch a campaign in 60 seconds.</p>
        </div>

        <div class="job-slide-bottom">
          <button type="button" class="btn-primary-xl" data-go-advertise="1">
            Post an ad →
          </button>
          <a href="mailto:support@tunl.ac" class="quiet-link">Support · <span class="mono">support@tunl.ac</span></a>
        </div>
      </article>
    `;

    feedEl.innerHTML = jobSlidesHtml + promoSlideHtml;
    if (state.activeFeedIndex > jobs.length) {
      state.activeFeedIndex = 0;
      feedEl.scrollTop = 0;
    }
    startPromoRotator();
  }

  updateFeedChrome();
}

function updateFeedChrome() {
  const totalSlides = state.feedJobs.length + 1;
  const counterEl = document.getElementById('hud-counter');
  if (counterEl) {
    if (state.feedJobs.length > 0 && state.activeFeedIndex < state.feedJobs.length) {
      counterEl.textContent = `${state.activeFeedIndex + 1} / ${state.feedJobs.length}`;
      counterEl.classList.remove('hidden');
    } else {
      counterEl.classList.add('hidden');
    }
  }

  const rail = document.getElementById('feed-rail');
  if (rail) {
    if (totalSlides > 1) {
      const cap = Math.min(totalSlides, 8);
      const activeDot = Math.min(state.activeFeedIndex, cap - 1);
      rail.innerHTML = Array.from({ length: cap }, (_, i) =>
        `<span class="rail-dot ${i === activeDot ? 'is-active' : ''}"></span>`
      ).join('');
      rail.classList.remove('hidden');
    } else {
      rail.classList.add('hidden');
    }
  }

  const arrows = document.getElementById('desktop-feed-arrows');
  if (arrows) {
    arrows.classList.toggle('hidden', state.navTab !== 'feed' || state.flowOpen || totalSlides <= 1);
  }
}

function scrollFeedToIndex(targetIdx) {
  const feedEl = document.getElementById('tiktok-feed');
  if (!feedEl) return;
  const total = state.feedJobs.length + 1;
  const clamped = Math.max(0, Math.min(total - 1, targetIdx));
  const slideH = feedEl.clientHeight || 1;
  feedEl.scrollTo({ top: clamped * slideH, behavior: 'smooth' });
}

function renderPosterFilters() {
  const filterBtn = document.getElementById('btn-open-filter');
  const filterLabel = document.getElementById('hud-filter-label');
  const grid = document.getElementById('poster-network-filters');

  const active = state.campaigns.filter((c) => c.status === 'active' && Number(c.remaining_budget) > 0);
  const usedNetIds = new Set();
  for (const c of active) {
    for (const [id, r] of Object.entries(c.networks || {})) {
      if (Number(r) > 0 && Number(c.remaining_budget) >= Number(r)) usedNetIds.add(id);
    }
  }
  const activeNets = SOCIAL_NETWORKS.filter((n) => usedNetIds.has(n.id));

  if (activeNets.length <= 1) {
    state.posterNetFilter = 'all';
    filterBtn?.classList.add('hidden');
    return;
  }

  if (state.posterNetFilter !== 'all' && !usedNetIds.has(state.posterNetFilter)) {
    state.posterNetFilter = 'all';
  }

  filterBtn?.classList.remove('hidden');
  if (filterLabel) {
    if (state.posterNetFilter === 'all') {
      filterLabel.textContent = 'All apps';
    } else {
      const n = NETWORK_MAP[state.posterNetFilter];
      filterLabel.textContent = n?.headlineName || n?.name || state.posterNetFilter;
    }
  }

  if (grid) {
    grid.innerHTML = [
      `<button type="button" class="filter-option-btn ${state.posterNetFilter === 'all' ? 'active' : ''}" data-pnet="all"><span>All apps</span></button>`,
      ...activeNets.map(
        (n) =>
          `<button type="button" class="filter-option-btn ${state.posterNetFilter === n.id ? 'active' : ''}" data-pnet="${n.id}">${socialIconHtml(n.id)}<span>${escapeHtml(n.headlineName || n.name)}</span></button>`
      ),
    ].join('');
  }
}

// ---------------- Full-Screen One-Button Flow ----------------

function openJobFlow(campaignId, networkId) {
  const camp = state.campaigns.find((c) => c.id === campaignId);
  if (!camp || !camp.networks?.[networkId]) return;

  // Enforce login BEFORE starting any job / drafting / posting
  if (!store.isAuthenticated()) {
    const rate = Number(camp.networks?.[networkId] || 0);
    const net = NETWORK_MAP[networkId];
    const netName = net ? net.headlineName || net.name : networkId;
    openAuthSheet({
      tab: 'signup',
      note: rate
        ? `Log in or create a free account to post on ${netName} and earn ${formatINR(rate)} on UPI.`
        : 'Log in or create a free account to start this job and get paid on UPI.',
      onAuthed: async () => {
        await refreshData();
        openJobFlow(campaignId, networkId);
      },
    });
    return;
  }

  if (camp.advertiser_id && camp.advertiser_id === store.getUserId()) {
    showToast('You cannot submit posts to your own ad.', 'warn');
    switchNavTab('advertise');
    return;
  }

  state.flowOpen = true;
  state.flowCampaignId = campaignId;
  state.flowNetworkId = networkId;
  state.flowStep = 1;
  state.flowAppOpened = false;
  state.flowDraftReady = false;
  state.flowDraftTitle = '';
  state.flowSubreddits = [];
  state.flowSelectedSubreddit = '';
  state.flowDuplicateErr = '';
  state.flowLastSubmitted = null;

  const postInput = document.getElementById('poster-post-url');
  if (postInput) postInput.value = '';

  renderFlowContext();
  setFlowStep(1, { animate: false });
  setOverlayOpen(document.getElementById('flow-overlay'), true);
  updateFeedChrome();
  loadOrGenerateDraft();
}

function closeJobFlow({ advanceToNext = false } = {}) {
  state.flowOpen = false;
  state.flowCampaignId = '';
  state.flowNetworkId = '';
  state.flowStep = 1;
  state.flowAppOpened = false;
  state.aiRequestSeq += 1;
  setOverlayOpen(document.getElementById('flow-overlay'), false);
  updateFeedChrome();

  if (advanceToNext && state.activeFeedIndex + 1 < state.feedJobs.length) {
    setTimeout(() => scrollFeedToIndex(state.activeFeedIndex + 1), 180);
  }
}

function renderFlowContext() {
  const camp = state.campaigns.find((c) => c.id === state.flowCampaignId);
  const net = NETWORK_MAP[state.flowNetworkId];
  if (!camp || !net) return;

  const netName = net.headlineName || net.name;
  const rate = Number(camp.networks?.[state.flowNetworkId] || 0);
  const payStr = formatINR(rate);
  const theme = getNetTheme(state.flowNetworkId);
  const needsUpi = !hasSavedUpi();
  const totalSteps = needsUpi ? 4 : 3;

  // Progress bar segments
  document.getElementById('flow-seg-4')?.classList.toggle('hidden', !needsUpi);

  // Top context pill
  const jobPill = document.getElementById('flow-job-pill');
  if (jobPill) {
    jobPill.innerHTML = `${socialIconHtml(state.flowNetworkId)}<span>${escapeHtml(camp.advertiser_name)} · ${escapeHtml(netName)}</span>`;
  }
  const payPill = document.getElementById('flow-pay-pill');
  if (payPill) payPill.textContent = payStr;

  // Step 1
  document.getElementById('f1-kicker').textContent = `STEP 1 OF ${totalSteps}`;
  document.getElementById('ai-box-label').innerHTML = `${socialIconHtml(state.flowNetworkId)}<span>Ready ${escapeHtml(netName)} post</span>`;
  document.getElementById('sheet-target-url').textContent = displayUrl(camp.target_url);
  const briefEl = document.getElementById('sheet-brief');
  if (camp.brief) {
    briefEl.textContent = camp.brief;
    briefEl.classList.remove('hidden');
  } else {
    briefEl.classList.add('hidden');
  }
  document.getElementById('btn-premium-redraft')?.classList.toggle('hidden', !state.profile?.is_premium);

  // Step 2
  const emblem = document.getElementById('f2-emblem');
  if (emblem) {
    emblem.style.setProperty('--net-color', theme.glow);
    emblem.style.setProperty('--net-accent', theme.accent);
    emblem.innerHTML = socialIconHtml(state.flowNetworkId);
  }
  document.getElementById('f2-kicker').textContent = `STEP 2 OF ${totalSteps}`;
  document.getElementById('f2-heading').textContent = `Post it on ${netName}`;
  document.getElementById('f2-sub').textContent =
    NETWORK_POST_HINT[state.flowNetworkId] || `Open ${netName}, paste your post, and publish.`;
  syncStep2Buttons();

  // Step 3
  document.getElementById('f3-kicker').textContent = `STEP 3 OF ${totalSteps}`;
  document.getElementById('f3-heading').textContent = 'Paste your post link';
  document.getElementById('step3-how-to-copy').textContent =
    NETWORK_HOW_TO_COPY[state.flowNetworkId] || 'Copy the link to your live post and paste it here.';
  const postInput = document.getElementById('poster-post-url');
  if (postInput) postInput.placeholder = net.placeholder || 'https://...';

  const upiPill = document.getElementById('sheet-upi-ready');
  if (upiPill) {
    upiPill.classList.toggle('hidden', !hasSavedUpi());
    if (hasSavedUpi()) {
      document.getElementById('sheet-upi-value').textContent = state.profile.upi_id;
    }
  }

  // Step 4
  document.getElementById('f4-heading').textContent = `Where to send ${payStr}?`;
  document.getElementById('btn-submit-post').textContent = `Claim ${payStr} on UPI ✓`;

  updateStep3Button();
}

function renderRedditSubreddits() {
  const wrap = document.getElementById('reddit-subs-wrap');
  const list = document.getElementById('reddit-subs-list');
  const whyEl = document.getElementById('reddit-sub-why');
  if (!wrap || !list || !whyEl) return;

  const isReddit = state.flowNetworkId === 'reddit';
  const subs = Array.isArray(state.flowSubreddits) ? state.flowSubreddits : [];
  if (!isReddit || subs.length === 0) {
    wrap.classList.add('hidden');
    return;
  }

  if (!state.flowSelectedSubreddit || !subs.some((s) => s.name === state.flowSelectedSubreddit)) {
    state.flowSelectedSubreddit = subs[0].name;
  }

  wrap.classList.remove('hidden');
  list.innerHTML = subs
    .map((s) => {
      const sel = s.name === state.flowSelectedSubreddit;
      return `<button type="button" class="sub-pill mono ${sel ? 'is-selected' : ''}" data-pick-sub="${escapeHtml(s.name)}">${escapeHtml(s.name)}</button>`;
    })
    .join('');

  const active = subs.find((s) => s.name === state.flowSelectedSubreddit) || subs[0];
  whyEl.textContent = active?.why ? `${active.name} — ${active.why}` : '';
}

function syncStep2Buttons() {
  const camp = state.campaigns.find((c) => c.id === state.flowCampaignId);
  const net = NETWORK_MAP[state.flowNetworkId];
  const netName = net ? net.headlineName || net.name : 'app';
  const draftText = document.getElementById('ai-draft-text')?.value?.trim() || '';
  const draftTitle = document.getElementById('ai-draft-title')?.value?.trim() || state.flowDraftTitle || '';
  const selectedSub = state.flowNetworkId === 'reddit' ? state.flowSelectedSubreddit : '';
  const openUrl = buildOpenSocialAppUrl(state.flowNetworkId, draftText, camp?.target_url || '', {
    title: draftTitle,
    subreddit: selectedSub,
  });

  renderRedditSubreddits();

  const openBtn = document.getElementById('btn-open-social-app');
  const nextBtn = document.getElementById('btn-step2-next');
  const altBtn = document.getElementById('btn-step2-alt');
  const destLabel = selectedSub ? selectedSub : netName;

  if (openBtn) {
    openBtn.href = openUrl;
    openBtn.innerHTML = `${socialIconHtml(state.flowNetworkId)}<span>${selectedSub ? `Post in ${escapeHtml(selectedSub)}` : `Open ${escapeHtml(netName)}`} ↗</span>`;
    openBtn.classList.toggle('hidden', state.flowAppOpened);
  }
  if (nextBtn) {
    nextBtn.classList.toggle('hidden', !state.flowAppOpened);
  }
  if (altBtn) {
    altBtn.textContent = state.flowAppOpened
      ? `Open ${destLabel} again ↗`
      : 'Already posted? Next →';
  }
}

function setFlowStep(nextStep, { animate = true } = {}) {
  const prevStep = state.flowStep;
  state.flowStep = nextStep;

  [1, 2, 3, 4, 5].forEach((n) => {
    const pane = document.getElementById(`flow-step-${n}`);
    if (!pane) return;
    const isTarget = n === nextStep;
    pane.classList.toggle('hidden', !isTarget);
    pane.classList.remove('slide-fwd', 'slide-back');
    if (isTarget && animate && prevStep !== nextStep) {
      void pane.offsetWidth;
      pane.classList.add(nextStep > prevStep ? 'slide-fwd' : 'slide-back');
    }
  });

  // Update progress segments
  const hideChrome = nextStep === 5;
  document.getElementById('flow-context-bar')?.classList.toggle('hidden', hideChrome);
  document.getElementById('btn-flow-back')?.classList.toggle('hidden', nextStep === 1 || nextStep === 5);

  document.querySelectorAll('#flow-segments .flow-seg').forEach((seg) => {
    const n = Number(seg.dataset.seg);
    seg.classList.toggle('is-done', n < nextStep || nextStep === 5);
    seg.classList.toggle('is-active', n === nextStep);
  });

  if (nextStep === 2) {
    syncStep2Buttons();
  } else if (nextStep === 3) {
    updateStep3Button();
  } else if (nextStep === 4) {
    setTimeout(() => document.getElementById('sheet-upi-name')?.focus(), 160);
  } else if (nextStep === 5) {
    playSuccessCheck();
  }
}

function playSuccessCheck() {
  const wrap = document.getElementById('flow-success-check');
  if (!wrap) return;
  const path = wrap.querySelector('.t-sc-path');
  if (path && typeof path.getTotalLength === 'function') {
    const len = Math.ceil(path.getTotalLength()) + 1;
    path.style.strokeDasharray = String(len);
    path.style.strokeDashoffset = String(len);
  }
  wrap.classList.remove('is-playing');
  void wrap.offsetWidth;
  requestAnimationFrame(() => {
    wrap.classList.add('is-playing');
    if (path) path.style.strokeDashoffset = '0';
  });
}

async function loadOrGenerateDraft() {
  const campaignId = state.flowCampaignId;
  const networkId = state.flowNetworkId;
  const camp = state.campaigns.find((c) => c.id === campaignId);
  if (!camp || !networkId) return;

  const net = NETWORK_MAP[networkId] || { name: networkId, headlineName: networkId };
  const netName = net.headlineName || net.name;
  const loadingEl = document.getElementById('ai-loading');
  const loadingText = document.getElementById('ai-loading-text');
  const titleWrap = document.getElementById('ai-title-wrap');
  const titleInput = document.getElementById('ai-draft-title');
  const textarea = document.getElementById('ai-draft-text');
  const copyBtn = document.getElementById('btn-copy-ai-post');

  const showDraft = ({ post_text, title = '', subreddits = [] }) => {
    state.flowDraftReady = true;
    state.flowDraftTitle = String(title || '').trim();
    state.flowSubreddits = Array.isArray(subreddits) ? subreddits : [];
    state.flowSelectedSubreddit = state.flowSubreddits[0]?.name || '';

    const showTitle = networkId === 'reddit' && Boolean(state.flowDraftTitle);
    if (titleWrap && titleInput) {
      titleInput.value = state.flowDraftTitle;
      titleWrap.classList.toggle('hidden', !showTitle);
    }

    textarea.value = post_text;
    loadingEl.classList.add('hidden');
    textarea.classList.remove('hidden');
    copyBtn.disabled = false;
    copyBtn.classList.remove('btn-copied');
    copyBtn.textContent = 'Copy post';
    syncStep2Buttons();
  };

  const cached = getCachedDraft(camp, networkId);
  if (cached && !cached.used && cached.post_text) {
    state.aiRequestSeq += 1;
    showDraft(cached);
    return;
  }

  const seq = ++state.aiRequestSeq;
  state.aiVariation += 1;
  state.flowDraftReady = false;
  state.flowDraftTitle = '';
  state.flowSubreddits = [];
  state.flowSelectedSubreddit = '';

  const msg = networkId === 'reddit' ? 'Writing post & finding communities...' : `Writing your ${netName} post...`;
  loadingText.textContent = msg;
  loadingText.dataset.text = msg;
  loadingEl.classList.remove('hidden');
  titleWrap?.classList.add('hidden');
  textarea.classList.add('hidden');
  copyBtn.disabled = true;
  copyBtn.classList.remove('btn-copied');
  copyBtn.textContent = networkId === 'reddit' ? 'Finding communities...' : 'Writing your post...';

  try {
    const res = await store.generatePost({
      campaign_id: campaignId,
      network: networkId,
      style: 'random',
      variation: state.aiVariation,
    });
    if (seq !== state.aiRequestSeq) return;
    saveCachedDraft(camp, networkId, res);
    showDraft(res);
  } catch {
    if (seq !== state.aiRequestSeq) return;
    const fallback = `${camp.title} — ${camp.target_url}`;
    showDraft({
      post_text: fallback,
      title: networkId === 'reddit' ? camp.title : '',
      subreddits:
        networkId === 'reddit'
          ? [
              { name: 'r/InternetIsBeautiful', why: 'cool free web tools' },
              { name: 'r/indiasocial', why: 'casual everyday crowd' },
              { name: 'r/SideProject', why: 'new indie tools' },
            ]
          : [],
    });
  }
}

function findLocalDuplicateSubmission(urlStr) {
  const norm = normalizePostUrl(urlStr);
  if (!norm) return null;
  const pool = state.advSubmissionsLoaded ? state.submissions : state.mySubmissions;
  return (
    pool.find(
      (s) =>
        s.status !== 'rejected' &&
        ((s.normalized_post_url && s.normalized_post_url === norm) ||
          normalizePostUrl(s.post_url) === norm)
    ) || null
  );
}

let dupDebounceTimer = null;
function updateStep3Button() {
  const input = document.getElementById('poster-post-url');
  const hint = document.getElementById('poster-url-hint');
  const cta = document.getElementById('btn-step3-cta');
  if (!input || !hint || !cta) return;

  const urlVal = input.value.trim();
  const camp = state.campaigns.find((c) => c.id === state.flowCampaignId);
  const net = NETWORK_MAP[state.flowNetworkId];
  const rate = Number(camp?.networks?.[state.flowNetworkId] || 0);
  const payStr = rate ? formatINR(rate) : '₹';

  clearTimeout(dupDebounceTimer);
  state.flowDuplicateErr = '';

  if (!urlVal) {
    hint.textContent = 'Make sure the post is public.';
    hint.className = 'flow-input-hint';
    cta.disabled = false;
    cta.textContent = 'Paste link';
    return;
  }

  const localDup = isValidHttpUrl(urlVal) ? findLocalDuplicateSubmission(urlVal) : null;
  if (localDup) {
    state.flowDuplicateErr = `Already submitted (${localDup.status}) — same link cannot be paid twice.`;
    hint.textContent = state.flowDuplicateErr;
    hint.className = 'flow-input-hint text-danger';
    cta.disabled = true;
    cta.textContent = 'Already submitted';
    return;
  }

  cta.disabled = false;
  if (isValidHttpUrl(urlVal)) {
    if (net && !matchesNetworkHost(net.id, urlVal)) {
      hint.textContent = `Heads up: doesn't look like a ${net.headlineName || net.name} link.`;
      hint.className = 'flow-input-hint text-amber';
    } else {
      hint.textContent = 'Looks good! Tap below to continue.';
      hint.className = 'flow-input-hint text-money';
    }
    cta.textContent = hasSavedUpi() ? `Claim ${payStr} on UPI ✓` : `Next: Add UPI →`;

    const seq = ++state.dupCheckSeq;
    dupDebounceTimer = setTimeout(async () => {
      const remoteDup = await store.checkDuplicatePostUrl(urlVal);
      if (seq !== state.dupCheckSeq) return;
      if (remoteDup) {
        state.flowDuplicateErr = `Already submitted (${remoteDup.status}) — same link cannot be paid twice.`;
        hint.textContent = state.flowDuplicateErr;
        hint.className = 'flow-input-hint text-danger';
        cta.disabled = true;
        cta.textContent = 'Already submitted';
      }
    }, 260);
  } else {
    hint.textContent = 'Paste the full link starting with https://';
    hint.className = 'flow-input-hint';
    cta.textContent = 'Continue →';
  }
}

async function submitFlowPost({ inlineName = '', inlineUpi = '' } = {}) {
  const postUrl = document.getElementById('poster-post-url')?.value?.trim() || '';
  if (!isValidHttpUrl(postUrl)) {
    setFlowStep(3, { animate: true });
    shakeInput(document.getElementById('poster-post-url'));
    showToast('Paste the full post link starting with https://', 'error');
    return;
  }
  if (state.flowDuplicateErr || findLocalDuplicateSubmission(postUrl)) {
    setFlowStep(3, { animate: true });
    shakeInput(document.getElementById('poster-post-url'));
    showToast('This link was already submitted.', 'error');
    return;
  }

  const doSubmit = async () => {
    const activeBtn = state.flowStep === 4
      ? document.getElementById('btn-submit-post')
      : document.getElementById('btn-step3-cta');
    if (activeBtn) activeBtn.disabled = true;

    try {
      let profile = await store.getPosterProfile();
      if (!profile || !isValidUpiId(profile.upi_id)) {
        const cleanName = inlineName.trim() || document.getElementById('sheet-upi-name')?.value?.trim() || '';
        const cleanUpi = inlineUpi.trim() || document.getElementById('sheet-upi-id')?.value?.trim() || '';
        if (cleanName.length < 2 || !isValidUpiId(cleanUpi)) {
          await refreshData();
          renderFlowContext();
          setFlowStep(4, { animate: true });
          showToast('Enter your name and UPI ID so we can send your ₹.', 'warn');
          return;
        }
        profile = await store.savePosterProfile({
          full_name: cleanName,
          upi_id: cleanUpi,
          upi_app: 'Google Pay',
          phone: '',
        });
        state.profile = profile;
        lastHydratedProfile = '';
      } else {
        state.profile = profile;
      }

      const created = await store.submitPost({
        campaign_id: state.flowCampaignId,
        network: state.flowNetworkId,
        post_url: postUrl,
        poster_name: profile.full_name,
        poster_upi_id: profile.upi_id,
      });

      markCurrentDraftUsed('submitted');
      state.flowLastSubmitted = {
        amount: created.payout_amount,
        upiId: created.poster_upi_id,
      };
      document.getElementById('f5-amount').textContent = formatINR(created.payout_amount);
      document.getElementById('f5-sub').textContent = `Sending to ${created.poster_upi_id} as soon as verified.`;
      setFlowStep(5, { animate: true });
      await refreshData();
    } catch (err) {
      showToast(err.message || 'Could not submit post', 'error');
    } finally {
      if (activeBtn) activeBtn.disabled = false;
    }
  };

  if (!store.isAuthenticated()) {
    const rate = Number(state.campaigns.find((c) => c.id === state.flowCampaignId)?.networks?.[state.flowNetworkId] || 0);
    openAuthSheet({
      tab: 'signup',
      hideSignupUpi: true,
      note: rate
        ? `Quick free account so we can send your ${formatINR(rate)} to UPI.`
        : 'Quick free account so we can save your UPI and payout.',
      onAuthed: doSubmit,
    });
    return;
  }

  await doSubmit();
}

// ---------------- Renderers (Nav, Auth, Wallet, Refer, Advertise, Me) ----------------

function renderAll() {
  renderNavAndScreens();
  renderAuthUI();
  renderUpiSection();
  renderInviteBanner();
  renderPosterFilters();
  renderFeed();
  renderWalletEarnings();
  renderWalletRefer();
  renderAdvertiserNetworkList();
  renderBudgetLine();
  renderAdvertiserPayouts();
  renderAdvertiserCampaigns();
  if (state.flowOpen) renderFlowContext();
  requestAnimationFrame(() => syncAllTabIndicators(false));
}

function renderNavAndScreens() {
  ['feed', 'wallet', 'advertise', 'me'].forEach((tab) => {
    const screen = document.getElementById(`tab-${tab}`);
    const navBtn = document.getElementById(`bnav-${tab}`);
    const isActive = state.navTab === tab;
    screen?.classList.toggle('hidden', !isActive);
    navBtn?.classList.toggle('active', isActive);
    if (navBtn) {
      if (isActive) navBtn.setAttribute('aria-current', 'page');
      else navBtn.removeAttribute('aria-current');
    }
  });

  // Wallet sub-tabs
  const wPosts = document.getElementById('wtab-posts');
  const wRefer = document.getElementById('wtab-refer');
  wPosts?.classList.toggle('active', state.walletTab === 'posts');
  wPosts?.setAttribute('aria-selected', String(state.walletTab === 'posts'));
  wRefer?.classList.toggle('active', state.walletTab === 'refer');
  wRefer?.setAttribute('aria-selected', String(state.walletTab === 'refer'));
  document.getElementById('wallet-panel-posts')?.classList.toggle('hidden', state.walletTab !== 'posts');
  document.getElementById('wallet-panel-refer')?.classList.toggle('hidden', state.walletTab !== 'refer');

  // Advertiser sub-tabs
  const aCreate = document.getElementById('atab-create');
  const aPayouts = document.getElementById('atab-payouts');
  const aCampaigns = document.getElementById('atab-campaigns');
  aCreate?.classList.toggle('active', state.advTab === 'create');
  aCreate?.setAttribute('aria-selected', String(state.advTab === 'create'));
  if (aCreate) aCreate.textContent = state.editingCampaignId ? 'Edit ad' : 'New ad';
  aPayouts?.classList.toggle('active', state.advTab === 'payouts');
  aPayouts?.setAttribute('aria-selected', String(state.advTab === 'payouts'));
  aCampaigns?.classList.toggle('active', state.advTab === 'campaigns');
  aCampaigns?.setAttribute('aria-selected', String(state.advTab === 'campaigns'));
  document.getElementById('adv-panel-create')?.classList.toggle('hidden', state.advTab !== 'create');
  document.getElementById('adv-panel-payouts')?.classList.toggle('hidden', state.advTab !== 'payouts');
  document.getElementById('adv-panel-campaigns')?.classList.toggle('hidden', state.advTab !== 'campaigns');

  renderEditModeBanner();
  updateFeedChrome();
  requestAnimationFrame(() => {
    syncTabIndicator(document.querySelector('[data-tab-bar="wallet"]'), true);
    syncTabIndicator(document.querySelector('[data-tab-bar="advertiser"]'), true);
  });
}

function switchNavTab(tabName) {
  state.navTab = tabName;
  renderNavAndScreens();
  if (tabName === 'advertise' && !state.advSubmissionsLoaded) {
    refreshData({ includeAllSubmissions: true });
  }
  requestAnimationFrame(() => syncAllTabIndicators(false));
}

function clearLocalUserInputs() {
  lastHydratedProfile = '';
  for (const id of [
    'upi-full-name',
    'upi-id',
    'sheet-upi-name',
    'sheet-upi-id',
    'signup-username',
    'signup-password',
    'login-username',
    'login-password',
    'claim-ref-input',
  ]) {
    const el = document.getElementById(id);
    if (el) el.value = '';
  }
}

function openAuthSheet({ tab = 'signup', note = '', onAuthed = null } = {}) {
  state.authOpen = true;
  state.authTab = tab;
  state.authContextNote = note;
  state.pendingAfterAuth = typeof onAuthed === 'function' ? onAuthed : null;

  renderAuthUI();
  setOverlayOpen(document.getElementById('auth-sheet'), true);
  requestAnimationFrame(() => syncTabIndicator(document.querySelector('[data-tab-bar="auth"]'), false));

  setTimeout(() => {
    const target = document.getElementById(state.authTab === 'login' ? 'login-username' : 'signup-username');
    target?.focus();
  }, 80);
}

function closeAuthSheet({ clearPending = true } = {}) {
  state.authOpen = false;
  if (clearPending) state.pendingAfterAuth = null;
  setOverlayOpen(document.getElementById('auth-sheet'), false);
}

function renderAuthUI() {
  const authed = store.isAuthenticated();
  const isPremium = Boolean(state.profile?.is_premium);
  const username = store.getUsername();

  // Bottom nav "Me" dot & label
  const navDot = document.getElementById('top-auth-dot');
  const navLabel = document.getElementById('top-auth-label');
  navDot?.classList.toggle('hidden', !authed);
  if (navLabel) {
    navLabel.textContent = authed
      ? (state.profile?.full_name || '').trim().split(/\s+/)[0] || username || 'Me'
      : 'Me';
  }

  // Gate Wallet, Advertise, and Profile strictly behind login
  document.getElementById('wallet-login-gate')?.classList.toggle('hidden', authed);
  document.getElementById('wallet-authed-content')?.classList.toggle('hidden', !authed);
  document.getElementById('adv-login-gate')?.classList.toggle('hidden', authed);
  document.getElementById('adv-authed-content')?.classList.toggle('hidden', !authed);
  document.getElementById('me-guest-box')?.classList.toggle('hidden', authed);
  document.getElementById('me-authed-content')?.classList.toggle('hidden', !authed);

  if (authed) {
    const meEmail = document.getElementById('me-email');
    if (meEmail) meEmail.textContent = username ? `@${username}` : 'Signed in';
    document.getElementById('me-premium-pill')?.classList.toggle('hidden', !isPremium);
    const refCode = state.profile?.referral_code || '';
    document.getElementById('me-ref-row')?.classList.toggle('hidden', !refCode);
    const meRef = document.getElementById('me-ref-code');
    if (meRef) meRef.textContent = refCode;
  }

  // Auth sheet tabs & note
  const title = document.getElementById('auth-sheet-title');
  if (title) title.textContent = state.authTab === 'login' ? 'Log in to PostPay' : 'Create your account';
  const noteEl = document.getElementById('auth-context-note');
  if (noteEl) {
    noteEl.textContent = state.authContextNote;
    noteEl.classList.toggle('hidden', !state.authContextNote);
  }

  const signupTab = document.getElementById('authtab-signup');
  const loginTab = document.getElementById('authtab-login');
  signupTab?.classList.toggle('active', state.authTab === 'signup');
  signupTab?.setAttribute('aria-selected', String(state.authTab === 'signup'));
  loginTab?.classList.toggle('active', state.authTab === 'login');
  loginTab?.setAttribute('aria-selected', String(state.authTab === 'login'));
  document.getElementById('signup-form')?.classList.toggle('hidden', state.authTab !== 'signup');
  document.getElementById('login-form')?.classList.toggle('hidden', state.authTab !== 'login');
  requestAnimationFrame(() => syncTabIndicator(document.querySelector('[data-tab-bar="auth"]'), true));
}

let lastHydratedProfile = '';
function renderUpiSection() {
  const hasUpi = hasSavedUpi();
  const isPremium = Boolean(state.profile?.is_premium);

  document.getElementById('brand-premium-pill')?.classList.toggle('hidden', !isPremium);

  // Wallet header UPI pill
  document.getElementById('wallet-upi-dot')?.classList.toggle('ready', hasUpi);
  const walletUpiLbl = document.getElementById('wallet-upi-label');
  if (walletUpiLbl) walletUpiLbl.textContent = hasUpi ? state.profile.upi_id : 'Add UPI';

  // Profile UPI card
  const barText = document.getElementById('upi-bar-text');
  if (barText) {
    barText.textContent = hasUpi
      ? `Active: ${state.profile.upi_id} (${state.profile.upi_app || 'UPI'})`
      : 'Add your UPI ID so advertisers can pay you directly.';
  }

  if (hasUpi) {
    const key = `${state.profile.upi_id}|${state.profile.full_name}|${state.profile.upi_app}`;
    if (lastHydratedProfile !== key) {
      document.getElementById('upi-full-name').value = state.profile.full_name || '';
      document.getElementById('upi-id').value = state.profile.upi_id || '';
      document.getElementById('upi-app').value = state.profile.upi_app || 'Google Pay';
      lastHydratedProfile = key;
    }
  }
}

function renderInviteBanner() {
  const banner = document.getElementById('invite-banner');
  if (!banner) return;
  const pendingCode = store.getPendingReferralCode();
  const alreadyBound = Boolean(state.profile?.is_premium || state.profile?.referred_by_poster_key);
  const isOwnCode = Boolean(state.profile?.referral_code && state.profile.referral_code === pendingCode);

  if (!pendingCode || alreadyBound || isOwnCode) {
    banner.classList.add('hidden');
    return;
  }

  banner.classList.remove('hidden');
  const inviterName = state.pendingInviteInfo?.referrer_name || '';
  document.getElementById('invite-banner-title').textContent = inviterName
    ? `${inviterName} gifted you Premium`
    : `Invite ${pendingCode} · Premium free`;
  document.getElementById('btn-invite-claim').textContent = !store.isAuthenticated()
    ? 'Sign up →'
    : hasSavedUpi()
      ? 'Unlock →'
      : 'Add UPI →';
}

function renderWalletEarnings() {
  const mine = state.mySubmissions;
  const paid = mine.filter((s) => s.status === 'paid').reduce((sum, s) => sum + Number(s.payout_amount || 0), 0);
  const pending = mine
    .filter((s) => s.status === 'pending' || s.status === 'approved')
    .reduce((sum, s) => sum + Number(s.payout_amount || 0), 0);

  document.getElementById('stat-paid').textContent = formatINR(paid);
  document.getElementById('stat-pending').textContent = formatINR(pending);
  document.getElementById('stat-count').textContent = String(mine.length);

  const navWalletLbl = document.getElementById('bnav-wallet-label');
  if (navWalletLbl) navWalletLbl.textContent = paid > 0 ? formatINR(paid) : 'Wallet';

  const list = document.getElementById('poster-submissions-list');
  if (!list) return;

  if (mine.length === 0) {
    const authed = store.isAuthenticated();
    list.innerHTML = authed
      ? `
        <div class="empty-state">
          <strong>No posts submitted yet</strong>
          <span>Swipe jobs and submit your first post to start getting paid on UPI.</span>
          <button type="button" class="btn-money-sm" style="margin-top:8px" data-go-feed="1">Browse jobs →</button>
        </div>
      `
      : `
        <div class="empty-state">
          <strong>No posts on this device yet</strong>
          <span>Log in to load your saved posts &amp; earnings.</span>
          <button type="button" class="btn-secondary-sm" style="margin-top:8px" data-open-auth="login">Log in / Sign up</button>
        </div>
      `;
    return;
  }

  list.innerHTML = mine
    .map((s) => {
      const net = NETWORK_MAP[s.network] || { name: s.network, headlineName: s.network };
      const brand = s.campaign ? `${s.campaign.advertiser_name} · ${s.campaign.title}` : 'Job';
      return `
        <article class="surface-card">
          <div class="row-between">
            <span class="net-inline">
              ${socialIconHtml(s.network)}
              <strong>${escapeHtml(net.headlineName || net.name)}</strong>
              <strong class="mono text-money">${formatINR(s.payout_amount)}</strong>
            </span>
            <span class="status-tag tag-${escapeHtml(s.status)}">${escapeHtml(s.status)}</span>
          </div>
          <div class="card-hint">${escapeHtml(brand)} · ${relativeTime(s.created_at)}</div>
          <div class="url-line">
            <a href="${safeHref(s.post_url)}" target="_blank" rel="noopener noreferrer" class="mono">
              ${escapeHtml(displayUrl(s.post_url))}
            </a>
          </div>
          <div class="card-hint">
            UPI: <span class="mono">${escapeHtml(s.poster_upi_id)}</span>
            ${s.payout_ref ? ` · UTR <span class="mono text-money">${escapeHtml(s.payout_ref)}</span>` : ''}
          </div>
        </article>
      `;
    })
    .join('');
}

function renderWalletRefer() {
  const sum = state.referralSummary || {
    invited_count: 0,
    earned_amount: 0,
    paid_amount: 0,
    pending_amount: 0,
    earnings: [],
  };
  const hasRef = Boolean(hasSavedUpi() && state.profile?.referral_code);
  const isPremium = Boolean(state.profile?.is_premium);

  document.getElementById('pill-ref-earned').textContent =
    sum.earned_amount > 0 ? formatINR(sum.earned_amount) : '0.5%';
  document.getElementById('ref-stat-earned').textContent = formatINR(sum.earned_amount);
  document.getElementById('ref-stat-pending').textContent = formatINR(sum.pending_amount);
  document.getElementById('ref-stat-invited').textContent = String(sum.invited_count);

  document.getElementById('ref-link-ready').classList.toggle('hidden', !hasRef);
  document.getElementById('ref-link-needs-upi').classList.toggle('hidden', hasRef);

  const authed = store.isAuthenticated();
  document.getElementById('ref-setup-text').textContent = authed
    ? 'Save your UPI ID to unlock your personal invite link.'
    : 'Sign up & save your UPI ID to unlock your invite link.';
  document.getElementById('btn-ref-set-upi').textContent = authed ? 'Add UPI ID' : 'Sign up';

  if (hasRef) {
    document.getElementById('ref-invite-url').textContent = buildReferralShareUrl(state.profile.referral_code);
    document.getElementById('ref-code-val').textContent = state.profile.referral_code;
  }

  document.getElementById('ref-premium-active').classList.toggle('hidden', !isPremium);
  document.getElementById('ref-claim-wrap').classList.toggle('hidden', isPremium);

  if (isPremium && state.profile?.referred_by_code) {
    document.getElementById('ref-premium-perks').textContent =
      `Unlocked via ${state.profile.referred_by_code} — priority Premium badge & fresh drafts active.`;
  } else {
    const pendingCode = store.getPendingReferralCode();
    const claimInput = document.getElementById('claim-ref-input');
    if (pendingCode && claimInput && !claimInput.value) claimInput.value = pendingCode;
  }

  const list = document.getElementById('ref-earnings-list');
  const items = sum.earnings || [];
  if (items.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <strong>No referral bonuses yet</strong>
        <span>Your 0.5% bonus shows up automatically whenever invited friends get paid.</span>
      </div>
    `;
    return;
  }

  list.innerHTML = items
    .map((e) => {
      const net = NETWORK_MAP[e.network] || { name: e.network || 'Post' };
      return `
        <article class="surface-card">
          <div class="row-between">
            <strong>${escapeHtml(e.poster_name || 'Invited poster')}</strong>
            <span class="status-tag tag-${escapeHtml(e.status)}">${escapeHtml(e.status)}</span>
          </div>
          <div class="row-between">
            <span class="card-hint net-inline">${socialIconHtml(e.network)}<span>${escapeHtml(net.name)} · ${formatINR(e.post_payout_amount)}</span></span>
            <strong class="mono text-money">+${formatINR(e.commission_amount)}</strong>
          </div>
          <div class="card-hint">
            ${relativeTime(e.created_at)}
            ${e.payout_ref ? ` · UTR <span class="mono text-money">${escapeHtml(e.payout_ref)}</span>` : ''}
          </div>
        </article>
      `;
    })
    .join('');
}

// ---------------- Advertiser Renderers ----------------

function renderEditModeBanner() {
  const banner = document.getElementById('adv-edit-banner');
  const label = document.getElementById('adv-edit-label');
  const submitBtn = document.getElementById('btn-create-campaign');

  if (!state.editingCampaignId) {
    banner.classList.add('hidden');
    submitBtn.textContent = 'Publish ad';
    return;
  }

  const camp = state.myCampaigns.find((c) => c.id === state.editingCampaignId);
  banner.classList.remove('hidden');
  if (camp) {
    const spent = Math.max(0, Math.round((camp.total_budget - camp.remaining_budget) * 100) / 100);
    label.textContent =
      spent > 0 ? `${camp.title} (${formatINR(spent)} spent)` : `${camp.advertiser_name} · ${camp.title}`;
  }
  submitBtn.textContent = 'Save changes';
}

function startEditingCampaign(campaignId) {
  const camp = state.myCampaigns.find((c) => c.id === campaignId);
  if (!camp) return;

  state.editingCampaignId = camp.id;
  state.advTab = 'create';

  const form = document.getElementById('advertiser-form');
  form.advertiser_name.value = camp.advertiser_name || '';
  form.title.value = camp.title || '';
  form.target_url.value = camp.target_url || '';
  form.brief.value = camp.brief || '';
  form.generation_prompt.value = camp.generation_prompt || '';
  form.total_budget.value = String(camp.total_budget);

  state.selectedAdvNetworks = {};
  for (const [netId, rate] of Object.entries(camp.networks || {})) {
    state.selectedAdvNetworks[netId] = Number(rate);
  }

  renderNavAndScreens();
  renderAdvertiserNetworkList();
  renderBudgetLine();
  document.getElementById('tab-advertise').scrollTop = 0;
}

function cancelEditingCampaign() {
  state.editingCampaignId = null;
  const form = document.getElementById('advertiser-form');
  form.reset();
  document.getElementById('adv-budget').value = '5000';
  state.selectedAdvNetworks = { instagram: 120, x: 65, youtube: 240 };
  renderNavAndScreens();
  renderAdvertiserNetworkList();
  renderBudgetLine();
}

function renderAdvertiserNetworkList() {
  const wrap = document.getElementById('adv-network-list');
  if (!wrap) return;
  wrap.innerHTML = SOCIAL_NETWORKS.map((net) => {
    const selected = Object.prototype.hasOwnProperty.call(state.selectedAdvNetworks, net.id);
    const rate = selected ? state.selectedAdvNetworks[net.id] : net.defaultRate;
    return `
      <div class="adv-net-row ${selected ? 'selected' : ''}">
        <label class="adv-net-toggle">
          <input type="checkbox" data-adv-net="${net.id}" ${selected ? 'checked' : ''} />
          ${socialIconHtml(net.id)}
          <span>${escapeHtml(net.headlineName || net.name)}</span>
        </label>
        <div class="adv-rate-box">
          <span class="card-hint mono">₹</span>
          <input
            type="number"
            min="1"
            step="1"
            class="mono"
            data-adv-rate="${net.id}"
            value="${escapeHtml(rate)}"
            ${selected ? '' : 'disabled'}
            aria-label="${escapeHtml(net.name)} payout per post"
          />
        </div>
      </div>
    `;
  }).join('');
}

function renderBudgetLine() {
  const budget = Number(document.getElementById('adv-budget')?.value || 0);
  const rates = Object.values(state.selectedAdvNetworks)
    .map(Number)
    .filter((r) => Number.isFinite(r) && r > 0);
  const line = document.getElementById('adv-budget-line');
  const err = document.getElementById('adv-budget-err');
  if (!line || !err) return;

  if (rates.length === 0) {
    line.textContent = 'Select at least one app above.';
    err.classList.add('hidden');
    return;
  }

  const minR = Math.min(...rates);
  const maxR = Math.max(...rates);
  if (budget <= 0) {
    line.textContent = `${rates.length} apps selected (${formatINR(minR)}–${formatINR(maxR)}/post)`;
    err.classList.add('hidden');
    return;
  }

  if (maxR > budget) {
    line.textContent = `${rates.length} apps selected`;
    err.textContent = `Budget (${formatINR(budget)}) must be at least ${formatINR(maxR)}.`;
    err.classList.remove('hidden');
  } else {
    const minPosts = Math.floor(budget / maxR);
    const maxPosts = Math.floor(budget / minR);
    line.textContent =
      minPosts === maxPosts
        ? `Covers ~${minPosts} posts (0.5% referral bonus included).`
        : `Covers ~${minPosts}–${maxPosts} posts across ${rates.length} apps.`;
    err.classList.add('hidden');
  }
}

function renderAdvertiserPayouts() {
  const pendingCount = state.submissions.filter((s) => s.status === 'pending').length;
  document.getElementById('count-adv-pending').textContent = String(pendingCount);

  const filtered =
    state.advSubFilter === 'all'
      ? state.submissions
      : state.submissions.filter((s) => s.status === state.advSubFilter);

  const list = document.getElementById('adv-submissions-list');
  if (!list) return;
  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <strong>No ${state.advSubFilter === 'all' ? '' : state.advSubFilter + ' '}submissions</strong>
        <span>Submitted post links show up here for review &amp; UPI payout.</span>
      </div>
    `;
    return;
  }

  const refBySubId = Object.fromEntries((state.allReferralEarnings || []).map((e) => [e.submission_id, e]));

  list.innerHTML = filtered
    .map((s) => {
      const net = NETWORK_MAP[s.network] || { name: s.network, headlineName: s.network };
      const title = s.campaign ? `${s.campaign.advertiser_name} · ${s.campaign.title}` : 'Ad';
      const upiHref = buildUpiPayUri({
        upiId: s.poster_upi_id,
        name: s.poster_name,
        amount: s.payout_amount,
        note: `PostPay ${net.name}`,
      });
      const showUtr = state.payingSubmissionId === s.id;
      const refEarn = refBySubId[s.id] || null;
      const refUpiHref =
        refEarn && refEarn.referrer_upi_id
          ? buildUpiPayUri({
              upiId: refEarn.referrer_upi_id,
              name: refEarn.referrer_name || 'PostPay Referrer',
              amount: refEarn.commission_amount,
              note: 'PostPay 0.5% Referral',
            })
          : '';

      return `
        <article class="surface-card">
          <div class="row-between">
            <span class="net-inline">
              <strong>${escapeHtml(s.poster_name)}</strong>
              ${s.is_premium_poster ? '<span class="premium-pill">PRO</span>' : ''}
            </span>
            <span class="status-tag tag-${escapeHtml(s.status)}">${escapeHtml(s.status)}</span>
          </div>

          <div class="row-between">
            <span class="card-hint net-inline">${socialIconHtml(s.network)}<span>${escapeHtml(title)}</span></span>
            <strong class="mono text-money">${formatINR(s.payout_amount)}</strong>
          </div>

          <div class="url-line">
            <a href="${safeHref(s.post_url)}" target="_blank" rel="noopener noreferrer" class="mono">${escapeHtml(displayUrl(s.post_url))}</a>
            <a href="${safeHref(s.post_url)}" target="_blank" rel="noopener noreferrer" class="quiet-link">Open ↗</a>
          </div>

          <div class="url-line">
            <span class="mono">${escapeHtml(s.poster_upi_id)}</span>
            <button type="button" class="quiet-link" data-copy="${escapeHtml(s.poster_upi_id)}">Copy</button>
          </div>

          ${s.payout_ref ? `<div class="card-hint">Paid UTR: <span class="mono text-money">${escapeHtml(s.payout_ref)}</span></div>` : ''}

          ${
            refEarn && refEarn.status !== 'cancelled'
              ? `
                <div class="ref-adv-line">
                  <span>
                    Ref 0.5%: <strong class="mono text-money">${formatINR(refEarn.commission_amount)}</strong>
                    → <span class="mono">${escapeHtml(refEarn.referrer_upi_id)}</span>
                  </span>
                  ${
                    refEarn.status === 'earned'
                      ? `
                        <span class="mini-actions">
                          ${refUpiHref ? `<a href="${escapeHtml(refUpiHref)}" class="quiet-link text-money">Pay UPI</a>` : ''}
                          <button type="button" class="quiet-link text-money" data-pay-ref="${escapeHtml(refEarn.id)}">Mark paid</button>
                        </span>
                      `
                      : `<span class="status-tag tag-${escapeHtml(refEarn.status)}">${escapeHtml(refEarn.status)}</span>`
                  }
                </div>
              `
              : ''
          }

          ${
            s.status === 'pending' || s.status === 'approved'
              ? `
                <div class="action-row">
                  <a href="${escapeHtml(upiHref)}" class="btn-secondary-sm">Pay ${formatINR(s.payout_amount)}</a>
                  <button type="button" class="btn-money-sm" data-open-pay="${escapeHtml(s.id)}">Mark paid</button>
                  <button type="button" class="btn-danger-sm" data-review="${escapeHtml(s.id)}" data-action="reject">Reject</button>
                </div>
              `
              : ''
          }

          ${
            showUtr
              ? `
                <div class="utr-row">
                  <input type="text" class="mono" id="utr-${escapeHtml(s.id)}" placeholder="Optional UTR #" />
                  <button type="button" class="btn-money-sm" data-confirm-pay="${escapeHtml(s.id)}">Confirm</button>
                  <button type="button" class="btn-ghost-sm" data-cancel-pay="1">Cancel</button>
                </div>
              `
              : ''
          }
        </article>
      `;
    })
    .join('');
}

function renderAdvertiserCampaigns() {
  document.getElementById('count-adv-campaigns').textContent = String(state.myCampaigns.length);
  const list = document.getElementById('adv-campaigns-list');
  if (!list) return;

  if (state.myCampaigns.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <strong>No ads yet</strong>
        <span>You haven't published any ads on this account yet. Create one in the New ad tab.</span>
      </div>
    `;
    return;
  }

  list.innerHTML = state.myCampaigns
    .map((c) => {
      const chips = Object.entries(c.networks || {})
        .map(([netId, rate]) => {
          const net = NETWORK_MAP[netId] || { name: netId, headlineName: netId };
          return `<span class="net-chip-static">${socialIconHtml(netId)}<span>${escapeHtml(net.headlineName || net.name)}</span><span class="mono text-money">${formatINR(rate)}</span></span>`;
        })
        .join('');
      const nextStatus = c.status === 'active' ? 'paused' : 'active';

      return `
        <article class="surface-card">
          <div class="row-between">
            <span class="card-hint">${escapeHtml(c.advertiser_name)} · ${relativeTime(c.created_at)}</span>
            <span class="status-tag tag-${escapeHtml(c.status)}">${escapeHtml(c.status)}</span>
          </div>
          <h3 class="card-title">${escapeHtml(c.title)}</h3>

          <div class="url-line">
            <a href="${safeHref(c.target_url)}" target="_blank" rel="noopener noreferrer" class="mono">${escapeHtml(displayUrl(c.target_url))}</a>
            <button type="button" class="quiet-link" data-copy="${escapeHtml(c.target_url)}">Copy</button>
          </div>

          <div class="net-chip-list">${chips}</div>

          <div class="row-between" style="margin-top:4px">
            <span class="card-hint">Left <strong class="mono">${formatINR(c.remaining_budget)}</strong> / <span class="mono">${formatINR(c.total_budget)}</span></span>
            <div class="mini-actions">
              <button type="button" class="btn-secondary-sm" data-edit-camp="${escapeHtml(c.id)}">Edit</button>
              ${
                c.status !== 'completed'
                  ? `<button type="button" class="btn-ghost-sm" data-toggle-camp="${escapeHtml(c.id)}" data-next="${nextStatus}">${c.status === 'active' ? 'Pause' : 'Resume'}</button>`
                  : ''
              }
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

// ---------------- Event Wiring ----------------

function wireEvents() {
  // Bottom Nav
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => switchNavTab(btn.dataset.nav));
  });

  document.getElementById('btn-adv-to-feed')?.addEventListener('click', () => switchNavTab('feed'));
  document.getElementById('btn-wallet-upi')?.addEventListener('click', () => {
    switchNavTab('me');
    setTimeout(() => document.getElementById('upi-id')?.focus(), 140);
  });

  // TikTok Feed Clicks & Scroll Tracking
  const feedEl = document.getElementById('tiktok-feed');
  feedEl?.addEventListener('click', (e) => {
    const startBtn = e.target.closest('[data-start-job]');
    if (startBtn) {
      openJobFlow(startBtn.dataset.startJob, startBtn.dataset.jobNet);
      return;
    }
    if (e.target.closest('[data-go-advertise]')) {
      switchNavTab('advertise');
    }
  });

  let scrollTicking = false;
  feedEl?.addEventListener(
    'scroll',
    () => {
      if (scrollTicking) return;
      scrollTicking = true;
      requestAnimationFrame(() => {
        scrollTicking = false;
        const h = feedEl.clientHeight || 1;
        const idx = Math.round(feedEl.scrollTop / h);
        if (idx !== state.activeFeedIndex) {
          state.activeFeedIndex = idx;
          if (idx > 0 && !state.hasSwipedFeed) {
            state.hasSwipedFeed = true;
            document.querySelectorAll('[data-swipe-cue]').forEach((el) => el.classList.add('hidden'));
          }
          updateFeedChrome();
        }
      });
    },
    { passive: true }
  );

  // Desktop arrow controls & keyboard up/down
  document.getElementById('btn-desk-prev')?.addEventListener('click', () =>
    scrollFeedToIndex(state.activeFeedIndex - 1)
  );
  document.getElementById('btn-desk-next')?.addEventListener('click', () =>
    scrollFeedToIndex(state.activeFeedIndex + 1)
  );

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.authOpen) closeAuthSheet();
      else if (state.filterOpen) {
        state.filterOpen = false;
        setOverlayOpen(document.getElementById('filter-sheet'), false);
      } else if (state.flowOpen) {
        closeJobFlow();
      }
      return;
    }
    if (state.navTab === 'feed' && !state.flowOpen && !state.authOpen && !state.filterOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        scrollFeedToIndex(state.activeFeedIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        scrollFeedToIndex(state.activeFeedIndex - 1);
      }
    }
  });

  // App Filter Sheet
  document.getElementById('btn-open-filter')?.addEventListener('click', () => {
    state.filterOpen = true;
    setOverlayOpen(document.getElementById('filter-sheet'), true);
  });
  const closeFilter = () => {
    state.filterOpen = false;
    setOverlayOpen(document.getElementById('filter-sheet'), false);
  };
  document.getElementById('btn-close-filter')?.addEventListener('click', closeFilter);
  document.getElementById('filter-sheet')?.addEventListener('click', (e) => {
    if (e.target.id === 'filter-sheet') closeFilter();
  });
  document.getElementById('poster-network-filters')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pnet]');
    if (!btn) return;
    state.posterNetFilter = btn.dataset.pnet;
    state.activeFeedIndex = 0;
    lastRenderedFeedKey = '';
    renderPosterFilters();
    renderFeed();
    if (feedEl) feedEl.scrollTop = 0;
    closeFilter();
  });

  // ---------------- Full-Screen One-Button Flow Events ----------------

  document.getElementById('btn-flow-close')?.addEventListener('click', () => closeJobFlow());
  document.getElementById('btn-flow-back')?.addEventListener('click', () => {
    if (state.flowStep <= 1 || state.flowStep === 5) closeJobFlow();
    else setFlowStep(state.flowStep - 1, { animate: true });
  });

  // Step 1: Copy post -> auto-advance to Step 2
  document.getElementById('btn-copy-ai-post')?.addEventListener('click', async () => {
    const text = document.getElementById('ai-draft-text')?.value?.trim() || '';
    if (!text) return;
    const btn = document.getElementById('btn-copy-ai-post');
    markCurrentDraftUsed('button');
    await copyText(text, '');
    btn.classList.add('btn-copied');
    btn.textContent = '✓ Copied!';
    syncStep2Buttons();
    setTimeout(() => {
      if (state.flowOpen && state.flowStep === 1) {
        setFlowStep(2, { animate: true });
      }
    }, 340);
  });

  document.getElementById('ai-draft-text')?.addEventListener('input', syncStep2Buttons);
  document.getElementById('ai-draft-title')?.addEventListener('input', () => {
    state.flowDraftTitle = document.getElementById('ai-draft-title')?.value?.trim() || '';
    syncStep2Buttons();
  });
  document.getElementById('reddit-subs-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-sub]');
    if (!btn) return;
    state.flowSelectedSubreddit = btn.dataset.pickSub;
    syncStep2Buttons();
  });

  document.getElementById('btn-premium-redraft')?.addEventListener('click', () => {
    if (!state.profile?.is_premium || !state.flowNetworkId) return;
    markCurrentDraftUsed('premium-redraft');
    loadOrGenerateDraft();
  });

  // Step 2: Open App -> flips single primary button to "I posted it →"
  document.getElementById('btn-open-social-app')?.addEventListener('click', () => {
    syncStep2Buttons();
    state.flowAppOpened = true;
    setTimeout(() => {
      if (state.flowOpen && state.flowStep === 2) syncStep2Buttons();
    }, 150);
  });

  document.getElementById('btn-step2-next')?.addEventListener('click', () => {
    setFlowStep(3, { animate: true });
  });

  document.getElementById('btn-step2-alt')?.addEventListener('click', () => {
    if (state.flowAppOpened) {
      const openBtn = document.getElementById('btn-open-social-app');
      if (openBtn?.href) window.open(openBtn.href, '_blank', 'noopener,noreferrer');
    } else {
      setFlowStep(3, { animate: true });
    }
  });

  // Step 3: Paste link OR Next/Claim
  document.getElementById('poster-post-url')?.addEventListener('input', updateStep3Button);

  document.getElementById('btn-step3-cta')?.addEventListener('click', async () => {
    const input = document.getElementById('poster-post-url');
    const urlVal = input?.value?.trim() || '';

    // Empty input -> 1-tap Paste from clipboard
    if (!urlVal) {
      try {
        const clip = (await navigator.clipboard.readText()).trim();
        if (clip) {
          input.value = clip;
          updateStep3Button();
          if (isValidHttpUrl(clip)) {
            showToast('Link pasted! Tap again to claim.');
          } else {
            showToast('That does not look like a link — copy your post link first.', 'warn');
          }
          return;
        }
        showToast('Clipboard is empty — copy your post link first.', 'warn');
        input?.focus();
      } catch {
        input?.focus();
        showToast('Long-press the box above and tap Paste.', 'warn');
      }
      return;
    }

    if (!isValidHttpUrl(urlVal)) {
      shakeInput(input);
      showToast('Paste the full post link starting with https://', 'error');
      return;
    }

    if (state.flowDuplicateErr || findLocalDuplicateSubmission(urlVal)) {
      shakeInput(input);
      showToast('This link was already submitted.', 'error');
      return;
    }

    if (hasSavedUpi()) {
      await submitFlowPost();
    } else {
      setFlowStep(4, { animate: true });
    }
  });

  document.getElementById('btn-sheet-change-upi')?.addEventListener('click', () => {
    const nameEl = document.getElementById('sheet-upi-name');
    const upiEl = document.getElementById('sheet-upi-id');
    if (nameEl && state.profile?.full_name) nameEl.value = state.profile.full_name;
    if (upiEl && state.profile?.upi_id) upiEl.value = state.profile.upi_id;
    setFlowStep(4, { animate: true });
  });

  // Step 4: UPI chips & Claim
  document.getElementById('sheet-upi-chips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-sheet-handle]');
    if (!chip) return;
    const input = document.getElementById('sheet-upi-id');
    const base = input.value.trim().split('@')[0] || 'yourname';
    input.value = base + chip.dataset.sheetHandle;
    input.focus();
  });

  document.getElementById('btn-submit-post')?.addEventListener('click', async () => {
    const nameInput = document.getElementById('sheet-upi-name');
    const upiInput = document.getElementById('sheet-upi-id');
    const cleanName = nameInput.value.trim();
    const cleanUpi = upiInput.value.trim();

    if (cleanName.length < 2) {
      shakeInput(nameInput);
      showToast('Enter your name.', 'error');
      nameInput.focus();
      return;
    }
    if (!isValidUpiId(cleanUpi)) {
      shakeInput(upiInput);
      showToast('Enter a valid UPI ID (e.g. name@okicici).', 'error');
      upiInput.focus();
      return;
    }

    await submitFlowPost({ inlineName: cleanName, inlineUpi: cleanUpi });
  });

  // Step 5: Done -> Next job OR Wallet
  document.getElementById('btn-flow-done')?.addEventListener('click', () => {
    closeJobFlow({ advanceToNext: true });
  });
  document.getElementById('btn-flow-wallet')?.addEventListener('click', () => {
    closeJobFlow();
    state.walletTab = 'posts';
    switchNavTab('wallet');
  });

  // ---------------- Wallet & Refer Events ----------------

  document.querySelectorAll('[data-wallet-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.walletTab;
      if (state.walletTab === next) return;
      state.walletTab = next;
      renderNavAndScreens();
      animatePanelReveal(document.getElementById(`wallet-panel-${next}`));
    });
  });

  document.getElementById('poster-submissions-list')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-go-feed]')) {
      switchNavTab('feed');
      return;
    }
    const authBtn = e.target.closest('[data-open-auth]');
    if (authBtn) {
      openAuthSheet({ tab: authBtn.dataset.openAuth || 'login', note: 'Log in to load your posts and earnings.' });
    }
  });

  // Invite pill banner
  document.getElementById('invite-banner')?.addEventListener('click', async () => {
    const code = store.getPendingReferralCode();
    if (!store.isAuthenticated()) {
      openAuthSheet({
        tab: 'signup',
        note: 'Sign up free to unlock PostPay Premium.',
        onAuthed: async () => {
          await refreshData();
          if (hasSavedUpi() && !state.profile?.is_premium && code) {
            try {
              state.profile = await store.claimReferral(code);
              showToast('PostPay Premium unlocked!');
              await refreshData();
            } catch (err) {
              showToast(err.message, 'error');
            }
          } else if (!hasSavedUpi()) {
            switchNavTab('me');
            showToast('Save your UPI ID below to unlock Premium.');
          } else {
            showToast('PostPay Premium active!');
          }
        },
      });
      return;
    }
    if (!hasSavedUpi()) {
      switchNavTab('me');
      setTimeout(() => document.getElementById('upi-full-name')?.focus(), 140);
      return;
    }
    try {
      state.profile = await store.claimReferral(code);
      showToast('PostPay Premium unlocked!');
      await refreshData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-ref-set-upi')?.addEventListener('click', () => {
    if (!store.isAuthenticated()) {
      openAuthSheet({ tab: 'signup', note: 'Sign up & add your UPI ID to get your 0.5% invite link.' });
      return;
    }
    switchNavTab('me');
    setTimeout(() => document.getElementById('upi-full-name')?.focus(), 140);
  });

  document.getElementById('btn-copy-ref-link')?.addEventListener('click', () => {
    const code = state.profile?.referral_code;
    if (code) copyText(buildReferralShareUrl(code), 'Invite link copied');
  });

  document.getElementById('btn-copy-ref-code')?.addEventListener('click', () => {
    const code = state.profile?.referral_code;
    if (code) copyText(code, 'Invite code copied');
  });

  document.getElementById('btn-share-ref-link')?.addEventListener('click', async () => {
    const code = state.profile?.referral_code;
    if (!code) return;
    const url = buildReferralShareUrl(code);
    const text = 'Join PostPay with my invite link to unlock Premium free & get paid on UPI for posting:';
    if (navigator.share) {
      try {
        await navigator.share({ title: 'PostPay Invite', text, url });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    copyText(url, 'Invite link copied');
  });

  document.getElementById('claim-ref-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('claim-ref-input');
    const code = normalizeReferralCode(input.value);
    if (!code) {
      shakeInput(input);
      showToast('Enter an invite code (e.g. PP-XXXXXX).', 'error');
      return;
    }
    if (!store.isAuthenticated()) {
      store.setPendingReferralCode(code);
      state.pendingInviteInfo = await store.lookupReferralCode(code);
      renderInviteBanner();
      openAuthSheet({
        tab: 'signup',
        note: `Sign up to apply invite code ${code} and unlock Premium free.`,
        onAuthed: async () => {
          await refreshData();
          if (hasSavedUpi() && !state.profile?.is_premium) {
            try {
              state.profile = await store.claimReferral(code);
              input.value = '';
              showToast('PostPay Premium unlocked!');
              await refreshData();
            } catch (err) {
              showToast(err.message, 'error');
            }
          } else if (state.profile?.is_premium) {
            input.value = '';
            showToast('PostPay Premium unlocked!');
          } else {
            switchNavTab('me');
            showToast('Save your UPI ID to unlock PostPay Premium.');
          }
        },
      });
      return;
    }
    if (!hasSavedUpi()) {
      store.setPendingReferralCode(code);
      state.pendingInviteInfo = await store.lookupReferralCode(code);
      renderInviteBanner();
      switchNavTab('me');
      showToast('Save your UPI ID first to unlock Premium.');
      return;
    }
    const btn = document.getElementById('btn-claim-ref');
    btn.disabled = true;
    try {
      state.profile = await store.claimReferral(code);
      input.value = '';
      showToast('PostPay Premium unlocked!');
      await refreshData();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Login Gate Buttons
  document.getElementById('btn-wallet-gate-login')?.addEventListener('click', () => {
    openAuthSheet({
      tab: 'login',
      note: 'Log in or sign up to view your posts, UPI payouts, and referral earnings.',
    });
  });
  document.getElementById('btn-adv-gate-login')?.addEventListener('click', () => {
    openAuthSheet({
      tab: 'login',
      hideSignupUpi: true,
      note: 'Log in or sign up to create ads and manage payouts for your campaigns.',
    });
  });

  // ---------------- Profile / UPI / Auth Events ----------------

  document.getElementById('btn-me-auth')?.addEventListener('click', () => {
    openAuthSheet({ tab: 'signup', note: '' });
  });
  document.getElementById('btn-me-copy-ref')?.addEventListener('click', () => {
    if (state.profile?.referral_code) copyText(state.profile.referral_code, 'Invite code copied');
  });
  document.getElementById('btn-copy-support-email')?.addEventListener('click', () => {
    copyText('support@tunl.ac', 'Support email copied');
  });
  document.getElementById('btn-me-logout')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-me-logout');
    btn.disabled = true;
    try {
      await store.signOut();
      clearLocalUserInputs();
      state.profile = null;
      state.myCampaigns = [];
      state.mySubmissions = [];
      state.submissions = [];
      state.allReferralEarnings = [];
      state.advSubmissionsLoaded = false;
      state.editingCampaignId = null;
      state.referralSummary = { invited_count: 0, earned_amount: 0, paid_amount: 0, pending_amount: 0, earnings: [] };
      showToast('Logged out');
      await refreshData();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('upi-handle-chips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-handle]');
    if (!chip) return;
    const input = document.getElementById('upi-id');
    const base = input.value.trim().split('@')[0] || 'yourname';
    input.value = base + chip.dataset.handle;
    input.focus();
  });

  document.getElementById('upi-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fullName = form.full_name.value.trim();
    const upiId = form.upi_id.value.trim();
    const upiApp = form.upi_app.value;

    if (fullName.length < 2) {
      shakeInput(form.full_name);
      showToast('Enter your name.', 'error');
      return;
    }
    if (!isValidUpiId(upiId)) {
      shakeInput(form.upi_id);
      showToast('Enter a valid UPI ID (e.g. name@okicici).', 'error');
      return;
    }

    const doSaveUpi = async () => {
      const btn = document.getElementById('btn-save-upi');
      btn.disabled = true;
      try {
        const hadPremium = Boolean(state.profile?.is_premium);
        const saved = await store.savePosterProfile({
          full_name: fullName,
          upi_id: upiId,
          upi_app: upiApp,
          phone: '',
        });
        state.profile = saved;
        lastHydratedProfile = '';
        showToast(!hadPremium && saved.is_premium ? 'UPI saved & Premium unlocked!' : `UPI saved: ${saved.upi_id}`);
        await refreshData();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    if (!store.isAuthenticated()) {
      openAuthSheet({
        tab: 'signup',
        hideSignupUpi: true,
        note: 'Create a free account to save your UPI ID.',
        onAuthed: doSaveUpi,
      });
      return;
    }

    await doSaveUpi();
  });

  // Auth Sheet
  document.getElementById('btn-close-auth')?.addEventListener('click', () => closeAuthSheet());
  document.getElementById('auth-sheet')?.addEventListener('click', (e) => {
    if (e.target.id === 'auth-sheet') closeAuthSheet();
  });
  document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.authTab = btn.dataset.authTab;
      renderAuthUI();
      const target = document.getElementById(state.authTab === 'login' ? 'login-username' : 'signup-username');
      target?.focus();
    });
  });

  async function finishAuthSuccess(welcomeMsg) {
    const resume = state.pendingAfterAuth;
    closeAuthSheet({ clearPending: true });
    lastHydratedProfile = '';
    if (resume) {
      await resume();
    } else {
      showToast(welcomeMsg);
      await refreshData({ includeAllSubmissions: state.navTab === 'advertise' });
    }
  }

  document.getElementById('signup-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = document.getElementById('btn-signup-submit');
    btn.disabled = true;
    try {
      await store.signUp({
        username: form.username.value,
        password: form.password.value,
      });
      form.password.value = '';
      await finishAuthSuccess(`Welcome @${store.getUsername()}`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('login-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = document.getElementById('btn-login-submit');
    btn.disabled = true;
    try {
      await store.signIn({ username: form.username.value, password: form.password.value });
      form.password.value = '';
      await finishAuthSuccess(`Logged in as @${store.getUsername()}`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // ---------------- Advertiser Events ----------------

  document.querySelectorAll('[data-adv-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.advTab;
      if (state.advTab === next) return;
      state.advTab = next;
      renderNavAndScreens();
      animatePanelReveal(document.getElementById(`adv-panel-${next}`));
      if (state.advTab === 'payouts') refreshData({ includeAllSubmissions: true });
    });
  });

  const advNetList = document.getElementById('adv-network-list');
  advNetList?.addEventListener('change', (e) => {
    const toggle = e.target.closest('[data-adv-net]');
    if (!toggle) return;
    const id = toggle.dataset.advNet;
    if (toggle.checked) state.selectedAdvNetworks[id] = NETWORK_MAP[id].defaultRate;
    else delete state.selectedAdvNetworks[id];
    renderAdvertiserNetworkList();
    renderBudgetLine();
  });

  advNetList?.addEventListener('input', (e) => {
    const input = e.target.closest('[data-adv-rate]');
    if (!input) return;
    state.selectedAdvNetworks[input.dataset.advRate] = Number(input.value || 0);
    renderBudgetLine();
  });

  document.getElementById('btn-nets-popular')?.addEventListener('click', () => {
    state.selectedAdvNetworks = { instagram: 120, x: 65, youtube: 240, linkedin: 110 };
    renderAdvertiserNetworkList();
    renderBudgetLine();
  });
  document.getElementById('btn-nets-clear')?.addEventListener('click', () => {
    state.selectedAdvNetworks = {};
    renderAdvertiserNetworkList();
    renderBudgetLine();
  });

  document.getElementById('adv-budget')?.addEventListener('input', renderBudgetLine);
  document.querySelectorAll('[data-budget]').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.getElementById('adv-budget').value = chip.dataset.budget;
      renderBudgetLine();
    });
  });

  document.getElementById('btn-cancel-edit')?.addEventListener('click', () => {
    cancelEditingCampaign();
    state.advTab = 'campaigns';
    renderNavAndScreens();
  });

  document.getElementById('advertiser-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;

    const doSaveCampaign = async () => {
      const btn = document.getElementById('btn-create-campaign');
      btn.disabled = true;
      try {
        const payload = {
          advertiser_name: form.advertiser_name.value,
          title: form.title.value,
          target_url: form.target_url.value,
          brief: form.brief.value,
          generation_prompt: form.generation_prompt.value,
          networks: { ...state.selectedAdvNetworks },
          total_budget: Number(form.total_budget.value),
        };
        if (state.editingCampaignId) {
          const updated = await store.updateCampaign(state.editingCampaignId, payload);
          cancelEditingCampaign();
          state.advTab = 'campaigns';
          showToast(`Saved "${updated.title}"`);
        } else {
          const created = await store.createCampaign(payload);
          form.reset();
          document.getElementById('adv-budget').value = '5000';
          state.selectedAdvNetworks = { instagram: 120, x: 65, youtube: 240 };
          state.advTab = 'campaigns';
          showToast(`Published "${created.title}"`);
        }
        await refreshData();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    if (!store.isAuthenticated()) {
      openAuthSheet({
        tab: 'signup',
        hideSignupUpi: true,
        note: 'Sign up or log in to publish your ad.',
        onAuthed: doSaveCampaign,
      });
      return;
    }

    await doSaveCampaign();
  });

  document.getElementById('adv-sub-filters')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-status]');
    if (!chip) return;
    state.advSubFilter = chip.dataset.status;
    document.querySelectorAll('#adv-sub-filters .chip').forEach((c) => c.classList.toggle('active', c === chip));
    renderAdvertiserPayouts();
  });

  document.getElementById('adv-submissions-list')?.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      copyText(copyBtn.dataset.copy, 'UPI copied');
      return;
    }
    const openPay = e.target.closest('[data-open-pay]');
    if (openPay) {
      state.payingSubmissionId = openPay.dataset.openPay;
      renderAdvertiserPayouts();
      document.getElementById(`utr-${state.payingSubmissionId}`)?.focus();
      return;
    }
    if (e.target.closest('[data-cancel-pay]')) {
      state.payingSubmissionId = null;
      renderAdvertiserPayouts();
      return;
    }
    const confirmPay = e.target.closest('[data-confirm-pay]');
    if (confirmPay) {
      const id = confirmPay.dataset.confirmPay;
      const utr = document.getElementById(`utr-${id}`)?.value || '';
      try {
        await store.reviewSubmission(id, 'pay', utr);
        state.payingSubmissionId = null;
        showToast('Marked paid');
        await refreshData({ includeAllSubmissions: true });
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }
    const payRefBtn = e.target.closest('[data-pay-ref]');
    if (payRefBtn) {
      try {
        await store.payReferralEarning(payRefBtn.dataset.payRef);
        showToast('Referral 0.5% marked paid');
        await refreshData({ includeAllSubmissions: true });
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }
    const revBtn = e.target.closest('[data-review]');
    if (revBtn) {
      try {
        await store.reviewSubmission(revBtn.dataset.review, revBtn.dataset.action);
        showToast('Updated');
        await refreshData({ includeAllSubmissions: true });
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  document.getElementById('adv-campaigns-list')?.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      copyText(copyBtn.dataset.copy, 'Link copied');
      return;
    }
    const editBtn = e.target.closest('[data-edit-camp]');
    if (editBtn) {
      startEditingCampaign(editBtn.dataset.editCamp);
      return;
    }
    const toggleBtn = e.target.closest('[data-toggle-camp]');
    if (toggleBtn) {
      try {
        await store.updateCampaignStatus(toggleBtn.dataset.toggleCamp, toggleBtn.dataset.next);
        showToast(`Ad ${toggleBtn.dataset.next}`);
        await refreshData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });
}

// ---------------- Boot ----------------

async function boot() {
  try {
    const refParam = normalizeReferralCode(new URLSearchParams(location.search).get('ref') || '');
    if (refParam && refParam.length >= 4) {
      store.setPendingReferralCode(refParam);
    }
  } catch {}

  wireEvents();
  bindSheetDragToDismiss('auth-sheet', () => closeAuthSheet());
  bindSheetDragToDismiss('filter-sheet', () => {
    state.filterOpen = false;
    setOverlayOpen(document.getElementById('filter-sheet'), false);
  });
  document.addEventListener('touchstart', () => {}, { passive: true });
  window.addEventListener('resize', () => syncAllTabIndicators(false));
  if (document.fonts?.ready) {
    document.fonts.ready.then(() => syncAllTabIndicators(false));
  }

  store.onChange((reason) => {
    if (reason.startsWith('realtime:')) {
      refreshData();
    } else if (reason === 'auth') {
      lastHydratedProfile = '';
      renderAuthUI();
      if (!state.pendingAfterAuth) {
        refreshData({ includeAllSubmissions: state.navTab === 'advertise' });
      }
    }
  });

  await store.init();
  await refreshData();

  const pendingCode = store.getPendingReferralCode();
  if (pendingCode) {
    if (
      hasSavedUpi() &&
      !state.profile.referred_by_poster_key &&
      state.profile.referral_code !== pendingCode
    ) {
      try {
        state.profile = await store.claimReferral(pendingCode);
        showToast('PostPay Premium unlocked via invite!');
        await refreshData();
      } catch {
        state.pendingInviteInfo = await store.lookupReferralCode(pendingCode);
        renderInviteBanner();
      }
    } else if (!state.profile?.is_premium) {
      state.pendingInviteInfo = await store.lookupReferralCode(pendingCode);
      renderInviteBanner();
    }
  }
}

boot();
