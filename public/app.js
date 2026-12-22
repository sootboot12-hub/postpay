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

const state = {
  view: 'poster', // 'poster' | 'advertiser'
  posterTab: 'offers', // 'offers' | 'earnings' | 'refer'
  advTab: 'create', // 'create' | 'payouts' | 'campaigns'
  posterNetFilter: 'all',
  advSubFilter: 'all',
  editingUpi: false,
  sheetCampaignId: '',
  sheetNetworkId: '',
  sheetStep: 1,
  sheetDraftCopied: false,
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
  mySubmissions: [],
  submissions: [],
  allReferralEarnings: [],
  referralSummary: { invited_count: 0, earned_amount: 0, paid_amount: 0, pending_amount: 0, earnings: [] },
  pendingInviteInfo: null, // { referral_code, referrer_name }
  advSubmissionsLoaded: false,
  profile: null,
  dupCheckSeq: 0,
  authOpen: false,
  authTab: 'signup', // 'signup' | 'login'
  authContextNote: '',
  authHideSignupUpi: false,
  pendingAfterAuth: null,
};

// ---------------- Unused Draft Cache & Copy Tracking ----------------

const DRAFT_CACHE_KEY = 'postpay_ai_drafts_v1';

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
  } catch {
    // ignore storage quota errors
  }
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

function saveCachedDraft(camp, networkId, { post_text }) {
  if (!camp || !networkId) return;
  const cache = readDraftCache();
  cache[getDraftCacheKey(camp.id, networkId)] = {
    post_text,
    fp: getCampaignFingerprint(camp),
    used: false,
    ts: Date.now(),
  };
  writeDraftCache(cache);
}

function markCurrentDraftUsed(reason = 'copied') {
  const camp = state.campaigns.find((c) => c.id === state.sheetCampaignId);
  const netId = state.sheetNetworkId;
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

  const hint = document.getElementById('ai-used-hint');
  if (hint) hint.classList.remove('hidden');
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

function socialIconHtml(netId, extraClass = '') {
  const net = NETWORK_MAP[netId];
  if (!net || !net.svgPath) return '';
  const cls = extraClass ? `social-icon ${extraClass}` : 'social-icon';
  const styleAttr = extraClass.includes('hero-social-icon')
    ? ''
    : ` style="--net-color:${escapeHtml(net.color || 'currentColor')}"`;
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"${styleAttr}><path fill="currentColor" d="${net.svgPath}" /></svg>`;
}

function setDraftBoxLabel(networkId = '') {
  const el = document.getElementById('ai-box-label');
  if (!el) return;
  if (!networkId) {
    el.textContent = 'Ready post';
    return;
  }
  const net = NETWORK_MAP[networkId] || { name: networkId };
  el.innerHTML = `<span class="net-inline">${socialIconHtml(networkId)}<span>Ready ${escapeHtml(net.headlineName || net.name)} post</span></span>`;
}

const NETWORK_HOW_TO_COPY = {
  reddit: 'In Reddit, tap Share → Copy Link on your post, then paste it below.',
  instagram: 'In Instagram, tap Share (✈) → Copy Link on your post or reel, then paste it below.',
  x: 'On X, tap Share → Copy link under your post, then paste it below.',
  youtube: 'On YouTube, tap Share → Copy link on your Short or video, then paste it below.',
  linkedin: 'On LinkedIn, tap ⋯ → Copy link to post, then paste it below.',
  facebook: 'On Facebook, tap Share → Copy link on your post, then paste it below.',
  threads: 'On Threads, tap Share (✈) → Copy link on your post, then paste it below.',
  telegram: 'In Telegram, tap your message → Copy Link, then paste it below.',
};

function buildOpenSocialAppUrl(networkId, postText, targetUrl) {
  const text = String(postText || '').trim();
  const url = String(targetUrl || '').trim();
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
    case 'reddit':
      return 'https://www.reddit.com/submit';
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

// ---------------- Hero Social Rotator ----------------

function startHeroSocialRotator() {
  const pill = document.getElementById('hero-social-pill');
  const track = document.getElementById('hero-social-track');
  if (!pill || !track || SOCIAL_NETWORKS.length < 2) return;

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let index = 0;
  let paused = false;
  let animTimer = null;

  const buildItem = (net, classes) => {
    const item = document.createElement('span');
    item.className = classes;
    item.dataset.net = net.id;
    const label = net.headlineName || net.name;
    item.innerHTML = `${socialIconHtml(net.id, 'hero-social-icon')}<span class="hero-social-name">${escapeHtml(label)}</span>`;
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

  const advance = () => {
    if (paused || document.hidden || state.view !== 'poster') return;

    index = (index + 1) % SOCIAL_NETWORKS.length;
    const nextNet = SOCIAL_NETWORKS[index];

    const currentEl = track.querySelector('.hero-social-item.is-active') || track.firstElementChild;
    if (!currentEl) return;

    // Clean any leftover animating nodes if a prior tick was interrupted
    settle(currentEl);

    pill.style.setProperty('--net-color', nextNet.color || 'var(--ink)');
    pill.style.setProperty('--net-bg', nextNet.bg || 'var(--wash)');

    if (reducedMotion?.matches) {
      const nextEl = buildItem(nextNet, 'hero-social-item is-active');
      track.replaceChildren(nextEl);
      return;
    }

    const currWidth = Math.ceil(currentEl.getBoundingClientRect().width);
    const nextEl = buildItem(nextNet, 'hero-social-item is-animating is-entering');
    track.appendChild(nextEl);
    const nextWidth = Math.ceil(nextEl.getBoundingClientRect().width);

    track.style.width = `${currWidth}px`;
    currentEl.classList.add('is-animating');
    // Force layout flush so the browser registers start width and start transform
    void track.offsetWidth;

    track.style.width = `${nextWidth}px`;
    currentEl.classList.remove('is-active');
    currentEl.classList.add('is-leaving');
    nextEl.classList.remove('is-entering');
    nextEl.classList.add('is-active');

    animTimer = setTimeout(() => {
      settle(nextEl);
    }, 320);
  };

  pill.addEventListener('mouseenter', () => {
    paused = true;
  });
  pill.addEventListener('mouseleave', () => {
    paused = false;
  });

  setInterval(advance, 2400);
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

function getMotionMs(varName, fallback) {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(varName));
  return Number.isFinite(v) ? v : fallback;
}

function showToast(message, type = 'success') {
  const stack = document.getElementById('toast-stack');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);
  requestAnimationFrame(() => {
    void el.offsetHeight;
    el.classList.add('is-open');
  });
  const closeMs = getMotionMs('--toast-close', 250);
  setTimeout(() => {
    el.classList.remove('is-open');
    setTimeout(() => el.remove(), closeMs + 40);
  }, 3000);
}

function shakeInput(el) {
  if (!el) return;
  el.classList.add('is-error');
  el.classList.remove('is-shaking');
  void el.offsetWidth;
  el.classList.add('is-shaking');

  const shakeMs = getMotionMs('--shake-dur-a', 80) * 2 + getMotionMs('--shake-dur-b', 60) * 2;
  if (el._shakeTimer) clearTimeout(el._shakeTimer);
  el._shakeTimer = setTimeout(() => el.classList.remove('is-shaking'), shakeMs + 20);

  if (el._revertTimer) clearTimeout(el._revertTimer);
  const hold = getMotionMs('--revert-hold', 3000);
  el._revertTimer = setTimeout(() => {
    el._revertTimer = null;
    el.classList.remove('is-error');
  }, shakeMs + hold);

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
  const indicator = bar.querySelector('.line-tabs-indicator');
  const activeTab = bar.querySelector('.line-tab.active');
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
  document.querySelectorAll('.line-tabs[data-tab-bar]').forEach((bar) => syncTabIndicator(bar, animate));
}

function setSheetOpen(backdropEl, open) {
  if (!backdropEl) return;
  if (open) {
    backdropEl.inert = false;
    backdropEl.setAttribute('aria-hidden', 'false');
    void backdropEl.offsetHeight;
    backdropEl.dataset.state = 'open';
  } else {
    backdropEl.dataset.state = 'closed';
    backdropEl.setAttribute('aria-hidden', 'true');
    backdropEl.inert = true;
  }
}

function bindSheetDragToDismiss(backdropId, onClose) {
  const backdrop = document.getElementById(backdropId);
  const panel = backdrop?.querySelector('.sheet');
  if (!backdrop || !panel) return;

  let drag = null;
  const isMobileSheet = () => window.matchMedia('(max-width: 600px)').matches;
  const threshold = () =>
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sheet-threshold')) || 30;

  panel.addEventListener('pointerdown', (e) => {
    if (!isMobileSheet() || backdrop.dataset.state !== 'open') return;
    if (e.target.closest('button, a, input, textarea, select, label')) return;
    if (!e.target.closest('.sheet-handle, .sheet-header')) return;
    drag = {
      startY: e.clientY,
      t: performance.now(),
      d: 0,
      size: panel.offsetHeight || 400,
    };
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
    showToast(successMsg);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
    showToast(successMsg);
  }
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
    const needAllSubs = includeAllSubmissions || state.view === 'advertiser';
    const tasks = [
      store.listCampaigns(),
      store.listMySubmissions(),
      store.getPosterProfile(),
      store.getReferralSummary(),
    ];
    if (needAllSubs) {
      tasks.push(store.listSubmissions(200));
      tasks.push(store.listAllReferralEarnings(200));
    }

    const results = await Promise.all(tasks);
    state.campaigns = results[0];
    state.mySubmissions = results[1];
    state.profile = results[2];
    state.referralSummary = results[3] || { invited_count: 0, earned_amount: 0, paid_amount: 0, pending_amount: 0, earnings: [] };
    if (needAllSubs) {
      state.submissions = results[4];
      state.allReferralEarnings = results[5] || [];
      state.advSubmissionsLoaded = true;
    }
    renderAll();
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Could not load offers', 'error');
  } finally {
    refreshInFlight = false;
    if (refreshQueued) {
      const next = refreshQueued;
      refreshQueued = null;
      await refreshData(next);
    }
  }
}

// ---------------- Renderers ----------------

function renderAll() {
  renderViewSwitch();
  renderAuthUI();
  renderUpiSection();
  renderInviteBanner();
  renderPosterFilters();
  renderPosterOffers();
  renderPosterEarnings();
  renderPosterRefer();
  renderAdvertiserNetworkList();
  renderBudgetLine();
  renderAdvertiserPayouts();
  renderAdvertiserCampaigns();
  if (state.sheetCampaignId) renderSubmitSheet();
  requestAnimationFrame(() => syncAllTabIndicators(false));
}

function clearLocalUserInputs() {
  lastHydratedProfile = '';
  state.editingUpi = false;
  for (const id of [
    'upi-full-name',
    'upi-id',
    'sheet-upi-name',
    'sheet-upi-id',
    'signup-name',
    'signup-upi',
    'signup-password',
    'login-password',
    'claim-ref-input',
  ]) {
    const el = document.getElementById(id);
    if (el) el.value = '';
  }
}

function openAuthSheet({ tab = 'signup', note = '', hideSignupUpi = false, onAuthed = null } = {}) {
  state.authOpen = true;
  state.authTab = tab;
  state.authContextNote = note;
  state.authHideSignupUpi = hideSignupUpi;
  state.pendingAfterAuth = typeof onAuthed === 'function' ? onAuthed : null;

  if (!store.isAuthenticated() && !hideSignupUpi) {
    const nameEl = document.getElementById('signup-name');
    const upiEl = document.getElementById('signup-upi');
    const existingName = state.profile?.full_name || document.getElementById('upi-full-name')?.value?.trim() || '';
    const existingUpi = state.profile?.upi_id || document.getElementById('upi-id')?.value?.trim() || '';
    if (nameEl && !nameEl.value && existingName) nameEl.value = existingName;
    if (upiEl && !upiEl.value && existingUpi) upiEl.value = existingUpi;
  }

  renderAuthUI();
  setSheetOpen(document.getElementById('auth-sheet'), true);
  document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => syncTabIndicator(document.querySelector('[data-tab-bar="auth"]'), false));

  if (!store.isAuthenticated()) {
    setTimeout(() => {
      const target = document.getElementById(state.authTab === 'login' ? 'login-email' : 'signup-email');
      target?.focus();
    }, 60);
  }
}

function closeAuthSheet({ clearPending = true } = {}) {
  state.authOpen = false;
  if (clearPending) state.pendingAfterAuth = null;
  setSheetOpen(document.getElementById('auth-sheet'), false);
  document.body.style.overflow = state.sheetCampaignId ? 'hidden' : '';
}

function renderAuthUI() {
  const authed = store.isAuthenticated();
  const hasUpi = Boolean(state.profile && isValidUpiId(state.profile.upi_id));
  const isPremium = Boolean(state.profile?.is_premium);
  const email = store.getUserEmail();

  const navBtn = document.getElementById('btn-open-auth');
  const navDot = document.getElementById('top-auth-dot');
  const navLabel = document.getElementById('top-auth-label');
  if (navBtn && navDot && navLabel) {
    navBtn.classList.toggle('signed-in', authed);
    navDot.classList.toggle('hidden', !authed);
    navDot.classList.toggle('ready', authed);
    if (authed) {
      const shortName = (state.profile?.full_name || '').trim().split(/\s+/)[0] || email.split('@')[0] || 'Account';
      navLabel.textContent = shortName;
    } else {
      navLabel.textContent = 'Sign up';
    }
  }

  document.getElementById('auth-guest-view')?.classList.toggle('hidden', authed);
  document.getElementById('auth-account-view')?.classList.toggle('hidden', !authed);

  const eyebrow = document.getElementById('auth-sheet-eyebrow');
  const title = document.getElementById('auth-sheet-title');

  if (authed) {
    if (eyebrow) eyebrow.textContent = 'Signed in';
    if (title) title.textContent = state.profile?.full_name || 'Your account';
    const accEmail = document.getElementById('account-email');
    if (accEmail) accEmail.textContent = email || 'Signed in';
    document.getElementById('account-premium-pill')?.classList.toggle('hidden', !isPremium);
    const accUpi = document.getElementById('account-upi');
    if (accUpi) accUpi.textContent = hasUpi ? state.profile.upi_id : 'Not set yet';
    const editBtn = document.getElementById('btn-account-edit-upi');
    if (editBtn) editBtn.textContent = hasUpi ? 'Edit' : 'Set UPI';
    const refCode = state.profile?.referral_code || '';
    document.getElementById('account-ref-row')?.classList.toggle('hidden', !refCode);
    const refEl = document.getElementById('account-ref-code');
    if (refEl) refEl.textContent = refCode;
  } else {
    if (eyebrow) eyebrow.textContent = 'PostPay account';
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
    document.getElementById('signup-upi-fields')?.classList.toggle('hidden', state.authHideSignupUpi);
    requestAnimationFrame(() => syncTabIndicator(document.querySelector('[data-tab-bar="auth"]'), true));
  }
}

function renderViewSwitch() {
  const isPoster = state.view === 'poster';
  document.getElementById('view-poster').classList.toggle('hidden', !isPoster);
  document.getElementById('view-advertiser').classList.toggle('hidden', isPoster);

  document.getElementById('btn-toggle-role').textContent = isPoster ? 'Advertise' : 'Open ads';
  document.getElementById('btn-footer-adv').textContent = isPoster ? 'Advertise →' : '← Open ads';

  const ptabOffers = document.getElementById('ptab-offers');
  const ptabEarnings = document.getElementById('ptab-earnings');
  const ptabRefer = document.getElementById('ptab-refer');
  ptabOffers.classList.toggle('active', state.posterTab === 'offers');
  ptabOffers.setAttribute('aria-selected', String(state.posterTab === 'offers'));
  ptabEarnings.classList.toggle('active', state.posterTab === 'earnings');
  ptabEarnings.setAttribute('aria-selected', String(state.posterTab === 'earnings'));
  ptabRefer.classList.toggle('active', state.posterTab === 'refer');
  ptabRefer.setAttribute('aria-selected', String(state.posterTab === 'refer'));
  document.getElementById('poster-panel-offers').classList.toggle('hidden', state.posterTab !== 'offers');
  document.getElementById('poster-panel-earnings').classList.toggle('hidden', state.posterTab !== 'earnings');
  document.getElementById('poster-panel-refer').classList.toggle('hidden', state.posterTab !== 'refer');

  const atabCreate = document.getElementById('atab-create');
  const atabPayouts = document.getElementById('atab-payouts');
  const atabCampaigns = document.getElementById('atab-campaigns');
  atabCreate.classList.toggle('active', state.advTab === 'create');
  atabCreate.setAttribute('aria-selected', String(state.advTab === 'create'));
  atabCreate.textContent = state.editingCampaignId ? 'Edit ad' : 'New ad';
  atabPayouts.classList.toggle('active', state.advTab === 'payouts');
  atabPayouts.setAttribute('aria-selected', String(state.advTab === 'payouts'));
  atabCampaigns.classList.toggle('active', state.advTab === 'campaigns');
  atabCampaigns.setAttribute('aria-selected', String(state.advTab === 'campaigns'));
  document.getElementById('adv-panel-create').classList.toggle('hidden', state.advTab !== 'create');
  document.getElementById('adv-panel-payouts').classList.toggle('hidden', state.advTab !== 'payouts');
  document.getElementById('adv-panel-campaigns').classList.toggle('hidden', state.advTab !== 'campaigns');

  renderEditModeBanner();
  requestAnimationFrame(() => {
    syncTabIndicator(document.querySelector('[data-tab-bar="poster"]'), true);
    syncTabIndicator(document.querySelector('[data-tab-bar="advertiser"]'), true);
  });
}

let lastHydratedProfile = '';
function renderUpiSection() {
  const authed = store.isAuthenticated();
  const hasUpi = Boolean(state.profile && isValidUpiId(state.profile.upi_id));
  const isPremium = Boolean(state.profile?.is_premium);
  document.getElementById('brand-premium-pill')?.classList.toggle('hidden', !isPremium);
  document.getElementById('top-upi-dot').classList.toggle('ready', hasUpi);
  document.getElementById('top-upi-label').textContent = hasUpi ? state.profile.upi_id : 'Add UPI';

  document.getElementById('upi-strip-dot').classList.toggle('ready', hasUpi);
  document.getElementById('upi-strip-label').textContent = hasUpi
    ? !authed
      ? `Guest (${state.profile.full_name}) · Sign up to save`
      : isPremium
        ? `PostPay Premium · ${state.profile.full_name}`
        : `Money goes to (${state.profile.full_name})`
    : authed
      ? `Signed in · ${store.getUserEmail()}`
      : 'Your UPI ID (where we send ₹)';
  document.getElementById('upi-bar-text').textContent = hasUpi ? state.profile.upi_id : 'Not set yet (can add in step 3)';
  document.getElementById('btn-edit-upi').textContent = state.editingUpi
    ? 'Close'
    : hasUpi
      ? 'Change'
      : 'Add UPI';

  if (hasUpi) {
    const key = `${state.profile.upi_id}|${state.profile.full_name}|${state.profile.upi_app}`;
    if (lastHydratedProfile !== key) {
      document.getElementById('upi-full-name').value = state.profile.full_name || '';
      document.getElementById('upi-id').value = state.profile.upi_id || '';
      document.getElementById('upi-app').value = state.profile.upi_app || 'Google Pay';
      lastHydratedProfile = key;
    }
  }

  const upiCard = document.getElementById('upi-card');
  const upiWrap = document.getElementById('upi-form-wrap');
  const upiBtn = document.getElementById('btn-edit-upi');
  if (upiCard) upiCard.dataset.open = String(Boolean(state.editingUpi));
  if (upiBtn) upiBtn.setAttribute('aria-expanded', String(Boolean(state.editingUpi)));
  if (upiWrap) {
    upiWrap.setAttribute('aria-hidden', String(!state.editingUpi));
    upiWrap.inert = !state.editingUpi;
  }
}

function buildReferralShareUrl(code) {
  const base = `${location.origin}${location.pathname}`;
  return `${base}?ref=${encodeURIComponent(code)}`;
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
    ? `${inviterName} invited you — PostPay Premium unlocked free`
    : `Invite code ${pendingCode} applied — unlock PostPay Premium`;
  const authed = store.isAuthenticated();
  const hasUpi = Boolean(state.profile && isValidUpiId(state.profile.upi_id));
  document.getElementById('invite-banner-sub').textContent = !authed
    ? 'Sign up free to save your account and unlock priority payouts & instant post redrafts.'
    : hasUpi
      ? 'Tap Unlock to activate your free PostPay Premium perks now.'
      : 'Save your UPI ID below to activate priority payouts & instant fresh post redrafts.';
  document.getElementById('btn-invite-claim').textContent = !authed
    ? 'Sign up'
    : hasUpi
      ? 'Unlock now'
      : 'Set UPI';
}

function renderPosterRefer() {
  const sum = state.referralSummary || { invited_count: 0, earned_amount: 0, paid_amount: 0, pending_amount: 0, earnings: [] };
  const hasUpi = Boolean(state.profile && isValidUpiId(state.profile.upi_id) && state.profile.referral_code);
  const isPremium = Boolean(state.profile?.is_premium);

  document.getElementById('pill-ref-earned').textContent =
    sum.earned_amount > 0 ? formatINR(sum.earned_amount) : '0.5%';
  document.getElementById('ref-stat-earned').textContent = formatINR(sum.earned_amount);
  document.getElementById('ref-stat-pending').textContent = formatINR(sum.pending_amount);
  document.getElementById('ref-stat-invited').textContent = String(sum.invited_count);

  document.getElementById('ref-link-ready').classList.toggle('hidden', !hasUpi);
  document.getElementById('ref-link-needs-upi').classList.toggle('hidden', hasUpi);
  const authed = store.isAuthenticated();
  const setupText = document.getElementById('ref-setup-text');
  const setupBtn = document.getElementById('btn-ref-set-upi');
  if (setupText && setupBtn) {
    setupText.textContent = authed
      ? 'Save your UPI ID to generate your invite link and receive 0.5% payouts.'
      : 'Sign up & save your UPI ID to generate your invite link and receive 0.5% payouts.';
    setupBtn.textContent = authed ? 'Set UPI' : 'Sign up';
  }

  if (hasUpi) {
    const shareUrl = buildReferralShareUrl(state.profile.referral_code);
    document.getElementById('ref-invite-url').textContent = shareUrl;
    document.getElementById('ref-code-val').textContent = state.profile.referral_code;
  }

  document.getElementById('ref-premium-active').classList.toggle('hidden', !isPremium);
  document.getElementById('ref-claim-wrap').classList.toggle('hidden', isPremium);
  if (isPremium && state.profile?.referred_by_code) {
    document.getElementById('ref-premium-perks').textContent =
      `Unlocked via invite code ${state.profile.referred_by_code} — your posts carry a priority Premium badge and you can generate fresh post angles anytime.`;
  } else {
    const pendingCode = store.getPendingReferralCode();
    const claimInput = document.getElementById('claim-ref-input');
    if (pendingCode && claimInput && !claimInput.value) {
      claimInput.value = pendingCode;
    }
  }

  const list = document.getElementById('ref-earnings-list');
  const items = sum.earnings || [];
  if (items.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <strong>No referral earnings yet</strong>
        Share your invite link above. When invited posters get paid for posts, your 0.5% bonus shows up here automatically.
      </div>
    `;
    return;
  }

  list.innerHTML = items
    .map((e) => {
      const net = NETWORK_MAP[e.network] || { name: e.network || 'Post' };
      const brand = e.advertiser_name ? `${e.advertiser_name} · ${e.campaign_title || ''}` : 'Campaign post';
      return `
        <article class="offer-card">
          <div class="offer-head">
            <div>
              <div class="offer-brand">${escapeHtml(brand)}</div>
              <div style="display:flex;align-items:center;gap:8px;margin-top:3px;flex-wrap:wrap">
                <strong>${escapeHtml(e.poster_name || 'Invited poster')}</strong>
                <span class="muted net-inline">${socialIconHtml(e.network)}<span>${escapeHtml(net.name)} · Post ${formatINR(e.post_payout_amount)}</span></span>
                <strong class="mono text-money">+${formatINR(e.commission_amount)}</strong>
              </div>
            </div>
            <span class="status-tag tag-${escapeHtml(e.status)}">${escapeHtml(e.status)}</span>
          </div>
          <div class="muted">
            0.5% referral bonus · ${relativeTime(e.created_at)}
            ${e.payout_ref ? ` · UTR <span class="mono text-money">${escapeHtml(e.payout_ref)}</span>` : ''}
          </div>
        </article>
      `;
    })
    .join('');
}

function renderPosterFilters() {
  const wrap = document.getElementById('poster-network-filters');
  const active = state.campaigns.filter((c) => c.status === 'active' && c.remaining_budget > 0);
  const usedNetIds = new Set();
  for (const c of active) {
    for (const id of Object.keys(c.networks || {})) usedNetIds.add(id);
  }
  const activeNets = SOCIAL_NETWORKS.filter((n) => usedNetIds.has(n.id));

  // Don't clutter with filter pills if only 0 or 1 network exists across active ads
  if (activeNets.length <= 1) {
    state.posterNetFilter = 'all';
    wrap.classList.add('hidden');
    return;
  }

  if (state.posterNetFilter !== 'all' && !usedNetIds.has(state.posterNetFilter)) {
    state.posterNetFilter = 'all';
  }

  wrap.classList.remove('hidden');
  wrap.innerHTML = [
    `<button type="button" class="chip ${state.posterNetFilter === 'all' ? 'active' : ''}" data-pnet="all">All</button>`,
    ...activeNets.map(
      (n) =>
        `<button type="button" class="chip chip-net ${state.posterNetFilter === n.id ? 'active' : ''}" data-pnet="${n.id}">${socialIconHtml(n.id)}<span>${escapeHtml(n.name)}</span></button>`
    ),
  ].join('');
}

function renderPosterOffers() {
  const list = document.getElementById('poster-campaigns-list');
  const activeAll = state.campaigns.filter((c) => c.status === 'active' && c.remaining_budget > 0);
  document.getElementById('count-offers').textContent = String(activeAll.length);

  const filtered =
    state.posterNetFilter === 'all'
      ? activeAll
      : activeAll.filter((c) => Object.prototype.hasOwnProperty.call(c.networks || {}, state.posterNetFilter));

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <strong>No open ads right now</strong>
        Check back shortly or switch filters above.
      </div>
    `;
    return;
  }

  list.innerHTML = filtered
    .map((c) => {
      const entries = Object.entries(c.networks || {});
      const rates = entries.map(([, r]) => Number(r));
      const minPay = rates.length ? Math.min(...rates) : 0;
      const maxPay = rates.length ? Math.max(...rates) : 0;
      const payLabel = minPay === maxPay ? formatINR(maxPay) : `${formatINR(minPay)}–${formatINR(maxPay)}`;

      const netButtons = entries
        .map(([netId, rate]) => {
          const net = NETWORK_MAP[netId] || { name: netId };
          return `
            <button
              type="button"
              class="net-btn"
              data-open-sheet="${escapeHtml(c.id)}"
              data-net="${escapeHtml(netId)}"
            >
              <span class="net-label">${socialIconHtml(netId)}<span>${escapeHtml(net.headlineName || net.name)}</span></span>
              <span class="mono">${formatINR(rate)} →</span>
            </button>
          `;
        })
        .join('');

      const singleNetId = entries.length === 1 ? entries[0][0] : '';
      const singleNetName = singleNetId ? (NETWORK_MAP[singleNetId]?.headlineName || NETWORK_MAP[singleNetId]?.name || singleNetId) : '';
      const ctaLabel = singleNetId
        ? `Post on ${singleNetName} · Earn ${payLabel} →`
        : `Start & earn ${payLabel} →`;

      return `
        <article class="offer-card">
          <div class="offer-head">
            <div>
              <div class="offer-brand">${escapeHtml(c.advertiser_name)} · <span class="mono">${escapeHtml(displayUrl(c.target_url))}</span></div>
              <h3 class="offer-title">${escapeHtml(c.title)}</h3>
            </div>
            <div class="offer-pay mono">Earn ${payLabel}</div>
          </div>

          ${c.brief ? `<p class="offer-brief">${escapeHtml(c.brief)}</p>` : ''}

          <span class="card-tap-hint">Tap an app to start:</span>
          <div class="net-row">${netButtons}</div>

          <div class="offer-foot">
            <span class="pool-left">Budget left: <span class="mono">${formatINR(c.remaining_budget)}</span></span>
            <button type="button" class="btn btn-sm btn-primary" data-open-sheet="${escapeHtml(c.id)}"${singleNetId ? ` data-net="${escapeHtml(singleNetId)}"` : ''}>
              ${escapeHtml(ctaLabel)}
            </button>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderPosterEarnings() {
  const mine = state.mySubmissions;
  const paid = mine.filter((s) => s.status === 'paid').reduce((sum, s) => sum + Number(s.payout_amount || 0), 0);
  const pending = mine
    .filter((s) => s.status === 'pending' || s.status === 'approved')
    .reduce((sum, s) => sum + Number(s.payout_amount || 0), 0);

  document.getElementById('pill-my-earned').textContent = formatINR(paid);
  document.getElementById('stat-paid').textContent = formatINR(paid);
  document.getElementById('stat-pending').textContent = formatINR(pending);
  document.getElementById('stat-count').textContent = String(mine.length);

  const list = document.getElementById('poster-submissions-list');
  if (mine.length === 0) {
    const authed = store.isAuthenticated();
    list.innerHTML = authed
      ? `
        <div class="empty-state">
          <strong>No posts submitted yet</strong>
          Pick an open ad, publish your link, and submit it here to track payouts.
        </div>
      `
      : `
        <div class="empty-state">
          <strong>No posts on this device yet</strong>
          Sign up or log in to save your posts, UPI settings, and earnings across devices.
          <div style="margin-top:12px">
            <button type="button" class="btn btn-sm btn-dark" data-open-auth="login">Log in / Sign up</button>
          </div>
        </div>
      `;
    return;
  }

  list.innerHTML = mine
    .map((s) => {
      const net = NETWORK_MAP[s.network] || { name: s.network };
      const brand = s.campaign ? `${s.campaign.advertiser_name} · ${s.campaign.title}` : 'Ad';
      return `
        <article class="offer-card">
          <div class="offer-head">
            <div>
              <div class="offer-brand">${escapeHtml(brand)}</div>
              <div style="display:flex;align-items:center;gap:8px;margin-top:3px;flex-wrap:wrap">
                <strong class="net-inline">${socialIconHtml(s.network)}<span>${escapeHtml(net.name)}</span></strong>
                <strong class="mono text-money">${formatINR(s.payout_amount)}</strong>
                <span class="muted">· ${relativeTime(s.created_at)}</span>
              </div>
            </div>
            <span class="status-tag tag-${escapeHtml(s.status)}">${escapeHtml(s.status)}</span>
          </div>

          <div class="url-line">
            <a href="${safeHref(s.post_url)}" target="_blank" rel="noopener noreferrer" class="mono">
              ${escapeHtml(displayUrl(s.post_url))}
            </a>
          </div>

          <div class="muted">
            UPI: <span class="mono">${escapeHtml(s.poster_upi_id)}</span>
            ${s.payout_ref ? ` · UTR <span class="mono text-money">${escapeHtml(s.payout_ref)}</span>` : ''}
          </div>
        </article>
      `;
    })
    .join('');
}

// ---------------- Bottom Sheet: Guided 3-Step Wizard ----------------

function setSheetStep(nextStep, { animate = true } = {}) {
  const prevStep = state.sheetStep || 1;
  state.sheetStep = nextStep;

  const panes = [1, 2, 3].map((n) => document.getElementById(`sheet-step-${n}`));
  panes.forEach((pane, idx) => {
    if (!pane) return;
    const isTarget = idx + 1 === nextStep;
    pane.classList.toggle('hidden', !isTarget);
    pane.classList.remove('slide-fwd', 'slide-back');
    if (isTarget && animate && prevStep !== nextStep) {
      void pane.offsetWidth;
      pane.classList.add(nextStep > prevStep ? 'slide-fwd' : 'slide-back');
    }
  });

  [1, 2, 3].forEach((n) => {
    const btn = document.getElementById(`wstep-${n}`);
    if (!btn) return;
    const dot = btn.querySelector('.wizard-dot');
    const isDone = n < nextStep;
    const isCurrent = n === nextStep;
    btn.classList.toggle('is-done', isDone);
    btn.classList.toggle('is-current', isCurrent);
    if (dot) dot.textContent = isDone ? '✓' : String(n);
    btn.disabled = n > 1 && !state.sheetNetworkId;
  });

  const fill = document.getElementById('wizard-bar-fill');
  if (fill) {
    fill.style.width = nextStep === 1 ? '33.33%' : nextStep === 2 ? '66.66%' : '100%';
  }

  const sheetScroll = document.querySelector('#submit-sheet .sheet');
  if (sheetScroll) sheetScroll.scrollTop = 0;

  if (nextStep === 3) {
    setTimeout(() => document.getElementById('poster-post-url')?.focus(), 140);
  }
}

function syncOpenSocialAppButton() {
  const openBtn = document.getElementById('btn-open-social-app');
  if (!openBtn) return;
  const camp = state.campaigns.find((c) => c.id === state.sheetCampaignId);
  const net = NETWORK_MAP[state.sheetNetworkId];
  const draftText = document.getElementById('ai-draft-text')?.value?.trim() || '';
  const netLabel = net ? (net.headlineName || net.name) : 'app';
  openBtn.href = buildOpenSocialAppUrl(state.sheetNetworkId, draftText, camp?.target_url || '');
  openBtn.innerHTML = `${socialIconHtml(state.sheetNetworkId)}<span>2. Open ${escapeHtml(netLabel)} ↗</span>`;
}

function updateCopyPostButtonUI(copied) {
  const btn = document.getElementById('btn-copy-ai-post');
  if (!btn) return;
  state.sheetDraftCopied = Boolean(copied);
  btn.classList.toggle('btn-copied', state.sheetDraftCopied);
  btn.textContent = state.sheetDraftCopied ? '✓ Post copied!' : '1. Copy this post';
}

function openSubmitSheet(campaignId, preferredNetworkId = '') {
  const camp = state.campaigns.find((c) => c.id === campaignId);
  if (!camp) return;
  state.sheetCampaignId = camp.id;
  state.sheetDraftCopied = false;
  const availableNets = Object.keys(camp.networks || {});

  if (preferredNetworkId && camp.networks?.[preferredNetworkId]) {
    state.sheetNetworkId = preferredNetworkId;
  } else if (availableNets.length === 1) {
    state.sheetNetworkId = availableNets[0];
  } else {
    state.sheetNetworkId = '';
  }

  renderSubmitSheet();
  setSheetStep(state.sheetNetworkId ? 2 : 1, { animate: false });
  document.getElementById('btn-submit-post').disabled = false;
  const hint = document.getElementById('poster-url-hint');
  if (!document.getElementById('poster-post-url').value.trim()) {
    hint.textContent = 'Make sure the post is public so we can verify & pay you.';
    hint.className = 'field-hint';
  }
  setSheetOpen(document.getElementById('submit-sheet'), true);
  document.body.style.overflow = 'hidden';

  if (state.sheetNetworkId) {
    loadOrGeneratePostForCurrentNetwork();
  } else {
    showPickNetworkPlaceholder();
  }
}

function closeSubmitSheet() {
  state.sheetCampaignId = '';
  state.sheetNetworkId = '';
  state.sheetStep = 1;
  state.sheetDraftCopied = false;
  state.aiRequestSeq += 1;
  setSheetOpen(document.getElementById('submit-sheet'), false);
  document.body.style.overflow = state.authOpen ? 'hidden' : '';
}

function showPickNetworkPlaceholder() {
  setDraftBoxLabel('');
  document.getElementById('ai-loading').classList.add('hidden');
  document.getElementById('ai-draft-wrap').classList.add('hidden');
  document.getElementById('ai-used-hint').classList.add('hidden');
  document.getElementById('ai-placeholder').classList.remove('hidden');
}

function renderDraftIntoBox(entry, networkId) {
  setDraftBoxLabel(networkId);
  document.getElementById('ai-draft-text').value = entry.post_text;
  document.getElementById('ai-placeholder').classList.add('hidden');
  document.getElementById('ai-loading').classList.add('hidden');
  document.getElementById('ai-draft-wrap').classList.remove('hidden');
  document.getElementById('ai-used-hint').classList.toggle('hidden', !entry.used);
  const copyBtn = document.getElementById('btn-copy-ai-post');
  if (copyBtn) copyBtn.disabled = false;
  updateCopyPostButtonUI(Boolean(entry.used));
  syncOpenSocialAppButton();
}

async function loadOrGeneratePostForCurrentNetwork() {
  const campaignId = state.sheetCampaignId;
  const networkId = state.sheetNetworkId;
  const camp = state.campaigns.find((c) => c.id === campaignId);
  if (!camp || !networkId) {
    showPickNetworkPlaceholder();
    return;
  }

  const netName = NETWORK_MAP[networkId]?.headlineName || NETWORK_MAP[networkId]?.name || networkId;
  const cached = getCachedDraft(camp, networkId);
  if (cached && !cached.used && cached.post_text) {
    state.aiRequestSeq += 1;
    renderDraftIntoBox(cached, networkId);
    return;
  }

  const seq = ++state.aiRequestSeq;
  state.aiVariation += 1;

  setDraftBoxLabel(networkId);
  updateCopyPostButtonUI(false);
  const copyBtn = document.getElementById('btn-copy-ai-post');
  if (copyBtn) copyBtn.disabled = true;
  document.getElementById('ai-placeholder').classList.add('hidden');
  document.getElementById('ai-used-hint').classList.add('hidden');
  const loadText = `Writing your ${netName} post...`;
  const loadEl = document.getElementById('ai-loading-text');
  loadEl.textContent = loadText;
  loadEl.dataset.text = loadText;
  document.getElementById('ai-loading').classList.remove('hidden');
  document.getElementById('ai-draft-wrap').classList.add('hidden');

  try {
    const res = await store.generatePost({
      campaign_id: campaignId,
      network: networkId,
      style: 'random',
      variation: state.aiVariation,
    });
    if (seq !== state.aiRequestSeq) return;
    saveCachedDraft(camp, networkId, res);
    renderDraftIntoBox({ post_text: res.post_text, used: false }, networkId);
  } catch (err) {
    if (seq !== state.aiRequestSeq) return;
    document.getElementById('ai-loading').classList.add('hidden');
    showToast(err.message || 'Could not draft post — copy the link above instead.', 'warn');
  }
}

function renderSubmitSheet() {
  const camp = state.campaigns.find((c) => c.id === state.sheetCampaignId);
  if (!camp) return;

  const netEntries = Object.entries(camp.networks || {});
  document.getElementById('sheet-brand').textContent = camp.advertiser_name;
  document.getElementById('sheet-title').textContent = camp.title;

  const targetEl = document.getElementById('sheet-target-url');
  targetEl.href = safeHref(camp.target_url);
  targetEl.textContent = camp.target_url;

  const briefEl = document.getElementById('sheet-brief');
  if (camp.brief) {
    briefEl.textContent = camp.brief;
    briefEl.classList.remove('hidden');
  } else {
    briefEl.classList.add('hidden');
  }

  const netWrap = document.getElementById('sheet-networks');
  netWrap.innerHTML = netEntries
    .map(([netId, rate]) => {
      const net = NETWORK_MAP[netId] || { name: netId };
      const canAfford = Number(camp.remaining_budget) >= Number(rate);
      const sel = state.sheetNetworkId === netId;
      return `
        <button
          type="button"
          class="sheet-net-btn ${sel ? 'selected' : ''}"
          data-sheet-net="${escapeHtml(netId)}"
          ${canAfford ? '' : 'disabled'}
        >
          <span class="net-label">${socialIconHtml(netId)}<span>${escapeHtml(net.name)}</span></span>
          <span class="mono">${formatINR(rate)}</span>
        </button>
      `;
    })
    .join('');

  const activeNet = NETWORK_MAP[state.sheetNetworkId];
  const activeNetShort = activeNet ? (activeNet.headlineName || activeNet.name) : '';
  const rate = Number(camp.networks?.[state.sheetNetworkId] || 0);
  const rateText = rate ? formatINR(rate) : '';

  const postInput = document.getElementById('poster-post-url');
  if (activeNet) {
    postInput.placeholder = activeNet.placeholder;
    setDraftBoxLabel(state.sheetNetworkId);
  } else {
    postInput.placeholder = 'https://...';
    setDraftBoxLabel('');
  }

  document.getElementById('btn-step2-change-app')?.classList.toggle('hidden', netEntries.length <= 1);
  const s2Head = document.getElementById('step2-heading');
  if (s2Head) {
    s2Head.textContent = activeNetShort
      ? `Step 2: Post on ${activeNetShort}${rateText ? ` (${rateText})` : ''}`
      : 'Step 2: Copy & post';
  }
  const s2Sub = document.getElementById('step2-sub');
  if (s2Sub) {
    s2Sub.textContent = activeNetShort
      ? `Copy the ready post below and share it on ${activeNetShort}.`
      : 'Copy the post below, then share it on your account.';
  }

  const s3Head = document.getElementById('step3-heading');
  if (s3Head) {
    s3Head.textContent = rateText ? `Step 3: Paste link to get ${rateText}` : 'Step 3: Paste your post link';
  }
  const s3How = document.getElementById('step3-how-to-copy');
  if (s3How) {
    s3How.textContent =
      NETWORK_HOW_TO_COPY[state.sheetNetworkId] || 'Copy the link to your live post and paste it below.';
  }
  const upiHeading = document.getElementById('sheet-upi-heading');
  if (upiHeading) {
    upiHeading.textContent = rateText
      ? `Where should we send your ${rateText}?`
      : 'Where should we send your ₹?';
  }

  document.getElementById('btn-submit-post').textContent = rateText
    ? `Claim ${rateText} on UPI ✓`
    : 'Claim ₹ on UPI ✓';

  syncOpenSocialAppButton();

  const isPremium = Boolean(state.profile?.is_premium);
  document.getElementById('sheet-premium-pill')?.classList.toggle('hidden', !isPremium);
  document.getElementById('btn-premium-redraft')?.classList.toggle('hidden', !isPremium || !state.sheetNetworkId);

  const hasUpi = Boolean(state.profile && isValidUpiId(state.profile.upi_id));
  document.getElementById('sheet-inline-upi').classList.toggle('hidden', hasUpi);
  document.getElementById('sheet-upi-ready').classList.toggle('hidden', !hasUpi);
  if (hasUpi) {
    document.getElementById('sheet-upi-value').textContent = state.profile.upi_id;
  }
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

  const camp = state.campaigns.find((c) => c.id === state.editingCampaignId);
  banner.classList.remove('hidden');
  if (camp) {
    const spent = Math.max(0, Math.round((camp.total_budget - camp.remaining_budget) * 100) / 100);
    label.textContent =
      spent > 0
        ? `${camp.title} (${formatINR(spent)} spent)`
        : `${camp.advertiser_name} · ${camp.title}`;
  }
  submitBtn.textContent = 'Save changes';
}

function startEditingCampaign(campaignId) {
  const camp = state.campaigns.find((c) => c.id === campaignId);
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

  renderViewSwitch();
  renderAdvertiserNetworkList();
  renderBudgetLine();
  document.getElementById('adv-panel-create').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function cancelEditingCampaign() {
  state.editingCampaignId = null;
  const form = document.getElementById('advertiser-form');
  form.reset();
  document.getElementById('adv-budget').value = '5000';
  state.selectedAdvNetworks = { instagram: 120, x: 65, youtube: 240 };
  renderViewSwitch();
  renderAdvertiserNetworkList();
  renderBudgetLine();
}

function renderAdvertiserNetworkList() {
  const wrap = document.getElementById('adv-network-list');
  wrap.innerHTML = SOCIAL_NETWORKS.map((net) => {
    const selected = Object.prototype.hasOwnProperty.call(state.selectedAdvNetworks, net.id);
    const rate = selected ? state.selectedAdvNetworks[net.id] : net.defaultRate;
    return `
      <div class="adv-net-row ${selected ? 'selected' : ''}">
        <label class="adv-net-toggle">
          <span class="net-label">${socialIconHtml(net.id)}<span>${escapeHtml(net.name)}</span></span>
          <input type="checkbox" data-adv-net="${net.id}" ${selected ? 'checked' : ''} />
        </label>
        <div class="adv-rate-box">
          <span class="muted mono">₹</span>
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
          <span class="muted">/post</span>
        </div>
      </div>
    `;
  }).join('');
}

function renderBudgetLine() {
  const budget = Number(document.getElementById('adv-budget').value || 0);
  const rates = Object.values(state.selectedAdvNetworks)
    .map(Number)
    .filter((r) => Number.isFinite(r) && r > 0);
  const line = document.getElementById('adv-budget-line');
  const err = document.getElementById('adv-budget-err');

  if (rates.length === 0) {
    line.textContent = 'Select at least one network above.';
    err.classList.add('hidden');
    return;
  }

  const minR = Math.min(...rates);
  const maxR = Math.max(...rates);
  if (budget <= 0) {
    line.textContent = `${rates.length} networks selected (${formatINR(minR)}–${formatINR(maxR)}/post)`;
    err.classList.add('hidden');
    return;
  }

  if (maxR > budget) {
    line.textContent = `${rates.length} networks selected`;
    err.textContent = `Total budget (${formatINR(budget)}) must be at least ${formatINR(maxR)}.`;
    err.classList.remove('hidden');
  } else {
    const minPosts = Math.floor(budget / maxR);
    const maxPosts = Math.floor(budget / minR);
    line.textContent =
      minPosts === maxPosts
        ? `Covers ~${minPosts} posts (0.5% referral bonus also comes from budget).`
        : `Covers ~${minPosts}–${maxPosts} posts across ${rates.length} networks (0.5% referral bonus included in budget).`;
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
  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <strong>No ${state.advSubFilter === 'all' ? '' : state.advSubFilter + ' '}submissions</strong>
        Submitted post links will show up here for review and UPI payout.
      </div>
    `;
    return;
  }

  const refBySubId = Object.fromEntries(
    (state.allReferralEarnings || []).map((e) => [e.submission_id, e])
  );

  list.innerHTML = filtered
    .map((s) => {
      const net = NETWORK_MAP[s.network] || { name: s.network };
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
        <article class="offer-card">
          <div class="offer-head">
            <div>
              <div class="offer-brand">${escapeHtml(title)}</div>
              <div style="display:flex;align-items:center;gap:8px;margin-top:3px;flex-wrap:wrap">
                <strong>${escapeHtml(s.poster_name)}</strong>
                ${s.is_premium_poster ? `<span class="premium-pill">Premium</span>` : ''}
                <span class="muted net-inline">${socialIconHtml(s.network)}<span>${escapeHtml(net.name)}</span></span>
                <strong class="mono text-money">${formatINR(s.payout_amount)}</strong>
              </div>
            </div>
            <span class="status-tag tag-${escapeHtml(s.status)}">${escapeHtml(s.status)}</span>
          </div>

          <div class="url-line">
            <a href="${safeHref(s.post_url)}" target="_blank" rel="noopener noreferrer" class="mono">
              ${escapeHtml(displayUrl(s.post_url))}
            </a>
            <a href="${safeHref(s.post_url)}" target="_blank" rel="noopener noreferrer" class="inline-link">Open ↗</a>
          </div>

          <div class="url-line">
            <span class="mono" style="color:var(--ink);font-weight:500">${escapeHtml(s.poster_upi_id)}</span>
            <button type="button" class="inline-link" data-copy="${escapeHtml(s.poster_upi_id)}">Copy UPI</button>
          </div>

          ${
            s.payout_ref
              ? `<div class="muted">Paid UTR: <span class="mono text-money">${escapeHtml(s.payout_ref)}</span></div>`
              : ''
          }

          ${
            refEarn && refEarn.status !== 'cancelled'
              ? `
                <div class="ref-adv-line">
                  <span>
                    Ref 0.5% (from budget): <strong class="mono text-money">${formatINR(refEarn.commission_amount)}</strong>
                    → <span class="mono">${escapeHtml(refEarn.referrer_upi_id)}</span>
                    <span class="status-tag tag-${escapeHtml(refEarn.status)}" style="margin-left:4px">${escapeHtml(refEarn.status)}</span>
                  </span>
                  ${
                    refEarn.status === 'earned'
                      ? `
                        <span class="btn-pair">
                          ${refUpiHref ? `<a href="${escapeHtml(refUpiHref)}" class="inline-link">Pay UPI</a>` : ''}
                          <button type="button" class="inline-link" data-pay-ref="${escapeHtml(refEarn.id)}">Mark ref paid</button>
                        </span>
                      `
                      : ''
                  }
                </div>
              `
              : ''
          }

          ${
            s.status === 'pending' || s.status === 'approved'
              ? `
                <div class="action-row">
                  <a href="${escapeHtml(upiHref)}" class="btn btn-sm btn-ghost">Pay ${formatINR(s.payout_amount)} via UPI</a>
                  <button type="button" class="btn btn-sm btn-primary" data-open-pay="${escapeHtml(s.id)}">Mark paid</button>
                  <button type="button" class="btn btn-sm btn-danger" data-review="${escapeHtml(s.id)}" data-action="reject">Reject</button>
                </div>
              `
              : ''
          }

          ${
            showUtr
              ? `
                <div class="utr-row">
                  <input type="text" class="mono" id="utr-${escapeHtml(s.id)}" placeholder="Optional UTR / Ref #" />
                  <button type="button" class="btn btn-sm btn-primary" data-confirm-pay="${escapeHtml(s.id)}">Confirm paid</button>
                  <button type="button" class="btn btn-sm btn-ghost" data-cancel-pay="1">Cancel</button>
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
  document.getElementById('count-adv-campaigns').textContent = String(state.campaigns.length);
  const list = document.getElementById('adv-campaigns-list');

  if (state.campaigns.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <strong>No ads yet</strong>
        Create your first ad in the New ad tab.
      </div>
    `;
    return;
  }

  list.innerHTML = state.campaigns
    .map((c) => {
      const chips = Object.entries(c.networks || {})
        .map(([netId, rate]) => {
          const net = NETWORK_MAP[netId] || { name: netId };
          return `<span class="net-btn" style="cursor:default"><span class="net-label">${socialIconHtml(netId)}<span>${escapeHtml(net.name)}</span></span><span class="mono">${formatINR(rate)}</span></span>`;
        })
        .join('');
      const nextStatus = c.status === 'active' ? 'paused' : 'active';
      const isMine = Boolean(store.isAuthenticated() && c.advertiser_id && c.advertiser_id === store.user.id);

      return `
        <article class="offer-card">
          <div class="offer-head">
            <div>
              <div class="offer-brand">${escapeHtml(c.advertiser_name)} · ${relativeTime(c.created_at)}${isMine ? '<span class="owner-pill">Yours</span>' : ''}</div>
              <h3 class="offer-title">${escapeHtml(c.title)}</h3>
            </div>
            <span class="status-tag tag-${escapeHtml(c.status)}">${escapeHtml(c.status)}</span>
          </div>

          <div class="url-line">
            <a href="${safeHref(c.target_url)}" target="_blank" rel="noopener noreferrer" class="mono">${escapeHtml(displayUrl(c.target_url))}</a>
            <button type="button" class="inline-link" data-copy="${escapeHtml(c.target_url)}">Copy</button>
          </div>

          ${
            c.generation_prompt
              ? `<div class="prompt-note">Details: ${escapeHtml(c.generation_prompt)}</div>`
              : ''
          }

          <div class="net-row">${chips}</div>

          <div class="offer-foot">
            <span class="pool-left">Left: <span class="mono">${formatINR(c.remaining_budget)}</span> / <span class="mono">${formatINR(c.total_budget)}</span></span>
            <div class="action-row">
              <button type="button" class="btn btn-sm btn-ghost" data-edit-camp="${escapeHtml(c.id)}">Edit</button>
              ${
                c.status !== 'completed'
                  ? `<button type="button" class="btn btn-sm btn-ghost" data-toggle-camp="${escapeHtml(c.id)}" data-next="${nextStatus}">${c.status === 'active' ? 'Pause' : 'Resume'}</button>`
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

function switchToView(viewName) {
  state.view = viewName;
  renderViewSwitch();
  const activeView = document.getElementById(viewName === 'poster' ? 'view-poster' : 'view-advertiser');
  animatePanelReveal(activeView);
  requestAnimationFrame(() => syncAllTabIndicators(false));
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (viewName === 'advertiser' && !state.advSubmissionsLoaded) {
    refreshData({ includeAllSubmissions: true });
  }
}

function wireEvents() {
  document.getElementById('btn-go-home').addEventListener('click', () => switchToView('poster'));
  document.getElementById('btn-toggle-role').addEventListener('click', () =>
    switchToView(state.view === 'poster' ? 'advertiser' : 'poster')
  );
  document.getElementById('btn-hero-advertiser').addEventListener('click', () => switchToView('advertiser'));
  document.getElementById('btn-back-to-poster').addEventListener('click', () => switchToView('poster'));
  document.getElementById('btn-footer-adv').addEventListener('click', () =>
    switchToView(state.view === 'poster' ? 'advertiser' : 'poster')
  );

  // Auth Sheet & Account Events
  document.getElementById('btn-open-auth').addEventListener('click', () => {
    openAuthSheet({ tab: 'signup', note: '' });
  });

  document.getElementById('btn-close-auth').addEventListener('click', () => closeAuthSheet());
  document.getElementById('auth-sheet').addEventListener('click', (e) => {
    if (e.target.id === 'auth-sheet') closeAuthSheet();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (state.authOpen) closeAuthSheet();
    else if (state.sheetCampaignId) closeSubmitSheet();
  });

  document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.authTab = btn.dataset.authTab;
      renderAuthUI();
      const target = document.getElementById(state.authTab === 'login' ? 'login-email' : 'signup-email');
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
      await refreshData({ includeAllSubmissions: state.view === 'advertiser' });
    }
  }

  document.getElementById('signup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = document.getElementById('btn-signup-submit');
    btn.disabled = true;
    try {
      const res = await store.signUp({
        email: form.email.value,
        password: form.password.value,
        full_name: state.authHideSignupUpi ? '' : form.full_name.value,
        upi_id: state.authHideSignupUpi ? '' : form.upi_id.value,
        upi_app: 'Google Pay',
      });
      form.password.value = '';
      if (res.needsConfirmation) {
        closeAuthSheet({ clearPending: true });
        showToast('Check your email to confirm your account, then log in.', 'warn');
        return;
      }
      await finishAuthSuccess('Account created · data synced');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = document.getElementById('btn-login-submit');
    btn.disabled = true;
    try {
      await store.signIn({
        email: form.email.value,
        password: form.password.value,
      });
      form.password.value = '';
      await finishAuthSuccess('Logged in · data loaded');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('btn-logout').addEventListener('click', async () => {
    const btn = document.getElementById('btn-logout');
    btn.disabled = true;
    try {
      await store.signOut();
      closeAuthSheet({ clearPending: true });
      clearLocalUserInputs();
      state.profile = null;
      state.mySubmissions = [];
      state.referralSummary = { invited_count: 0, earned_amount: 0, paid_amount: 0, pending_amount: 0, earnings: [] };
      showToast('Logged out');
      await refreshData({ includeAllSubmissions: state.view === 'advertiser' });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('btn-account-edit-upi').addEventListener('click', () => {
    closeAuthSheet();
    state.view = 'poster';
    state.editingUpi = true;
    renderViewSwitch();
    renderUpiSection();
    document.getElementById('upi-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => document.getElementById('upi-id')?.focus(), 180);
  });

  document.getElementById('btn-account-copy-ref').addEventListener('click', () => {
    const code = state.profile?.referral_code;
    if (code) copyText(code, 'Invite code copied');
  });

  document.getElementById('poster-submissions-list').addEventListener('click', (e) => {
    const authBtn = e.target.closest('[data-open-auth]');
    if (authBtn) {
      openAuthSheet({ tab: authBtn.dataset.openAuth || 'login', note: 'Log in or sign up to access your saved posts and earnings.' });
    }
  });

  document.getElementById('btn-top-upi').addEventListener('click', () => {
    state.view = 'poster';
    state.editingUpi = true;
    renderViewSwitch();
    renderUpiSection();
    document.getElementById('upi-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => document.getElementById('upi-id').focus(), 180);
  });

  document.getElementById('btn-edit-upi').addEventListener('click', () => {
    state.editingUpi = !state.editingUpi;
    renderUpiSection();
    if (state.editingUpi) document.getElementById('upi-id').focus();
  });

  document.getElementById('btn-cancel-upi').addEventListener('click', () => {
    state.editingUpi = false;
    renderUpiSection();
  });

  document.getElementById('upi-handle-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-handle]');
    if (!chip) return;
    const input = document.getElementById('upi-id');
    const base = input.value.trim().split('@')[0] || 'yourname';
    input.value = base + chip.dataset.handle;
    input.focus();
  });

  document.getElementById('upi-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fullName = form.full_name.value.trim();
    const upiId = form.upi_id.value.trim();
    const upiApp = form.upi_app.value;

    if (fullName.length < 2) {
      shakeInput(form.full_name);
      showToast('Enter the account holder full name.', 'error');
      return;
    }
    if (!isValidUpiId(upiId)) {
      shakeInput(form.upi_id);
      showToast('Enter a valid UPI ID (e.g. yourname@okicici, yourname@ybl, yourname@paytm).', 'error');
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
        state.editingUpi = false;
        lastHydratedProfile = '';
        showToast(
          !hadPremium && saved.is_premium
            ? 'UPI saved & PostPay Premium unlocked!'
            : `UPI saved: ${saved.upi_id}`
        );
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
        note: 'Create a free account to save your UPI ID and keep your earnings synced.',
        onAuthed: doSaveUpi,
      });
      return;
    }

    await doSaveUpi();
  });

  document.querySelectorAll('[data-poster-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.dataset.posterTab;
      if (state.posterTab === nextTab) return;
      state.posterTab = nextTab;
      renderViewSwitch();
      animatePanelReveal(document.getElementById(`poster-panel-${nextTab}`));
    });
  });

  document.getElementById('poster-network-filters').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-pnet]');
    if (!chip) return;
    state.posterNetFilter = chip.dataset.pnet;
    renderPosterFilters();
    renderPosterOffers();
  });

  document.getElementById('poster-campaigns-list').addEventListener('click', (e) => {
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      copyText(copyBtn.dataset.copy, 'Link copied');
      return;
    }
    const openBtn = e.target.closest('[data-open-sheet]');
    if (openBtn) {
      openSubmitSheet(openBtn.dataset.openSheet, openBtn.dataset.net || '');
    }
  });

  // Bottom Sheet
  document.getElementById('btn-close-sheet').addEventListener('click', closeSubmitSheet);
  document.getElementById('submit-sheet').addEventListener('click', (e) => {
    if (e.target.id === 'submit-sheet') closeSubmitSheet();
  });

  document.getElementById('btn-sheet-copy').addEventListener('click', () => {
    const url = document.getElementById('sheet-target-url').textContent;
    if (url) copyText(url, 'Link copied');
  });

  // PostPay Premium perk: instant fresh angle redraft anytime
  document.getElementById('btn-premium-redraft')?.addEventListener('click', () => {
    if (!state.profile?.is_premium || !state.sheetNetworkId) return;
    markCurrentDraftUsed('premium-redraft');
    loadOrGeneratePostForCurrentNetwork();
  });

  // Referral & Invite Banner Events
  document.getElementById('btn-invite-claim')?.addEventListener('click', async () => {
    const code = store.getPendingReferralCode();
    if (!store.isAuthenticated()) {
      openAuthSheet({
        tab: 'signup',
        note: 'Sign up free to save your account & unlock PostPay Premium.',
        onAuthed: async () => {
          await refreshData();
          if (state.profile && isValidUpiId(state.profile.upi_id) && !state.profile.is_premium && code) {
            try {
              state.profile = await store.claimReferral(code);
              showToast('PostPay Premium unlocked!');
              await refreshData();
            } catch (err) {
              showToast(err.message, 'error');
            }
          } else if (!state.profile || !isValidUpiId(state.profile.upi_id)) {
            state.editingUpi = true;
            renderUpiSection();
            showToast('Account created — save your UPI ID to unlock Premium.');
            document.getElementById('upi-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
          } else {
            showToast('Account ready & PostPay Premium active!');
          }
        },
      });
      return;
    }
    const hasUpi = Boolean(state.profile && isValidUpiId(state.profile.upi_id));
    if (!hasUpi) {
      state.editingUpi = true;
      renderUpiSection();
      document.getElementById('upi-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => document.getElementById('upi-full-name')?.focus(), 180);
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
      openAuthSheet({
        tab: 'signup',
        note: 'Sign up & add your UPI ID to generate your personal 0.5% invite link.',
      });
      return;
    }
    state.editingUpi = true;
    renderUpiSection();
    document.getElementById('upi-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => document.getElementById('upi-full-name')?.focus(), 180);
  });

  document.getElementById('btn-copy-ref-link')?.addEventListener('click', () => {
    const code = state.profile?.referral_code;
    if (!code) return;
    copyText(buildReferralShareUrl(code), 'Invite link copied');
  });

  document.getElementById('btn-copy-ref-code')?.addEventListener('click', () => {
    const code = state.profile?.referral_code;
    if (!code) return;
    copyText(code, 'Invite code copied');
  });

  document.getElementById('btn-share-ref-link')?.addEventListener('click', async () => {
    const code = state.profile?.referral_code;
    if (!code) return;
    const url = buildReferralShareUrl(code);
    const text = 'Join PostPay with my invite link to unlock PostPay Premium free & get paid via UPI to post links:';
    if (navigator.share) {
      try {
        await navigator.share({ title: 'PostPay Premium Invite', text, url });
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
        note: `Sign up to apply invite code ${code} and unlock PostPay Premium free.`,
        onAuthed: async () => {
          await refreshData();
          if (state.profile && isValidUpiId(state.profile.upi_id) && !state.profile.is_premium) {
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
            state.editingUpi = true;
            renderUpiSection();
            showToast('Account created — save your UPI ID to unlock PostPay Premium.');
          }
        },
      });
      return;
    }
    const hasUpi = Boolean(state.profile && isValidUpiId(state.profile.upi_id));
    if (!hasUpi) {
      store.setPendingReferralCode(code);
      state.pendingInviteInfo = await store.lookupReferralCode(code);
      state.editingUpi = true;
      renderInviteBanner();
      renderUpiSection();
      showToast('Save your UPI ID to unlock PostPay Premium.');
      document.getElementById('upi-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => document.getElementById('upi-full-name')?.focus(), 180);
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

  document.getElementById('btn-copy-ai-post').addEventListener('click', () => {
    const text = document.getElementById('ai-draft-text').value.trim();
    if (!text) return;
    markCurrentDraftUsed('button');
    updateCopyPostButtonUI(true);
    copyText(text, 'Post copied! Now tap Open app');
  });

  document.getElementById('ai-draft-text').addEventListener('input', syncOpenSocialAppButton);

  document.getElementById('btn-open-social-app')?.addEventListener('click', () => {
    const text = document.getElementById('ai-draft-text')?.value?.trim() || '';
    syncOpenSocialAppButton();
    if (text && !state.sheetDraftCopied) {
      markCurrentDraftUsed('open-app');
      updateCopyPostButtonUI(true);
      navigator.clipboard?.writeText(text).catch(() => {});
    }
  });

  document.getElementById('btn-step2-change-app')?.addEventListener('click', () => {
    setSheetStep(1, { animate: true });
  });

  document.getElementById('btn-step2-next')?.addEventListener('click', () => {
    if (!state.sheetNetworkId) {
      setSheetStep(1, { animate: true });
      return;
    }
    setSheetStep(3, { animate: true });
  });

  document.getElementById('btn-step3-back')?.addEventListener('click', () => {
    setSheetStep(2, { animate: true });
  });

  document.querySelectorAll('[data-goto-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = Number(btn.dataset.gotoStep);
      if (!target || btn.disabled) return;
      if (target > 1 && !state.sheetNetworkId) return;
      setSheetStep(target, { animate: true });
    });
  });

  document.getElementById('btn-paste-post-url')?.addEventListener('click', async () => {
    const input = document.getElementById('poster-post-url');
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) {
        showToast('Clipboard is empty — copy your post link first.', 'warn');
        input?.focus();
        return;
      }
      input.value = clip;
      updateUrlHint();
      showToast('Link pasted!');
    } catch {
      input?.focus();
      showToast('Long-press the box and tap Paste.', 'warn');
    }
  });

  document.getElementById('sheet-upi-chips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-sheet-handle]');
    if (!chip) return;
    const input = document.getElementById('sheet-upi-id');
    const base = input.value.trim().split('@')[0] || 'yourname';
    input.value = base + chip.dataset.sheetHandle;
    input.focus();
  });

  const handleManualCopy = () => {
    const newlyMarked = markCurrentDraftUsed('selection');
    updateCopyPostButtonUI(true);
    if (newlyMarked) showToast('Post copied');
  };
  document.getElementById('ai-draft-text').addEventListener('copy', handleManualCopy);
  document.getElementById('ai-draft-text').addEventListener('cut', handleManualCopy);

  document.getElementById('sheet-networks').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sheet-net]');
    if (!btn || btn.disabled) return;
    state.sheetNetworkId = btn.dataset.sheetNet;
    state.sheetDraftCopied = false;
    renderSubmitSheet();
    updateUrlHint();
    setSheetStep(2, { animate: true });
    loadOrGeneratePostForCurrentNetwork();
  });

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
  function updateUrlHint() {
    const urlVal = document.getElementById('poster-post-url').value.trim();
    const hint = document.getElementById('poster-url-hint');
    const submitBtn = document.getElementById('btn-submit-post');
    const net = NETWORK_MAP[state.sheetNetworkId];

    clearTimeout(dupDebounceTimer);
    const localDup = urlVal && isValidHttpUrl(urlVal) ? findLocalDuplicateSubmission(urlVal) : null;
    if (localDup) {
      hint.textContent = `Already submitted (${localDup.status}) — same link cannot be paid twice.`;
      hint.className = 'field-hint text-danger';
      submitBtn.disabled = true;
      return;
    }

    submitBtn.disabled = false;
    if (urlVal && isValidHttpUrl(urlVal) && net && !matchesNetworkHost(net.id, urlVal)) {
      hint.textContent = `Does not look like a ${net.name} link (${net.hosts.join(', ')}).`;
      hint.className = 'field-hint text-amber';
    } else {
      hint.textContent = 'Post must be public so the advertiser can verify it.';
      hint.className = 'field-hint';
    }

    if (urlVal && isValidHttpUrl(urlVal)) {
      const seq = ++state.dupCheckSeq;
      dupDebounceTimer = setTimeout(async () => {
        const remoteDup = await store.checkDuplicatePostUrl(urlVal);
        if (seq !== state.dupCheckSeq) return;
        if (remoteDup) {
          hint.textContent = `Already submitted (${remoteDup.status}) — same link cannot be paid twice.`;
          hint.className = 'field-hint text-danger';
          submitBtn.disabled = true;
        }
      }, 260);
    }
  }
  document.getElementById('poster-post-url').addEventListener('input', updateUrlHint);

  document.getElementById('btn-sheet-change-upi').addEventListener('click', () => {
    closeSubmitSheet();
    state.editingUpi = true;
    renderUpiSection();
    document.getElementById('upi-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => document.getElementById('upi-id').focus(), 180);
  });

  document.getElementById('poster-submit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const postUrl = document.getElementById('poster-post-url').value.trim();

    if (!state.sheetNetworkId) {
      setSheetStep(1, { animate: true });
      showToast('Step 1: Pick an app first.', 'error');
      return;
    }
    if (!isValidHttpUrl(postUrl)) {
      setSheetStep(3, { animate: false });
      shakeInput(document.getElementById('poster-post-url'));
      showToast('Paste the full link to your post (starts with https://)', 'error');
      return;
    }
    const dup = findLocalDuplicateSubmission(postUrl);
    if (dup) {
      setSheetStep(3, { animate: false });
      shakeInput(document.getElementById('poster-post-url'));
      showToast(`Already submitted (${dup.status}) — same link cannot be paid twice.`, 'error');
      return;
    }

    const doSubmitPost = async () => {
      const btn = document.getElementById('btn-submit-post');
      btn.disabled = true;
      try {
        let profile = await store.getPosterProfile();
        if (!profile || !isValidUpiId(profile.upi_id)) {
          const nameInput = document.getElementById('sheet-upi-name');
          const upiInput = document.getElementById('sheet-upi-id');
          const inlineName = nameInput.value.trim();
          const inlineUpi = upiInput.value.trim();
          if (inlineName.length < 2 || !isValidUpiId(inlineUpi)) {
            await refreshData();
            renderSubmitSheet();
            setSheetStep(3, { animate: false });
            if (inlineName.length < 2) shakeInput(nameInput);
            if (!isValidUpiId(inlineUpi)) shakeInput(upiInput);
            showToast('Enter your name and UPI ID below (e.g. name@okicici) so we can pay you.', 'warn');
            (inlineName.length < 2 ? nameInput : upiInput)?.focus();
            return;
          }
          profile = await store.savePosterProfile({
            full_name: inlineName,
            upi_id: inlineUpi,
            upi_app: 'Google Pay',
            phone: '',
          });
          state.profile = profile;
          lastHydratedProfile = '';
        } else {
          state.profile = profile;
        }

        const created = await store.submitPost({
          campaign_id: state.sheetCampaignId,
          network: state.sheetNetworkId,
          post_url: postUrl,
          poster_name: profile.full_name,
          poster_upi_id: profile.upi_id,
        });

        markCurrentDraftUsed('submitted');
        document.getElementById('poster-post-url').value = '';
        updateUrlHint();
        closeSubmitSheet();
        state.posterTab = 'earnings';
        showToast(`Done! ${formatINR(created.payout_amount)} pending to ${created.poster_upi_id}`);
        await refreshData();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    if (!store.isAuthenticated()) {
      const rate = Number(state.campaigns.find((c) => c.id === state.sheetCampaignId)?.networks?.[state.sheetNetworkId] || 0);
      openAuthSheet({
        tab: 'signup',
        hideSignupUpi: true,
        note: rate
          ? `Create a quick free account so we can send your ${formatINR(rate)} to UPI and track your posts.`
          : 'Create a quick free account so we can save your UPI and track your payout.',
        onAuthed: doSubmitPost,
      });
      return;
    }

    await doSubmitPost();
  });

  // Advertiser Events
  document.querySelectorAll('[data-adv-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.dataset.advTab;
      if (state.advTab === nextTab) return;
      state.advTab = nextTab;
      renderViewSwitch();
      animatePanelReveal(document.getElementById(`adv-panel-${nextTab}`));
      if (state.advTab === 'payouts') {
        refreshData({ includeAllSubmissions: true });
      }
    });
  });

  const advNetList = document.getElementById('adv-network-list');
  advNetList.addEventListener('change', (e) => {
    const toggle = e.target.closest('[data-adv-net]');
    if (!toggle) return;
    const id = toggle.dataset.advNet;
    if (toggle.checked) {
      state.selectedAdvNetworks[id] = NETWORK_MAP[id].defaultRate;
    } else {
      delete state.selectedAdvNetworks[id];
    }
    renderAdvertiserNetworkList();
    renderBudgetLine();
  });

  advNetList.addEventListener('input', (e) => {
    const input = e.target.closest('[data-adv-rate]');
    if (!input) return;
    state.selectedAdvNetworks[input.dataset.advRate] = Number(input.value || 0);
    renderBudgetLine();
  });

  document.getElementById('btn-nets-popular').addEventListener('click', () => {
    state.selectedAdvNetworks = { instagram: 120, x: 65, youtube: 240, linkedin: 110 };
    renderAdvertiserNetworkList();
    renderBudgetLine();
  });

  document.getElementById('btn-nets-clear').addEventListener('click', () => {
    state.selectedAdvNetworks = {};
    renderAdvertiserNetworkList();
    renderBudgetLine();
  });

  document.getElementById('adv-budget').addEventListener('input', renderBudgetLine);
  document.querySelectorAll('[data-budget]').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.getElementById('adv-budget').value = chip.dataset.budget;
      renderBudgetLine();
    });
  });

  document.getElementById('btn-cancel-edit').addEventListener('click', () => {
    cancelEditingCampaign();
    state.advTab = 'campaigns';
    renderViewSwitch();
  });

  document.getElementById('advertiser-form').addEventListener('submit', async (e) => {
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
        note: 'Sign up or log in to publish and manage your ads.',
        onAuthed: doSaveCampaign,
      });
      return;
    }

    await doSaveCampaign();
  });

  document.getElementById('adv-sub-filters').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-status]');
    if (!chip) return;
    state.advSubFilter = chip.dataset.status;
    document.querySelectorAll('#adv-sub-filters .chip').forEach((c) => c.classList.toggle('active', c === chip));
    renderAdvertiserPayouts();
  });

  document.getElementById('adv-submissions-list').addEventListener('click', async (e) => {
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

  document.getElementById('adv-campaigns-list').addEventListener('click', async (e) => {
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
  // Capture ?ref=PP-XXXXXX invite code from URL immediately
  try {
    const refParam = normalizeReferralCode(new URLSearchParams(location.search).get('ref') || '');
    if (refParam && refParam.length >= 4) {
      store.setPendingReferralCode(refParam);
    }
  } catch {}

  wireEvents();
  startHeroSocialRotator();
  bindSheetDragToDismiss('submit-sheet', closeSubmitSheet);
  bindSheetDragToDismiss('auth-sheet', () => closeAuthSheet());
  // Enable :active press feedback on iOS Safari
  document.addEventListener('touchstart', () => {}, { passive: true });
  requestAnimationFrame(() => syncAllTabIndicators(false));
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
        refreshData({ includeAllSubmissions: state.view === 'advertiser' });
      }
    }
  });
  await store.init();
  await refreshData();

  const pendingCode = store.getPendingReferralCode();
  if (pendingCode) {
    if (
      state.profile &&
      isValidUpiId(state.profile.upi_id) &&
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
