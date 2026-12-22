import {
  PostPayStore,
  SOCIAL_NETWORKS,
  NETWORK_MAP,
  isValidHttpUrl,
  isValidUpiId,
  matchesNetworkHost,
  normalizePostUrl,
} from './supabase-store.js';

const store = new PostPayStore();

const state = {
  view: 'poster', // 'poster' | 'advertiser'
  posterTab: 'offers', // 'offers' | 'earnings'
  advTab: 'create', // 'create' | 'payouts' | 'campaigns'
  posterNetFilter: 'all',
  advSubFilter: 'all',
  editingUpi: false,
  sheetCampaignId: '',
  sheetNetworkId: '',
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
  advSubmissionsLoaded: false,
  profile: null,
  dupCheckSeq: 0,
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
  return (
    '₹' +
    num.toLocaleString('en-IN', {
      minimumFractionDigits: num % 1 === 0 ? 0 : 2,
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

function showToast(message, type = 'success') {
  const stack = document.getElementById('toast-stack');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 200);
  }, 3000);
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
async function refreshData({ includeAllSubmissions = false } = {}) {
  if (refreshInFlight) return;
  refreshInFlight = true;
  try {
    const needAllSubs = includeAllSubmissions || state.view === 'advertiser';
    const tasks = [
      store.listCampaigns(),
      store.listMySubmissions(),
      store.getPosterProfile(),
    ];
    if (needAllSubs) tasks.push(store.listSubmissions(200));

    const results = await Promise.all(tasks);
    state.campaigns = results[0];
    state.mySubmissions = results[1];
    state.profile = results[2];
    if (needAllSubs) {
      state.submissions = results[3];
      state.advSubmissionsLoaded = true;
    }
    renderAll();
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Could not load offers', 'error');
  } finally {
    refreshInFlight = false;
  }
}

// ---------------- Renderers ----------------

function renderAll() {
  renderViewSwitch();
  renderUpiSection();
  renderPosterFilters();
  renderPosterOffers();
  renderPosterEarnings();
  renderAdvertiserNetworkList();
  renderBudgetLine();
  renderAdvertiserPayouts();
  renderAdvertiserCampaigns();
  if (state.sheetCampaignId) renderSubmitSheet();
}

function renderViewSwitch() {
  const isPoster = state.view === 'poster';
  document.getElementById('view-poster').classList.toggle('hidden', !isPoster);
  document.getElementById('view-advertiser').classList.toggle('hidden', isPoster);

  document.getElementById('btn-toggle-role').textContent = isPoster ? 'Advertise' : 'Open ads';
  document.getElementById('btn-footer-adv').textContent = isPoster ? 'Advertise →' : '← Open ads';

  document.getElementById('ptab-offers').classList.toggle('active', state.posterTab === 'offers');
  document.getElementById('ptab-earnings').classList.toggle('active', state.posterTab === 'earnings');
  document.getElementById('poster-panel-offers').classList.toggle('hidden', state.posterTab !== 'offers');
  document.getElementById('poster-panel-earnings').classList.toggle('hidden', state.posterTab !== 'earnings');

  const atabCreate = document.getElementById('atab-create');
  atabCreate.classList.toggle('active', state.advTab === 'create');
  atabCreate.textContent = state.editingCampaignId ? 'Edit ad' : 'New ad';
  document.getElementById('atab-payouts').classList.toggle('active', state.advTab === 'payouts');
  document.getElementById('atab-campaigns').classList.toggle('active', state.advTab === 'campaigns');
  document.getElementById('adv-panel-create').classList.toggle('hidden', state.advTab !== 'create');
  document.getElementById('adv-panel-payouts').classList.toggle('hidden', state.advTab !== 'payouts');
  document.getElementById('adv-panel-campaigns').classList.toggle('hidden', state.advTab !== 'campaigns');

  renderEditModeBanner();
}

let lastHydratedProfile = '';
function renderUpiSection() {
  const hasUpi = Boolean(state.profile && isValidUpiId(state.profile.upi_id));
  document.getElementById('top-upi-dot').classList.toggle('ready', hasUpi);
  document.getElementById('top-upi-label').textContent = hasUpi ? state.profile.upi_id : 'Add UPI';

  document.getElementById('upi-strip-dot').classList.toggle('ready', hasUpi);
  document.getElementById('upi-strip-label').textContent = hasUpi
    ? `Payouts go to (${state.profile.full_name})`
    : 'UPI ID for receiving money';
  document.getElementById('upi-bar-text').textContent = hasUpi ? state.profile.upi_id : 'Not set yet';
  document.getElementById('btn-edit-upi').textContent = state.editingUpi
    ? 'Close'
    : hasUpi
      ? 'Edit'
      : 'Set UPI';

  if (hasUpi) {
    const key = `${state.profile.upi_id}|${state.profile.full_name}|${state.profile.upi_app}`;
    if (lastHydratedProfile !== key) {
      document.getElementById('upi-full-name').value = state.profile.full_name || '';
      document.getElementById('upi-id').value = state.profile.upi_id || '';
      document.getElementById('upi-app').value = state.profile.upi_app || 'Google Pay';
      lastHydratedProfile = key;
    }
  }

  document.getElementById('upi-form-wrap').classList.toggle('hidden', !state.editingUpi);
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
        `<button type="button" class="chip ${state.posterNetFilter === n.id ? 'active' : ''}" data-pnet="${n.id}">${escapeHtml(n.name)}</button>`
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
              <span>${escapeHtml(net.name)}</span>
              <span class="mono">${formatINR(rate)}</span>
            </button>
          `;
        })
        .join('');

      return `
        <article class="offer-card">
          <div class="offer-head">
            <div>
              <div class="offer-brand">${escapeHtml(c.advertiser_name)}</div>
              <h3 class="offer-title">${escapeHtml(c.title)}</h3>
            </div>
            <div class="offer-pay mono">${payLabel}</div>
          </div>

          ${c.brief ? `<p class="offer-brief">${escapeHtml(c.brief)}</p>` : ''}

          <div class="url-line">
            <a href="${safeHref(c.target_url)}" target="_blank" rel="noopener noreferrer" class="mono">
              ${escapeHtml(displayUrl(c.target_url))}
            </a>
            <button type="button" class="inline-link" data-copy="${escapeHtml(c.target_url)}">Copy link</button>
          </div>

          <div class="net-row">${netButtons}</div>

          <div class="offer-foot">
            <span class="pool-left">Budget left: <span class="mono">${formatINR(c.remaining_budget)}</span></span>
            <button type="button" class="btn btn-sm btn-dark" data-open-sheet="${escapeHtml(c.id)}">
              Post &amp; earn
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
    list.innerHTML = `
      <div class="empty-state">
        <strong>No posts submitted yet</strong>
        Pick an open ad, publish your link, and submit it here to track payouts.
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
                <strong>${escapeHtml(net.name)}</strong>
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

// ---------------- Bottom Sheet: Post & Submit ----------------

function openSubmitSheet(campaignId, preferredNetworkId = '') {
  const camp = state.campaigns.find((c) => c.id === campaignId);
  if (!camp) return;
  state.sheetCampaignId = camp.id;
  const availableNets = Object.keys(camp.networks || {});

  if (preferredNetworkId && camp.networks?.[preferredNetworkId]) {
    state.sheetNetworkId = preferredNetworkId;
  } else if (availableNets.length === 1) {
    state.sheetNetworkId = availableNets[0];
  } else {
    state.sheetNetworkId = '';
  }

  renderSubmitSheet();
  document.getElementById('btn-submit-post').disabled = false;
  const hint = document.getElementById('poster-url-hint');
  if (!document.getElementById('poster-post-url').value.trim()) {
    hint.textContent = 'Post must be public so the advertiser can verify it.';
    hint.className = 'field-hint';
  }
  document.getElementById('submit-sheet').classList.remove('hidden');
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
  state.aiRequestSeq += 1;
  document.getElementById('submit-sheet').classList.add('hidden');
  document.body.style.overflow = '';
}

function showPickNetworkPlaceholder() {
  document.getElementById('ai-box-label').textContent = '2. Post text';
  document.getElementById('ai-loading').classList.add('hidden');
  document.getElementById('ai-draft-wrap').classList.add('hidden');
  document.getElementById('ai-used-hint').classList.add('hidden');
  document.getElementById('ai-placeholder').classList.remove('hidden');
}

function renderDraftIntoBox(entry, netName) {
  document.getElementById('ai-box-label').textContent = `2. Post for ${netName}`;
  document.getElementById('ai-draft-text').value = entry.post_text;
  document.getElementById('ai-placeholder').classList.add('hidden');
  document.getElementById('ai-loading').classList.add('hidden');
  document.getElementById('ai-draft-wrap').classList.remove('hidden');
  document.getElementById('ai-used-hint').classList.toggle('hidden', !entry.used);
}

async function loadOrGeneratePostForCurrentNetwork() {
  const campaignId = state.sheetCampaignId;
  const networkId = state.sheetNetworkId;
  const camp = state.campaigns.find((c) => c.id === campaignId);
  if (!camp || !networkId) {
    showPickNetworkPlaceholder();
    return;
  }

  const netName = NETWORK_MAP[networkId]?.name || networkId;
  const cached = getCachedDraft(camp, networkId);
  if (cached && !cached.used && cached.post_text) {
    state.aiRequestSeq += 1;
    renderDraftIntoBox(cached, netName);
    return;
  }

  const seq = ++state.aiRequestSeq;
  state.aiVariation += 1;

  document.getElementById('ai-box-label').textContent = `2. Post for ${netName}`;
  document.getElementById('ai-placeholder').classList.add('hidden');
  document.getElementById('ai-used-hint').classList.add('hidden');
  document.getElementById('ai-loading-text').textContent = `Drafting ${netName} post...`;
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
    renderDraftIntoBox({ post_text: res.post_text, used: false }, netName);
  } catch (err) {
    if (seq !== state.aiRequestSeq) return;
    document.getElementById('ai-loading').classList.add('hidden');
    showToast(err.message || 'Could not draft post — copy the link above instead.', 'warn');
  }
}

function renderSubmitSheet() {
  const camp = state.campaigns.find((c) => c.id === state.sheetCampaignId);
  if (!camp) return;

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
  netWrap.innerHTML = Object.entries(camp.networks || {})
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
          <span>${escapeHtml(net.name)}</span>
          <span class="mono">${formatINR(rate)}</span>
        </button>
      `;
    })
    .join('');

  const activeNet = NETWORK_MAP[state.sheetNetworkId];
  const postInput = document.getElementById('poster-post-url');
  if (activeNet) {
    postInput.placeholder = activeNet.placeholder;
    document.getElementById('ai-box-label').textContent = `2. Post for ${activeNet.name}`;
  } else {
    postInput.placeholder = 'https://...';
    document.getElementById('ai-box-label').textContent = '2. Post text';
  }

  const rate = Number(camp.networks?.[state.sheetNetworkId] || 0);
  document.getElementById('btn-submit-post').textContent = rate
    ? `Submit link · ${formatINR(rate)}`
    : 'Submit link';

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
          <span>${escapeHtml(net.name)}</span>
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
        ? `Covers ~${minPosts} posts.`
        : `Covers ~${minPosts}–${maxPosts} posts across ${rates.length} networks.`;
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

      return `
        <article class="offer-card">
          <div class="offer-head">
            <div>
              <div class="offer-brand">${escapeHtml(title)}</div>
              <div style="display:flex;align-items:center;gap:8px;margin-top:3px;flex-wrap:wrap">
                <strong>${escapeHtml(s.poster_name)}</strong>
                <span class="muted">${escapeHtml(net.name)}</span>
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
          return `<span class="net-btn" style="cursor:default"><span>${escapeHtml(net.name)}</span><span class="mono">${formatINR(rate)}</span></span>`;
        })
        .join('');
      const nextStatus = c.status === 'active' ? 'paused' : 'active';

      return `
        <article class="offer-card">
          <div class="offer-head">
            <div>
              <div class="offer-brand">${escapeHtml(c.advertiser_name)} · ${relativeTime(c.created_at)}</div>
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
              ? `<div class="prompt-note">Prompt: ${escapeHtml(c.generation_prompt)}</div>`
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
    const btn = document.getElementById('btn-save-upi');
    btn.disabled = true;
    try {
      const saved = await store.savePosterProfile({
        full_name: form.full_name.value,
        upi_id: form.upi_id.value,
        upi_app: form.upi_app.value,
        phone: '',
      });
      state.profile = saved;
      state.editingUpi = false;
      lastHydratedProfile = '';
      showToast(`UPI saved: ${saved.upi_id}`);
      renderUpiSection();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.querySelectorAll('[data-poster-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.posterTab = btn.dataset.posterTab;
      renderViewSwitch();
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

  document.getElementById('btn-copy-ai-post').addEventListener('click', () => {
    const text = document.getElementById('ai-draft-text').value.trim();
    if (!text) return;
    markCurrentDraftUsed('button');
    copyText(text, 'Post copied');
  });

  const handleManualCopy = () => {
    const newlyMarked = markCurrentDraftUsed('selection');
    if (newlyMarked) showToast('Post copied');
  };
  document.getElementById('ai-draft-text').addEventListener('copy', handleManualCopy);
  document.getElementById('ai-draft-text').addEventListener('cut', handleManualCopy);

  document.getElementById('sheet-networks').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sheet-net]');
    if (!btn || btn.disabled) return;
    state.sheetNetworkId = btn.dataset.sheetNet;
    renderSubmitSheet();
    updateUrlHint();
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
    const btn = document.getElementById('btn-submit-post');
    const postUrl = document.getElementById('poster-post-url').value.trim();

    const dup = findLocalDuplicateSubmission(postUrl);
    if (dup) {
      showToast(`Duplicate link blocked (already ${dup.status}).`, 'error');
      return;
    }

    btn.disabled = true;
    try {
      let profile = state.profile;
      if (!profile || !isValidUpiId(profile.upi_id)) {
        const inlineName = document.getElementById('sheet-upi-name').value.trim();
        const inlineUpi = document.getElementById('sheet-upi-id').value.trim();
        if (!inlineName || !isValidUpiId(inlineUpi)) {
          throw new Error('Enter your name and a valid UPI ID (e.g. name@okicici).');
        }
        profile = await store.savePosterProfile({
          full_name: inlineName,
          upi_id: inlineUpi,
          upi_app: 'Google Pay',
          phone: '',
        });
        state.profile = profile;
        lastHydratedProfile = '';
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
      showToast(`Submitted · ${formatINR(created.payout_amount)} pending to ${created.poster_upi_id}`);
      await refreshData();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Advertiser Events
  document.querySelectorAll('[data-adv-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.advTab = btn.dataset.advTab;
      renderViewSwitch();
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
  wireEvents();
  store.onChange((reason) => {
    if (reason.startsWith('realtime:')) refreshData();
  });
  await store.init();
  await refreshData();
}

boot();
