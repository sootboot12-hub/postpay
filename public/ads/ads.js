import {
  PostPayStore,
  SOCIAL_NETWORKS,
  NETWORK_MAP,
  isValidHttpUrl,
} from '../supabase-store.js';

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

const state = {
  advTab: 'campaigns', // defaults to Your ads if user has ads, else New ad
  tabChosenByUser: false,
  advSubFilter: 'all',
  selectedAdvNetworks: { instagram: 120, x: 65, youtube: 240 },
  editingCampaignId: null,
  payingSubmissionId: null,
  myCampaigns: [],
  submissions: [],
  allReferralEarnings: [],
  authOpen: false,
  authContextNote: '',
  pendingAfterAuth: null,
};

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

function socialIconHtml(netId) {
  const net = NETWORK_MAP[netId];
  if (!net || !net.svgPath) return '';
  const theme = NET_THEME[netId] || { accent: '#f6f8f7' };
  return `<svg class="social-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" style="--net-accent:${escapeHtml(theme.accent)}"><path fill="currentColor" d="${net.svgPath}" /></svg>`;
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
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);
  requestAnimationFrame(() => {
    void el.offsetHeight;
    el.classList.add('is-open');
  });
  setTimeout(() => {
    el.classList.remove('is-open');
    setTimeout(() => el.remove(), 260);
  }, 2800);
}

async function copyText(text, successMsg = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    if (successMsg) showToast(successMsg);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
    if (successMsg) showToast(successMsg);
  }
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

function animatePanelReveal(el) {
  if (!el) return;
  el.classList.remove('tab-panel-enter');
  void el.offsetWidth;
  el.classList.add('tab-panel-enter');
}

function openAuthSheet({ note = '', onAuthed = null } = {}) {
  state.authOpen = true;
  state.authContextNote = note;
  state.pendingAfterAuth = typeof onAuthed === 'function' ? onAuthed : null;
  const noteEl = document.getElementById('auth-context-note');
  if (noteEl) {
    noteEl.textContent = note;
    noteEl.classList.toggle('hidden', !note);
  }
  setOverlayOpen(document.getElementById('auth-sheet'), true);
  setTimeout(() => document.getElementById('auth-username')?.focus(), 80);
}

function closeAuthSheet({ clearPending = true } = {}) {
  state.authOpen = false;
  if (clearPending) state.pendingAfterAuth = null;
  setOverlayOpen(document.getElementById('auth-sheet'), false);
}

let refreshInFlight = false;
let refreshQueued = false;
async function refreshData() {
  if (refreshInFlight) {
    refreshQueued = true;
    return;
  }
  refreshInFlight = true;
  try {
    const authed = store.isAuthenticated();
    if (!authed) {
      state.myCampaigns = [];
      state.submissions = [];
      state.allReferralEarnings = [];
      renderAll();
      return;
    }

    const myCamps = await store.listMyCampaigns();
    const myIds = myCamps.map((c) => c.id);
    const [subs, refs] = await Promise.all([
      store.listAdvertiserSubmissions(myIds, 200),
      store.listAdvertiserReferralEarnings(myIds, 200),
    ]);

    state.myCampaigns = myCamps;
    state.submissions = subs;
    state.allReferralEarnings = refs;

    if (!state.tabChosenByUser) {
      const hasPending = subs.some((s) => s.status === 'pending');
      state.advTab = hasPending ? 'payouts' : myCamps.length > 0 ? 'campaigns' : 'create';
    }
    renderAll();
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Could not load advertiser data', 'error');
  } finally {
    refreshInFlight = false;
    if (refreshQueued) {
      refreshQueued = false;
      await refreshData();
    }
  }
}

function renderAll() {
  const authed = store.isAuthenticated();
  document.getElementById('adv-login-gate')?.classList.toggle('hidden', authed);
  document.getElementById('adv-authed-content')?.classList.toggle('hidden', !authed);

  const handleEl = document.getElementById('adv-user-handle');
  if (handleEl) {
    const u = store.getUsername();
    handleEl.textContent = u ? `@${u}` : '';
  }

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
  renderAdvertiserNetworkList();
  renderBudgetLine();
  renderAdvertiserPayouts();
  renderAdvertiserCampaigns();
  requestAnimationFrame(() =>
    syncTabIndicator(document.querySelector('[data-tab-bar="advertiser"]'), true)
  );
}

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
  state.tabChosenByUser = true;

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

  renderAll();
  document.getElementById('ads-screen').scrollTop = 0;
}

function cancelEditingCampaign() {
  state.editingCampaignId = null;
  const form = document.getElementById('advertiser-form');
  form.reset();
  document.getElementById('adv-budget').value = '5000';
  state.selectedAdvNetworks = { instagram: 120, x: 65, youtube: 240 };
  renderAll();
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
        <span>Submitted post links for your ads appear here for review &amp; UPI payout.</span>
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

      const rawPoster = String(s.poster_name || 'poster').trim();
      const posterDisplay = /\s/.test(rawPoster) || rawPoster.startsWith('@') ? rawPoster : `@${rawPoster}`;

      return `
        <article class="surface-card">
          <div class="row-between">
            <span class="net-inline">
              <strong>${escapeHtml(posterDisplay)}</strong>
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
        <span>Launch your first campaign in the New ad tab.</span>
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

function wireEvents() {
  document.getElementById('btn-adv-gate-login')?.addEventListener('click', () => {
    openAuthSheet({ note: 'Continue with your username to manage your ads and payouts.' });
  });
  document.getElementById('btn-close-auth')?.addEventListener('click', () => closeAuthSheet());
  document.getElementById('auth-sheet')?.addEventListener('click', (e) => {
    if (e.target.id === 'auth-sheet') closeAuthSheet();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.authOpen) closeAuthSheet();
  });

  document.getElementById('auth-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = document.getElementById('btn-auth-submit');
    btn.disabled = true;
    btn.textContent = 'Checking...';
    try {
      const res = await store.continueWithPassword({
        username: form.username.value,
        password: form.password.value,
      });
      form.password.value = '';
      const resume = state.pendingAfterAuth;
      closeAuthSheet({ clearPending: true });
      const uname = store.getUsername();
      if (resume) {
        await resume();
      } else {
        showToast(res.mode === 'signup' ? `Account @${uname} created` : `Welcome back @${uname}`);
        await refreshData();
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Continue →';
    }
  });

  document.getElementById('btn-adv-logout')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-adv-logout');
    btn.disabled = true;
    try {
      await store.signOut();
      state.myCampaigns = [];
      state.submissions = [];
      state.allReferralEarnings = [];
      state.editingCampaignId = null;
      state.tabChosenByUser = false;
      showToast('Logged out');
      renderAll();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.querySelectorAll('[data-adv-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.advTab;
      if (state.advTab === next) return;
      state.advTab = next;
      state.tabChosenByUser = true;
      renderAll();
      animatePanelReveal(document.getElementById(`adv-panel-${next}`));
      if (next === 'payouts') refreshData();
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
    renderAll();
  });

  document.getElementById('advertiser-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;

    const doSave = async () => {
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
          state.tabChosenByUser = true;
          showToast(`Saved "${updated.title}"`);
        } else {
          const created = await store.createCampaign(payload);
          form.reset();
          document.getElementById('adv-budget').value = '5000';
          state.selectedAdvNetworks = { instagram: 120, x: 65, youtube: 240 };
          state.advTab = 'campaigns';
          state.tabChosenByUser = true;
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
      openAuthSheet({ note: 'Continue with your username to publish your ad.', onAuthed: doSave });
      return;
    }

    await doSave();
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
        await refreshData();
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
        await refreshData();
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
        await refreshData();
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

async function boot() {
  if ('serviceWorker' in navigator) {
    const regSw = () => navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
    if (document.readyState === 'complete') regSw();
    else window.addEventListener('load', regSw, { once: true });
  }
  wireEvents();
  document.addEventListener('touchstart', () => {}, { passive: true });
  window.addEventListener('resize', () =>
    syncTabIndicator(document.querySelector('[data-tab-bar="advertiser"]'), false)
  );
  if (document.fonts?.ready) {
    document.fonts.ready.then(() =>
      syncTabIndicator(document.querySelector('[data-tab-bar="advertiser"]'), false)
    );
  }

  store.onChange((reason) => {
    if (reason === 'auth' && !state.pendingAfterAuth) {
      refreshData();
    } else if (reason.startsWith('realtime:')) {
      refreshData();
    }
  });

  await store.init();
  await refreshData();
}

boot();
