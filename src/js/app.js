import '../css/styles.css';
import { icon } from './icons.js';
import {
  PRESET_LOCATIONS,
  SAMPLE_FOOD_PHOTOS,
  TEST_ACCOUNTS_DIRECTORY
} from './seedData.js';
import {
  loadState,
  saveState,
  resetState,
  getCurrentUser,
  loginUser,
  logoutUser,
  registerUser,
  setMemberApproval,
  createDonation,
  acceptDonation,
  markDonationPickedUp,
  submitDonorRating,
  getDonorStats,
  getMemberStats,
  getPlatformStats,
  getRatingForDonation,
  filterDonations,
  buildGoogleMapsUrl
} from './store.js';
import {
  getSavedSupabaseConfig,
  saveSupabaseConfig,
  clearSupabaseConfig,
  testSupabaseConnection
} from './supabaseClient.js';
import { destroyMap, renderFeedMap, renderPickerMap, renderSinglePinMap } from './map.js';

const CATEGORIES = ['All', 'Cooked Meals', 'Bakery', 'Produce', 'Pantry', 'Beverages'];
const DIETARY_OPTIONS = ['Vegetarian', 'Vegan', 'Gluten-Free', 'Halal', 'Freshly Cooked', 'Sealed Packs', 'Eco Packed'];
const RATING_TAGS = ['Fresh & Tasty', 'Exact GPS Pin', 'On-Time Pickup', 'Hygienic Packing', 'Generous Portion'];

let state = loadState();

// Ephemeral UI State
const ui = {
  authRole: 'donor',       // 'donor' | 'member' | 'admin'
  authMode: 'login',       // 'login' | 'register'
  authError: '',
  authSuccess: '',
  activeTab: 'home',       // 'home' | 'mine' | 'admin'
  feedView: 'grid',        // 'grid' | 'map'
  searchQuery: '',
  categoryFilter: 'All',
  statusFilter: 'all',
  spotlightIndex: 0,
  spotlightDismissed: false,
  modal: null,             // null | { type: 'donate' | 'pickup' | 'rate' | 'cloud' | 'detail', ... }
  donateDraft: null,
  rateDraft: { donationId: null, stars: 5, comment: '', selectedTags: [] },
  cameraStream: null,
  cameraActive: false,
  pickerMapHandle: null
};

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function defaultPickupDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatReadableDate(dateStr) {
  if (!dateStr) return 'Today';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

function formatTime12h(timeStr) {
  if (!timeStr || !timeStr.includes(':')) return timeStr || '';
  const [hStr, mStr] = timeStr.split(':');
  let h = Number.parseInt(hStr, 10);
  if (Number.isNaN(h)) return timeStr;
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${mStr} ${suffix}`;
}

function timeAgo(iso) {
  if (!iso) return 'just now';
  const diffMin = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.round(diffHr / 24)}d ago`;
}

function persist() {
  saveState(state);
}

function stopCamera() {
  if (ui.cameraStream) {
    ui.cameraStream.getTracks().forEach((t) => t.stop());
    ui.cameraStream = null;
  }
  ui.cameraActive = false;
}

function showToast({ title, text, tone = 'primary', actionLabel = null, onAction = null, duration = 6000 }) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${tone}`;
  el.innerHTML = `
    <div style="margin-top:2px;color:var(--${tone === 'primary' ? 'primary' : tone});">
      ${icon(tone === 'danger' ? 'alert' : tone === 'gold' ? 'shield' : tone === 'accent' ? 'mapPin' : 'checkCircle', 18)}
    </div>
    <div class="toast-body">
      <div class="toast-title">${esc(title)}</div>
      <div class="toast-text">${esc(text)}</div>
      ${actionLabel ? `<button type="button" class="btn btn-soft btn-sm" style="margin-top:8px;">${esc(actionLabel)}</button>` : ''}
    </div>
    <button type="button" class="toast-close" aria-label="Dismiss notification">${icon('x', 16)}</button>
  `;
  const remove = () => {
    if (el.parentNode) el.parentNode.removeChild(el);
  };
  el.querySelector('.toast-close')?.addEventListener('click', remove);
  if (actionLabel && onAction) {
    el.querySelector('button.btn')?.addEventListener('click', () => {
      onAction();
      remove();
    });
  }
  root.appendChild(el);
  if (duration > 0) setTimeout(remove, duration);
}

function triggerDonationPopupToast(donation) {
  if (!donation) return;
  showToast({
    title: `Live Food Pop-Up: ${donation.title}`,
    text: `${donation.servings} servings · Pickup by ${formatReadableDate(donation.pickupDate)} ${formatTime12h(donation.pickupTime)} · GPS: ${donation.addressLabel} (${donation.lat}, ${donation.lng})`,
    tone: 'accent',
    actionLabel: 'View GPS & Details',
    onAction: () => openPickupModal(donation.id),
    duration: 9000
  });
}

function initDonateDraft() {
  const user = getCurrentUser(state);
  const preset = PRESET_LOCATIONS[0];
  ui.donateDraft = {
    title: '',
    category: 'Cooked Meals',
    servings: 6,
    quantityLabel: '6 Meal Packs',
    description: '',
    pickupDate: defaultPickupDate(),
    pickupTime: '19:30',
    addressLabel: user?.neighborhood || preset.label,
    lat: preset.lat,
    lng: preset.lng,
    imageUrl: SAMPLE_FOOD_PHOTOS[0].url,
    dietaryTags: ['Vegetarian', 'Freshly Cooked'],
    allergens: 'None declared',
    storageNote: 'Keep sealed in clean food-grade box',
    error: ''
  };
}

function openDonateModal() {
  stopCamera();
  initDonateDraft();
  ui.modal = { type: 'donate' };
  render();
}

function openPickupModal(donationId) {
  stopCamera();
  ui.modal = { type: 'pickup', donationId };
  render();
}

function openRateModal(donationId) {
  stopCamera();
  ui.rateDraft = { donationId, stars: 5, comment: '', selectedTags: ['Fresh & Tasty'] };
  ui.modal = { type: 'rate', donationId };
  render();
}

function openCloudModal() {
  stopCamera();
  ui.modal = { type: 'cloud' };
  render();
}

function closeModal() {
  stopCamera();
  destroyMap('picker-map');
  destroyMap('pickup-map');
  ui.pickerMapHandle = null;
  ui.modal = null;
  renderModal();
}

function handleQuickLogin(testId) {
  const account = state.users.find((u) => u.testId === testId);
  if (!account) return;
  const res = loginUser(state, { identifier: account.testId, passcode: account.passcode });
  if (!res.ok) return;
  persist();
  ui.authError = '';
  ui.authSuccess = '';
  ui.spotlightDismissed = false;
  ui.activeTab = account.role === 'admin' ? 'admin' : 'home';
  render();

  const avail = state.donations.find((d) => d.status === 'available');
  if (avail && account.role !== 'admin') {
    setTimeout(() => triggerDonationPopupToast(avail), 250);
  } else {
    const pStats = getPlatformStats(state);
    showToast({
      title: `Signed in as ${account.fullName} (${account.testId})`,
      text: account.role === 'admin'
        ? `${pStats.pendingMembers} member approvals waiting in your queue.`
        : 'Welcome back to ShareBite!',
      tone: 'primary'
    });
  }
}

/* ============================================================
   Rendering — Auth / Landing Screen
   ============================================================ */

function renderAuthView() {
  const stats = getPlatformStats(state);
  const cloudCfg = getSavedSupabaseConfig();
  const roleDesc =
    ui.authRole === 'donor'
      ? 'Share fresh surplus meals with GPS pickup pins & photos.'
      : ui.authRole === 'member'
      ? 'Claim nearby food donations, get directions, and rate donors.'
      : 'Approve pending member IDs & manage all community data.';

  return `
    <main class="auth-page">
      <section class="auth-hero">
        <img src="/images/hero-sharing.jpg" alt="Neighborhood food sharing table with packed meals and fresh bread" class="auth-hero-img" />
        <div class="auth-hero-overlay"></div>

        <div class="auth-hero-inner">
          <div class="brand-mark">
            <span class="brand-icon on-dark">${icon('leaf', 20)}</span>
            <span>ShareBite</span>
          </div>

          <div class="auth-hero-copy">
            <h1>Fresh surplus meals, connected by live GPS.</h1>
            <p>
              Neighbors, home kitchens, and bakeries share ready-to-eat food in minutes.
              Every pickup includes a photo, deadline date and time, verified member ID approval, and donor ratings.
            </p>
            <div class="hero-features">
              <div class="hero-feature">${icon('camera', 17)} Photo &amp; live camera upload</div>
              <div class="hero-feature">${icon('mapPin', 17)} Exact GPS pickup coordinates</div>
              <div class="hero-feature">${icon('shield', 17)} Admin-verified member IDs</div>
              <div class="hero-feature">${icon('star', 17)} Community donor ratings</div>
            </div>
          </div>
        </div>

        <div class="hero-stats-strip">
          <div>
            <div class="hero-stat-val">${stats.totalServings}+</div>
            <div class="hero-stat-label">Servings Shared</div>
          </div>
          <div>
            <div class="hero-stat-val">${stats.availableDonations}</div>
            <div class="hero-stat-label">Live Pop-Ups Now</div>
          </div>
          <div>
            <div class="hero-stat-val">${stats.co2SavedKg} kg</div>
            <div class="hero-stat-label">Food Waste CO₂ Saved</div>
          </div>
          <div>
            <div class="hero-stat-val">${stats.pendingMembers}</div>
            <div class="hero-stat-label">Pending Approvals</div>
          </div>
        </div>
      </section>

      <section class="auth-panel">
        <div class="auth-card">
          <div class="auth-card-head">
            <div>
              <h2>${ui.authMode === 'login' ? 'Sign in to portal' : 'Create account'}</h2>
              <p>${esc(roleDesc)}</p>
            </div>
            <button type="button" class="cloud-pill" data-action="open-cloud" title="Configure Supabase / Vercel">
              <span class="cloud-dot ${cloudCfg ? 'connected' : ''}"></span>
              ${cloudCfg ? 'Supabase' : 'Local Demo'}
            </button>
          </div>

          <div class="role-tabs" role="tablist" aria-label="Select portal role">
            <button type="button" id="role-tab-donor" class="role-tab ${ui.authRole === 'donor' ? 'active' : ''}" data-auth-role="donor">
              ${icon('heart', 15)} Donor
            </button>
            <button type="button" id="role-tab-member" class="role-tab ${ui.authRole === 'member' ? 'active' : ''}" data-auth-role="member">
              ${icon('user', 15)} Member
            </button>
            <button type="button" id="role-tab-admin" class="role-tab ${ui.authRole === 'admin' ? 'active' : ''}" data-auth-role="admin">
              ${icon('shield', 15)} Admin
            </button>
          </div>

          ${
            ui.authRole !== 'admin'
              ? `
            <div class="auth-mode-switch">
              <button type="button" class="auth-mode-btn ${ui.authMode === 'login' ? 'active' : ''}" data-auth-mode="login">Sign In</button>
              <button type="button" class="auth-mode-btn ${ui.authMode === 'register' ? 'active' : ''}" data-auth-mode="register">Register New ${ui.authRole === 'donor' ? 'Donor' : 'Member'}</button>
            </div>
          `
              : ''
          }

          ${ui.authError ? `<div class="form-error" role="alert">${esc(ui.authError)}</div>` : ''}
          ${ui.authSuccess ? `<div class="form-success">${esc(ui.authSuccess)}</div>` : ''}

          ${
            ui.authMode === 'login' || ui.authRole === 'admin'
              ? `
            <form id="login-form">
              <div class="form-group">
                <label class="form-label" for="login-identifier">Test ID or Email</label>
                <input
                  id="login-identifier"
                  name="identifier"
                  type="text"
                  class="form-input"
                  placeholder="${ui.authRole === 'donor' ? 'DONOR-101' : ui.authRole === 'member' ? 'MEMBER-201' : 'ADMIN-001'}"
                  value="${ui.authRole === 'donor' ? 'DONOR-101' : ui.authRole === 'member' ? 'MEMBER-201' : 'ADMIN-001'}"
                  required
                />
              </div>
              <div class="form-group">
                <label class="form-label" for="login-passcode">Passcode</label>
                <input
                  id="login-passcode"
                  name="passcode"
                  type="password"
                  class="form-input"
                  placeholder="Enter passcode"
                  value="${ui.authRole === 'donor' ? 'donor123' : ui.authRole === 'member' ? 'member123' : 'admin123'}"
                  required
                />
              </div>
              <button type="submit" id="login-submit-btn" class="btn btn-primary btn-lg btn-block">
                Enter ${ui.authRole === 'donor' ? 'Donor' : ui.authRole === 'member' ? 'Member' : 'Admin Approver'} Portal
              </button>
            </form>
          `
              : `
            <form id="register-form">
              <div class="form-group">
                <label class="form-label" for="reg-name">Full Name</label>
                <input id="reg-name" name="fullName" class="form-input" placeholder="e.g. Karthik Rao" required />
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label" for="reg-email">Email</label>
                  <input id="reg-email" name="email" type="email" class="form-input" placeholder="you@example.com" required />
                </div>
                <div class="form-group">
                  <label class="form-label" for="reg-pass">Passcode</label>
                  <input id="reg-pass" name="passcode" type="password" class="form-input" placeholder="Min 4 chars" required />
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label" for="reg-org">Organization / Home</label>
                  <input id="reg-org" name="organization" class="form-input" placeholder="Optional" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="reg-hood">Neighborhood</label>
                  <input id="reg-hood" name="neighborhood" class="form-input" placeholder="e.g. Indiranagar" />
                </div>
              </div>
              <div class="form-group">
                <label class="form-label" for="reg-phone">Phone (for pickup coordination)</label>
                <input id="reg-phone" name="phone" class="form-input" placeholder="+91 98xxx xxxxx" />
              </div>
              ${
                ui.authRole === 'member'
                  ? `<p class="form-caption" style="color:var(--gold);font-weight:600;">Note: New members stay Pending until approved by Admin (Test ID: ADMIN-001).</p>`
                  : ''
              }
              <button type="submit" id="register-submit-btn" class="btn btn-primary btn-lg btn-block">
                Create ${ui.authRole === 'donor' ? 'Donor' : 'Member'} Account
              </button>
            </form>
          `
          }

          <div class="test-ids-box">
            <div class="test-ids-title">
              <span>One-Click Test IDs (All Portals)</span>
              <span>Instant preview</span>
            </div>
            <div class="test-id-grid">
              ${TEST_ACCOUNTS_DIRECTORY.map(
                (acc) => `
                <button type="button" class="test-id-btn" data-quick-login="${esc(acc.testId)}">
                  <strong>${esc(acc.testId)} · ${esc(acc.label)}</strong>
                  <span>${esc(acc.name)} (${esc(acc.passcode)})</span>
                </button>
              `
              ).join('')}
            </div>
          </div>
        </div>
      </section>
    </main>
  `;
}

/* ============================================================
   Rendering — Logged-in Navbar & Top-Left Profile Card
   ============================================================ */

function renderNavbar(user) {
  const pStats = getPlatformStats(state);
  const cloudCfg = getSavedSupabaseConfig();
  const availCount = pStats.availableDonations;

  return `
    <header class="navbar">
      <div class="navbar-inner">
        <a href="#home" class="brand-mark" data-nav-tab="home" style="text-decoration:none;color:var(--ink);">
          <span class="brand-icon">${icon('leaf', 19)}</span>
          <span>ShareBite</span>
        </a>

        <nav class="nav-links" aria-label="Main navigation">
          <button type="button" class="nav-link ${ui.activeTab === 'home' ? 'active' : ''}" data-nav-tab="home">
            ${icon('grid', 15)} Home Feed
          </button>
          <button type="button" class="nav-link ${ui.activeTab === 'mine' ? 'active' : ''}" data-nav-tab="mine">
            ${icon(user.role === 'donor' ? 'package' : 'heart', 15)}
            ${user.role === 'donor' ? 'My Donations' : user.role === 'member' ? 'My Pickups' : 'All Donations'}
          </button>
          ${
            user.role === 'admin'
              ? `
            <button type="button" class="nav-link ${ui.activeTab === 'admin' ? 'active' : ''}" data-nav-tab="admin">
              ${icon('shield', 15)} Approvals (${pStats.pendingMembers})
            </button>
          `
              : ''
          }
        </nav>

        <div class="nav-actions">
          <button type="button" class="cloud-pill" data-action="open-cloud" title="Supabase, Vercel & GitHub setup">
            <span class="cloud-dot ${cloudCfg ? 'connected' : ''}"></span>
            <span>${cloudCfg ? 'Synced' : 'Cloud Setup'}</span>
          </button>
          <button type="button" class="icon-btn" data-action="trigger-popup" title="Show live food donation pop-up">
            ${icon('bell', 18)}
            ${availCount > 0 ? `<span class="badge-dot">${availCount}</span>` : ''}
          </button>
          ${
            user.role === 'donor'
              ? `
            <button type="button" id="nav-donate-btn" class="btn btn-primary btn-sm" data-action="open-donate">
              ${icon('plus', 15)} Donate Food
            </button>
          `
              : ''
          }
          <button type="button" id="logout-btn" class="btn btn-secondary btn-sm" data-action="logout">
            ${icon('logout', 14)} Switch ID
          </button>
        </div>
      </div>
    </header>
  `;
}

function renderTopLeftProfile(user) {
  const donorStats = getDonorStats(state, user.testId);
  const memberStats = getMemberStats(state, user.testId);
  const platformStats = getPlatformStats(state);

  const roleBadgeLabel =
    user.role === 'donor' ? 'Verified Donor' : user.role === 'admin' ? 'Admin Approver' : 'Community Member';

  const statusBadge =
    user.role === 'member'
      ? `<span class="badge badge-${esc(user.approvalStatus)}">${
          user.approvalStatus === 'approved'
            ? icon('checkCircle', 12) + ' Approved'
            : user.approvalStatus === 'pending'
            ? icon('clock', 12) + ' Pending Approval'
            : icon('alert', 12) + ' Rejected'
        }</span>`
      : `<span class="badge badge-role-${esc(user.role)}">${icon('shield', 12)} ${roleBadgeLabel}</span>`;

  let statsBlock = '';
  let primaryCta = '';

  if (user.role === 'donor') {
    statsBlock = `
      <div class="stat-highlight">
        <div>
          <div class="stat-highlight-label">Food Items Donated</div>
          <div style="font-size:0.78rem;color:var(--primary);font-weight:600;margin-top:2px;">${donorStats.totalServings} total servings shared</div>
        </div>
        <div class="stat-highlight-value" id="donor-items-count">${donorStats.totalItemsDonated}</div>
      </div>
      <div class="profile-mini-stats">
        <div class="mini-stat">
          <div class="mini-stat-value">${donorStats.activeCount}</div>
          <div class="mini-stat-label">Active Now</div>
        </div>
        <div class="mini-stat">
          <div class="mini-stat-value">${donorStats.completedCount}</div>
          <div class="mini-stat-label">Picked Up</div>
        </div>
        <div class="mini-stat">
          <div class="mini-stat-value">${donorStats.ratingCount ? `${donorStats.avgRating} ★` : 'New'}</div>
          <div class="mini-stat-label">${donorStats.ratingCount} Rating${donorStats.ratingCount === 1 ? '' : 's'}</div>
        </div>
        <div class="mini-stat">
          <div class="mini-stat-value">${donorStats.acceptedCount}</div>
          <div class="mini-stat-label">Awaiting Pickup</div>
        </div>
      </div>
    `;
    primaryCta = `
      <button type="button" id="sidebar-donate-btn" class="btn btn-primary btn-block" data-action="open-donate">
        ${icon('camera', 16)} Donate Food Item
      </button>
    `;
  } else if (user.role === 'member') {
    statsBlock = `
      <div class="stat-highlight accent">
        <div>
          <div class="stat-highlight-label">Food Items Claimed</div>
          <div style="font-size:0.78rem;color:var(--accent);font-weight:600;margin-top:2px;">${memberStats.totalServingsReceived} servings received</div>
        </div>
        <div class="stat-highlight-value" id="member-items-count">${memberStats.totalClaimed}</div>
      </div>
      <div class="profile-mini-stats">
        <div class="mini-stat">
          <div class="mini-stat-value">${memberStats.awaitingPickup}</div>
          <div class="mini-stat-label">Awaiting Pickup</div>
        </div>
        <div class="mini-stat">
          <div class="mini-stat-value">${memberStats.ratingsGiven}</div>
          <div class="mini-stat-label">Donors Rated</div>
        </div>
      </div>
    `;
    primaryCta = `
      <button type="button" class="btn btn-accent btn-block" data-nav-tab="mine">
        ${icon('mapPin', 16)} View My Pickups
      </button>
    `;
  } else {
    statsBlock = `
      <div class="stat-highlight gold">
        <div>
          <div class="stat-highlight-label">Pending Approvals</div>
          <div style="font-size:0.78rem;color:#8a5c14;font-weight:600;margin-top:2px;">Members awaiting ID review</div>
        </div>
        <div class="stat-highlight-value" id="admin-pending-count">${platformStats.pendingMembers}</div>
      </div>
      <div class="profile-mini-stats">
        <div class="mini-stat">
          <div class="mini-stat-value">${platformStats.approvedMembers}</div>
          <div class="mini-stat-label">Approved Members</div>
        </div>
        <div class="mini-stat">
          <div class="mini-stat-value">${platformStats.totalDonors}</div>
          <div class="mini-stat-label">Active Donors</div>
        </div>
      </div>
    `;
    primaryCta = `
      <button type="button" class="btn btn-primary btn-block" data-nav-tab="admin">
        ${icon('shield', 16)} Review Member Queue
      </button>
    `;
  }

  return `
    <aside class="sidebar" aria-label="Profile and donation summary">
      <section class="profile-card" id="top-left-profile">
        <div class="profile-top">
          <div class="avatar ${esc(user.role)}">${esc(user.avatarInitials || 'SB')}</div>
          <div>
            <div class="profile-name">${esc(user.fullName)}</div>
            <div class="profile-id">ID: ${esc(user.testId)}</div>
          </div>
        </div>
        <div style="margin-bottom:10px;">${statusBadge}</div>

        <div class="profile-meta">
          <div class="profile-meta-row">${icon('building', 14)} <span>${esc(user.organization || 'Community Member')}</span></div>
          <div class="profile-meta-row">${icon('mapPin', 14)} <span>${esc(user.neighborhood || 'Bengaluru')}</span></div>
          <div class="profile-meta-row">${icon('phone', 14)} <span>${esc(user.phone || 'Not shared')}</span></div>
        </div>

        ${statsBlock}
        ${primaryCta}
      </section>

      <section class="sidebar-tip-card">
        <h4>${icon('users', 15)} Switch Test Portal</h4>
        <div class="quick-switch-list">
          ${TEST_ACCOUNTS_DIRECTORY.map(
            (acc) => `
            <button type="button" class="quick-switch-btn ${user.testId === acc.testId ? 'current' : ''}" data-quick-login="${esc(acc.testId)}">
              <span>${esc(acc.label)}</span>
              <span style="font-size:0.72rem;opacity:0.85;">${esc(acc.testId)}</span>
            </button>
          `
          ).join('')}
        </div>
        <button type="button" class="btn btn-ghost btn-sm btn-block" style="margin-top:8px;" data-action="reset-demo">
          ${icon('refresh', 13)} Reset Demo Data
        </button>
      </section>
    </aside>
  `;
}

/* ============================================================
   Rendering — Live Pop-Up Spotlight & Cards
   ============================================================ */

function renderPopupBanner(user) {
  if (ui.spotlightDismissed) return '';
  const available = state.donations.filter((d) => d.status === 'available');
  if (!available.length) return '';
  const idx = ui.spotlightIndex % available.length;
  const d = available[idx];
  const donorStats = getDonorStats(state, d.donorTestId);

  return `
    <section class="popup-banner" aria-label="Live food donation pop-up">
      <img src="${esc(d.imageUrl)}" alt="${esc(d.title)}" class="popup-banner-img" />
      <div>
        <div class="popup-kicker">
          ${icon('bell', 13)} Live Food Pop-Up (${idx + 1} of ${available.length}) · Posted ${timeAgo(d.createdAt)}
        </div>
        <h2>${esc(d.title)}</h2>
        <div class="popup-meta">
          <span>${icon('package', 14)} <strong>${esc(d.quantityLabel)}</strong></span>
          <span>${icon('calendar', 14)} Pickup by ${formatReadableDate(d.pickupDate)}, ${formatTime12h(d.pickupTime)}</span>
          <span>${icon('mapPin', 14)} ${esc(d.addressLabel)} (<strong>${d.lat}, ${d.lng}</strong>)</span>
          <span>${icon('star', 14)} ${esc(d.donorName)}${donorStats.ratingCount ? ` · ${donorStats.avgRating}★` : ''}</span>
        </div>
      </div>
      <div class="popup-banner-actions">
        ${
          user.role === 'member'
            ? `<button type="button" class="btn btn-accent btn-sm" data-action="accept-donation" data-id="${esc(d.id)}">${icon('check', 14)} Accept Now</button>`
            : `<button type="button" class="btn btn-primary btn-sm" data-action="open-pickup" data-id="${esc(d.id)}">${icon('mapPin', 14)} View GPS Pin</button>`
        }
        <div style="display:flex;gap:6px;">
          ${
            available.length > 1
              ? `<button type="button" class="btn btn-secondary btn-sm" style="flex:1;" data-action="next-spotlight">Next Pop-Up</button>`
              : ''
          }
          <button type="button" class="btn btn-ghost btn-sm" data-action="dismiss-spotlight" aria-label="Dismiss pop-up">${icon('x', 15)}</button>
        </div>
      </div>
    </section>
  `;
}

function renderDonationCard(d, user) {
  const donorStats = getDonorStats(state, d.donorTestId);
  const existingRating = getRatingForDonation(state, d.id);
  const isOwner = user.testId === d.donorTestId;
  const isClaimer = user.testId === d.acceptedByTestId;

  const statusText =
    d.status === 'available' ? 'Available' : d.status === 'accepted' ? 'Accepted' : 'Picked Up';

  let actionsHtml = '';
  if (d.status === 'available') {
    if (user.role === 'member') {
      actionsHtml = `
        <button type="button" class="btn btn-primary btn-sm" data-action="accept-donation" data-id="${esc(d.id)}">
          ${icon('check', 14)} Accept Donation
        </button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="open-pickup" data-id="${esc(d.id)}">
          ${icon('mapPin', 14)} GPS
        </button>
      `;
    } else {
      actionsHtml = `
        <button type="button" class="btn btn-soft btn-sm" data-action="open-pickup" data-id="${esc(d.id)}">
          ${icon('mapPin', 14)} View GPS &amp; Code
        </button>
      `;
    }
  } else if (d.status === 'accepted') {
    if (isClaimer) {
      actionsHtml = `
        <button type="button" class="btn btn-primary btn-sm" data-action="open-pickup" data-id="${esc(d.id)}">
          ${icon('navigation', 14)} Pickup GPS &amp; Code
        </button>
        <button type="button" class="btn btn-accent btn-sm" data-action="open-rate" data-id="${esc(d.id)}">
          ${icon('star', 14)} Rate Donor
        </button>
      `;
    } else if (isOwner || user.role === 'admin') {
      actionsHtml = `
        <button type="button" class="btn btn-soft btn-sm" data-action="open-pickup" data-id="${esc(d.id)}">
          ${icon('mapPin', 14)} Handoff Details
        </button>
        <button type="button" class="btn btn-primary btn-sm" data-action="mark-picked" data-id="${esc(d.id)}">
          ${icon('checkCircle', 14)} Confirm Picked Up
        </button>
      `;
    } else {
      actionsHtml = `<span class="tag-chip">Claimed by ${esc(d.acceptedByName || 'Member')}</span>`;
    }
  } else {
    if (isClaimer && !existingRating) {
      actionsHtml = `
        <button type="button" class="btn btn-accent btn-sm" data-action="open-rate" data-id="${esc(d.id)}">
          ${icon('star', 14)} Rate ${esc(d.donorName)}
        </button>
      `;
    } else if (existingRating) {
      actionsHtml = `
        <span class="badge badge-approved">${icon('star', 12)} Rated ${existingRating.stars}/5 ★</span>
        <button type="button" class="btn btn-ghost btn-sm" data-action="open-pickup" data-id="${esc(d.id)}">Details</button>
      `;
    } else {
      actionsHtml = `
        <button type="button" class="btn btn-secondary btn-sm" data-action="open-pickup" data-id="${esc(d.id)}">
          ${icon('mapPin', 14)} Pickup Record
        </button>
      `;
    }
  }

  return `
    <article class="donation-card" data-donation-id="${esc(d.id)}">
      <div class="card-media">
        <img src="${esc(d.imageUrl)}" alt="${esc(d.title)}" loading="lazy" />
        <div class="card-media-top">
          <span class="badge badge-${esc(d.status)}">${statusText}</span>
          <span class="servings-pill">${esc(d.quantityLabel)}</span>
        </div>
      </div>

      <div class="card-body">
        <div class="card-donor-row">
          <span><strong>${esc(d.donorName)}</strong> · ${esc(d.category)}</span>
          <span class="rating-inline" title="Donor average rating">
            ${icon('star', 13)}
            ${donorStats.ratingCount ? `${donorStats.avgRating} (${donorStats.ratingCount})` : 'New'}
          </span>
        </div>

        <h3 class="card-title">${esc(d.title)}</h3>
        <p class="card-desc">${esc(d.description)}</p>

        <div class="card-details">
          <div class="detail-line">
            ${icon('calendar', 14)}
            <div>
              <strong>Pickup by: ${formatReadableDate(d.pickupDate)} at ${formatTime12h(d.pickupTime)}</strong>
            </div>
          </div>
          <div class="detail-line">
            ${icon('mapPin', 14)}
            <div>
              <div>${esc(d.addressLabel)}</div>
              <div class="muted">GPS: ${d.lat}, ${d.lng}</div>
            </div>
          </div>
        </div>

        <div class="card-tags">
          ${(d.dietaryTags || []).slice(0, 3).map((t) => `<span class="tag-chip">${esc(t)}</span>`).join('')}
        </div>

        <div class="card-footer">
          ${actionsHtml}
        </div>
      </div>
    </article>
  `;
}

/* ============================================================
   Rendering — Main Views (Home Feed / My Portal / Admin Portal)
   ============================================================ */

function renderHomeFeed(user) {
  const filtered = filterDonations(state.donations, {
    query: ui.searchQuery,
    category: ui.categoryFilter,
    status: ui.statusFilter
  });

  const pendingBanner =
    user.role === 'member' && user.approvalStatus !== 'approved'
      ? `
    <div class="pending-alert" id="pending-member-banner">
      <div style="display:flex;gap:12px;align-items:flex-start;">
        ${icon('clock', 20)}
        <div>
          <strong>Account Status: ${user.approvalStatus === 'pending' ? 'Pending Admin Approval' : 'Approval Rejected'}</strong>
          <p>You can browse live donations and GPS pins, but you cannot accept food until Admin approves <strong>${esc(user.testId)}</strong>. Switch to <strong>ADMIN-001</strong> in the sidebar to approve this ID.</p>
        </div>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" data-quick-login="ADMIN-001">Open Admin</button>
    </div>
  `
      : '';

  return `
    ${pendingBanner}
    ${renderPopupBanner(user)}

    <div class="section-header">
      <div>
        <h1>Community Food Pop-Ups</h1>
        <p>Fresh donations posted near you with exact pickup deadline dates, times, and GPS coordinates.</p>
      </div>
      ${
        user.role === 'donor'
          ? `<button type="button" class="btn btn-primary" data-action="open-donate">${icon('plus', 16)} Post New Donation</button>`
          : ''
      }
    </div>

    <div class="toolbar">
      <div class="search-wrap">
        ${icon('search', 16)}
        <input
          id="feed-search"
          type="search"
          class="form-input"
          placeholder="Search meals, neighborhood, donor..."
          value="${esc(ui.searchQuery)}"
        />
      </div>

      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <select id="status-filter" class="form-select" style="width:auto;padding:8px 12px;font-size:0.84rem;" aria-label="Filter by status">
          <option value="all" ${ui.statusFilter === 'all' ? 'selected' : ''}>All Statuses</option>
          <option value="available" ${ui.statusFilter === 'available' ? 'selected' : ''}>Available</option>
          <option value="accepted" ${ui.statusFilter === 'accepted' ? 'selected' : ''}>Accepted</option>
          <option value="picked_up" ${ui.statusFilter === 'picked_up' ? 'selected' : ''}>Picked Up</option>
        </select>

        <div class="view-toggle" role="group" aria-label="Toggle feed or map view">
          <button type="button" class="${ui.feedView === 'grid' ? 'active' : ''}" data-feed-view="grid">${icon('grid', 14)} Feed</button>
          <button type="button" class="${ui.feedView === 'map' ? 'active' : ''}" data-feed-view="map">${icon('map', 14)} GPS Map</button>
        </div>
      </div>
    </div>

    <div class="chip-row" aria-label="Filter by food category">
      ${CATEGORIES.map(
        (cat) => `
        <button type="button" class="filter-chip ${ui.categoryFilter === cat ? 'active' : ''}" data-category="${esc(cat)}">
          ${esc(cat)}
        </button>
      `
      ).join('')}
    </div>

    ${
      ui.feedView === 'map'
        ? `
      <div class="map-card">
        <div class="map-header">
          <div>
            <strong>Live GPS Donation Map</strong>
            <div style="font-size:0.8rem;color:var(--ink-muted);">Showing ${filtered.length} donation pin${filtered.length === 1 ? '' : 's'} — click any marker to view photo, pickup time &amp; accept.</div>
          </div>
          <div style="display:flex;gap:8px;font-size:0.76rem;font-weight:700;">
            <span class="badge badge-available">● Available</span>
            <span class="badge badge-accepted">● Accepted</span>
            <span class="badge badge-picked_up">● Picked Up</span>
          </div>
        </div>
        <div id="feed-map" class="map-canvas"></div>
      </div>
    `
        : ''
    }

    ${
      filtered.length === 0
        ? `
      <div class="empty-state">
        <h3>No food donations match your filters</h3>
        <p>Try clearing your search or switching back to "All" categories.</p>
      </div>
    `
        : `
      <div class="donations-grid">
        ${filtered.map((d) => renderDonationCard(d, user)).join('')}
      </div>
    `
    }
  `;
}

function renderMyPortalView(user) {
  let items = state.donations;
  let heading = 'All Community Donations';
  let sub = 'Complete history of food shared and claimed across ShareBite.';

  if (user.role === 'donor') {
    items = state.donations.filter((d) => d.donorTestId === user.testId);
    heading = 'My Donated Food Items & Ratings';
    sub = `You have posted ${items.length} food item${items.length === 1 ? '' : 's'}. Track pickups and read reviews from members.`;
  } else if (user.role === 'member') {
    items = state.donations.filter((d) => d.acceptedByTestId === user.testId);
    heading = 'My Accepted Pickups';
    sub = 'Open any card to see the donor GPS location, 4-digit pickup code, and rate your experience.';
  }

  const donorRatings =
    user.role === 'donor' ? state.ratings.filter((r) => r.donorTestId === user.testId) : [];

  return `
    <div class="section-header">
      <div>
        <h1>${heading}</h1>
        <p>${sub}</p>
      </div>
      ${
        user.role === 'donor'
          ? `<button type="button" class="btn btn-primary" data-action="open-donate">${icon('plus', 16)} Donate Another Item</button>`
          : ''
      }
    </div>

    ${
      items.length === 0
        ? `
      <div class="empty-state">
        <h3>${user.role === 'donor' ? 'You have not donated yet' : 'No accepted pickups yet'}</h3>
        <p>${user.role === 'donor' ? 'Click "Donate Food Item" to upload a photo, select pickup date/time, and drop a GPS pin.' : 'Browse the Home Feed to accept an available donation nearby.'}</p>
      </div>
    `
        : `
      <div class="donations-grid">
        ${items.map((d) => renderDonationCard(d, user)).join('')}
      </div>
    `
    }

    ${
      user.role === 'donor'
        ? `
      <section class="panel">
        <div class="panel-head">
          <h2>Member Reviews &amp; Ratings (${donorRatings.length})</h2>
        </div>
        ${
          donorRatings.length === 0
            ? `<p style="color:var(--ink-secondary);">Ratings from satisfied members will appear here after pickups are completed.</p>`
            : `
          <div class="approval-list">
            ${donorRatings
              .map(
                (r) => `
              <div class="approval-item">
                <div>
                  <div style="font-weight:700;display:flex;align-items:center;gap:8px;">
                    <span>${esc(r.memberName)}</span>
                    <span class="badge badge-pending">${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)} ${r.stars}/5</span>
                  </div>
                  <p style="font-size:0.88rem;color:var(--ink-secondary);margin-top:4px;">"${esc(r.comment || 'Smooth pickup!')}"</p>
                </div>
                <span style="font-size:0.78rem;color:var(--ink-muted);">${timeAgo(r.createdAt)}</span>
              </div>
            `
              )
              .join('')}
          </div>
        `
        }
      </section>
    `
        : ''
    }
  `;
}

function renderAdminPortalView() {
  const stats = getPlatformStats(state);
  const members = state.users.filter((u) => u.role === 'member');
  const pendingMembers = members.filter((u) => u.approvalStatus === 'pending');

  return `
    <div class="section-header">
      <div>
        <h1>Admin Approval &amp; Data Center</h1>
        <p>Verify pending member IDs, audit donations &amp; ratings, and monitor platform impact.</p>
      </div>
      <button type="button" class="btn btn-secondary" data-action="open-cloud">
        ${icon('cloud', 16)} Connect Supabase / Vercel
      </button>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Pending Members</div>
        <div class="kpi-value" style="color:var(--gold);">${stats.pendingMembers}</div>
        <div class="kpi-sub">Waiting for ID approval</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Approved Members</div>
        <div class="kpi-value" style="color:var(--primary);">${stats.approvedMembers}</div>
        <div class="kpi-sub">Can claim &amp; rate food</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Donations</div>
        <div class="kpi-value">${stats.totalDonations}</div>
        <div class="kpi-sub">${stats.availableDonations} active right now</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Servings Shared</div>
        <div class="kpi-value">${stats.totalServings}</div>
        <div class="kpi-sub">${stats.co2SavedKg} kg CO₂ saved</div>
      </div>
    </div>

    <section class="panel" id="pending-approvals-panel">
      <div class="panel-head">
        <h2>Pending Member Approvals (${pendingMembers.length})</h2>
        <span class="tag-chip">Approver ID: ADMIN-001</span>
      </div>
      ${
        pendingMembers.length === 0
          ? `<div class="form-success" style="margin:0;">All member accounts are reviewed! Zero pending IDs right now.</div>`
          : `
        <div class="approval-list">
          ${pendingMembers
            .map(
              (m) => `
            <div class="approval-item" data-member-id="${esc(m.testId)}">
              <div class="approval-info">
                <div class="avatar member" style="width:46px;height:46px;font-size:1.05rem;">${esc(m.avatarInitials)}</div>
                <div>
                  <div style="font-weight:700;">${esc(m.fullName)} <span class="badge badge-pending">${esc(m.testId)}</span></div>
                  <div style="font-size:0.82rem;color:var(--ink-secondary);">${esc(m.organization)} · ${esc(m.neighborhood)}</div>
                  <div style="font-size:0.78rem;color:var(--ink-muted);">${esc(m.email)} · ${esc(m.phone)}</div>
                </div>
              </div>
              <div class="approval-actions">
                <button type="button" class="btn btn-primary btn-sm" data-action="approve-member" data-test-id="${esc(m.testId)}">
                  ${icon('check', 14)} Approve Member
                </button>
                <button type="button" class="btn btn-danger btn-sm" data-action="reject-member" data-test-id="${esc(m.testId)}">
                  ${icon('x', 14)} Reject
                </button>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      `
      }
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>All Members &amp; Donors Directory</h2>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Test ID</th>
              <th>Name</th>
              <th>Role</th>
              <th>Neighborhood</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${state.users
              .map(
                (u) => `
              <tr>
                <td><strong>${esc(u.testId)}</strong></td>
                <td>${esc(u.fullName)}<div style="font-size:0.75rem;color:var(--ink-muted);">${esc(u.email)}</div></td>
                <td><span class="badge badge-role-${esc(u.role)}">${esc(u.role)}</span></td>
                <td>${esc(u.neighborhood)}</td>
                <td><span class="badge badge-${esc(u.approvalStatus)}">${esc(u.approvalStatus)}</span></td>
                <td>
                  ${
                    u.role === 'member'
                      ? u.approvalStatus !== 'approved'
                        ? `<button type="button" class="btn btn-soft btn-sm" data-action="approve-member" data-test-id="${esc(u.testId)}">Approve</button>`
                        : `<button type="button" class="btn btn-ghost btn-sm" data-action="reject-member" data-test-id="${esc(u.testId)}">Revoke</button>`
                      : `<span style="font-size:0.78rem;color:var(--ink-muted);">Active</span>`
                  }
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>Recent Activity &amp; Audit Log</h2>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Target</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            ${state.activityLog
              .slice(0, 12)
              .map(
                (l) => `
              <tr>
                <td style="white-space:nowrap;color:var(--ink-muted);">${timeAgo(l.createdAt)}</td>
                <td><strong>${esc(l.actorTestId)}</strong></td>
                <td>${esc(l.action)}</td>
                <td>${esc(l.targetLabel)}</td>
                <td style="color:var(--ink-secondary);">${esc(l.details)}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

/* ============================================================
   Rendering — Modals
   ============================================================ */

function renderDonateModal() {
  const d = ui.donateDraft;
  return `
    <div class="modal-backdrop" data-modal-backdrop>
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="donate-modal-title">
        <div class="modal-header">
          <div>
            <h2 id="donate-modal-title">Donate a Food Item</h2>
            <p>Take or upload a photo, set when it should be picked up, and pin your exact GPS location.</p>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="Close modal">${icon('x', 18)}</button>
        </div>

        <form id="donate-form">
          <div class="modal-body">
            ${d.error ? `<div class="form-error">${esc(d.error)}</div>` : ''}

            <!-- 1. Camera / Photo Upload -->
            <div class="form-group">
              <label class="form-label">1. Food Photo (Take a Pic or Upload)</label>
              <div class="photo-uploader">
                ${
                  ui.cameraActive
                    ? `<video id="camera-video" class="camera-video" autoplay playsinline muted></video>`
                    : `<img id="donate-photo-preview" src="${esc(d.imageUrl)}" alt="Food donation preview" class="photo-preview" />`
                }
                <div class="photo-actions">
                  ${
                    ui.cameraActive
                      ? `
                    <button type="button" class="btn btn-primary btn-sm" data-action="snap-photo">${icon('camera', 14)} Snap Picture</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-action="stop-camera">Cancel Camera</button>
                  `
                      : `
                    <button type="button" class="btn btn-primary btn-sm" data-action="start-camera">${icon('camera', 14)} Take Pic (Camera)</button>
                    <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                      ${icon('upload', 14)} Upload / Mobile Cam
                      <input id="donate-file-input" type="file" accept="image/*" capture="environment" style="display:none;" />
                    </label>
                  `
                  }
                </div>
                <div class="sample-photo-strip" aria-label="Or pick a quick sample photo">
                  ${SAMPLE_FOOD_PHOTOS.map(
                    (p) => `
                    <button type="button" class="sample-photo-thumb ${d.imageUrl === p.url ? 'active' : ''}" data-sample-photo="${esc(p.url)}" title="Use ${esc(p.label)} photo">
                      <img src="${esc(p.url)}" alt="${esc(p.label)}" />
                    </button>
                  `
                  ).join('')}
                </div>
              </div>
            </div>

            <!-- 2. Food Details -->
            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="don-title">Food Item Title</label>
                <input id="don-title" name="title" class="form-input" placeholder="e.g. Fresh Veg Pulao Boxes" value="${esc(d.title)}" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="don-category">Category</label>
                <select id="don-category" name="category" class="form-select">
                  ${CATEGORIES.filter((c) => c !== 'All')
                    .map((c) => `<option value="${esc(c)}" ${d.category === c ? 'selected' : ''}>${esc(c)}</option>`)
                    .join('')}
                </select>
              </div>
            </div>

            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="don-servings">Number of Servings / Items</label>
                <input id="don-servings" name="servings" type="number" min="1" max="500" class="form-input" value="${esc(d.servings)}" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="don-qty-label">Quantity Label</label>
                <input id="don-qty-label" name="quantityLabel" class="form-input" placeholder="e.g. 6 Meal Boxes" value="${esc(d.quantityLabel)}" />
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="don-desc">Description &amp; Packing Notes</label>
              <textarea id="don-desc" name="description" class="form-textarea" placeholder="Freshly made today, neatly sealed, ready to share...">${esc(d.description)}</textarea>
            </div>

            <!-- 3. Pickup Date (with requested caption!) & Time -->
            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="don-date">Pickup-By Date</label>
                <span class="form-caption">When should this food be picked up?</span>
                <input id="don-date" name="pickupDate" type="date" class="form-input" value="${esc(d.pickupDate)}" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="don-time">Pickup-By Time</label>
                <span class="form-caption">Select the latest time for pickup</span>
                <input id="don-time" name="pickupTime" type="time" class="form-input" value="${esc(d.pickupTime)}" required />
              </div>
            </div>

            <!-- 4. GPS Location Picker -->
            <div class="form-group">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
                <label class="form-label" style="margin:0;">Pickup GPS Location (Click or drag pin)</label>
                <button type="button" class="btn btn-soft btn-sm" data-action="detect-gps">
                  ${icon('locate', 14)} Use My Current GPS
                </button>
              </div>
              <div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
                <select id="preset-location-select" class="form-select" style="flex:1;min-width:200px;">
                  <option value="">Jump to a neighborhood preset…</option>
                  ${PRESET_LOCATIONS.map(
                    (loc, i) => `<option value="${i}">${esc(loc.label)}</option>`
                  ).join('')}
                </select>
              </div>
              <div id="picker-map" class="map-canvas compact" style="margin-bottom:10px;"></div>
              <div class="form-group" style="margin-bottom:8px;">
                <label class="form-label" for="don-address">Address / Landmark</label>
                <input id="don-address" name="addressLabel" class="form-input" value="${esc(d.addressLabel)}" placeholder="Street, apartment gate, or landmark" required />
              </div>
              <div class="form-row">
                <div class="form-group" style="margin-bottom:0;">
                  <label class="form-label" for="don-lat">Latitude</label>
                  <input id="don-lat" name="lat" type="number" step="0.000001" class="form-input" value="${esc(d.lat)}" required />
                </div>
                <div class="form-group" style="margin-bottom:0;">
                  <label class="form-label" for="don-lng">Longitude</label>
                  <input id="don-lng" name="lng" type="number" step="0.000001" class="form-input" value="${esc(d.lng)}" required />
                </div>
              </div>
            </div>

            <!-- 5. Dietary & Food Safety -->
            <div class="form-group">
              <label class="form-label">Dietary &amp; Safety Tags</label>
              <div class="chip-row">
                ${DIETARY_OPTIONS.map(
                  (t) => `
                  <button type="button" class="filter-chip ${d.dietaryTags.includes(t) ? 'active' : ''}" data-toggle-diet="${esc(t)}">${esc(t)}</button>
                `
                ).join('')}
              </div>
            </div>

            <div class="form-row">
              <div class="form-group" style="margin-bottom:0;">
                <label class="form-label" for="don-allergens">Allergens</label>
                <input id="don-allergens" name="allergens" class="form-input" value="${esc(d.allergens)}" />
              </div>
              <div class="form-group" style="margin-bottom:0;">
                <label class="form-label" for="don-storage">Storage Note</label>
                <input id="don-storage" name="storageNote" class="form-input" value="${esc(d.storageNote)}" />
              </div>
            </div>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-action="close-modal">Cancel</button>
            <button type="submit" id="submit-donation-btn" class="btn btn-primary btn-lg">
              ${icon('check', 16)} Post Live Donation Pop-Up
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderPickupModal(user) {
  const d = state.donations.find((item) => item.id === ui.modal?.donationId);
  if (!d) return '';
  const donorStats = getDonorStats(state, d.donorTestId);
  const existingRating = getRatingForDonation(state, d.id);
  const mapsUrl = buildGoogleMapsUrl(d.lat, d.lng, d.addressLabel);
  const isClaimer = user.testId === d.acceptedByTestId;
  const isOwner = user.testId === d.donorTestId;

  return `
    <div class="modal-backdrop" data-modal-backdrop>
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="pickup-modal-title">
        <div class="modal-header">
          <div>
            <h2 id="pickup-modal-title">${esc(d.title)}</h2>
            <p>Shared by <strong>${esc(d.donorName)}</strong> · ${donorStats.ratingCount ? `${donorStats.avgRating}★ (${donorStats.ratingCount} reviews)` : 'New donor'}</p>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="Close modal">${icon('x', 18)}</button>
        </div>

        <div class="modal-body">
          <img src="${esc(d.imageUrl)}" alt="${esc(d.title)}" style="width:100%;height:200px;object-fit:cover;border-radius:14px;margin-bottom:14px;" />

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
            <span class="badge badge-${esc(d.status)}">${d.status === 'available' ? 'Available' : d.status === 'accepted' ? 'Accepted' : 'Picked Up'}</span>
            <span class="tag-chip">${esc(d.quantityLabel)}</span>
            <span class="tag-chip">${esc(d.category)}</span>
            ${(d.dietaryTags || []).map((t) => `<span class="tag-chip">${esc(t)}</span>`).join('')}
          </div>

          <p style="font-size:0.92rem;color:var(--ink-secondary);margin-bottom:14px;">${esc(d.description)}</p>

          <div class="card-details" style="margin-bottom:14px;">
            <div class="detail-line">
              ${icon('calendar', 15)}
              <span><strong>Pickup By:</strong> ${formatReadableDate(d.pickupDate)} at ${formatTime12h(d.pickupTime)}</span>
            </div>
            <div class="detail-line">
              ${icon('mapPin', 15)}
              <div>
                <strong>Donor Selected GPS Location:</strong> ${esc(d.addressLabel)}
                <div class="muted">Coordinates: ${d.lat}, ${d.lng}</div>
              </div>
            </div>
            <div class="detail-line">
              ${icon('alert', 15)}
              <span><strong>Allergens:</strong> ${esc(d.allergens)} · <strong>Storage:</strong> ${esc(d.storageNote)}</span>
            </div>
          </div>

          ${
            isClaimer || isOwner || user.role === 'admin'
              ? `
            <div class="otp-box">
              <div>
                <div style="font-size:0.76rem;font-weight:700;text-transform:uppercase;color:var(--primary);letter-spacing:0.05em;">Pickup Verification Code</div>
                <div style="font-size:0.82rem;color:var(--ink-secondary);">Share this 4-digit code with ${isClaimer ? esc(d.donorName) : esc(d.acceptedByName || 'the member')} at handoff.</div>
              </div>
              <div class="otp-code">${esc(d.pickupCode)}</div>
            </div>
          `
              : ''
          }

          <div id="pickup-map" class="map-canvas compact" style="margin-bottom:12px;"></div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a href="${esc(mapsUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">
              ${icon('external', 14)} Open in Google Maps
            </a>
            <button type="button" class="btn btn-secondary btn-sm" data-action="copy-coords" data-coords="${d.lat}, ${d.lng}">
              ${icon('copy', 14)} Copy GPS Coordinates
            </button>
          </div>

          ${
            existingRating
              ? `
            <div class="form-success" style="margin-top:14px;margin-bottom:0;">
              <strong>Rated ${existingRating.stars}/5 ★ by ${esc(existingRating.memberName)}:</strong>
              "${esc(existingRating.comment || 'Great experience!')}"
            </div>
          `
              : ''
          }
        </div>

        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-action="close-modal">Close</button>
          ${
            d.status === 'available' && user.role === 'member'
              ? `<button type="button" class="btn btn-primary" data-action="accept-donation" data-id="${esc(d.id)}">${icon('check', 16)} Accept Donation &amp; Confirm GPS</button>`
              : ''
          }
          ${
            d.status === 'accepted' && (isClaimer || isOwner || user.role === 'admin')
              ? `<button type="button" class="btn btn-soft" data-action="mark-picked" data-id="${esc(d.id)}">${icon('checkCircle', 15)} Mark Picked Up</button>`
              : ''
          }
          ${
            ['accepted', 'picked_up'].includes(d.status) && isClaimer && !existingRating
              ? `<button type="button" class="btn btn-accent" data-action="open-rate" data-id="${esc(d.id)}">${icon('star', 15)} Rate Donor</button>`
              : ''
          }
        </div>
      </div>
    </div>
  `;
}

function renderRateModal() {
  const d = state.donations.find((item) => item.id === ui.rateDraft.donationId);
  if (!d) return '';
  return `
    <div class="modal-backdrop" data-modal-backdrop>
      <div class="modal sm" role="dialog" aria-modal="true" aria-labelledby="rate-modal-title">
        <div class="modal-header">
          <div>
            <h2 id="rate-modal-title">Rate ${esc(d.donorName)}</h2>
            <p>How satisfied were you with "${esc(d.title)}"?</p>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="Close modal">${icon('x', 18)}</button>
        </div>

        <form id="rate-form">
          <div class="modal-body">
            <label class="form-label">Select Star Rating</label>
            <div class="star-picker" role="radiogroup" aria-label="Star rating">
              ${[1, 2, 3, 4, 5]
                .map(
                  (num) => `
                <button type="button" class="star-btn ${ui.rateDraft.stars >= num ? 'active' : ''}" data-rate-star="${num}" aria-label="${num} stars">
                  ${icon('star', 20)}
                </button>
              `
                )
                .join('')}
            </div>

            <div class="form-group">
              <label class="form-label">Quick Feedback Tags</label>
              <div class="chip-row">
                ${RATING_TAGS.map(
                  (tag) => `
                  <button type="button" class="filter-chip ${ui.rateDraft.selectedTags.includes(tag) ? 'active' : ''}" data-rate-tag="${esc(tag)}">${esc(tag)}</button>
                `
                ).join('')}
              </div>
            </div>

            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" for="rate-comment">Review Comment (optional)</label>
              <textarea id="rate-comment" class="form-textarea" placeholder="Freshness, packing, punctuality, GPS accuracy...">${esc(ui.rateDraft.comment)}</textarea>
            </div>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-action="close-modal">Cancel</button>
            <button type="submit" id="submit-rating-btn" class="btn btn-accent">
              ${icon('star', 15)} Submit ${ui.rateDraft.stars}-Star Rating
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderCloudModal() {
  const cfg = getSavedSupabaseConfig();
  return `
    <div class="modal-backdrop" data-modal-backdrop>
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="cloud-modal-title">
        <div class="modal-header">
          <div>
            <h2 id="cloud-modal-title">Supabase, Vercel &amp; GitHub Setup</h2>
            <p>ShareBite works offline out-of-the-box with local persistence, and connects directly to Supabase when ready.</p>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="Close modal">${icon('x', 18)}</button>
        </div>

        <form id="cloud-form">
          <div class="modal-body">
            <div class="form-success" style="background:${cfg ? 'var(--primary-soft)' : 'var(--bg-subtle)'};color:${cfg ? 'var(--primary)' : 'var(--ink-secondary)'};border-color:${cfg ? 'var(--primary-border)' : 'var(--border)'};">
              Status: <strong>${cfg ? `Connected (${esc(cfg.source)})` : 'Running in Local Demo Storage (all test data saved in browser)'}</strong>
            </div>

            <div class="form-group">
              <label class="form-label" for="sb-url">Supabase Project URL</label>
              <input id="sb-url" name="url" class="form-input" placeholder="https://xyzcompany.supabase.co" value="${esc(cfg?.url || '')}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="sb-key">Supabase Anon Public Key</label>
              <input id="sb-key" name="anonKey" class="form-input" placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6..." value="${esc(cfg?.anonKey || '')}" />
              <span class="form-caption">Use the public <code>anon</code> key only (never paste a private <code>service_role</code> key in the browser).</span>
            </div>

            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px;">
              <button type="submit" class="btn btn-primary btn-sm">${icon('check', 14)} Save &amp; Test Connection</button>
              ${
                cfg
                  ? `<button type="button" class="btn btn-danger btn-sm" data-action="clear-supabase">Disconnect</button>`
                  : ''
              }
            </div>
            <div id="cloud-test-result"></div>

            <div class="form-group" style="margin-top:14px;">
              <label class="form-label">Ready-to-Deploy Project Files Included</label>
              <div class="code-box">supabase/schema.sql   → Paste into Supabase SQL Editor
.env.example          → Add VITE_SUPABASE_URL &amp; VITE_SUPABASE_ANON_KEY
vercel.json           → Zero-config Vercel SPA deployment
tests/portals.test.js → Vitest suite covering all 3 portals</div>
            </div>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-action="close-modal">Done</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  const user = getCurrentUser(state);
  if (!ui.modal || !user && ui.modal.type !== 'cloud') {
    root.innerHTML = '';
    return;
  }

  if (ui.modal.type === 'donate') root.innerHTML = renderDonateModal();
  else if (ui.modal.type === 'pickup') root.innerHTML = renderPickupModal(user);
  else if (ui.modal.type === 'rate') root.innerHTML = renderRateModal();
  else if (ui.modal.type === 'cloud') root.innerHTML = renderCloudModal();
  else root.innerHTML = '';

  wireModalEvents();
}

/* ============================================================
   Main Render Cycle
   ============================================================ */

function render() {
  const app = document.getElementById('app');
  if (!app) return;

  const user = getCurrentUser(state);
  destroyMap('feed-map');

  if (!user) {
    app.innerHTML = renderAuthView();
    wireAuthEvents();
    renderModal();
    return;
  }

  const pStats = getPlatformStats(state);
  let mainHtml = '';
  if (ui.activeTab === 'mine') mainHtml = renderMyPortalView(user);
  else if (ui.activeTab === 'admin' && user.role === 'admin') mainHtml = renderAdminPortalView();
  else mainHtml = renderHomeFeed(user);

  app.innerHTML = `
    ${renderNavbar(user)}
    <div class="app-container">
      ${renderTopLeftProfile(user)}
      <main class="main-content">
        <div class="mobile-nav">
          <button type="button" class="btn ${ui.activeTab === 'home' ? 'btn-primary' : 'btn-secondary'} btn-sm" data-nav-tab="home">Home Feed</button>
          <button type="button" class="btn ${ui.activeTab === 'mine' ? 'btn-primary' : 'btn-secondary'} btn-sm" data-nav-tab="mine">${user.role === 'donor' ? 'My Donations' : 'My Pickups'}</button>
          ${
            user.role === 'admin'
              ? `<button type="button" class="btn ${ui.activeTab === 'admin' ? 'btn-primary' : 'btn-secondary'} btn-sm" data-nav-tab="admin">Approvals (${pStats.pendingMembers})</button>`
              : ''
          }
        </div>
        ${mainHtml}
      </main>
    </div>
  `;

  wireAppEvents(user);
  renderModal();

  if (ui.activeTab === 'home' && ui.feedView === 'map') {
    const filtered = filterDonations(state.donations, {
      query: ui.searchQuery,
      category: ui.categoryFilter,
      status: ui.statusFilter
    });
    renderFeedMap('feed-map', filtered, {
      onSelectDonation: (id) => openPickupModal(id)
    });
  }
}

/* ============================================================
   Event Wiring
   ============================================================ */

function wireAuthEvents() {
  document.querySelectorAll('[data-auth-role]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.authRole = btn.getAttribute('data-auth-role');
      ui.authMode = 'login';
      ui.authError = '';
      ui.authSuccess = '';
      render();
    });
  });

  document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.authMode = btn.getAttribute('data-auth-mode');
      ui.authError = '';
      ui.authSuccess = '';
      render();
    });
  });

  document.querySelectorAll('[data-quick-login]').forEach((btn) => {
    btn.addEventListener('click', () => handleQuickLogin(btn.getAttribute('data-quick-login')));
  });

  document.querySelector('[data-action="open-cloud"]')?.addEventListener('click', openCloudModal);

  document.getElementById('login-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const res = loginUser(state, {
      identifier: fd.get('identifier'),
      passcode: fd.get('passcode'),
      expectedRole: ui.authRole
    });
    if (!res.ok) {
      ui.authError = res.error;
      render();
      return;
    }
    persist();
    ui.authError = '';
    ui.spotlightDismissed = false;
    ui.activeTab = res.user.role === 'admin' ? 'admin' : 'home';
    render();
    const avail = state.donations.find((d) => d.status === 'available');
    if (avail && res.user.role !== 'admin') {
      setTimeout(() => triggerDonationPopupToast(avail), 250);
    }
  });

  document.getElementById('register-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const res = registerUser(state, {
      fullName: fd.get('fullName'),
      email: fd.get('email'),
      passcode: fd.get('passcode'),
      organization: fd.get('organization'),
      neighborhood: fd.get('neighborhood'),
      phone: fd.get('phone'),
      role: ui.authRole
    });
    if (!res.ok) {
      ui.authError = res.error;
      render();
      return;
    }
    persist();
    ui.authError = '';
    ui.activeTab = 'home';
    render();
    showToast({
      title: `Account Created (${res.user.testId})`,
      text:
        res.user.approvalStatus === 'pending'
          ? 'Your member account is pending Admin approval. Use ADMIN-001 to approve it!'
          : 'Welcome! You can post your first food donation now.',
      tone: res.user.approvalStatus === 'pending' ? 'gold' : 'primary'
    });
  });
}

function wireAppEvents(user) {
  document.querySelectorAll('[data-nav-tab]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      ui.activeTab = btn.getAttribute('data-nav-tab');
      render();
    });
  });

  document.querySelectorAll('[data-quick-login]').forEach((btn) => {
    btn.addEventListener('click', () => handleQuickLogin(btn.getAttribute('data-quick-login')));
  });

  document.querySelectorAll('[data-action="open-donate"]').forEach((btn) => {
    btn.addEventListener('click', openDonateModal);
  });

  document.querySelectorAll('[data-action="open-cloud"]').forEach((btn) => {
    btn.addEventListener('click', openCloudModal);
  });

  document.querySelector('[data-action="logout"]')?.addEventListener('click', () => {
    logoutUser(state);
    persist();
    ui.authError = '';
    render();
  });

  document.querySelector('[data-action="reset-demo"]')?.addEventListener('click', () => {
    const keepId = user.testId;
    state = resetState();
    state.currentUserTestId = keepId;
    persist();
    ui.spotlightDismissed = false;
    render();
    showToast({
      title: 'Demo data reset',
      text: 'Fresh seed donations, ratings, and pending member accounts restored.',
      tone: 'primary'
    });
  });

  document.querySelector('[data-action="trigger-popup"]')?.addEventListener('click', () => {
    ui.spotlightDismissed = false;
    const avail = state.donations.filter((d) => d.status === 'available');
    if (avail.length) {
      ui.spotlightIndex = (ui.spotlightIndex + 1) % avail.length;
      triggerDonationPopupToast(avail[ui.spotlightIndex]);
      render();
    } else {
      showToast({ title: 'All caught up', text: 'No active food donations available right now.', tone: 'gold' });
    }
  });

  document.querySelector('[data-action="next-spotlight"]')?.addEventListener('click', () => {
    ui.spotlightIndex += 1;
    render();
  });

  document.querySelector('[data-action="dismiss-spotlight"]')?.addEventListener('click', () => {
    ui.spotlightDismissed = true;
    render();
  });

  // Feed filters
  const searchInput = document.getElementById('feed-search');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      ui.searchQuery = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const restored = document.getElementById('feed-search');
      if (restored) {
        restored.focus();
        try {
          restored.setSelectionRange(pos, pos);
        } catch {
          // ignore
        }
      }
    });
  }

  document.getElementById('status-filter')?.addEventListener('change', (e) => {
    ui.statusFilter = e.target.value;
    render();
  });

  document.querySelectorAll('[data-category]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.categoryFilter = btn.getAttribute('data-category');
      render();
    });
  });

  document.querySelectorAll('[data-feed-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.feedView = btn.getAttribute('data-feed-view');
      render();
    });
  });

  // Donation actions
  document.querySelectorAll('[data-action="open-pickup"]').forEach((btn) => {
    btn.addEventListener('click', () => openPickupModal(btn.getAttribute('data-id')));
  });

  document.querySelectorAll('[data-action="open-rate"]').forEach((btn) => {
    btn.addEventListener('click', () => openRateModal(btn.getAttribute('data-id')));
  });

  document.querySelectorAll('[data-action="accept-donation"]').forEach((btn) => {
    btn.addEventListener('click', () => handleAcceptDonation(user, btn.getAttribute('data-id')));
  });

  document.querySelectorAll('[data-action="mark-picked"]').forEach((btn) => {
    btn.addEventListener('click', () => handleMarkPicked(user, btn.getAttribute('data-id')));
  });

  // Admin approval actions
  document.querySelectorAll('[data-action="approve-member"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTestId = btn.getAttribute('data-test-id');
      const res = setMemberApproval(state, { adminUser: user, targetTestId, status: 'approved' });
      if (!res.ok) return showToast({ title: 'Error', text: res.error, tone: 'danger' });
      persist();
      render();
      showToast({
        title: `Approved ${res.member.fullName}`,
        text: `${res.member.testId} can now accept donations and rate donors.`,
        tone: 'primary'
      });
    });
  });

  document.querySelectorAll('[data-action="reject-member"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTestId = btn.getAttribute('data-test-id');
      const res = setMemberApproval(state, { adminUser: user, targetTestId, status: 'rejected' });
      if (!res.ok) return showToast({ title: 'Error', text: res.error, tone: 'danger' });
      persist();
      render();
      showToast({
        title: `Updated ${res.member.fullName}`,
        text: `${res.member.testId} status set to rejected.`,
        tone: 'gold'
      });
    });
  });
}

function handleAcceptDonation(user, donationId) {
  const res = acceptDonation(state, { memberUser: user, donationId });
  if (!res.ok) {
    showToast({ title: 'Cannot accept yet', text: res.error, tone: 'gold', duration: 7500 });
    return;
  }
  persist();
  openPickupModal(donationId);
  showToast({
    title: 'Donation Accepted! GPS Unlocked',
    text: `Pickup at ${res.donation.addressLabel} (${res.donation.lat}, ${res.donation.lng}). Code: ${res.donation.pickupCode}`,
    tone: 'primary',
    duration: 8000
  });
}

function handleMarkPicked(user, donationId) {
  const res = markDonationPickedUp(state, { actorUser: user, donationId });
  if (!res.ok) {
    showToast({ title: 'Action failed', text: res.error, tone: 'danger' });
    return;
  }
  persist();
  ui.modal = null;
  render();
  showToast({
    title: 'Pickup confirmed!',
    text: user.role === 'member' ? 'Thank you! Feel free to rate the donor.' : 'Meal handoff recorded.',
    tone: 'primary'
  });
}

function syncDonateDraftFromInputs() {
  if (!ui.donateDraft) return;
  const get = (id) => document.getElementById(id)?.value;
  if (get('don-title') !== undefined) ui.donateDraft.title = get('don-title');
  if (get('don-category') !== undefined) ui.donateDraft.category = get('don-category');
  if (get('don-servings') !== undefined) ui.donateDraft.servings = get('don-servings');
  if (get('don-qty-label') !== undefined) ui.donateDraft.quantityLabel = get('don-qty-label');
  if (get('don-desc') !== undefined) ui.donateDraft.description = get('don-desc');
  if (get('don-date') !== undefined) ui.donateDraft.pickupDate = get('don-date');
  if (get('don-time') !== undefined) ui.donateDraft.pickupTime = get('don-time');
  if (get('don-address') !== undefined) ui.donateDraft.addressLabel = get('don-address');
  if (get('don-lat') !== undefined) ui.donateDraft.lat = Number.parseFloat(get('don-lat')) || ui.donateDraft.lat;
  if (get('don-lng') !== undefined) ui.donateDraft.lng = Number.parseFloat(get('don-lng')) || ui.donateDraft.lng;
  if (get('don-allergens') !== undefined) ui.donateDraft.allergens = get('don-allergens');
  if (get('don-storage') !== undefined) ui.donateDraft.storageNote = get('don-storage');
}

function wireModalEvents() {
  const user = getCurrentUser(state);
  document.querySelectorAll('[data-action="close-modal"]').forEach((btn) => {
    btn.addEventListener('click', closeModal);
  });

  document.querySelector('[data-modal-backdrop]')?.addEventListener('click', (e) => {
    if (e.target.hasAttribute('data-modal-backdrop')) closeModal();
  });

  if (ui.modal?.type === 'donate') {
    const d = ui.donateDraft;
    ui.pickerMapHandle = renderPickerMap('picker-map', {
      lat: Number(d.lat),
      lng: Number(d.lng),
      onPick: (lat, lng) => {
        d.lat = lat;
        d.lng = lng;
        const latInput = document.getElementById('don-lat');
        const lngInput = document.getElementById('don-lng');
        if (latInput) latInput.value = String(lat);
        if (lngInput) lngInput.value = String(lng);
      }
    });

    if (ui.cameraActive && ui.cameraStream) {
      const video = document.getElementById('camera-video');
      if (video) video.srcObject = ui.cameraStream;
    }

    document.querySelector('[data-action="start-camera"]')?.addEventListener('click', async () => {
      syncDonateDraftFromInputs();
      if (!navigator.mediaDevices?.getUserMedia) {
        showToast({
          title: 'Camera unavailable',
          text: 'Use "Upload / Mobile Cam" or pick one of the food photos below.',
          tone: 'gold'
        });
        return;
      }
      try {
        ui.cameraStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' }
        });
        ui.cameraActive = true;
        renderModal();
      } catch {
        showToast({
          title: 'Camera permission declined',
          text: 'You can still upload a picture or select a sample photo.',
          tone: 'gold'
        });
      }
    });

    document.querySelector('[data-action="stop-camera"]')?.addEventListener('click', () => {
      syncDonateDraftFromInputs();
      stopCamera();
      renderModal();
    });

    document.querySelector('[data-action="snap-photo"]')?.addEventListener('click', () => {
      syncDonateDraftFromInputs();
      const video = document.getElementById('camera-video');
      if (video && video.videoWidth > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(800, video.videoWidth);
        canvas.height = Math.round((video.videoHeight / video.videoWidth) * canvas.width);
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        d.imageUrl = canvas.toDataURL('image/jpeg', 0.8);
        showToast({ title: 'Photo captured!', text: 'Attached to your food donation.', tone: 'primary' });
      }
      stopCamera();
      renderModal();
    });

    document.getElementById('donate-file-input')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      syncDonateDraftFromInputs();
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          d.imageUrl = reader.result;
          renderModal();
        }
      };
      reader.readAsDataURL(file);
    });

    document.querySelectorAll('[data-sample-photo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncDonateDraftFromInputs();
        d.imageUrl = btn.getAttribute('data-sample-photo');
        renderModal();
      });
    });

    document.querySelectorAll('[data-toggle-diet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncDonateDraftFromInputs();
        const tag = btn.getAttribute('data-toggle-diet');
        if (d.dietaryTags.includes(tag)) {
          d.dietaryTags = d.dietaryTags.filter((t) => t !== tag);
        } else {
          d.dietaryTags.push(tag);
        }
        renderModal();
      });
    });

    document.getElementById('preset-location-select')?.addEventListener('change', (e) => {
      const idx = e.target.value;
      if (idx === '') return;
      const loc = PRESET_LOCATIONS[Number(idx)];
      if (!loc) return;
      d.addressLabel = loc.label;
      d.lat = loc.lat;
      d.lng = loc.lng;
      const addrEl = document.getElementById('don-address');
      const latEl = document.getElementById('don-lat');
      const lngEl = document.getElementById('don-lng');
      if (addrEl) addrEl.value = loc.label;
      if (latEl) latEl.value = String(loc.lat);
      if (lngEl) lngEl.value = String(loc.lng);
      ui.pickerMapHandle?.setCoords(loc.lat, loc.lng);
    });

    document.querySelector('[data-action="detect-gps"]')?.addEventListener('click', () => {
      if (!navigator.geolocation) {
        return showToast({ title: 'GPS unavailable', text: 'Click the map or choose a neighborhood preset.', tone: 'gold' });
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          d.lat = lat;
          d.lng = lng;
          const latEl = document.getElementById('don-lat');
          const lngEl = document.getElementById('don-lng');
          if (latEl) latEl.value = String(lat);
          if (lngEl) lngEl.value = String(lng);
          ui.pickerMapHandle?.setCoords(lat, lng);
          showToast({ title: 'GPS Location Detected', text: `Pin updated to (${lat}, ${lng}).`, tone: 'primary' });
        },
        () => {
          showToast({
            title: 'GPS permission blocked',
            text: 'Click directly on the map or pick a neighborhood preset.',
            tone: 'gold'
          });
        }
      );
    });

    document.getElementById('donate-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      syncDonateDraftFromInputs();
      const res = createDonation(state, { donorUser: user, input: d });
      if (!res.ok) {
        d.error = res.error;
        renderModal();
        return;
      }
      persist();
      stopCamera();
      ui.modal = null;
      ui.spotlightDismissed = false;
      ui.spotlightIndex = 0;
      ui.activeTab = 'home';
      render();
      triggerDonationPopupToast(res.donation);
    });
  }

  if (ui.modal?.type === 'pickup') {
    const d = state.donations.find((item) => item.id === ui.modal.donationId);
    if (d) {
      renderSinglePinMap('pickup-map', { lat: d.lat, lng: d.lng, title: d.addressLabel });
    }
    document.querySelector('[data-action="copy-coords"]')?.addEventListener('click', async (e) => {
      const coords = e.currentTarget.getAttribute('data-coords');
      try {
        await navigator.clipboard.writeText(coords);
        showToast({ title: 'GPS Copied', text: coords, tone: 'primary', duration: 2500 });
      } catch {
        showToast({ title: 'Coordinates', text: coords, tone: 'primary' });
      }
    });
    document.querySelectorAll('[data-action="accept-donation"]').forEach((btn) => {
      btn.addEventListener('click', () => handleAcceptDonation(user, btn.getAttribute('data-id')));
    });
    document.querySelectorAll('[data-action="mark-picked"]').forEach((btn) => {
      btn.addEventListener('click', () => handleMarkPicked(user, btn.getAttribute('data-id')));
    });
    document.querySelectorAll('[data-action="open-rate"]').forEach((btn) => {
      btn.addEventListener('click', () => openRateModal(btn.getAttribute('data-id')));
    });
  }

  if (ui.modal?.type === 'rate') {
    document.querySelectorAll('[data-rate-star]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.rateDraft.comment = document.getElementById('rate-comment')?.value || '';
        ui.rateDraft.stars = Number(btn.getAttribute('data-rate-star'));
        renderModal();
      });
    });
    document.querySelectorAll('[data-rate-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.rateDraft.comment = document.getElementById('rate-comment')?.value || '';
        const tag = btn.getAttribute('data-rate-tag');
        if (ui.rateDraft.selectedTags.includes(tag)) {
          ui.rateDraft.selectedTags = ui.rateDraft.selectedTags.filter((t) => t !== tag);
        } else {
          ui.rateDraft.selectedTags.push(tag);
        }
        renderModal();
      });
    });
    document.getElementById('rate-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const typed = (document.getElementById('rate-comment')?.value || '').trim();
      const tags = ui.rateDraft.selectedTags.join(', ');
      const fullComment = typed ? (tags ? `${typed} (${tags})` : typed) : tags;
      const res = submitDonorRating(state, {
        memberUser: user,
        donationId: ui.rateDraft.donationId,
        stars: ui.rateDraft.stars,
        comment: fullComment
      });
      if (!res.ok) {
        showToast({ title: 'Could not submit rating', text: res.error, tone: 'danger' });
        return;
      }
      persist();
      ui.modal = null;
      render();
      showToast({
        title: `Thank you! Rated ${res.rating.stars}/5 ★`,
        text: 'Your feedback updated the donor rating across ShareBite.',
        tone: 'primary'
      });
    });
  }

  if (ui.modal?.type === 'cloud') {
    document.querySelector('[data-action="clear-supabase"]')?.addEventListener('click', () => {
      clearSupabaseConfig();
      render();
      showToast({ title: 'Disconnected Supabase', text: 'Switched back to local demo storage.', tone: 'gold' });
    });

    document.getElementById('cloud-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const url = String(fd.get('url') || '').trim();
      const anonKey = String(fd.get('anonKey') || '').trim();
      const resultEl = document.getElementById('cloud-test-result');
      if (!url || !anonKey) {
        if (resultEl) resultEl.innerHTML = `<div class="form-error">Please enter both your Supabase Project URL and Anon Key.</div>`;
        return;
      }
      if (resultEl) resultEl.innerHTML = `<div class="form-caption">Testing connection to Supabase…</div>`;
      const check = await testSupabaseConnection(url, anonKey);
      saveSupabaseConfig(url, anonKey);
      if (resultEl) {
        resultEl.innerHTML = check.ok
          ? `<div class="form-success">${esc(check.message)}</div>`
          : `<div class="form-error">Saved config, but table check returned: ${esc(check.message)}. Make sure you ran <code>supabase/schema.sql</code>.</div>`;
      }
    });
  }
}

// Keyboard Escape closes modal
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.modal) closeModal();
});

// Boot!
render();
