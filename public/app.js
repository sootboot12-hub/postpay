import {
  PostPayStore,
  SOCIAL_NETWORKS,
  NETWORK_MAP,
  isValidHttpUrl,
  isValidUpiId,
  matchesNetworkHost,
} from './supabase-store.js';

const store = new PostPayStore();

const state = {
  section: 'advertisers', // 'advertisers' | 'posters'
  advSubtab: 'campaigns', // 'campaigns' | 'submissions'
  advSubFilter: 'all',
  posterNetFilter: 'all',
  posterSearch: '',
  posterSort: 'highest',
  selectedCampaignId: '',
  selectedNetworkId: '',
  selectedAdvNetworks: {
    instagram: 120,
    x: 65,
    youtube: 250,
  },
  campaigns: [],
  submissions: [],
  profile: null,
  payingSubmissionId: null,
};

// ---------------- Format & Safe HTML Helpers ----------------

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
    pn: name || 'PostPay Creator',
    am: Number(amount).toFixed(2),
    cu: 'INR',
    tn: note || 'PostPay Social Post Payout',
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
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'all 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

async function copyText(text, successMsg = 'Copied to clipboard') {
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

async function copySchemaSql() {
  try {
    let res = await fetch('./schema.sql', { cache: 'no-store' });
    if (!res.ok) res = await fetch('/api/schema.sql', { cache: 'no-store' });
    if (!res.ok) throw new Error('Unable to load schema.sql');
    const sql = await res.text();
    await copyText(sql, 'Copied supabase/schema.sql — paste it in Supabase SQL Editor!');
  } catch (err) {
    showToast(err.message || 'Could not load schema.sql', 'error');
  }
}

// ---------------- Data Refresh ----------------

let refreshInFlight = false;
async function refreshData() {
  if (refreshInFlight) return;
  refreshInFlight = true;
  try {
    const [campaigns, submissions, profile] = await Promise.all([
      store.listCampaigns(),
      store.listSubmissions(),
      store.getPosterProfile(),
    ]);
    state.campaigns = campaigns;
    state.submissions = submissions;
    state.profile = profile;

    // Ensure selected campaign in Poster tab stays valid
    const activeCampaigns = state.campaigns.filter((c) => c.status === 'active');
    if (
      !state.selectedCampaignId ||
      !activeCampaigns.some((c) => c.id === state.selectedCampaignId)
    ) {
      state.selectedCampaignId = activeCampaigns[0]?.id || '';
      const firstCamp = activeCampaigns[0];
      const firstNet = firstCamp ? Object.keys(firstCamp.networks || {})[0] || '' : '';
      state.selectedNetworkId = firstNet;
    }

    renderAll();
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Failed to refresh data', 'error');
  } finally {
    refreshInFlight = false;
  }
}

// ---------------- Renderers ----------------

function renderAll() {
  renderConnectionStatus();
  renderSectionHeader();
  renderMetrics();
  renderAdvertiserNetworkGrid();
  renderBudgetEstimator();
  renderAdvertiserCampaigns();
  renderAdvertiserSubmissions();
  renderPosterNetworkFilters();
  renderPosterCampaignsCatalog();
  renderPosterSubmitPanel();
  renderUpiSettingsForm();
  renderPosterSubmissions();
}

function renderConnectionStatus() {
  const status = store.getStatus();
  const dot = document.getElementById('sb-status-dot');
  const label = document.getElementById('sb-status-label');
  const footer = document.getElementById('footer-mode-info');
  const banner = document.getElementById('schema-banner');
  const bannerText = document.getElementById('schema-banner-text');
  const seedBtn = document.getElementById('btn-seed-supabase');

  dot.className = 'sb-dot';

  if (status.mode === 'supabase' && status.schemaReady) {
    dot.classList.add('live');
    label.textContent = status.user ? `Supabase · ${status.user.email.split('@')[0]}` : 'Supabase Live';
    footer.textContent = `Backend: Supabase Live (${new URL(status.supabaseUrl).host})`;
    banner.classList.add('hidden');
    seedBtn.classList.toggle('hidden', state.campaigns.length > 0);
  } else if (status.mode === 'supabase' && !status.schemaReady) {
    dot.classList.add('warn');
    label.textContent = 'Supabase · Setup SQL';
    footer.textContent = 'Backend: Supabase (Schema Pending)';
    banner.classList.remove('hidden');
    bannerText.textContent = status.schemaError || 'Run supabase/schema.sql in Supabase SQL Editor.';
    seedBtn.classList.add('hidden');
  } else {
    label.textContent = 'Connect Supabase';
    footer.textContent = 'Mode: Local Preview (Connect Supabase anytime)';
    banner.classList.add('hidden');
    seedBtn.classList.add('hidden');
  }

  // Modal status box & Auth view
  const modalBox = document.getElementById('modal-connection-status');
  if (status.mode === 'supabase' && status.schemaReady) {
    modalBox.className = 'connection-status-card status-ok';
    modalBox.innerHTML = `
      <div>
        <strong>Connected to Supabase (Live + Realtime)</strong>
        <div class="mono" style="font-size:12px">${escapeHtml(status.supabaseUrl)}</div>
      </div>
      <span class="status-pill pill-active">Ready</span>
    `;
  } else if (status.mode === 'supabase' && !status.schemaReady) {
    modalBox.className = 'connection-status-card status-warn';
    modalBox.innerHTML = `
      <div>
        <strong>Connected — Schema Setup Needed</strong>
        <div style="font-size:12px">${escapeHtml(status.schemaError || '')}</div>
      </div>
      <span class="status-pill pill-pending">SQL Required</span>
    `;
  } else {
    modalBox.className = 'connection-status-card';
    modalBox.innerHTML = `
      <div>
        <strong>Running in Local Preview Mode</strong>
        <div style="font-size:12px">Enter your Supabase Project URL &amp; Anon Key below to persist live in PostgreSQL.</div>
      </div>
      <span class="status-pill pill-muted">Preview</span>
    `;
  }

  const signedInView = document.getElementById('auth-signed-in-view');
  const authForm = document.getElementById('auth-form');
  if (status.user) {
    signedInView.classList.remove('hidden');
    authForm.classList.add('hidden');
    document.getElementById('auth-user-email').textContent = status.user.email || status.user.id;
  } else {
    signedInView.classList.add('hidden');
    authForm.classList.remove('hidden');
  }
}

function renderSectionHeader() {
  const isAdv = state.section === 'advertisers';
  document.getElementById('section-advertisers').classList.toggle('hidden', !isAdv);
  document.getElementById('section-posters').classList.toggle('hidden', isAdv);
  document.getElementById('tab-advertisers').classList.toggle('active', isAdv);
  document.getElementById('tab-posters').classList.toggle('active', !isAdv);

  const heading = document.getElementById('section-heading');
  const subtitle = document.getElementById('section-subtitle');

  if (isAdv) {
    heading.textContent = 'Launch social post campaigns with fixed per-network payouts.';
    subtitle.textContent =
      'Add the link you want advertised, select preferred social networks, set total budget & per-post rate per network, and pay verified posters via UPI.';
  } else {
    heading.textContent = 'Post advertiser links on your socials and get paid via UPI.';
    subtitle.textContent =
      'Choose an advertiser campaign, share their link on an eligible social network, submit your posted link, and receive payouts straight to your UPI ID.';
  }
}

function renderMetrics() {
  const active = state.campaigns.filter((c) => c.status === 'active');
  const totalPool = active.reduce((sum, c) => sum + Number(c.remaining_budget || 0), 0);
  let topRate = 0;
  for (const c of active) {
    for (const r of Object.values(c.networks || {})) {
      if (Number(r) > topRate) topRate = Number(r);
    }
  }
  const totalPaid = state.submissions
    .filter((s) => s.status === 'paid')
    .reduce((sum, s) => sum + Number(s.payout_amount || 0), 0);

  document.getElementById('metric-campaigns').textContent = String(active.length);
  document.getElementById('metric-pool').textContent = formatINR(totalPool);
  document.getElementById('metric-top-rate').textContent = topRate ? `${formatINR(topRate)}` : '₹0';
  document.getElementById('metric-paid').textContent = formatINR(totalPaid);
}

function renderAdvertiserNetworkGrid() {
  const grid = document.getElementById('adv-network-grid');
  grid.innerHTML = SOCIAL_NETWORKS.map((net) => {
    const selected = Object.prototype.hasOwnProperty.call(state.selectedAdvNetworks, net.id);
    const rate = selected ? state.selectedAdvNetworks[net.id] : net.defaultRate;
    return `
      <div class="net-rate-card ${selected ? 'selected' : ''}" data-net-card="${net.id}">
        <label class="net-toggle-head">
          <span class="net-toggle-left">
            <span class="net-badge" style="background:${net.bg};color:${net.color}">${net.short}</span>
            <span>${escapeHtml(net.name)}</span>
          </span>
          <input
            type="checkbox"
            class="net-check"
            data-net-toggle="${net.id}"
            ${selected ? 'checked' : ''}
          />
        </label>
        <div class="net-rate-input-row">
          <span>Pay / post</span>
          <input
            type="number"
            min="1"
            step="1"
            class="mono"
            data-net-rate="${net.id}"
            value="${escapeHtml(rate)}"
            ${selected ? '' : 'disabled'}
            aria-label="${escapeHtml(net.name)} payout per post in rupees"
          />
          <span class="mono">₹</span>
        </div>
      </div>
    `;
  }).join('');
}

function renderBudgetEstimator() {
  const budget = Number(document.getElementById('adv-budget').value || 0);
  const rates = Object.values(state.selectedAdvNetworks)
    .map(Number)
    .filter((r) => Number.isFinite(r) && r > 0);

  const countEl = document.getElementById('summary-net-count');
  const rangeEl = document.getElementById('summary-rate-range');
  const estEl = document.getElementById('summary-est-posts');
  const warnEl = document.getElementById('summary-warning');

  countEl.textContent = `${rates.length} network${rates.length === 1 ? '' : 's'}`;

  if (rates.length === 0) {
    rangeEl.textContent = 'Select a network';
    estEl.textContent = '—';
    warnEl.classList.add('hidden');
    return;
  }

  const minRate = Math.min(...rates);
  const maxRate = Math.max(...rates);
  rangeEl.textContent =
    minRate === maxRate
      ? `${formatINR(minRate)} / post`
      : `${formatINR(minRate)} – ${formatINR(maxRate)} / post`;

  if (!Number.isFinite(budget) || budget <= 0) {
    estEl.textContent = 'Enter total budget';
    warnEl.classList.add('hidden');
    return;
  }

  const minPosts = Math.floor(budget / maxRate);
  const maxPosts = Math.floor(budget / minRate);
  estEl.textContent =
    minPosts === maxPosts ? `~${minPosts} posts` : `~${minPosts} – ${maxPosts} posts`;

  if (maxRate > budget) {
    warnEl.textContent = `Total budget (${formatINR(budget)}) is lower than your highest network rate (${formatINR(maxRate)}). Increase budget or lower that rate.`;
    warnEl.classList.remove('hidden');
  } else {
    warnEl.classList.add('hidden');
  }
}

function renderNetworkChipsHtml(networks, { clickable = false, campaignId = '' } = {}) {
  return Object.entries(networks || {})
    .map(([netId, rate]) => {
      const net = NETWORK_MAP[netId] || { name: netId, short: netId.slice(0, 2).toUpperCase(), bg: '#eee', color: '#333' };
      const tag = clickable ? 'button' : 'span';
      const extraAttrs = clickable
        ? `type="button" data-pick-campaign="${escapeHtml(campaignId)}" data-pick-network="${escapeHtml(netId)}"`
        : '';
      return `
        <${tag} class="rate-chip ${clickable ? 'rate-chip-clickable' : ''}" ${extraAttrs}>
          <span class="net-badge" style="background:${net.bg};color:${net.color}">${net.short}</span>
          <span>${escapeHtml(net.name)}</span>
          <span class="mono text-emerald">${formatINR(rate)}</span>
        </${tag}>
      `;
    })
    .join('');
}

function renderAdvertiserCampaigns() {
  const list = document.getElementById('adv-campaigns-list');
  document.getElementById('count-adv-campaigns').textContent = String(state.campaigns.length);

  const pendingCount = state.submissions.filter((s) => s.status === 'pending').length;
  document.getElementById('count-adv-pending').textContent = String(pendingCount);

  if (state.campaigns.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <strong>No campaigns published yet</strong>
        Use the form on the left to add your link, choose preferred social networks, set your per-post rates, and launch your first campaign.
      </div>
    `;
    return;
  }

  const subCountByCampaign = {};
  for (const s of state.submissions) {
    subCountByCampaign[s.campaign_id] = (subCountByCampaign[s.campaign_id] || 0) + 1;
  }

  list.innerHTML = state.campaigns
    .map((c) => {
      const pct = c.total_budget > 0 ? Math.max(0, Math.min(100, (c.remaining_budget / c.total_budget) * 100)) : 0;
      const subsCount = subCountByCampaign[c.id] || 0;
      const toggleNextStatus = c.status === 'active' ? 'paused' : 'active';
      const toggleLabel = c.status === 'active' ? 'Pause' : 'Resume';
      return `
        <article class="item-card">
          <div class="item-head">
            <div>
              <div class="item-brand">${escapeHtml(c.advertiser_name)} · ${relativeTime(c.created_at)}</div>
              <h3 class="item-title">${escapeHtml(c.title)}</h3>
            </div>
            <span class="status-pill pill-${escapeHtml(c.status)}">${escapeHtml(c.status)}</span>
          </div>

          <div class="item-url-row">
            <a href="${safeHref(c.target_url)}" target="_blank" rel="noopener noreferrer" class="mono">
              ${escapeHtml(c.target_url)}
            </a>
            <button type="button" class="btn btn-xs btn-ghost" data-copy-text="${escapeHtml(c.target_url)}">Copy</button>
          </div>

          ${c.brief ? `<p class="item-brief">${escapeHtml(c.brief)}</p>` : ''}

          <div class="rate-chips">${renderNetworkChipsHtml(c.networks)}</div>

          <div class="budget-bar-wrap">
            <div class="budget-bar-meta">
              <span>Remaining Budget</span>
              <span class="mono"><strong>${formatINR(c.remaining_budget)}</strong> / ${formatINR(c.total_budget)}</span>
            </div>
            <div class="budget-track">
              <div class="budget-fill" style="width:${pct.toFixed(1)}%"></div>
            </div>
          </div>

          <div class="item-footer">
            <span class="field-hint">${subsCount} submitted post${subsCount === 1 ? '' : 's'}</span>
            <div class="btn-row-tight">
              ${
                c.status !== 'completed'
                  ? `<button type="button" class="btn btn-xs btn-ghost" data-toggle-campaign="${escapeHtml(c.id)}" data-next-status="${toggleNextStatus}">${toggleLabel}</button>`
                  : ''
              }
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderAdvertiserSubmissions() {
  const list = document.getElementById('adv-submissions-list');
  const filtered =
    state.advSubFilter === 'all'
      ? state.submissions
      : state.submissions.filter((s) => s.status === state.advSubFilter);

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <strong>No ${state.advSubFilter === 'all' ? '' : state.advSubFilter + ' '}submissions yet</strong>
        When posters share your link and submit their social post URL, they appear here for verification and UPI payout.
      </div>
    `;
    return;
  }

  list.innerHTML = filtered
    .map((s) => {
      const net = NETWORK_MAP[s.network] || { name: s.network, short: s.network.slice(0, 2).toUpperCase(), bg: '#eee', color: '#333' };
      const campTitle = s.campaign ? `${s.campaign.advertiser_name} — ${s.campaign.title}` : 'Campaign';
      const upiLink = buildUpiPayUri({
        upiId: s.poster_upi_id,
        name: s.poster_name,
        amount: s.payout_amount,
        note: `PostPay ${net.name} payout`,
      });
      const showUtrBox = state.payingSubmissionId === s.id;

      return `
        <article class="item-card">
          <div class="item-head">
            <div>
              <div class="item-brand">${escapeHtml(campTitle)}</div>
              <div style="display:flex;align-items:center;gap:8px;margin-top:4px;flex-wrap:wrap">
                <span class="net-badge" style="background:${net.bg};color:${net.color}">${net.short}</span>
                <strong>${escapeHtml(net.name)} Post</strong>
                <span class="mono text-emerald" style="font-weight:800">${formatINR(s.payout_amount)}</span>
                <span class="field-hint">· ${relativeTime(s.created_at)}</span>
              </div>
            </div>
            <span class="status-pill pill-${escapeHtml(s.status)}">${escapeHtml(s.status)}</span>
          </div>

          <div class="item-url-row">
            <a href="${safeHref(s.post_url)}" target="_blank" rel="noopener noreferrer" class="mono">
              ${escapeHtml(s.post_url)}
            </a>
            <a href="${safeHref(s.post_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-xs btn-ghost">Verify Post ↗</a>
          </div>

          <div class="sub-meta-grid">
            <div class="sub-meta-cell">
              <span>Poster Name</span>
              <strong>${escapeHtml(s.poster_name)}</strong>
            </div>
            <div class="sub-meta-cell">
              <span>Poster UPI ID</span>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <strong class="mono">${escapeHtml(s.poster_upi_id)}</strong>
                <button type="button" class="link-btn" data-copy-text="${escapeHtml(s.poster_upi_id)}">Copy</button>
              </div>
            </div>
            ${
              s.payout_ref
                ? `<div class="sub-meta-cell"><span>UPI UTR / Ref</span><strong class="mono text-emerald">${escapeHtml(s.payout_ref)}</strong></div>`
                : ''
            }
          </div>

          ${
            s.status === 'pending' || s.status === 'approved'
              ? `
                <div class="item-footer">
                  <a href="${escapeHtml(upiLink)}" class="btn btn-xs btn-outline-emerald">
                    Pay ${formatINR(s.payout_amount)} via UPI App
                  </a>
                  <div class="btn-row-tight">
                    ${
                      s.status === 'pending'
                        ? `<button type="button" class="btn btn-xs btn-ghost" data-review-id="${escapeHtml(s.id)}" data-review-action="approve">Approve</button>`
                        : ''
                    }
                    <button type="button" class="btn btn-xs btn-primary" data-open-pay="${escapeHtml(s.id)}">Mark Paid</button>
                    <button type="button" class="btn btn-xs btn-danger-ghost" data-review-id="${escapeHtml(s.id)}" data-review-action="reject">Reject</button>
                  </div>
                </div>
              `
              : ''
          }

          ${
            showUtrBox
              ? `
                <div class="utr-inline-form">
                  <input
                    type="text"
                    class="mono"
                    id="utr-input-${escapeHtml(s.id)}"
                    placeholder="Optional UPI UTR / Transaction Ref (e.g. UTR42910384)"
                  />
                  <button type="button" class="btn btn-sm btn-primary" data-confirm-pay="${escapeHtml(s.id)}">
                    Confirm Paid (${formatINR(s.payout_amount)})
                  </button>
                  <button type="button" class="btn btn-sm btn-ghost" data-cancel-pay="true">Cancel</button>
                </div>
              `
              : ''
          }
        </article>
      `;
    })
    .join('');
}

// ---------------- Poster Section Renderers ----------------

function renderPosterNetworkFilters() {
  const wrap = document.getElementById('poster-network-filters');
  const buttons = [
    `<button type="button" class="filter-pill ${state.posterNetFilter === 'all' ? 'active' : ''}" data-poster-net="all">All Networks</button>`,
    ...SOCIAL_NETWORKS.map(
      (n) =>
        `<button type="button" class="filter-pill ${state.posterNetFilter === n.id ? 'active' : ''}" data-poster-net="${n.id}">${escapeHtml(n.name)}</button>`
    ),
  ];
  wrap.innerHTML = buttons.join('');
}

function getFilteredActiveCampaigns() {
  const q = state.posterSearch.trim().toLowerCase();
  let list = state.campaigns.filter((c) => c.status === 'active' && c.remaining_budget > 0);

  if (state.posterNetFilter !== 'all') {
    list = list.filter((c) => Object.prototype.hasOwnProperty.call(c.networks || {}, state.posterNetFilter));
  }

  if (q) {
    list = list.filter(
      (c) =>
        c.advertiser_name.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.target_url.toLowerCase().includes(q) ||
        (c.brief || '').toLowerCase().includes(q)
    );
  }

  const maxRateOf = (c) => {
    const vals = Object.values(c.networks || {}).map(Number);
    return vals.length ? Math.max(...vals) : 0;
  };

  if (state.posterSort === 'highest') {
    list.sort((a, b) => maxRateOf(b) - maxRateOf(a));
  } else if (state.posterSort === 'budget') {
    list.sort((a, b) => b.remaining_budget - a.remaining_budget);
  } else {
    list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }

  return list;
}

function renderPosterCampaignsCatalog() {
  const grid = document.getElementById('poster-campaigns-grid');
  const campaigns = getFilteredActiveCampaigns();

  if (campaigns.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1 / -1">
        <strong>No matching advertiser campaigns available</strong>
        Try clearing your search/network filter, or publish a campaign in the Advertisers section.
      </div>
    `;
    return;
  }

  grid.innerHTML = campaigns
    .map((c) => {
      const isSelected = c.id === state.selectedCampaignId;
      const rates = Object.values(c.networks || {}).map(Number);
      const topRate = rates.length ? Math.max(...rates) : 0;
      return `
        <article class="item-card pick-card ${isSelected ? 'selected' : ''}" data-select-campaign="${escapeHtml(c.id)}">
          <div class="item-head">
            <div>
              <div class="item-brand">${escapeHtml(c.advertiser_name)}</div>
              <h3 class="item-title">${escapeHtml(c.title)}</h3>
            </div>
            <span class="status-pill ${isSelected ? 'pill-active' : 'pill-muted'}">
              ${isSelected ? 'Selected ✓' : `Up to ${formatINR(topRate)}`}
            </span>
          </div>

          <div class="item-url-row">
            <a href="${safeHref(c.target_url)}" target="_blank" rel="noopener noreferrer" class="mono" data-stop-select="true">
              ${escapeHtml(c.target_url)}
            </a>
            <button type="button" class="btn btn-xs btn-ghost" data-copy-text="${escapeHtml(c.target_url)}" data-stop-select="true">
              Copy Link
            </button>
          </div>

          ${c.brief ? `<p class="item-brief">${escapeHtml(c.brief)}</p>` : ''}

          <div class="rate-chips">
            ${renderNetworkChipsHtml(c.networks, { clickable: true, campaignId: c.id })}
          </div>

          <div class="item-footer">
            <span class="field-hint">Pool left: <strong class="mono">${formatINR(c.remaining_budget)}</strong></span>
            <button type="button" class="btn btn-xs ${isSelected ? 'btn-primary' : 'btn-outline-emerald'}" data-select-campaign="${escapeHtml(c.id)}">
              ${isSelected ? 'Working on This' : 'Work With Advertiser'}
            </button>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderPosterSubmitPanel() {
  const select = document.getElementById('poster-campaign-select');
  const activeCampaigns = state.campaigns.filter((c) => c.status === 'active' && c.remaining_budget > 0);

  select.innerHTML =
    `<option value="">— Choose an advertiser campaign —</option>` +
    activeCampaigns
      .map(
        (c) =>
          `<option value="${escapeHtml(c.id)}" ${c.id === state.selectedCampaignId ? 'selected' : ''}>${escapeHtml(c.advertiser_name)} — ${escapeHtml(c.title)} (${formatINR(c.remaining_budget)} left)</option>`
      )
      .join('');

  const selectedCamp = activeCampaigns.find((c) => c.id === state.selectedCampaignId) || null;
  const briefBox = document.getElementById('selected-campaign-brief');
  const netWrap = document.getElementById('poster-network-choices');
  const postUrlInput = document.getElementById('poster-post-url');
  const submitBtn = document.getElementById('btn-submit-post');

  if (!selectedCamp) {
    briefBox.classList.add('hidden');
    netWrap.innerHTML = `<span class="empty-inline">Choose an advertiser above to see eligible networks &amp; payouts.</span>`;
    submitBtn.textContent = 'Submit Posted Link';
  } else {
    briefBox.classList.remove('hidden');
    const targetAnchor = document.getElementById('selected-target-url');
    targetAnchor.href = safeHref(selectedCamp.target_url);
    targetAnchor.textContent = selectedCamp.target_url;
    document.getElementById('selected-brief-text').textContent =
      selectedCamp.brief || 'Share this target link publicly on your selected social network.';

    const netEntries = Object.entries(selectedCamp.networks || {});
    if (!state.selectedNetworkId || !selectedCamp.networks?.[state.selectedNetworkId]) {
      state.selectedNetworkId = netEntries[0]?.[0] || '';
    }

    netWrap.innerHTML = netEntries
      .map(([netId, rate]) => {
        const net = NETWORK_MAP[netId] || { name: netId, short: netId.slice(0, 2).toUpperCase(), bg: '#eee', color: '#333' };
        const canAfford = Number(selectedCamp.remaining_budget) >= Number(rate);
        const isSel = state.selectedNetworkId === netId;
        return `
          <button
            type="button"
            class="network-radio ${isSel ? 'selected' : ''}"
            data-choose-net="${escapeHtml(netId)}"
            ${canAfford ? '' : 'disabled'}
          >
            <span style="display:inline-flex;align-items:center;gap:6px">
              <span class="net-badge" style="background:${net.bg};color:${net.color}">${net.short}</span>
              ${escapeHtml(net.name)}
            </span>
            <span class="mono text-emerald">${formatINR(rate)}</span>
          </button>
        `;
      })
      .join('');

    const activeNet = NETWORK_MAP[state.selectedNetworkId];
    if (activeNet) {
      postUrlInput.placeholder = activeNet.placeholder;
    }

    const activeRate = Number(selectedCamp.networks?.[state.selectedNetworkId] || 0);
    submitBtn.textContent = activeRate
      ? `Submit Posted Link & Claim ${formatINR(activeRate)}`
      : 'Submit Posted Link';
  }

  // UPI Destination preview
  const upiPreview = document.getElementById('poster-upi-preview-value');
  if (state.profile && isValidUpiId(state.profile.upi_id)) {
    upiPreview.className = 'mono upi-ready';
    upiPreview.textContent = `${state.profile.upi_id} (${state.profile.full_name} · ${state.profile.upi_app})`;
  } else {
    upiPreview.className = 'mono upi-missing';
    upiPreview.textContent = 'Not configured — save your UPI ID below to receive payouts';
  }
}

let upiHydratedKey = null;
function renderUpiSettingsForm() {
  const badge = document.getElementById('upi-saved-badge');
  const p = state.profile;

  if (p && isValidUpiId(p.upi_id)) {
    badge.className = 'status-pill pill-active';
    badge.textContent = store.mode === 'supabase' ? 'Saved in Supabase ✓' : 'Saved ✓';
    const key = `${p.poster_key}:${p.updated_at || ''}`;
    if (upiHydratedKey !== key) {
      document.getElementById('upi-full-name').value = p.full_name || '';
      document.getElementById('upi-id').value = p.upi_id || '';
      document.getElementById('upi-app').value = p.upi_app || 'Google Pay';
      document.getElementById('upi-phone').value = p.phone || '';
      upiHydratedKey = key;
    }
  } else {
    badge.className = 'status-pill pill-pending';
    badge.textContent = 'Setup Required';
  }
}

function renderPosterSubmissions() {
  const list = document.getElementById('poster-submissions-list');
  const myKey = store.getPosterKey();
  const mine = state.submissions.filter((s) => s.poster_key === myKey);

  const paidSum = mine
    .filter((s) => s.status === 'paid')
    .reduce((sum, s) => sum + Number(s.payout_amount || 0), 0);
  const pendingSum = mine
    .filter((s) => s.status === 'pending' || s.status === 'approved')
    .reduce((sum, s) => sum + Number(s.payout_amount || 0), 0);

  document.getElementById('poster-stat-paid').textContent = formatINR(paidSum);
  document.getElementById('poster-stat-pending').textContent = formatINR(pendingSum);
  document.getElementById('poster-stat-count').textContent = String(mine.length);

  if (mine.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <strong>No posts submitted yet</strong>
        Pick an advertiser campaign above, publish their link on your social account, save your UPI ID, and submit your post URL to earn.
      </div>
    `;
    return;
  }

  list.innerHTML = mine
    .map((s) => {
      const net = NETWORK_MAP[s.network] || { name: s.network, short: s.network.slice(0, 2).toUpperCase(), bg: '#eee', color: '#333' };
      const campLabel = s.campaign ? `${s.campaign.advertiser_name} · ${s.campaign.title}` : 'Campaign';
      return `
        <article class="item-card">
          <div class="item-head">
            <div>
              <div class="item-brand">${escapeHtml(campLabel)}</div>
              <div style="display:flex;align-items:center;gap:8px;margin-top:4px;flex-wrap:wrap">
                <span class="net-badge" style="background:${net.bg};color:${net.color}">${net.short}</span>
                <strong>${escapeHtml(net.name)}</strong>
                <span class="mono text-emerald" style="font-weight:800">${formatINR(s.payout_amount)}</span>
                <span class="field-hint">· ${relativeTime(s.created_at)}</span>
              </div>
            </div>
            <span class="status-pill pill-${escapeHtml(s.status)}">${escapeHtml(s.status)}</span>
          </div>

          <div class="item-url-row">
            <a href="${safeHref(s.post_url)}" target="_blank" rel="noopener noreferrer" class="mono">
              ${escapeHtml(s.post_url)}
            </a>
            <span class="mono field-hint">→ ${escapeHtml(s.poster_upi_id)}</span>
          </div>

          ${
            s.payout_ref
              ? `<div class="field-hint">Paid via UPI · Ref: <strong class="mono text-emerald">${escapeHtml(s.payout_ref)}</strong></div>`
              : ''
          }
        </article>
      `;
    })
    .join('');
}

// ---------------- Event Wiring ----------------

function wireEvents() {
  // Primary 2-section switcher
  document.querySelectorAll('.role-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.section = btn.dataset.section;
      renderSectionHeader();
    });
  });

  // Advertiser subtabs
  document.querySelectorAll('[data-adv-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.advSubtab = btn.dataset.advTab;
      document.querySelectorAll('[data-adv-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('adv-panel-campaigns').classList.toggle('hidden', state.advSubtab !== 'campaigns');
      document.getElementById('adv-panel-submissions').classList.toggle('hidden', state.advSubtab !== 'submissions');
    });
  });

  // Advertiser network selection + per-network rate editing
  const netGrid = document.getElementById('adv-network-grid');
  netGrid.addEventListener('change', (e) => {
    const toggle = e.target.closest('[data-net-toggle]');
    if (toggle) {
      const id = toggle.dataset.netToggle;
      if (toggle.checked) {
        state.selectedAdvNetworks[id] = NETWORK_MAP[id].defaultRate;
      } else {
        delete state.selectedAdvNetworks[id];
      }
      renderAdvertiserNetworkGrid();
      renderBudgetEstimator();
    }
  });

  netGrid.addEventListener('input', (e) => {
    const rateInput = e.target.closest('[data-net-rate]');
    if (rateInput) {
      const id = rateInput.dataset.netRate;
      state.selectedAdvNetworks[id] = Number(rateInput.value || 0);
      renderBudgetEstimator();
    }
  });

  document.getElementById('btn-nets-popular').addEventListener('click', () => {
    state.selectedAdvNetworks = { instagram: 120, x: 65, youtube: 250, linkedin: 110 };
    renderAdvertiserNetworkGrid();
    renderBudgetEstimator();
  });

  document.getElementById('btn-nets-all').addEventListener('click', () => {
    state.selectedAdvNetworks = Object.fromEntries(SOCIAL_NETWORKS.map((n) => [n.id, n.defaultRate]));
    renderAdvertiserNetworkGrid();
    renderBudgetEstimator();
  });

  document.getElementById('btn-nets-clear').addEventListener('click', () => {
    state.selectedAdvNetworks = {};
    renderAdvertiserNetworkGrid();
    renderBudgetEstimator();
  });

  document.getElementById('adv-budget').addEventListener('input', renderBudgetEstimator);
  document.querySelectorAll('[data-budget]').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.getElementById('adv-budget').value = chip.dataset.budget;
      renderBudgetEstimator();
    });
  });

  // Create Advertiser Campaign submit
  document.getElementById('advertiser-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = document.getElementById('btn-create-campaign');
    btn.disabled = true;
    try {
      const created = await store.createCampaign({
        advertiser_name: form.advertiser_name.value,
        title: form.title.value,
        target_url: form.target_url.value,
        brief: form.brief.value,
        networks: { ...state.selectedAdvNetworks },
        total_budget: Number(form.total_budget.value),
      });
      form.reset();
      document.getElementById('adv-budget').value = '5000';
      state.selectedAdvNetworks = { instagram: 120, x: 65, youtube: 250 };
      showToast(`Campaign "${created.title}" published with ${formatINR(created.total_budget)} budget!`);
      await refreshData();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Advertiser campaigns & submissions actions (event delegation)
  document.getElementById('adv-campaigns-list').addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-copy-text]');
    if (copyBtn) {
      copyText(copyBtn.dataset.copyText, 'Link copied!');
      return;
    }
    const toggleBtn = e.target.closest('[data-toggle-campaign]');
    if (toggleBtn) {
      try {
        await store.updateCampaignStatus(toggleBtn.dataset.toggleCampaign, toggleBtn.dataset.nextStatus);
        showToast(`Campaign marked ${toggleBtn.dataset.nextStatus}.`);
        await refreshData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  document.getElementById('adv-sub-filters').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-status]');
    if (!pill) return;
    state.advSubFilter = pill.dataset.status;
    document.querySelectorAll('#adv-sub-filters .filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
    renderAdvertiserSubmissions();
  });

  document.getElementById('adv-submissions-list').addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-copy-text]');
    if (copyBtn) {
      copyText(copyBtn.dataset.copyText, 'UPI ID copied!');
      return;
    }
    const openPay = e.target.closest('[data-open-pay]');
    if (openPay) {
      state.payingSubmissionId = openPay.dataset.openPay;
      renderAdvertiserSubmissions();
      document.getElementById(`utr-input-${state.payingSubmissionId}`)?.focus();
      return;
    }
    if (e.target.closest('[data-cancel-pay]')) {
      state.payingSubmissionId = null;
      renderAdvertiserSubmissions();
      return;
    }
    const confirmPay = e.target.closest('[data-confirm-pay]');
    if (confirmPay) {
      const subId = confirmPay.dataset.confirmPay;
      const utr = document.getElementById(`utr-input-${subId}`)?.value || '';
      try {
        await store.reviewSubmission(subId, 'pay', utr);
        state.payingSubmissionId = null;
        showToast('Marked as Paid & deducted from campaign budget!');
        await refreshData();
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }
    const reviewBtn = e.target.closest('[data-review-id]');
    if (reviewBtn) {
      try {
        await store.reviewSubmission(reviewBtn.dataset.reviewId, reviewBtn.dataset.reviewAction);
        showToast(`Submission ${reviewBtn.dataset.reviewAction === 'approve' ? 'approved' : 'rejected'}.`);
        await refreshData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  document.getElementById('btn-refresh-adv').addEventListener('click', () => refreshData());
  document.getElementById('btn-seed-supabase').addEventListener('click', async () => {
    try {
      await store.seedSampleCampaignsInSupabase();
      showToast('Inserted 3 starter campaigns into Supabase!');
      await refreshData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // ---------------- Poster Events ----------------

  document.getElementById('poster-search').addEventListener('input', (e) => {
    state.posterSearch = e.target.value;
    renderPosterCampaignsCatalog();
  });

  document.getElementById('poster-sort').addEventListener('change', (e) => {
    state.posterSort = e.target.value;
    renderPosterCampaignsCatalog();
  });

  document.getElementById('poster-network-filters').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-poster-net]');
    if (!pill) return;
    state.posterNetFilter = pill.dataset.posterNet;
    renderPosterNetworkFilters();
    renderPosterCampaignsCatalog();
  });

  document.getElementById('poster-campaigns-grid').addEventListener('click', (e) => {
    const copyBtn = e.target.closest('[data-copy-text]');
    if (copyBtn) {
      e.stopPropagation();
      copyText(copyBtn.dataset.copyText, 'Advertiser link copied — paste it in your post!');
      return;
    }
    if (e.target.closest('[data-stop-select]')) return;

    const netChip = e.target.closest('[data-pick-network]');
    if (netChip) {
      state.selectedCampaignId = netChip.dataset.pickCampaign;
      state.selectedNetworkId = netChip.dataset.pickNetwork;
      renderPosterCampaignsCatalog();
      renderPosterSubmitPanel();
      document.getElementById('poster-post-url').focus();
      return;
    }

    const card = e.target.closest('[data-select-campaign]');
    if (card) {
      state.selectedCampaignId = card.dataset.selectCampaign;
      const camp = state.campaigns.find((c) => c.id === state.selectedCampaignId);
      if (camp && (!state.selectedNetworkId || !camp.networks?.[state.selectedNetworkId])) {
        state.selectedNetworkId = Object.keys(camp.networks || {})[0] || '';
      }
      renderPosterCampaignsCatalog();
      renderPosterSubmitPanel();
    }
  });

  document.getElementById('poster-campaign-select').addEventListener('change', (e) => {
    state.selectedCampaignId = e.target.value;
    const camp = state.campaigns.find((c) => c.id === state.selectedCampaignId);
    state.selectedNetworkId = camp ? Object.keys(camp.networks || {})[0] || '' : '';
    renderPosterCampaignsCatalog();
    renderPosterSubmitPanel();
  });

  document.getElementById('poster-network-choices').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-choose-net]');
    if (!btn || btn.disabled) return;
    state.selectedNetworkId = btn.dataset.chooseNet;
    renderPosterSubmitPanel();
    checkPostUrlNetworkHint();
  });

  document.getElementById('btn-copy-target-url').addEventListener('click', () => {
    const url = document.getElementById('selected-target-url').textContent;
    if (url) copyText(url, 'Advertiser link copied!');
  });

  function checkPostUrlNetworkHint() {
    const urlVal = document.getElementById('poster-post-url').value.trim();
    const hint = document.getElementById('poster-url-hint');
    const net = NETWORK_MAP[state.selectedNetworkId];
    if (urlVal && isValidHttpUrl(urlVal) && net && !matchesNetworkHost(net.id, urlVal)) {
      hint.textContent = `Heads-up: this URL does not look like a ${net.name} link (${net.hosts.join(', ')}). Double-check before submitting.`;
      hint.className = 'field-hint text-amber';
    } else {
      hint.textContent = 'Paste the direct public URL to your published post so the advertiser can verify & release UPI payout.';
      hint.className = 'field-hint';
    }
  }

  document.getElementById('poster-post-url').addEventListener('input', checkPostUrlNetworkHint);

  document.getElementById('btn-focus-upi').addEventListener('click', () => {
    const card = document.getElementById('upi-settings-card');
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('upi-id').focus();
  });

  // UPI Handle Suffix Quick Chips
  document.getElementById('upi-handle-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-handle]');
    if (!chip) return;
    const input = document.getElementById('upi-id');
    const base = input.value.trim().split('@')[0] || 'yourname';
    input.value = base + chip.dataset.handle;
    input.focus();
  });

  // Save UPI Settings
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
        phone: form.phone.value,
      });
      state.profile = saved;
      upiHydratedKey = null;
      showToast(`UPI payout destination saved: ${saved.upi_id}`);
      renderPosterSubmitPanel();
      renderUpiSettingsForm();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Submit Posted Social Link
  document.getElementById('poster-submit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-submit-post');
    const postUrl = document.getElementById('poster-post-url').value.trim();

    if (!state.profile || !isValidUpiId(state.profile.upi_id)) {
      showToast('Please save your UPI ID in UPI Settings below before submitting.', 'warn');
      document.getElementById('upi-settings-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
      document.getElementById('upi-id').focus();
      return;
    }

    btn.disabled = true;
    try {
      const created = await store.submitPost({
        campaign_id: state.selectedCampaignId,
        network: state.selectedNetworkId,
        post_url: postUrl,
        poster_name: state.profile.full_name,
        poster_upi_id: state.profile.upi_id,
      });
      document.getElementById('poster-post-url').value = '';
      checkPostUrlNetworkHint();
      showToast(
        `Submitted! ${formatINR(created.payout_amount)} queued for verification → ${created.poster_upi_id}`
      );
      await refreshData();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // ---------------- Supabase Modal & Auth Events ----------------

  const modal = document.getElementById('supabase-modal');
  const openModal = () => {
    const status = store.getStatus();
    if (status.supabaseUrl) {
      document.getElementById('sb-url').value = status.supabaseUrl;
    }
    if (store.config.supabaseAnonKey) {
      document.getElementById('sb-anon-key').value = store.config.supabaseAnonKey;
    }
    renderConnectionStatus();
    modal.classList.remove('hidden');
  };
  const closeModal = () => modal.classList.add('hidden');

  document.getElementById('btn-open-supabase').addEventListener('click', openModal);
  document.getElementById('btn-close-supabase').addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  document.querySelectorAll('[data-modal-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.modalTab;
      document.querySelectorAll('[data-modal-tab]').forEach((t) => t.classList.toggle('active', t === tab));
      document.getElementById('modal-tab-connect').classList.toggle('hidden', target !== 'connect');
      document.getElementById('modal-tab-auth').classList.toggle('hidden', target !== 'auth');
    });
  });

  document.getElementById('supabase-connect-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-connect-sb');
    btn.disabled = true;
    try {
      const status = await store.connectSupabase(
        document.getElementById('sb-url').value,
        document.getElementById('sb-anon-key').value,
        { persist: true, source: 'browser' }
      );
      upiHydratedKey = null;
      await refreshData();
      if (status.schemaReady) {
        showToast('Connected to Supabase Live!');
        closeModal();
      } else {
        showToast('Connected! Now copy & run supabase/schema.sql in your Supabase SQL Editor.', 'warn');
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('btn-disconnect-sb').addEventListener('click', async () => {
    store.disconnectSupabase();
    upiHydratedKey = null;
    await refreshData();
    showToast('Switched to Local Preview Mode.');
  });

  document.getElementById('btn-copy-schema').addEventListener('click', copySchemaSql);
  document.getElementById('btn-banner-copy-sql').addEventListener('click', copySchemaSql);
  document.getElementById('btn-banner-recheck').addEventListener('click', async () => {
    try {
      if (store.config.supabaseUrl && store.config.supabaseAnonKey) {
        const status = await store.connectSupabase(
          store.config.supabaseUrl,
          store.config.supabaseAnonKey,
          { persist: false, source: store.config.source }
        );
        await refreshData();
        if (status.schemaReady) {
          showToast('Supabase schema verified — Live mode active!');
        } else {
          showToast('Tables still not found. Make sure you ran schema.sql in the SQL Editor.', 'warn');
        }
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Optional Supabase Email Auth
  document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await store.signIn(
        document.getElementById('auth-email').value.trim(),
        document.getElementById('auth-password').value
      );
      upiHydratedKey = null;
      await refreshData();
      showToast('Signed in with Supabase Auth!');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-auth-signup').addEventListener('click', async () => {
    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    if (!email || password.length < 6) {
      showToast('Enter a valid email and password (at least 6 characters).', 'warn');
      return;
    }
    try {
      const res = await store.signUp(email, password);
      upiHydratedKey = null;
      await refreshData();
      if (res.session) {
        showToast('Account created and signed in!');
      } else {
        showToast('Account created! Check your email if confirmation is enabled in Supabase.');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-sign-out').addEventListener('click', async () => {
    await store.signOut();
    upiHydratedKey = null;
    await refreshData();
    showToast('Signed out.');
  });
}

// ---------------- Boot ----------------

async function boot() {
  wireEvents();
  store.onChange((reason) => {
    if (reason.startsWith('realtime:') || reason === 'auth') {
      refreshData();
    } else {
      renderConnectionStatus();
    }
  });
  await store.init();
  await refreshData();
}

boot();
