import '../css/styles.css';
import { icon } from './icons.js';
import {
  FOOD_CATEGORIES,
  DONATION_CATEGORIES,
  QUANTITY_UNITS,
  DIETARY_OPTIONS,
  RATING_TAGS,
  DEFAULT_REWARD_CONFIG,
  DEFAULT_MAP_CENTER
} from './config.js';
import {
  getEffectiveDonationStatus,
  getStatusMeta,
  filterLiveAvailableDonations,
  validateRegistrationInput,
  validateDonationInput,
  computeEarnedMilestones,
  getNextMilestone,
  computeDashboardSummary,
  buildGoogleMapsUrl
} from './store.js';
import { uploadFoodImage } from './supabaseClient.js';
import {
  checkSchemaStatus,
  getCurrentSession,
  onAuthStateChange,
  signUpAccount,
  signInAccount,
  signOutAccount,
  fetchMyProfile,
  updateMyProfile,
  fetchPlatformPublicStats,
  fetchRewardConfig,
  fetchLeaderboard,
  fetchDonorSummaries,
  fetchUserBadges,
  fetchRewardLedger,
  fetchAllVisibleDonations,
  createDonationRecord,
  updateDonationRecord,
  cancelDonationRecord,
  acceptDonationRecord,
  cancelReservationRecord,
  fetchMyReservations,
  fetchDonorReservations,
  fetchQrSecretForDonor,
  verifyPickupQrCode,
  fetchMyRatingsGiven,
  submitDonorRating,
  fetchNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  subscribeToPlatformUpdates
} from './api.js';
import {
  buildQrPayload,
  parseQrPayload,
  generateQrDataUrl,
  startQrScanner,
  scanQrImageFile,
  stopQrScanner
} from './qr.js';
import { destroyMap, renderFeedMap, renderPickerMap, renderSinglePinMap } from './map.js';

const appState = {
  booting: true,
  schemaReady: true,
  schemaError: '',
  session: null,
  profile: null,
  publicStats: {
    total_users: 0,
    active_donors: 0,
    available_donations: 0,
    completed_donations: 0,
    total_meals_shared: 0
  },
  rewardConfig: DEFAULT_REWARD_CONFIG,
  donations: [],
  donorSummaries: {},
  donorReservations: [],
  myReservations: [],
  myRatings: [],
  notifications: [],
  badges: [],
  rewardLedger: [],
  leaderboard: [],
  lastRefreshedAt: null
};

const ui = {
  authMode: 'login', // 'login' | 'signup'
  authBusy: false,
  authError: '',
  authSuccess: '',
  activeTab: 'available', // 'available' | 'dashboard' | 'rewards' | 'notifications' | 'profile'
  dashboardSection: 'donating', // 'donating' | 'receiving' | 'activity'
  feedView: 'grid', // 'grid' | 'map'
  searchQuery: '',
  categoryFilter: 'All',
  modal: null,
  donateDraft: null,
  donateBusy: false,
  cameraStream: null,
  cameraActive: false,
  pickerMapHandle: null,
  qrDisplay: { loading: false, error: '', dataUrl: '', shortCode: '', token: '', reservation: null },
  qrScan: { scanning: false, error: '', busy: false, result: null, personalMessage: '', manualCode: '', reservationId: null },
  acceptDraft: { donationId: null, quantity: 1, busy: false, error: '', confirmedPickup: null },
  rateDraft: { donationId: null, reservationId: null, donorId: null, stars: 5, comment: '', selectedTags: [], busy: false, error: '' },
  profileBusy: false,
  profileMessage: '',
  profileError: ''
};

let unsubscribeRealtime = null;
let expiryInterval = null;

/* ============================================================
   Utilities
   ============================================================ */

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toLocalDatetimeInput(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function formatTimeRange(fromIso, untilIso) {
  if (!fromIso && !untilIso) return 'Flexible';
  return `${formatDateTime(fromIso)} → ${formatDateTime(untilIso)}`;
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
  const iconName =
    tone === 'danger' ? 'alert' : tone === 'gold' ? 'award' : tone === 'accent' ? 'bell' : 'checkCircle';
  const colorVar = tone === 'primary' ? 'primary' : tone;
  el.innerHTML = `
    <div style="margin-top:2px;color:var(--${colorVar});">${icon(iconName, 18)}</div>
    <div class="toast-body">
      <div class="toast-title">${esc(title)}</div>
      <div class="toast-text">${esc(text)}</div>
      ${actionLabel ? `<button type="button" class="btn btn-soft btn-sm" style="margin-top:8px;">${esc(actionLabel)}</button>` : ''}
    </div>
    <button type="button" class="toast-close" aria-label="Dismiss">${icon('x', 16)}</button>
  `;
  const remove = () => el.remove();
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

/* ============================================================
   Data Loading & Realtime
   ============================================================ */

async function loadPublicStats() {
  try {
    appState.publicStats = await fetchPlatformPublicStats();
  } catch {
    // keep current honest values
  }
}

async function refreshAuthenticatedData({ quiet = false } = {}) {
  const user = appState.session?.user;
  if (!user) return;

  try {
    const schema = await checkSchemaStatus();
    appState.schemaReady = schema.ready;
    appState.schemaError = schema.message || '';

    const [profile, rewardConfig, publicStats] = await Promise.all([
      fetchMyProfile(user),
      fetchRewardConfig(),
      fetchPlatformPublicStats()
    ]);
    appState.profile = profile;
    appState.rewardConfig = rewardConfig;
    appState.publicStats = publicStats;

    if (schema.ready) {
      const [donations, donorRes, myRes, myRatings, notifs, badges, ledger, leaderboard] =
        await Promise.all([
          fetchAllVisibleDonations(),
          fetchDonorReservations(user.id),
          fetchMyReservations(user.id),
          fetchMyRatingsGiven(user.id),
          fetchNotifications(user.id),
          fetchUserBadges(user.id),
          fetchRewardLedger(user.id),
          fetchLeaderboard(25)
        ]);

      appState.donations = donations;
      appState.donorReservations = donorRes;
      appState.myReservations = myRes;
      appState.myRatings = myRatings;
      appState.notifications = notifs;
      appState.badges = badges;
      appState.rewardLedger = ledger;
      appState.leaderboard = leaderboard;

      const donorIds = donations.map((d) => d.donor_id);
      appState.donorSummaries = await fetchDonorSummaries(donorIds);
    }

    appState.lastRefreshedAt = new Date().toISOString();
  } catch (err) {
    if (!quiet) {
      showToast({
        title: 'Could not refresh live data',
        text: err?.message || 'Please check your connection and try again.',
        tone: 'danger'
      });
    }
  }
}

function attachRealtime() {
  if (unsubscribeRealtime) {
    unsubscribeRealtime();
    unsubscribeRealtime = null;
  }
  const userId = appState.session?.user?.id;
  if (!userId || !appState.schemaReady) return;

  unsubscribeRealtime = subscribeToPlatformUpdates(userId, async (table, newRow) => {
    if (table === 'notifications' && newRow?.title) {
      showToast({
        title: newRow.title,
        text: String(newRow.message || '').slice(0, 140),
        tone: newRow.type === 'badge_earned' ? 'gold' : newRow.type === 'thank_you' ? 'primary' : 'accent',
        actionLabel: 'View Notifications',
        onAction: () => {
          ui.activeTab = 'notifications';
          render();
        }
      });
    }
    await refreshAuthenticatedData({ quiet: true });
    if (!ui.modal) render();
  });
}

async function bootApp() {
  try {
    const schema = await checkSchemaStatus();
    appState.schemaReady = schema.ready;
    appState.schemaError = schema.message || '';

    appState.session = await getCurrentSession();
    await loadPublicStats();

    if (appState.session?.user) {
      await refreshAuthenticatedData({ quiet: true });
      attachRealtime();
    }

    onAuthStateChange(async (event, session) => {
      if (event === 'SIGNED_OUT') {
        if (unsubscribeRealtime) {
          unsubscribeRealtime();
          unsubscribeRealtime = null;
        }
        appState.session = null;
        appState.profile = null;
        appState.donations = [];
        appState.donorReservations = [];
        appState.myReservations = [];
        appState.notifications = [];
        appState.badges = [];
        appState.rewardLedger = [];
        appState.leaderboard = [];
        ui.modal = null;
        await loadPublicStats();
        render();
        return;
      }

      if (session?.user && event === 'SIGNED_IN' && appState.session?.user?.id !== session.user.id) {
        appState.session = session;
        await refreshAuthenticatedData({ quiet: true });
        attachRealtime();
        render();
      }
    });

    // Periodically re-render to auto-hide newly expired listings in real time
    if (expiryInterval) clearInterval(expiryInterval);
    expiryInterval = setInterval(() => {
      if (appState.session && !ui.modal && ui.activeTab === 'available') {
        render();
      }
    }, 60000);
  } catch (err) {
    showToast({
      title: 'Startup issue',
      text: err?.message || 'Unable to connect to Supabase.',
      tone: 'danger'
    });
  } finally {
    appState.booting = false;
    render();
  }
}

/* ============================================================
   Modal Launchers
   ============================================================ */

function initDonateDraft(existing = null) {
  const now = new Date();
  const inThreeHours = new Date(now.getTime() + 3 * 3600 * 1000);
  const profile = appState.profile;

  if (existing) {
    ui.donateDraft = {
      editingId: existing.id,
      title: existing.title || '',
      description: existing.description || '',
      category: existing.category || 'Cooked Food',
      quantityTotal: existing.quantity_total || 1,
      quantityUnit: existing.quantity_unit || 'meals',
      availableFrom: toLocalDatetimeInput(existing.available_from || now),
      availableUntil: toLocalDatetimeInput(existing.available_until || inThreeHours),
      pickupAddress: existing.pickup_address || '',
      pickupInstructions: existing.pickup_instructions || '',
      donorContact: existing.donor_contact || profile?.phone || '',
      latitude: existing.latitude ?? '',
      longitude: existing.longitude ?? '',
      imageUrl: existing.image_url || '',
      pendingImageFile: null,
      dietaryTags: Array.isArray(existing.dietary_tags) ? [...existing.dietary_tags] : [],
      allergens: existing.allergens || 'None declared',
      storageNote: existing.storage_note || '',
      error: ''
    };
  } else {
    ui.donateDraft = {
      editingId: null,
      title: '',
      description: '',
      category: 'Cooked Food',
      quantityTotal: 5,
      quantityUnit: 'meals',
      availableFrom: toLocalDatetimeInput(now),
      availableUntil: toLocalDatetimeInput(inThreeHours),
      pickupAddress: profile?.address || profile?.neighborhood || '',
      pickupInstructions: '',
      donorContact: profile?.phone || profile?.email || '',
      latitude: '',
      longitude: '',
      imageUrl: '',
      pendingImageFile: null,
      dietaryTags: [],
      allergens: 'None declared',
      storageNote: '',
      error: ''
    };
  }
}

function openDonateModal(existing = null) {
  stopCamera();
  stopQrScanner();
  initDonateDraft(existing);
  ui.modal = { type: 'donate' };
  renderModal();
}

function openDetailModal(donationId) {
  stopCamera();
  stopQrScanner();
  ui.modal = { type: 'detail', donationId };
  renderModal();
}

function openAcceptModal(donationId) {
  const donation = appState.donations.find((d) => d.id === donationId);
  if (!donation) return;
  stopCamera();
  stopQrScanner();
  ui.acceptDraft = {
    donationId,
    quantity: Math.min(1, donation.quantity_available) || 1,
    busy: false,
    error: '',
    confirmedPickup: null
  };
  ui.modal = { type: 'accept', donationId };
  renderModal();
}

async function openShowQrModal(reservation) {
  stopCamera();
  stopQrScanner();
  ui.qrDisplay = {
    loading: true,
    error: '',
    dataUrl: '',
    shortCode: '',
    token: '',
    reservation
  };
  ui.modal = { type: 'show_qr', reservationId: reservation.id };
  renderModal();

  const res = await fetchQrSecretForDonor(reservation.id);
  if (!res.ok) {
    ui.qrDisplay.loading = false;
    ui.qrDisplay.error = res.error;
    renderModal();
    return;
  }

  const payload = buildQrPayload(reservation.id, res.secret.qr_token);
  const dataUrl = await generateQrDataUrl(payload, 260);
  ui.qrDisplay = {
    loading: false,
    error: '',
    dataUrl,
    shortCode: res.secret.qr_short_code,
    token: res.secret.qr_token,
    reservation
  };
  renderModal();
}

function openScanQrModal(reservationId = null) {
  stopCamera();
  stopQrScanner();
  ui.qrScan = {
    scanning: false,
    error: '',
    busy: false,
    result: null,
    personalMessage: '',
    manualCode: '',
    reservationId
  };
  ui.modal = { type: 'scan_qr' };
  renderModal();
}

function openRateModal(reservation) {
  stopCamera();
  stopQrScanner();
  ui.rateDraft = {
    donationId: reservation.donation_id,
    reservationId: reservation.id,
    donorId: reservation.donor_id,
    donorName: reservation.donation?.donor_name || 'Donor',
    donationTitle: reservation.donation?.title || 'Food donation',
    stars: 5,
    comment: '',
    selectedTags: [],
    busy: false,
    error: ''
  };
  ui.modal = { type: 'rate' };
  renderModal();
}

async function closeModal() {
  stopCamera();
  await stopQrScanner();
  destroyMap('picker-map');
  destroyMap('detail-map');
  destroyMap('accept-pickup-map');
  ui.pickerMapHandle = null;
  ui.modal = null;
  renderModal();
}

/* ============================================================
   Rendering — Auth View (Sign In / Sign Up)
   ============================================================ */

function renderAuthView() {
  const s = appState.publicStats;
  const isSignup = ui.authMode === 'signup';

  return `
    <main class="auth-page">
      <section class="auth-hero">
        <img src="/images/hero-sharing.jpg" alt="Fresh community meals shared on ShareBite" class="auth-hero-img" />
        <div class="auth-hero-overlay"></div>

        <div class="auth-hero-inner">
          <div class="brand-mark">
            <span class="brand-icon on-dark">${icon('leaf', 20)}</span>
            <span>ShareBite</span>
          </div>

          <div class="auth-hero-copy">
            <h1>Share surplus food. Verify every handoff with QR.</h1>
            <p>
              One account lets you both donate fresh food and accept available meals near you.
              Every pickup is verified with a unique single-use QR code, automatic thank-you notes, and donor rewards.
            </p>
            <div class="hero-features">
              <div class="hero-feature">${icon('users', 17)} Donate &amp; receive from one account</div>
              <div class="hero-feature">${icon('qrCode', 17)} Single-use QR handoff verification</div>
              <div class="hero-feature">${icon('messageSquare', 17)} Automatic thank-you messages</div>
              <div class="hero-feature">${icon('trophy', 17)} Points, badges &amp; live leaderboard</div>
            </div>
          </div>
        </div>

        <div class="hero-stats-strip">
          <div>
            <div class="hero-stat-val">${Number(s.available_donations || 0)}</div>
            <div class="hero-stat-label">Available Now</div>
          </div>
          <div>
            <div class="hero-stat-val">${Number(s.completed_donations || 0)}</div>
            <div class="hero-stat-label">Verified Pickups</div>
          </div>
          <div>
            <div class="hero-stat-val">${Number(s.total_meals_shared || 0)}</div>
            <div class="hero-stat-label">Units Shared</div>
          </div>
          <div>
            <div class="hero-stat-val">${Number(s.total_users || 0)}</div>
            <div class="hero-stat-label">Registered Users</div>
          </div>
        </div>
      </section>

      <section class="auth-panel">
        <div class="auth-card">
          <div class="auth-card-head">
            <div>
              <h2>${isSignup ? 'Create your account' : 'Welcome back'}</h2>
              <p>${isSignup ? 'Join ShareBite to donate surplus food and receive available meals.' : 'Sign in to view live food, manage donations, and verify pickups.'}</p>
            </div>
            <span class="cloud-pill" title="Connected to Supabase">
              <span class="cloud-dot connected"></span>
              Live DB
            </span>
          </div>

          <div class="auth-mode-switch" role="tablist" aria-label="Authentication mode">
            <button type="button" id="auth-tab-signin" class="auth-mode-btn ${!isSignup ? 'active' : ''}" data-auth-mode="login">
              Sign In
            </button>
            <button type="button" id="auth-tab-signup" class="auth-mode-btn ${isSignup ? 'active' : ''}" data-auth-mode="signup">
              Sign Up
            </button>
          </div>

          ${!appState.schemaReady ? `
            <div class="form-error" style="margin-bottom:12px;">
              Database setup required: please run <code>supabase/schema.sql</code> in your Supabase SQL Editor before signing up.
            </div>
          ` : ''}

          ${ui.authError ? `<div class="form-error" role="alert">${esc(ui.authError)}</div>` : ''}
          ${ui.authSuccess ? `<div class="form-success">${esc(ui.authSuccess)}</div>` : ''}

          <form id="auth-form">
            ${isSignup ? `
              <div class="form-group">
                <label class="form-label" for="auth-name">Full Name</label>
                <input id="auth-name" name="fullName" class="form-input" placeholder="Your full name" autocomplete="name" required />
              </div>
            ` : ''}

            <div class="form-group">
              <label class="form-label" for="auth-email">Email Address</label>
              <input id="auth-email" name="email" type="email" class="form-input" placeholder="you@example.com" autocomplete="email" required />
            </div>

            <div class="form-group">
              <label class="form-label" for="auth-password">Password</label>
              <input id="auth-password" name="password" type="password" class="form-input" placeholder="${isSignup ? 'At least 6 characters' : 'Enter your password'}" autocomplete="${isSignup ? 'new-password' : 'current-password'}" minlength="6" required />
            </div>

            ${isSignup ? `
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label" for="auth-phone">Phone (optional)</label>
                  <input id="auth-phone" name="phone" class="form-input" placeholder="For pickup coordination" autocomplete="tel" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="auth-neighborhood">Area / City (optional)</label>
                  <input id="auth-neighborhood" name="neighborhood" class="form-input" placeholder="e.g. Indiranagar, Bengaluru" />
                </div>
              </div>
            ` : ''}

            <button type="submit" id="auth-submit-btn" class="btn btn-primary btn-lg btn-block" ${ui.authBusy ? 'disabled' : ''}>
              ${ui.authBusy ? '<span class="spinner spinner-sm"></span> Please wait…' : isSignup ? 'Create Free Account' : 'Sign In to ShareBite'}
            </button>
          </form>

          <p style="font-size:0.8rem;color:var(--ink-muted);margin-top:16px;text-align:center;">
            Every registered member can act as both a <strong>Donor</strong> and a <strong>Receiver</strong>.
            Your data is secured with Supabase Auth &amp; Row Level Security.
          </p>
        </div>
      </section>
    </main>
  `;
}

/* ============================================================
   Rendering — Navbar, Sidebar & Banners
   ============================================================ */

function renderSchemaBanner() {
  if (appState.schemaReady) return '';
  return `
    <div class="schema-banner" role="alert">
      <div>
        <h3>${icon('alert', 17)} Supabase Schema Upgrade Needed</h3>
        <p>
          Your Supabase database is connected, but the new v2 tables and QR verification functions are not installed yet.
          Open <strong>Supabase Dashboard → SQL Editor</strong>, paste the contents of <code>supabase/schema.sql</code>, and click <strong>Run</strong>.
        </p>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" data-action="refresh-all">
        ${icon('refresh', 14)} Re-check Database
      </button>
    </div>
  `;
}

function renderNavbar(summary) {
  const unread = summary.unreadNotifications;
  return `
    <header class="navbar">
      <div class="navbar-inner">
        <a href="#available" class="brand-mark" data-nav-tab="available" style="text-decoration:none;color:var(--ink);">
          <span class="brand-icon">${icon('leaf', 19)}</span>
          <span>ShareBite</span>
        </a>

        <nav class="nav-links" aria-label="Main navigation">
          <button type="button" class="nav-link ${ui.activeTab === 'available' ? 'active' : ''}" data-nav-tab="available">
            ${icon('grid', 15)} Available Food
          </button>
          <button type="button" class="nav-link ${ui.activeTab === 'dashboard' ? 'active' : ''}" data-nav-tab="dashboard">
            ${icon('dashboard', 15)} Dashboard
          </button>
          <button type="button" class="nav-link ${ui.activeTab === 'rewards' ? 'active' : ''}" data-nav-tab="rewards">
            ${icon('trophy', 15)} Rewards
          </button>
          <button type="button" class="nav-link ${ui.activeTab === 'notifications' ? 'active' : ''}" data-nav-tab="notifications">
            ${icon('bell', 15)} Alerts ${unread > 0 ? `<span class="badge badge-accepted" style="padding:1px 6px;font-size:0.72rem;">${unread}</span>` : ''}
          </button>
          <button type="button" class="nav-link ${ui.activeTab === 'profile' ? 'active' : ''}" data-nav-tab="profile">
            ${icon('user', 15)} Profile
          </button>
        </nav>

        <div class="nav-actions">
          <button type="button" class="icon-btn" data-action="refresh-all" title="Refresh live data">
            ${icon('refresh', 16)}
          </button>
          <button type="button" id="nav-donate-btn" class="btn btn-primary btn-sm" data-action="open-donate">
            ${icon('plus', 15)} Donate Food
          </button>
          <button type="button" id="logout-btn" class="btn btn-secondary btn-sm" data-action="logout">
            ${icon('logout', 14)} Sign Out
          </button>
        </div>
      </div>
    </header>
  `;
}

function renderMobileNav(summary) {
  const unread = summary.unreadNotifications;
  const items = [
    { id: 'available', label: 'Available Food', ic: 'grid' },
    { id: 'dashboard', label: 'Dashboard', ic: 'dashboard' },
    { id: 'rewards', label: 'Rewards', ic: 'trophy' },
    { id: 'notifications', label: `Alerts${unread ? ` (${unread})` : ''}`, ic: 'bell' },
    { id: 'profile', label: 'Profile', ic: 'user' }
  ];
  return `
    <div class="mobile-nav" role="navigation" aria-label="Mobile navigation">
      ${items.map((it) => `
        <button type="button" class="sub-tab-btn ${ui.activeTab === it.id ? 'active' : ''}" data-nav-tab="${it.id}">
          ${icon(it.ic, 14)} ${esc(it.label)}
        </button>
      `).join('')}
    </div>
  `;
}

function renderSidebar(profile, summary) {
  const next = getNextMilestone(profile?.completed_donations_count || 0, appState.rewardConfig);

  return `
    <aside class="sidebar" aria-label="Account summary">
      <section class="profile-card">
        <div class="profile-top">
          <div class="avatar donor">${esc(profile?.avatar_initials || 'SB')}</div>
          <div style="min-width:0;">
            <div class="profile-name">${esc(profile?.full_name || 'Member')}</div>
            <div class="profile-id" style="overflow:hidden;text-overflow:ellipsis;">${esc(profile?.email || '')}</div>
          </div>
        </div>

        <div class="profile-meta">
          ${profile?.neighborhood ? `<div class="profile-meta-row">${icon('mapPin', 14)} <span>${esc(profile.neighborhood)}</span></div>` : ''}
          ${profile?.phone ? `<div class="profile-meta-row">${icon('phone', 14)} <span>${esc(profile.phone)}</span></div>` : ''}
        </div>

        <div class="stat-highlight gold">
          <div>
            <div class="stat-highlight-label">Reward Points</div>
            <div style="font-size:0.76rem;color:#8a5c14;font-weight:600;margin-top:2px;">
              ${appState.rewardConfig.pointsPerDonation} pts / verified donation
            </div>
          </div>
          <div class="stat-highlight-value">${summary.totalRewardPoints}</div>
        </div>

        <div class="profile-mini-stats">
          <div class="mini-stat">
            <div class="mini-stat-value">${summary.totalDonationsMade}</div>
            <div class="mini-stat-label">Donated</div>
          </div>
          <div class="mini-stat">
            <div class="mini-stat-value">${summary.totalFoodReceived}</div>
            <div class="mini-stat-label">Received</div>
          </div>
          <div class="mini-stat">
            <div class="mini-stat-value">${summary.activeListings}</div>
            <div class="mini-stat-label">Active Now</div>
          </div>
          <div class="mini-stat">
            <div class="mini-stat-value">${summary.pendingDonations + summary.pendingReceives}</div>
            <div class="mini-stat-label">Pending QR</div>
          </div>
        </div>

        ${next ? `
          <div style="margin:12px 0;">
            <div style="display:flex;justify-content:space-between;font-size:0.76rem;font-weight:600;color:var(--ink-secondary);">
              <span>Next: ${esc(next.label)}</span>
              <span>${profile?.completed_donations_count || 0}/${next.count}</span>
            </div>
            <div class="progress-track on-light">
              <div class="progress-fill primary" style="width:${next.progressPct}%"></div>
            </div>
          </div>
        ` : `
          <div class="badge badge-received" style="margin:10px 0;width:100%;justify-content:center;">
            ${icon('trophy', 13)} All Milestones Unlocked!
          </div>
        `}

        <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px;">
          <button type="button" class="btn btn-primary btn-block" data-action="open-donate">
            ${icon('plus', 16)} Donate Food
          </button>
          <button type="button" class="btn btn-accent btn-block" data-action="open-scan-qr">
            ${icon('scan', 16)} Scan Pickup QR
          </button>
        </div>
      </section>
    </aside>
  `;
}

/* ============================================================
   Rendering — Available Food Page
   ============================================================ */

function renderDonationCard(d, userId) {
  const effStatus = getEffectiveDonationStatus(d);
  const meta = getStatusMeta(effStatus);
  const isOwner = d.donor_id === userId;
  const donorSum = appState.donorSummaries[d.donor_id];
  const avgRating = Number(donorSum?.avg_rating || 0);
  const ratingCount = Number(donorSum?.rating_count || 0);
  const topBadge = donorSum?.badges?.length ? donorSum.badges[donorSum.badges.length - 1] : null;

  return `
    <article class="donation-card" data-donation-id="${esc(d.id)}">
      <div class="card-media">
        ${
          d.image_url
            ? `<img src="${esc(d.image_url)}" alt="${esc(d.title)}" loading="lazy" />`
            : `<div class="card-media-placeholder">${icon('package', 34)}<span>${esc(d.category)}</span></div>`
        }
        <div class="card-media-top">
          <span class="badge ${meta.className}">${esc(meta.label)}</span>
          <span class="servings-pill">${esc(d.quantity_available)} ${esc(d.quantity_unit)} left</span>
        </div>
      </div>

      <div class="card-body">
        <div class="card-donor-row">
          <span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong>${esc(d.donor_name)}</strong> · ${esc(d.category)}
            ${topBadge ? `<span class="tag-chip" style="padding:1px 7px;font-size:0.7rem;color:#8a5c14;background:var(--gold-soft);">${esc(topBadge.label)}</span>` : ''}
          </span>
          <span class="rating-inline" title="Donor rating">
            ${icon('star', 13)} ${ratingCount ? `${avgRating} (${ratingCount})` : 'New'}
          </span>
        </div>

        <h3 class="card-title">${esc(d.title)}</h3>
        ${d.description ? `<p class="card-desc">${esc(d.description)}</p>` : ''}

        <div class="card-details">
          <div class="detail-line">
            ${icon('clock', 14)}
            <div>
              <strong>Available:</strong> ${formatTimeRange(d.available_from, d.available_until)}
            </div>
          </div>
          <div class="detail-line">
            ${icon('mapPin', 14)}
            <div>${esc(d.pickup_address)}</div>
          </div>
          ${d.donor_contact ? `
            <div class="detail-line">
              ${icon('phone', 14)}
              <div>${esc(d.donor_contact)}</div>
            </div>
          ` : ''}
        </div>

        ${(d.dietary_tags || []).length ? `
          <div class="card-tags">
            ${d.dietary_tags.slice(0, 4).map((t) => `<span class="tag-chip">${esc(t)}</span>`).join('')}
          </div>
        ` : ''}

        <div class="card-footer">
          ${
            isOwner
              ? `
                <button type="button" class="btn btn-secondary btn-sm" data-action="edit-donation" data-id="${esc(d.id)}">
                  ${icon('edit', 14)} Edit
                </button>
                <button type="button" class="btn btn-danger btn-sm" data-action="cancel-donation" data-id="${esc(d.id)}">
                  ${icon('trash', 14)} Cancel
                </button>
              `
              : `
                <button type="button" class="btn btn-primary btn-sm" data-action="open-accept" data-id="${esc(d.id)}">
                  ${icon('check', 14)} Accept Donation
                </button>
                <button type="button" class="btn btn-secondary btn-sm" data-action="open-detail" data-id="${esc(d.id)}">
                  ${icon('info', 14)} Details
                </button>
              `
          }
        </div>
      </div>
    </article>
  `;
}

function renderAvailableFoodView(userId) {
  const liveList = filterLiveAvailableDonations(appState.donations, {
    query: ui.searchQuery,
    category: ui.categoryFilter
  });

  return `
    <div class="page-header">
      <div>
        <h1>Available Food</h1>
        <p>Live surplus food posted by registered members. Expired and claimed listings are hidden automatically.</p>
      </div>
      <div class="view-toggle">
        <button type="button" class="view-toggle-btn ${ui.feedView === 'grid' ? 'active' : ''}" data-feed-view="grid">
          ${icon('grid', 14)} Grid
        </button>
        <button type="button" class="view-toggle-btn ${ui.feedView === 'map' ? 'active' : ''}" data-feed-view="map">
          ${icon('map', 14)} Map
        </button>
      </div>
    </div>

    <div class="filter-bar">
      <div class="search-box">
        ${icon('search', 16)}
        <input id="feed-search" type="search" placeholder="Search food, category, donor, or area…" value="${esc(ui.searchQuery)}" />
      </div>
      <div class="chip-row">
        ${FOOD_CATEGORIES.map((c) => `
          <button type="button" class="filter-chip ${ui.categoryFilter === c ? 'active' : ''}" data-cat-filter="${esc(c)}">${esc(c)}</button>
        `).join('')}
      </div>
    </div>

    ${
      ui.feedView === 'map'
        ? `
          <div class="map-panel" style="margin-bottom:18px;">
            <div id="feed-map" class="map-canvas"></div>
          </div>
        `
        : ''
    }

    ${
      liveList.length
        ? `<div class="donations-grid">${liveList.map((d) => renderDonationCard(d, userId)).join('')}</div>`
        : `
          <div class="empty-state">
            <div style="color:var(--primary);margin-bottom:8px;">${icon('leaf', 32)}</div>
            <h3>No matching food available right now</h3>
            <p style="margin-bottom:16px;">
              ${ui.searchQuery || ui.categoryFilter !== 'All'
                ? 'Try clearing your search or choosing another food category.'
                : 'Be the first to share surplus food with your community!'}
            </p>
            <button type="button" class="btn btn-primary" data-action="open-donate">
              ${icon('plus', 15)} Post a Food Donation
            </button>
          </div>
        `
    }
  `;
}

/* ============================================================
   Rendering — Unified Dashboard (Donor + Receiver Sections)
   ============================================================ */

function renderDashboardView(summary, userId) {
  const myDonations = appState.donations.filter((d) => d.donor_id === userId);
  const donorRes = appState.donorReservations;
  const myRes = appState.myReservations;

  const myActivity = [
    ...myDonations.map((d) => ({
      time: d.created_at,
      kind: 'Donated',
      title: d.title,
      meta: `${d.quantity_total} ${d.quantity_unit} · ${getStatusMeta(getEffectiveDonationStatus(d)).label}`
    })),
    ...donorRes.map((r) => ({
      time: r.received_at || r.accepted_at,
      kind: r.status === 'received' ? 'Handoff Verified' : 'Claim Received',
      title: `${r.donation?.title || 'Donation'} (${r.receiver_name})`,
      meta: `${r.quantity_claimed} ${r.donation?.quantity_unit || 'units'} · ${getStatusMeta(r.status).label}`
    })),
    ...myRes.map((r) => ({
      time: r.received_at || r.accepted_at,
      kind: r.status === 'received' ? 'Food Received' : 'Reserved Food',
      title: r.donation?.title || 'Donation',
      meta: `${r.quantity_claimed} ${r.donation?.quantity_unit || 'units'} from ${r.donation?.donor_name || 'Donor'}`
    }))
  ].sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime()).slice(0, 20);

  return `
    <div class="page-header">
      <div>
        <h1>My Dashboard</h1>
        <p>Manage everything you donate and receive from one place.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-primary btn-sm" data-action="open-donate">${icon('plus', 15)} Donate Food</button>
        <button type="button" class="btn btn-accent btn-sm" data-action="open-scan-qr">${icon('scan', 15)} Scan QR Code</button>
      </div>
    </div>

    <div class="kpi-grid-6">
      <div class="kpi-card">
        <div class="kpi-card-label">Total Donations Made</div>
        <div class="kpi-card-value">${summary.totalDonationsMade}</div>
        <div class="kpi-card-sub">${summary.activeListings} active listing${summary.activeListings === 1 ? '' : 's'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card-label">Total Food Received</div>
        <div class="kpi-card-value">${summary.totalFoodReceived}</div>
        <div class="kpi-card-sub">${summary.pendingReceives} awaiting pickup</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card-label">Available Listings</div>
        <div class="kpi-card-value">${summary.activeListings}</div>
        <div class="kpi-card-sub">Live right now</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card-label">Pending Donations</div>
        <div class="kpi-card-value">${summary.pendingDonations}</div>
        <div class="kpi-card-sub">Ready for QR scan</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card-label">Successfully Completed</div>
        <div class="kpi-card-value">${summary.successfullyCompleted}</div>
        <div class="kpi-card-sub">Verified handoffs</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card-label">Total Reward Points</div>
        <div class="kpi-card-value">${summary.totalRewardPoints}</div>
        <div class="kpi-card-sub">${appState.badges.length} badge${appState.badges.length === 1 ? '' : 's'} unlocked</div>
      </div>
    </div>

    <div class="sub-tab-bar" role="tablist">
      <button type="button" class="sub-tab-btn ${ui.dashboardSection === 'donating' ? 'active' : ''}" data-dash-tab="donating">
        ${icon('package', 14)} Donating (${myDonations.length})
      </button>
      <button type="button" class="sub-tab-btn ${ui.dashboardSection === 'receiving' ? 'active' : ''}" data-dash-tab="receiving">
        ${icon('heart', 14)} Receiving (${myRes.length})
      </button>
      <button type="button" class="sub-tab-btn ${ui.dashboardSection === 'activity' ? 'active' : ''}" data-dash-tab="activity">
        ${icon('clock', 14)} Recent Activity
      </button>
    </div>

    ${
      ui.dashboardSection === 'donating'
        ? renderDonatingSection(myDonations, donorRes)
        : ui.dashboardSection === 'receiving'
        ? renderReceivingSection(myRes)
        : renderRecentActivitySection(myActivity)
    }
  `;
}

function renderDonatingSection(myDonations, donorRes) {
  const pendingRes = donorRes.filter((r) => ['accepted', 'pending_pickup'].includes(r.status));
  const completedRes = donorRes.filter((r) => r.status === 'received');

  return `
    <section class="activity-section">
      <div class="activity-section-head">
        <h3>${icon('qrCode', 18)} Pending Pickups — Show QR to Receiver</h3>
        <span class="tag-chip">${pendingRes.length} waiting</span>
      </div>
      ${
        pendingRes.length
          ? `<div class="record-list">
              ${pendingRes.map((r) => `
                <div class="record-row">
                  <div class="record-row-main">
                    <div class="record-row-title">
                      ${esc(r.donation?.title || 'Food Donation')}
                      <span class="badge ${getStatusMeta(r.status).className}">${esc(getStatusMeta(r.status).label)}</span>
                    </div>
                    <div class="record-row-meta">
                      <span>${icon('user', 13)} Receiver: <strong>${esc(r.receiver_name)}</strong></span>
                      <span>${icon('package', 13)} ${esc(r.quantity_claimed)} ${esc(r.donation?.quantity_unit || 'units')}</span>
                      <span>${icon('clock', 13)} Accepted ${timeAgo(r.accepted_at)}</span>
                    </div>
                  </div>
                  <div class="record-row-actions">
                    <button type="button" class="btn btn-primary btn-sm" data-action="show-qr" data-res-id="${esc(r.id)}">
                      ${icon('qrCode', 14)} Show QR Code
                    </button>
                    <button type="button" class="btn btn-danger btn-sm" data-action="cancel-res" data-res-id="${esc(r.id)}">
                      Cancel
                    </button>
                  </div>
                </div>
              `).join('')}
            </div>`
          : `<p style="color:var(--ink-secondary);font-size:0.88rem;">No pickups waiting for QR verification right now. When someone accepts your donation, a unique QR code will appear here.</p>`
      }
    </section>

    <section class="activity-section">
      <div class="activity-section-head">
        <h3>${icon('package', 18)} My Donation Listings</h3>
        <button type="button" class="btn btn-soft btn-sm" data-action="open-donate">${icon('plus', 14)} New Listing</button>
      </div>
      ${
        myDonations.length
          ? `<div class="record-list">
              ${myDonations.map((d) => {
                const eff = getEffectiveDonationStatus(d);
                const meta = getStatusMeta(eff);
                const canEdit = !['cancelled', 'received'].includes(eff);
                return `
                  <div class="record-row">
                    <div class="record-row-main">
                      <div class="record-row-title">
                        ${esc(d.title)}
                        <span class="badge ${meta.className}">${esc(meta.label)}</span>
                      </div>
                      <div class="record-row-meta">
                        <span>${icon('package', 13)} ${esc(d.quantity_available)} / ${esc(d.quantity_total)} ${esc(d.quantity_unit)} remaining</span>
                        <span>${icon('clock', 13)} ${formatTimeRange(d.available_from, d.available_until)}</span>
                        <span>${icon('mapPin', 13)} ${esc(d.pickup_address)}</span>
                      </div>
                    </div>
                    <div class="record-row-actions">
                      <button type="button" class="btn btn-secondary btn-sm" data-action="open-detail" data-id="${esc(d.id)}">View</button>
                      ${canEdit ? `<button type="button" class="btn btn-soft btn-sm" data-action="edit-donation" data-id="${esc(d.id)}">${icon('edit', 13)} Edit</button>` : ''}
                      ${canEdit ? `<button type="button" class="btn btn-danger btn-sm" data-action="cancel-donation" data-id="${esc(d.id)}">Cancel</button>` : ''}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>`
          : `<p style="color:var(--ink-secondary);font-size:0.88rem;">You haven't posted any donations yet.</p>`
      }
    </section>

    <section class="activity-section">
      <div class="activity-section-head">
        <h3>${icon('checkCircle', 18)} Completed Donations &amp; Thank-You Notes</h3>
        <span class="tag-chip">${completedRes.length} completed</span>
      </div>
      ${
        completedRes.length
          ? `<div class="record-list">
              ${completedRes.map((r) => `
                <div class="record-row">
                  <div class="record-row-main">
                    <div class="record-row-title">
                      ${esc(r.donation?.title || 'Donation')}
                      <span class="badge badge-received">Successfully Received</span>
                    </div>
                    <div class="record-row-meta">
                      <span>${icon('user', 13)} Received by <strong>${esc(r.receiver_name)}</strong></span>
                      <span>${icon('package', 13)} ${esc(r.quantity_claimed)} ${esc(r.donation?.quantity_unit || 'units')}</span>
                      <span>${icon('checkCircle', 13)} Verified ${formatDateTime(r.received_at)}</span>
                    </div>
                    ${r.thank_you_message ? `<div class="thank-you-quote">${esc(r.thank_you_message)}</div>` : ''}
                  </div>
                </div>
              `).join('')}
            </div>`
          : `<p style="color:var(--ink-secondary);font-size:0.88rem;">Verified pickups and thank-you notes from receivers will appear here.</p>`
      }
    </section>
  `;
}

function renderReceivingSection(myRes) {
  const activeRes = myRes.filter((r) => ['accepted', 'pending_pickup'].includes(r.status));
  const pastRes = myRes.filter((r) => !['accepted', 'pending_pickup'].includes(r.status));

  return `
    <section class="activity-section">
      <div class="activity-section-head">
        <h3>${icon('scan', 18)} Active Pickups — Scan Donor's QR Code</h3>
        <button type="button" class="btn btn-accent btn-sm" data-action="open-scan-qr">
          ${icon('scan', 14)} Open QR Scanner
        </button>
      </div>
      ${
        activeRes.length
          ? `<div class="record-list">
              ${activeRes.map((r) => {
                const d = r.donation || {};
                const mapsUrl = buildGoogleMapsUrl(d.latitude, d.longitude, d.pickup_address);
                return `
                  <div class="record-row">
                    <div class="record-row-main">
                      <div class="record-row-title">
                        ${esc(d.title || 'Food Donation')}
                        <span class="badge ${getStatusMeta(r.status).className}">${esc(getStatusMeta(r.status).label)}</span>
                      </div>
                      <div class="record-row-meta">
                        <span>${icon('user', 13)} Donor: <strong>${esc(d.donor_name || 'Donor')}</strong></span>
                        <span>${icon('package', 13)} Reserved: ${esc(r.quantity_claimed)} ${esc(d.quantity_unit || 'units')}</span>
                        <span>${icon('mapPin', 13)} ${esc(d.pickup_address || '')}</span>
                        ${d.donor_contact ? `<span>${icon('phone', 13)} ${esc(d.donor_contact)}</span>` : ''}
                      </div>
                      ${d.pickup_instructions ? `<div class="thank-you-quote" style="background:var(--bg-subtle);border-left-color:var(--info);"><strong>Pickup Instructions:</strong> ${esc(d.pickup_instructions)}</div>` : ''}
                    </div>
                    <div class="record-row-actions">
                      <button type="button" class="btn btn-primary btn-sm" data-action="open-scan-qr" data-res-id="${esc(r.id)}">
                        ${icon('scan', 14)} Scan QR Code
                      </button>
                      <a href="${esc(mapsUrl)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">
                        ${icon('navigation', 14)} Directions
                      </a>
                      <button type="button" class="btn btn-danger btn-sm" data-action="cancel-res" data-res-id="${esc(r.id)}">
                        Release
                      </button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>`
          : `<p style="color:var(--ink-secondary);font-size:0.88rem;">You have no active pickups. Browse <strong>Available Food</strong> to accept a donation.</p>`
      }
    </section>

    <section class="activity-section">
      <div class="activity-section-head">
        <h3>${icon('heart', 18)} Received Food History</h3>
        <span class="tag-chip">${pastRes.length} record${pastRes.length === 1 ? '' : 's'}</span>
      </div>
      ${
        pastRes.length
          ? `<div class="record-list">
              ${pastRes.map((r) => {
                const rated = appState.myRatings.find((rt) => rt.reservation_id === r.id);
                return `
                  <div class="record-row">
                    <div class="record-row-main">
                      <div class="record-row-title">
                        ${esc(r.donation?.title || 'Donation')}
                        <span class="badge ${getStatusMeta(r.status).className}">${esc(getStatusMeta(r.status).label)}</span>
                      </div>
                      <div class="record-row-meta">
                        <span>${icon('user', 13)} Donor: ${esc(r.donation?.donor_name || 'Donor')}</span>
                        <span>${icon('package', 13)} ${esc(r.quantity_claimed)} ${esc(r.donation?.quantity_unit || 'units')}</span>
                        <span>${icon('clock', 13)} ${formatDateTime(r.received_at || r.cancelled_at || r.accepted_at)}</span>
                      </div>
                      ${r.thank_you_message ? `<div class="thank-you-quote">${esc(r.thank_you_message)}</div>` : ''}
                    </div>
                    <div class="record-row-actions">
                      ${
                        r.status === 'received' && !rated
                          ? `<button type="button" class="btn btn-soft btn-sm" data-action="open-rate" data-res-id="${esc(r.id)}">${icon('star', 13)} Rate Donor</button>`
                          : rated
                          ? `<span class="badge badge-received">${icon('star', 12)} Rated ${rated.stars}/5</span>`
                          : ''
                      }
                    </div>
                  </div>
                `;
              }).join('')}
            </div>`
          : `<p style="color:var(--ink-secondary);font-size:0.88rem;">Your received food history will appear here once you complete a QR pickup.</p>`
      }
    </section>
  `;
}

function renderRecentActivitySection(activity) {
  return `
    <section class="activity-section">
      <div class="activity-section-head">
        <h3>${icon('clock', 18)} Recent Activity</h3>
      </div>
      ${
        activity.length
          ? `<div class="record-list">
              ${activity.map((item) => `
                <div class="record-row">
                  <div class="record-row-main">
                    <div class="record-row-title">
                      <span class="tag-chip">${esc(item.kind)}</span>
                      ${esc(item.title)}
                    </div>
                    <div class="record-row-meta">
                      <span>${esc(item.meta)}</span>
                      <span>${timeAgo(item.time)}</span>
                    </div>
                  </div>
                </div>
              `).join('')}
            </div>`
          : `<p style="color:var(--ink-secondary);font-size:0.88rem;">No activity yet. Post or accept a donation to get started!</p>`
      }
    </section>
  `;
}

/* ============================================================
   Rendering — Rewards, Badges & Leaderboard
   ============================================================ */

function renderRewardsView(profile) {
  const completedCount = Number(profile?.completed_donations_count || 0);
  const points = Number(profile?.reward_points || 0);
  const milestones = computeEarnedMilestones(completedCount, appState.rewardConfig);
  const next = getNextMilestone(completedCount, appState.rewardConfig);

  return `
    <div class="page-header">
      <div>
        <h1>Rewards &amp; Leaderboard</h1>
        <p>Earn <strong>${appState.rewardConfig.pointsPerDonation} points</strong> once per verified donation. Points are awarded automatically after QR verification.</p>
      </div>
    </div>

    <section class="reward-hero">
      <div style="flex:1;min-width:240px;">
        <div style="font-size:0.82rem;text-transform:uppercase;letter-spacing:0.08em;opacity:0.85;">Your Reward Balance</div>
        <h2>${points} Points</h2>
        <p>${completedCount} successfully verified donation${completedCount === 1 ? '' : 's'} completed.</p>
        ${
          next
            ? `
              <div style="margin-top:12px;max-width:420px;">
                <div style="display:flex;justify-content:space-between;font-size:0.8rem;opacity:0.9;">
                  <span>Progress to ${esc(next.label)}</span>
                  <span>${completedCount} / ${next.count} (${next.remaining} more)</span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill" style="width:${next.progressPct}%"></div>
                </div>
              </div>
            `
            : `<p style="margin-top:8px;color:#ffd982;font-weight:700;">You've unlocked every donor milestone badge!</p>`
        }
      </div>
      <div style="display:flex;gap:10px;align-items:center;">
        <div style="background:rgba(255,255,255,0.14);padding:16px 20px;border-radius:16px;text-align:center;">
          <div style="font-size:1.6rem;font-weight:800;">${appState.badges.length}</div>
          <div style="font-size:0.78rem;opacity:0.88;">Badges</div>
        </div>
      </div>
    </section>

    <h3 style="font-size:1.25rem;margin-bottom:12px;">Milestone Badges</h3>
    <div class="milestone-grid">
      ${milestones.map((m) => `
        <div class="milestone-card ${m.unlocked ? 'unlocked' : ''}">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <span class="milestone-icon">${icon(m.unlocked ? 'trophy' : 'award', 20)}</span>
            <span class="badge ${m.unlocked ? 'badge-received' : 'badge-expired'}">${m.unlocked ? 'Unlocked' : `${m.count} donations`}</span>
          </div>
          <div style="font-weight:700;font-size:1.02rem;color:var(--ink);">${esc(m.label)}</div>
          <div style="font-size:0.82rem;color:var(--ink-secondary);">${esc(m.description)}</div>
          <div class="progress-track on-light">
            <div class="progress-fill primary" style="width:${m.progressPct}%"></div>
          </div>
        </div>
      `).join('')}
    </div>

    <div class="two-col-grid">
      <section class="activity-section">
        <div class="activity-section-head">
          <h3>${icon('trophy', 18)} Community Leaderboard</h3>
        </div>
        ${
          appState.leaderboard.length
            ? `<div class="leaderboard-list">
                ${appState.leaderboard.map((row, idx) => `
                  <div class="leaderboard-row ${row.user_id === profile?.id ? 'is-me' : ''}">
                    <span class="rank-badge ${idx < 3 ? `rank-${idx + 1}` : ''}">${idx + 1}</span>
                    <div class="avatar donor" style="width:36px;height:36px;font-size:0.85rem;">${esc(row.avatar_initials || 'SB')}</div>
                    <div style="flex:1;min-width:140px;">
                      <div style="font-weight:700;font-size:0.93rem;">
                        ${esc(row.full_name)} ${row.user_id === profile?.id ? '<span class="tag-chip" style="padding:1px 6px;font-size:0.7rem;">You</span>' : ''}
                      </div>
                      <div style="font-size:0.78rem;color:var(--ink-secondary);">
                        ${row.completed_donations_count} verified · ${Number(row.rating_count) ? `${row.avg_rating}★` : 'No ratings yet'}
                      </div>
                    </div>
                    <div style="text-align:right;">
                      <div style="font-weight:800;color:var(--primary);">${row.reward_points} pts</div>
                    </div>
                  </div>
                `).join('')}
              </div>`
            : `<p style="color:var(--ink-secondary);font-size:0.88rem;">No verified donations yet. Complete the first QR-verified handoff to lead the board!</p>`
        }
      </section>

      <section class="activity-section">
        <div class="activity-section-head">
          <h3>${icon('sparkle', 18)} Points History</h3>
        </div>
        ${
          appState.rewardLedger.length
            ? `<div class="record-list">
                ${appState.rewardLedger.map((entry) => `
                  <div class="record-row">
                    <div class="record-row-main">
                      <div class="record-row-title">${esc(entry.reason)}</div>
                      <div class="record-row-meta"><span>${formatDateTime(entry.created_at)}</span></div>
                    </div>
                    <span class="badge badge-received">+${entry.points} pts</span>
                  </div>
                `).join('')}
              </div>`
            : `<p style="color:var(--ink-secondary);font-size:0.88rem;">Points you earn from completed donations will appear here.</p>`
        }
      </section>
    </div>
  `;
}

/* ============================================================
   Rendering — Notifications
   ============================================================ */

function renderNotificationsView() {
  const unread = appState.notifications.filter((n) => !n.is_read).length;

  return `
    <div class="page-header">
      <div>
        <h1>Notifications</h1>
        <p>Acceptance alerts, automatic thank-you messages, pickup confirmations, and unlocked badges.</p>
      </div>
      ${
        unread > 0
          ? `<button type="button" class="btn btn-secondary btn-sm" data-action="mark-all-read">${icon('check', 14)} Mark all read (${unread})</button>`
          : ''
      }
    </div>

    ${
      appState.notifications.length
        ? `<div class="notif-list">
            ${appState.notifications.map((n) => `
              <article class="notif-item ${!n.is_read ? 'unread' : ''} ${n.type === 'thank_you' ? 'thank-you' : ''} ${n.type === 'badge_earned' ? 'badge-alert' : ''}">
                <div style="flex:1;">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <strong style="font-size:0.95rem;">${esc(n.title)}</strong>
                    ${!n.is_read ? '<span class="badge badge-accepted" style="padding:1px 7px;font-size:0.7rem;">New</span>' : ''}
                    <span style="font-size:0.76rem;color:var(--ink-muted);">${timeAgo(n.created_at)}</span>
                  </div>
                  <div class="notif-msg">${esc(n.message)}</div>
                </div>
                ${!n.is_read ? `<button type="button" class="btn btn-ghost btn-sm" data-action="mark-read" data-id="${esc(n.id)}">Mark read</button>` : ''}
              </article>
            `).join('')}
          </div>`
        : `
          <div class="empty-state">
            <div style="color:var(--primary);margin-bottom:8px;">${icon('bell', 30)}</div>
            <h3>You're all caught up</h3>
            <p>Notifications for accepted donations, QR verification, and thank-you notes will show up here.</p>
          </div>
        `
    }
  `;
}

/* ============================================================
   Rendering — Profile
   ============================================================ */

function renderProfileView(profile, summary) {
  return `
    <div class="page-header">
      <div>
        <h1>My Profile</h1>
        <p>Update your personal details and view your verified impact summary.</p>
      </div>
      <button type="button" class="btn btn-danger btn-sm" data-action="logout">
        ${icon('logout', 14)} Sign Out
      </button>
    </div>

    <div class="two-col-grid">
      <section class="activity-section">
        <div class="activity-section-head">
          <h3>${icon('user', 18)} Edit Profile</h3>
        </div>
        ${ui.profileError ? `<div class="form-error">${esc(ui.profileError)}</div>` : ''}
        ${ui.profileMessage ? `<div class="form-success">${esc(ui.profileMessage)}</div>` : ''}

        <form id="profile-form">
          <div class="form-group">
            <label class="form-label" for="prof-name">Full Name</label>
            <input id="prof-name" name="full_name" class="form-input" value="${esc(profile?.full_name || '')}" required />
          </div>
          <div class="form-group">
            <label class="form-label">Email Address</label>
            <input class="form-input" value="${esc(profile?.email || '')}" disabled />
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="prof-phone">Contact Phone</label>
              <input id="prof-phone" name="phone" class="form-input" value="${esc(profile?.phone || '')}" placeholder="+91 ..." />
            </div>
            <div class="form-group">
              <label class="form-label" for="prof-org">Organization (optional)</label>
              <input id="prof-org" name="organization" class="form-input" value="${esc(profile?.organization || '')}" placeholder="Kitchen, café, or individual" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="prof-neighborhood">Area / Neighborhood</label>
            <input id="prof-neighborhood" name="neighborhood" class="form-input" value="${esc(profile?.neighborhood || '')}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="prof-address">Default Pickup Address</label>
            <input id="prof-address" name="address" class="form-input" value="${esc(profile?.address || '')}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="prof-bio">Short Bio</label>
            <textarea id="prof-bio" name="bio" class="form-textarea" rows="3">${esc(profile?.bio || '')}</textarea>
          </div>
          <button type="submit" class="btn btn-primary" ${ui.profileBusy ? 'disabled' : ''}>
            ${ui.profileBusy ? 'Saving…' : 'Save Profile'}
          </button>
        </form>
      </section>

      <section class="activity-section">
        <div class="activity-section-head">
          <h3>${icon('award', 18)} Impact &amp; Account Summary</h3>
        </div>
        <div class="profile-mini-stats" style="margin-bottom:14px;">
          <div class="mini-stat">
            <div class="mini-stat-value">${summary.totalDonationsMade}</div>
            <div class="mini-stat-label">Donations Posted</div>
          </div>
          <div class="mini-stat">
            <div class="mini-stat-value">${summary.successfullyCompleted}</div>
            <div class="mini-stat-label">Verified Given</div>
          </div>
          <div class="mini-stat">
            <div class="mini-stat-value">${summary.totalFoodReceived}</div>
            <div class="mini-stat-label">Food Received</div>
          </div>
          <div class="mini-stat">
            <div class="mini-stat-value">${summary.totalRewardPoints}</div>
            <div class="mini-stat-label">Reward Points</div>
          </div>
        </div>

        <h4 style="margin:14px 0 8px;">Earned Badges</h4>
        ${
          appState.badges.length
            ? `<div class="chip-row">${appState.badges.map((b) => `<span class="badge badge-received">${icon('trophy', 12)} ${esc(b.badge_label)}</span>`).join('')}</div>`
            : `<p style="color:var(--ink-secondary);font-size:0.86rem;">Complete 5 verified donations to earn your first <strong>Food Hero</strong> badge!</p>`
        }

        <div style="margin-top:18px;display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-soft btn-sm" data-nav-tab="dashboard">View Full History</button>
          <button type="button" class="btn btn-secondary btn-sm" data-nav-tab="rewards">View Leaderboard</button>
        </div>
      </section>
    </div>
  `;
}

/* ============================================================
   Rendering — Modals
   ============================================================ */

function renderDonateModal() {
  const d = ui.donateDraft;
  const isEditing = Boolean(d.editingId);
  return `
    <div class="modal-backdrop" data-modal-backdrop>
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="donate-modal-title">
        <div class="modal-header">
          <div>
            <h2 id="donate-modal-title">${isEditing ? 'Edit Food Donation' : 'Donate Food'}</h2>
            <p>Share accurate details so receivers can pick up safely before expiry.</p>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="Close">${icon('x', 18)}</button>
        </div>

        <form id="donate-form">
          <div class="modal-body">
            ${d.error ? `<div class="form-error">${esc(d.error)}</div>` : ''}

            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="don-title">Food Item Name *</label>
                <input id="don-title" name="title" class="form-input" placeholder="e.g. Fresh Veg Biryani Bowls" value="${esc(d.title)}" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="don-category">Food Category *</label>
                <select id="don-category" name="category" class="form-select">
                  ${DONATION_CATEGORIES.map((c) => `<option value="${esc(c)}" ${d.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
                </select>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="don-desc">Food Description</label>
              <textarea id="don-desc" name="description" class="form-textarea" rows="2" placeholder="Describe ingredients, freshness, and packing...">${esc(d.description)}</textarea>
            </div>

            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="don-qty">Quantity *</label>
                <input id="don-qty" name="quantityTotal" type="number" min="1" max="10000" class="form-input" value="${esc(d.quantityTotal)}" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="don-unit">Unit</label>
                <select id="don-unit" name="quantityUnit" class="form-select">
                  ${QUANTITY_UNITS.map((u) => `<option value="${esc(u)}" ${d.quantityUnit === u ? 'selected' : ''}>${esc(u)}</option>`).join('')}
                </select>
              </div>
            </div>

            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="don-from">Available From *</label>
                <input id="don-from" name="availableFrom" type="datetime-local" class="form-input" value="${esc(d.availableFrom)}" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="don-until">Available Until *</label>
                <input id="don-until" name="availableUntil" type="datetime-local" class="form-input" value="${esc(d.availableUntil)}" required />
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="don-address">Pickup Location / Complete Address *</label>
              <input id="don-address" name="pickupAddress" class="form-input" placeholder="Street, building, floor, landmark" value="${esc(d.pickupAddress)}" required />
            </div>

            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="don-contact">Donor Contact Information *</label>
                <input id="don-contact" name="donorContact" class="form-input" placeholder="Phone number or pickup desk contact" value="${esc(d.donorContact)}" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="don-instructions">Pickup Instructions</label>
                <input id="don-instructions" name="pickupInstructions" class="form-input" placeholder="e.g. Ring bell at Gate B" value="${esc(d.pickupInstructions)}" />
              </div>
            </div>

            <div class="form-group">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
                <label class="form-label" style="margin:0;">Optional GPS Map Pin</label>
                <button type="button" class="btn btn-soft btn-sm" data-action="detect-gps">${icon('locate', 14)} Use My GPS</button>
              </div>
              <div id="picker-map" class="map-canvas compact" style="margin-bottom:8px;"></div>
              <div class="form-row">
                <input id="don-lat" name="latitude" type="number" step="0.000001" class="form-input" placeholder="Latitude (optional)" value="${esc(d.latitude)}" />
                <input id="don-lng" name="longitude" type="number" step="0.000001" class="form-input" placeholder="Longitude (optional)" value="${esc(d.longitude)}" />
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Optional Food Image</label>
              <div class="photo-uploader">
                ${
                  ui.cameraActive
                    ? `<video id="camera-video" class="camera-video" autoplay playsinline muted></video>`
                    : d.imageUrl
                    ? `<img id="donate-photo-preview" src="${esc(d.imageUrl)}" alt="Food preview" class="photo-preview" />`
                    : `<p style="font-size:0.84rem;color:var(--ink-secondary);margin-bottom:10px;">No image added yet (optional).</p>`
                }
                <div class="photo-actions">
                  ${
                    ui.cameraActive
                      ? `
                        <button type="button" class="btn btn-primary btn-sm" data-action="snap-photo">${icon('camera', 14)} Snap Photo</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-action="stop-camera">Cancel Camera</button>
                      `
                      : `
                        <button type="button" class="btn btn-soft btn-sm" data-action="start-camera">${icon('camera', 14)} Camera</button>
                        <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                          ${icon('upload', 14)} Upload Image
                          <input id="donate-file-input" type="file" accept="image/*" style="display:none;" />
                        </label>
                        ${d.imageUrl ? `<button type="button" class="btn btn-ghost btn-sm" data-action="remove-photo">Remove</button>` : ''}
                      `
                  }
                </div>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Dietary &amp; Packing Tags</label>
              <div class="chip-row">
                ${DIETARY_OPTIONS.map((t) => `
                  <button type="button" class="filter-chip ${d.dietaryTags.includes(t) ? 'active' : ''}" data-toggle-diet="${esc(t)}">${esc(t)}</button>
                `).join('')}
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
            <button type="submit" id="submit-donation-btn" class="btn btn-primary btn-lg" ${ui.donateBusy ? 'disabled' : ''}>
              ${ui.donateBusy ? '<span class="spinner spinner-sm"></span> Saving…' : isEditing ? 'Save Changes' : 'Publish Donation'}
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderDetailModal() {
  const d = appState.donations.find((x) => x.id === ui.modal?.donationId);
  if (!d) return '';
  const eff = getEffectiveDonationStatus(d);
  const meta = getStatusMeta(eff);
  const mapsUrl = buildGoogleMapsUrl(Number(d.latitude), Number(d.longitude), d.pickup_address);
  const isOwner = d.donor_id === appState.session?.user?.id;

  return `
    <div class="modal-backdrop" data-modal-backdrop>
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div>
            <h2>${esc(d.title)}</h2>
            <p>Donated by <strong>${esc(d.donor_name)}</strong> · ${esc(d.category)}</p>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal">${icon('x', 18)}</button>
        </div>
        <div class="modal-body">
          ${d.image_url ? `<img src="${esc(d.image_url)}" alt="${esc(d.title)}" style="width:100%;height:210px;object-fit:cover;border-radius:14px;margin-bottom:14px;" />` : ''}
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
            <span class="badge ${meta.className}">${esc(meta.label)}</span>
            <span class="tag-chip">${esc(d.quantity_available)} of ${esc(d.quantity_total)} ${esc(d.quantity_unit)} available</span>
            ${(d.dietary_tags || []).map((t) => `<span class="tag-chip">${esc(t)}</span>`).join('')}
          </div>
          ${d.description ? `<p style="margin-bottom:14px;color:var(--ink-secondary);">${esc(d.description)}</p>` : ''}
          <div class="card-details" style="margin-bottom:14px;">
            <div class="detail-line">${icon('clock', 15)} <span><strong>Available:</strong> ${formatTimeRange(d.available_from, d.available_until)}</span></div>
            <div class="detail-line">${icon('mapPin', 15)} <span><strong>Pickup Location:</strong> ${esc(d.pickup_address)}</span></div>
            ${d.donor_contact ? `<div class="detail-line">${icon('phone', 15)} <span><strong>Donor Contact:</strong> ${esc(d.donor_contact)}</span></div>` : ''}
            ${d.pickup_instructions ? `<div class="detail-line">${icon('info', 15)} <span><strong>Instructions:</strong> ${esc(d.pickup_instructions)}</span></div>` : ''}
            <div class="detail-line">${icon('alert', 15)} <span><strong>Allergens:</strong> ${esc(d.allergens || 'None declared')}${d.storage_note ? ` · <strong>Storage:</strong> ${esc(d.storage_note)}` : ''}</span></div>
          </div>
          ${Number.isFinite(Number(d.latitude)) && Number.isFinite(Number(d.longitude)) ? `<div id="detail-map" class="map-canvas compact" style="margin-bottom:10px;"></div>` : ''}
          <a href="${esc(mapsUrl)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">${icon('navigation', 14)} Open in Google Maps</a>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-action="close-modal">Close</button>
          ${!isOwner && eff === 'available' ? `<button type="button" class="btn btn-primary" data-action="open-accept" data-id="${esc(d.id)}">${icon('check', 15)} Accept Donation</button>` : ''}
        </div>
      </div>
    </div>
  `;
}

function renderAcceptModal() {
  const d = appState.donations.find((x) => x.id === ui.acceptDraft.donationId);
  const confirmed = ui.acceptDraft.confirmedPickup;
  if (!d && !confirmed) return '';

  if (confirmed) {
    const p = confirmed.pickup_info || {};
    const mapsUrl = buildGoogleMapsUrl(Number(p.latitude), Number(p.longitude), p.pickup_address);
    return `
      <div class="modal-backdrop" data-modal-backdrop>
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header">
            <div>
              <h2>Donation Accepted!</h2>
              <p>Reserved successfully. The donor has been notified.</p>
            </div>
            <button type="button" class="icon-btn" data-action="close-modal">${icon('x', 18)}</button>
          </div>
          <div class="modal-body">
            <div class="form-success" style="margin-bottom:14px;">
              You reserved <strong>${confirmed.reservation.quantity_claimed} ${esc(p.quantity_unit || 'units')}</strong> of <strong>${esc(p.title)}</strong>.
              When you arrive, ask the donor to show their unique QR code and scan it from your Dashboard.
            </div>
            <div class="card-details" style="margin-bottom:14px;">
              <div class="detail-line">${icon('user', 15)} <span><strong>Donor:</strong> ${esc(p.donor_name)}</span></div>
              ${p.donor_contact ? `<div class="detail-line">${icon('phone', 15)} <span><strong>Contact:</strong> ${esc(p.donor_contact)}</span></div>` : ''}
              <div class="detail-line">${icon('mapPin', 15)} <span><strong>Address:</strong> ${esc(p.pickup_address)}</span></div>
              <div class="detail-line">${icon('clock', 15)} <span><strong>Window:</strong> ${formatTimeRange(p.available_from, p.available_until)}</span></div>
              ${p.pickup_instructions ? `<div class="detail-line">${icon('info', 15)} <span><strong>Pickup Instructions:</strong> ${esc(p.pickup_instructions)}</span></div>` : ''}
            </div>
            ${Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude)) ? `<div id="accept-pickup-map" class="map-canvas compact" style="margin-bottom:10px;"></div>` : ''}
            <a href="${esc(mapsUrl)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">${icon('navigation', 14)} Open Directions</a>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-action="close-modal">Done</button>
            <button type="button" class="btn btn-primary" data-action="go-receiving">${icon('scan', 15)} Go to My Pickups</button>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="modal-backdrop" data-modal-backdrop>
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div>
            <h2>Accept Donation</h2>
            <p>${esc(d.title)} · by ${esc(d.donor_name)}</p>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal">${icon('x', 18)}</button>
        </div>
        <form id="accept-form">
          <div class="modal-body">
            ${ui.acceptDraft.error ? `<div class="form-error">${esc(ui.acceptDraft.error)}</div>` : ''}
            <div class="form-group">
              <label class="form-label" for="accept-qty">
                Quantity to Reserve (max ${d.quantity_available} ${esc(d.quantity_unit)})
              </label>
              <input id="accept-qty" type="number" class="form-input" min="1" max="${d.quantity_available}" value="${ui.acceptDraft.quantity}" required />
              <span class="form-caption">Partial acceptance is supported — leave remaining units for other neighbors if you don't need them all.</span>
            </div>
            <div class="card-details">
              <div class="detail-line">${icon('mapPin', 14)} <span>${esc(d.pickup_address)}</span></div>
              <div class="detail-line">${icon('clock', 14)} <span>${formatTimeRange(d.available_from, d.available_until)}</span></div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-action="close-modal">Cancel</button>
            <button type="submit" class="btn btn-primary btn-lg" ${ui.acceptDraft.busy ? 'disabled' : ''}>
              ${ui.acceptDraft.busy ? '<span class="spinner spinner-sm"></span> Reserving…' : 'Confirm & Reserve'}
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderShowQrModal() {
  const q = ui.qrDisplay;
  const r = q.reservation;
  return `
    <div class="modal-backdrop" data-modal-backdrop>
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div>
            <h2>Pickup Verification QR Code</h2>
            <p>Unique, single-use code for <strong>${esc(r?.receiver_name || 'Receiver')}</strong></p>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal">${icon('x', 18)}</button>
        </div>
        <div class="modal-body">
          ${
            q.loading
              ? `<div style="padding:40px;text-align:center;"><div class="spinner" style="margin:0 auto 12px;"></div><p>Generating secure QR code…</p></div>`
              : q.error
              ? `<div class="form-error">${esc(q.error)}</div>`
              : `
                <div class="qr-card">
                  <span class="badge badge-pending_pickup" style="margin-bottom:8px;">Single-Use · Expires After Verification</span>
                  <div style="font-weight:700;font-size:1.05rem;">${esc(r?.donation?.title || 'Donation')}</div>
                  <div style="font-size:0.84rem;color:var(--ink-secondary);margin-bottom:6px;">
                    ${esc(r?.quantity_claimed)} ${esc(r?.donation?.quantity_unit || 'units')} · Receiver: ${esc(r?.receiver_name)}
                  </div>
                  <div class="qr-img-wrap">
                    <img src="${q.dataUrl}" alt="Unique pickup verification QR code" />
                  </div>
                  <div style="margin-top:8px;">
                    <div style="font-size:0.75rem;color:var(--ink-muted);margin-bottom:4px;">Manual fallback code (if camera unavailable):</div>
                    <span class="qr-code-pill">${esc(q.shortCode)}</span>
                  </div>
                </div>
                <p style="font-size:0.82rem;color:var(--ink-secondary);text-align:center;">
                  Only share this screen with <strong>${esc(r?.receiver_name)}</strong> at the moment of food handoff.
                  Once scanned, this QR is permanently invalidated and you earn <strong>${appState.rewardConfig.pointsPerDonation} points</strong> (once per donation).
                </p>
              `
          }
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-primary" data-action="close-modal">Close</button>
        </div>
      </div>
    </div>
  `;
}

function renderScanQrModal() {
  const s = ui.qrScan;

  if (s.result) {
    return `
      <div class="modal-backdrop" data-modal-backdrop>
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header">
            <div>
              <h2>Successfully Received!</h2>
              <p>QR verified and thank-you message sent to the donor.</p>
            </div>
            <button type="button" class="icon-btn" data-action="close-modal">${icon('x', 18)}</button>
          </div>
          <div class="modal-body">
            <div class="form-success" style="margin-bottom:14px;">
              <strong>${esc(s.result.donation_title)}</strong> (${s.result.quantity_claimed} ${esc(s.result.quantity_unit)}) from <strong>${esc(s.result.donor_name)}</strong> is now marked <strong>Successfully Received</strong>.
              ${s.result.points_awarded > 0 ? `<br/>The donor earned <strong>+${s.result.points_awarded} reward points</strong>!` : ''}
            </div>
            ${
              s.result.badges_unlocked?.length
                ? `<div class="badge badge-received" style="margin-bottom:12px;">${icon('trophy', 13)} Donor unlocked: ${s.result.badges_unlocked.map((b) => esc(b.label)).join(', ')}</div>`
                : ''
            }
            <div style="font-size:0.82rem;font-weight:700;margin-bottom:4px;">Thank-you message sent to donor:</div>
            <div class="thank-you-quote">${esc(s.result.thank_you_message)}</div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-primary" data-action="close-modal">Done</button>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="modal-backdrop" data-modal-backdrop>
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div>
            <h2>Scan QR Code to Confirm Pickup</h2>
            <p>Scan the unique QR code shown on the donor's dashboard.</p>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal">${icon('x', 18)}</button>
        </div>
        <div class="modal-body">
          ${s.error ? `<div class="form-error">${esc(s.error)}</div>` : ''}

          <div class="qr-scanner-box">
            <div id="qr-reader" style="width:100%;">
              ${!s.scanning ? `<div style="padding:30px;text-align:center;">${icon('scan', 36)}<p style="margin-top:8px;font-size:0.86rem;">Tap "Start Camera Scanner" or upload a QR photo.</p></div>` : ''}
            </div>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px;">
            ${
              s.scanning
                ? `<button type="button" class="btn btn-secondary btn-sm" data-action="stop-qr-scan">Stop Camera</button>`
                : `<button type="button" class="btn btn-primary btn-sm" data-action="start-qr-scan">${icon('camera', 14)} Start Camera Scanner</button>`
            }
            <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
              ${icon('upload', 14)} Upload QR Image
              <input id="qr-file-input" type="file" accept="image/*" style="display:none;" />
            </label>
          </div>

          <div class="form-group">
            <label class="form-label" for="qr-personal-msg">Optional Personal Thank-You Message</label>
            <textarea id="qr-personal-msg" class="form-textarea" rows="2" placeholder="Add a personal note (default thank-you message is sent automatically)...">${esc(s.personalMessage)}</textarea>
            <span class="form-caption">Default message: "${esc(appState.rewardConfig.defaultThankYouMessage)}"</span>
          </div>

          <form id="qr-manual-form">
            <label class="form-label" for="qr-manual-code">Or enter donor's 6-character code manually</label>
            <div style="display:flex;gap:8px;margin-top:4px;">
              <input id="qr-manual-code" class="form-input" placeholder="e.g. A1B2C3" value="${esc(s.manualCode)}" style="text-transform:uppercase;letter-spacing:0.1em;font-family:monospace;" />
              <button type="submit" class="btn btn-accent" ${s.busy ? 'disabled' : ''}>
                ${s.busy ? 'Verifying…' : 'Verify Pickup'}
              </button>
            </div>
          </form>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-action="close-modal">Close</button>
        </div>
      </div>
    </div>
  `;
}

function renderRateModal() {
  const r = ui.rateDraft;
  return `
    <div class="modal-backdrop" data-modal-backdrop>
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div>
            <h2>Rate ${esc(r.donorName)}</h2>
            <p>${esc(r.donationTitle)}</p>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal">${icon('x', 18)}</button>
        </div>
        <form id="rate-form">
          <div class="modal-body">
            ${r.error ? `<div class="form-error">${esc(r.error)}</div>` : ''}
            <div class="form-group">
              <label class="form-label">Rating</label>
              <div class="star-picker">
                ${[1, 2, 3, 4, 5].map((n) => `
                  <button type="button" class="star-btn ${r.stars >= n ? 'active' : ''}" data-rate-star="${n}" aria-label="${n} stars">${icon('star', 20)}</button>
                `).join('')}
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Quick Tags</label>
              <div class="chip-row">
                ${RATING_TAGS.map((t) => `
                  <button type="button" class="filter-chip ${r.selectedTags.includes(t) ? 'active' : ''}" data-rate-tag="${esc(t)}">${esc(t)}</button>
                `).join('')}
              </div>
            </div>
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" for="rate-comment">Comment (optional)</label>
              <textarea id="rate-comment" class="form-textarea" rows="3" placeholder="Share your experience...">${esc(r.comment)}</textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-action="close-modal">Cancel</button>
            <button type="submit" class="btn btn-primary" ${r.busy ? 'disabled' : ''}>${r.busy ? 'Submitting…' : 'Submit Rating'}</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  if (!ui.modal) {
    root.innerHTML = '';
    return;
  }

  let html = '';
  if (ui.modal.type === 'donate') html = renderDonateModal();
  else if (ui.modal.type === 'detail') html = renderDetailModal();
  else if (ui.modal.type === 'accept') html = renderAcceptModal();
  else if (ui.modal.type === 'show_qr') html = renderShowQrModal();
  else if (ui.modal.type === 'scan_qr') html = renderScanQrModal();
  else if (ui.modal.type === 'rate') html = renderRateModal();

  root.innerHTML = html;
  wireModalEvents();
}

/* ============================================================
   Main Render Loop
   ============================================================ */

function render() {
  const root = document.getElementById('app');
  if (!root) return;

  if (appState.booting) {
    root.innerHTML = `
      <div class="loading-screen">
        <div class="spinner"></div>
        <div style="font-weight:600;">Loading ShareBite…</div>
      </div>
    `;
    return;
  }

  if (!appState.session?.user) {
    destroyMap('feed-map');
    root.innerHTML = renderAuthView();
    renderModal();
    wireAuthEvents();
    return;
  }

  const userId = appState.session.user.id;
  const profile = appState.profile || {
    id: userId,
    full_name: appState.session.user.user_metadata?.full_name || appState.session.user.email,
    email: appState.session.user.email,
    avatar_initials: 'SB',
    reward_points: 0,
    completed_donations_count: 0
  };
  const myDonations = appState.donations.filter((d) => d.donor_id === userId);
  const summary = computeDashboardSummary({
    userId,
    profile,
    myDonations,
    donorReservations: appState.donorReservations,
    myReservations: appState.myReservations,
    notifications: appState.notifications
  });

  let mainContent = '';
  if (ui.activeTab === 'available') mainContent = renderAvailableFoodView(userId);
  else if (ui.activeTab === 'dashboard') mainContent = renderDashboardView(summary, userId);
  else if (ui.activeTab === 'rewards') mainContent = renderRewardsView(profile);
  else if (ui.activeTab === 'notifications') mainContent = renderNotificationsView();
  else if (ui.activeTab === 'profile') mainContent = renderProfileView(profile, summary);

  root.innerHTML = `
    ${renderNavbar(summary)}
    <main class="app-container">
      ${renderSidebar(profile, summary)}
      <section class="main-col">
        ${renderMobileNav(summary)}
        ${renderSchemaBanner()}
        ${mainContent}
      </section>
    </main>
  `;

  if (ui.activeTab === 'available' && ui.feedView === 'map') {
    const liveList = filterLiveAvailableDonations(appState.donations, {
      query: ui.searchQuery,
      category: ui.categoryFilter
    });
    renderFeedMap('feed-map', liveList, {
      onSelectDonation: (id) => openDetailModal(id)
    });
  } else {
    destroyMap('feed-map');
  }

  renderModal();
  wireAppEvents(userId, profile);
}

/* ============================================================
   Event Wiring — Auth
   ============================================================ */

function wireAuthEvents() {
  document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.authMode = btn.getAttribute('data-auth-mode');
      ui.authError = '';
      ui.authSuccess = '';
      render();
    });
  });

  document.getElementById('auth-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    ui.authError = '';
    ui.authSuccess = '';

    const email = form.email.value;
    const password = form.password.value;

    if (ui.authMode === 'signup') {
      const fullName = form.fullName.value;
      const check = validateRegistrationInput({ fullName, email, password });
      if (!check.ok) {
        ui.authError = check.error;
        render();
        return;
      }

      ui.authBusy = true;
      render();
      const res = await signUpAccount({
        ...check.data,
        phone: form.phone?.value || '',
        neighborhood: form.neighborhood?.value || ''
      });
      ui.authBusy = false;

      if (!res.ok) {
        ui.authError = res.error;
        render();
        return;
      }
      if (res.needsEmailConfirmation) {
        ui.authSuccess = res.message;
        ui.authMode = 'login';
        render();
        return;
      }
      appState.session = res.session;
      await refreshAuthenticatedData({ quiet: true });
      attachRealtime();
      ui.activeTab = 'available';
      render();
      showToast({ title: 'Welcome to ShareBite!', text: 'You can now donate food and claim available meals.', tone: 'primary' });
    } else {
      ui.authBusy = true;
      render();
      const res = await signInAccount({ email, password });
      ui.authBusy = false;

      if (!res.ok) {
        ui.authError = res.error;
        render();
        return;
      }
      appState.session = res.session;
      await refreshAuthenticatedData({ quiet: true });
      attachRealtime();
      ui.activeTab = 'available';
      render();
      showToast({ title: 'Signed in successfully', text: 'Welcome back to ShareBite!', tone: 'primary' });
    }
  });
}

/* ============================================================
   Event Wiring — Authenticated App
   ============================================================ */

function wireAppEvents(userId, profile) {
  document.querySelectorAll('[data-nav-tab]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      ui.activeTab = el.getAttribute('data-nav-tab');
      ui.profileMessage = '';
      ui.profileError = '';
      render();
    });
  });

  document.querySelectorAll('[data-dash-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      ui.dashboardSection = el.getAttribute('data-dash-tab');
      render();
    });
  });

  document.querySelectorAll('[data-feed-view]').forEach((el) => {
    el.addEventListener('click', () => {
      ui.feedView = el.getAttribute('data-feed-view');
      render();
    });
  });

  document.querySelectorAll('[data-cat-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      ui.categoryFilter = el.getAttribute('data-cat-filter');
      render();
    });
  });

  const searchEl = document.getElementById('feed-search');
  if (searchEl) {
    searchEl.addEventListener('input', (e) => {
      ui.searchQuery = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const next = document.getElementById('feed-search');
      if (next) {
        next.focus();
        if (pos !== null) next.setSelectionRange(pos, pos);
      }
    });
  }

  document.querySelectorAll('[data-action="logout"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await signOutAccount();
      showToast({ title: 'Signed out', text: 'Your session has been securely closed.', tone: 'primary' });
    });
  });

  document.querySelectorAll('[data-action="refresh-all"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await refreshAuthenticatedData();
      attachRealtime();
      render();
      showToast({ title: 'Data refreshed', text: 'Synced with the live Supabase database.', tone: 'primary', duration: 3000 });
    });
  });

  document.querySelectorAll('[data-action="open-donate"]').forEach((btn) => {
    btn.addEventListener('click', () => openDonateModal(null));
  });

  document.querySelectorAll('[data-action="edit-donation"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const d = appState.donations.find((x) => x.id === btn.getAttribute('data-id'));
      if (d) openDonateModal(d);
    });
  });

  document.querySelectorAll('[data-action="cancel-donation"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (!window.confirm('Cancel this food donation listing? Any pending receivers will be notified.')) return;
      const res = await cancelDonationRecord(id);
      if (!res.ok) {
        showToast({ title: 'Could not cancel', text: res.error, tone: 'danger' });
        return;
      }
      await refreshAuthenticatedData({ quiet: true });
      render();
      showToast({ title: 'Listing cancelled', text: 'Removed from live Available Food.', tone: 'accent' });
    });
  });

  document.querySelectorAll('[data-action="open-detail"]').forEach((btn) => {
    btn.addEventListener('click', () => openDetailModal(btn.getAttribute('data-id')));
  });

  document.querySelectorAll('[data-action="open-accept"]').forEach((btn) => {
    btn.addEventListener('click', () => openAcceptModal(btn.getAttribute('data-id')));
  });

  document.querySelectorAll('[data-action="show-qr"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = appState.donorReservations.find((r) => r.id === btn.getAttribute('data-res-id'));
      if (res) openShowQrModal(res);
    });
  });

  document.querySelectorAll('[data-action="open-scan-qr"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const resId = btn.getAttribute('data-res-id') || null;
      openScanQrModal(resId);
    });
  });

  document.querySelectorAll('[data-action="cancel-res"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!window.confirm('Cancel this reservation and return the quantity to Available Food?')) return;
      const res = await cancelReservationRecord(btn.getAttribute('data-res-id'));
      if (!res.ok) {
        showToast({ title: 'Could not cancel reservation', text: res.error, tone: 'danger' });
        return;
      }
      await refreshAuthenticatedData({ quiet: true });
      render();
      showToast({ title: 'Reservation cancelled', text: 'The quantity has been released.', tone: 'accent' });
    });
  });

  document.querySelectorAll('[data-action="open-rate"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = appState.myReservations.find((r) => r.id === btn.getAttribute('data-res-id'));
      if (res) openRateModal(res);
    });
  });

  document.querySelectorAll('[data-action="mark-read"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await markNotificationRead(btn.getAttribute('data-id'));
      await refreshAuthenticatedData({ quiet: true });
      render();
    });
  });

  document.querySelector('[data-action="mark-all-read"]')?.addEventListener('click', async () => {
    await markAllNotificationsRead(userId);
    await refreshAuthenticatedData({ quiet: true });
    render();
  });

  document.getElementById('profile-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    ui.profileBusy = true;
    ui.profileError = '';
    ui.profileMessage = '';
    render();

    const res = await updateMyProfile(userId, {
      full_name: form.full_name.value || profile.full_name,
      phone: form.phone.value,
      organization: form.organization.value,
      neighborhood: form.neighborhood.value,
      address: form.address.value,
      bio: form.bio.value
    });
    ui.profileBusy = false;
    if (!res.ok) {
      ui.profileError = res.error;
    } else {
      appState.profile = res.profile;
      ui.profileMessage = 'Profile saved successfully!';
    }
    render();
  });
}

/* ============================================================
   Event Wiring — Modals
   ============================================================ */

function syncDonateDraftInputs() {
  const form = document.getElementById('donate-form');
  if (!form || !ui.donateDraft) return;
  ui.donateDraft.title = form.title?.value ?? ui.donateDraft.title;
  ui.donateDraft.category = form.category?.value ?? ui.donateDraft.category;
  ui.donateDraft.description = form.description?.value ?? ui.donateDraft.description;
  ui.donateDraft.quantityTotal = form.quantityTotal?.value ?? ui.donateDraft.quantityTotal;
  ui.donateDraft.quantityUnit = form.quantityUnit?.value ?? ui.donateDraft.quantityUnit;
  ui.donateDraft.availableFrom = form.availableFrom?.value ?? ui.donateDraft.availableFrom;
  ui.donateDraft.availableUntil = form.availableUntil?.value ?? ui.donateDraft.availableUntil;
  ui.donateDraft.pickupAddress = form.pickupAddress?.value ?? ui.donateDraft.pickupAddress;
  ui.donateDraft.donorContact = form.donorContact?.value ?? ui.donateDraft.donorContact;
  ui.donateDraft.pickupInstructions = form.pickupInstructions?.value ?? ui.donateDraft.pickupInstructions;
  ui.donateDraft.latitude = form.latitude?.value ?? ui.donateDraft.latitude;
  ui.donateDraft.longitude = form.longitude?.value ?? ui.donateDraft.longitude;
  ui.donateDraft.allergens = form.allergens?.value ?? ui.donateDraft.allergens;
  ui.donateDraft.storageNote = form.storageNote?.value ?? ui.donateDraft.storageNote;
}

function wireModalEvents() {
  document.querySelectorAll('[data-action="close-modal"]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal());
  });

  document.querySelector('[data-modal-backdrop]')?.addEventListener('click', (e) => {
    if (e.target.hasAttribute('data-modal-backdrop')) closeModal();
  });

  if (ui.modal?.type === 'donate') {
    const startLat = Number.isFinite(Number(ui.donateDraft.latitude)) && ui.donateDraft.latitude !== ''
      ? Number(ui.donateDraft.latitude)
      : DEFAULT_MAP_CENTER.lat;
    const startLng = Number.isFinite(Number(ui.donateDraft.longitude)) && ui.donateDraft.longitude !== ''
      ? Number(ui.donateDraft.longitude)
      : DEFAULT_MAP_CENTER.lng;

    ui.pickerMapHandle = renderPickerMap('picker-map', {
      lat: startLat,
      lng: startLng,
      onPick: (lat, lng) => {
        ui.donateDraft.latitude = lat;
        ui.donateDraft.longitude = lng;
        const latInput = document.getElementById('don-lat');
        const lngInput = document.getElementById('don-lng');
        if (latInput) latInput.value = lat;
        if (lngInput) lngInput.value = lng;
      }
    });

    document.querySelector('[data-action="detect-gps"]')?.addEventListener('click', () => {
      if (!navigator.geolocation) {
        showToast({ title: 'GPS unavailable', text: 'Enter your pickup address or click the map directly.', tone: 'gold' });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          ui.donateDraft.latitude = lat;
          ui.donateDraft.longitude = lng;
          const latInput = document.getElementById('don-lat');
          const lngInput = document.getElementById('don-lng');
          if (latInput) latInput.value = lat;
          if (lngInput) lngInput.value = lng;
          ui.pickerMapHandle?.setCoords(lat, lng);
          showToast({ title: 'GPS detected', text: `${lat}, ${lng}`, tone: 'primary', duration: 3000 });
        },
        () => {
          showToast({ title: 'Location blocked', text: 'Please enable location access or click directly on the map.', tone: 'gold' });
        }
      );
    });

    document.querySelectorAll('[data-toggle-diet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncDonateDraftInputs();
        const tag = btn.getAttribute('data-toggle-diet');
        if (ui.donateDraft.dietaryTags.includes(tag)) {
          ui.donateDraft.dietaryTags = ui.donateDraft.dietaryTags.filter((t) => t !== tag);
        } else {
          ui.donateDraft.dietaryTags.push(tag);
        }
        renderModal();
      });
    });

    document.querySelector('[data-action="remove-photo"]')?.addEventListener('click', () => {
      syncDonateDraftInputs();
      ui.donateDraft.imageUrl = '';
      ui.donateDraft.pendingImageFile = null;
      renderModal();
    });

    document.getElementById('donate-file-input')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      syncDonateDraftInputs();
      ui.donateDraft.pendingImageFile = file;
      const reader = new FileReader();
      reader.onload = () => {
        ui.donateDraft.imageUrl = reader.result;
        renderModal();
      };
      reader.readAsDataURL(file);
    });

    document.querySelector('[data-action="start-camera"]')?.addEventListener('click', async () => {
      syncDonateDraftInputs();
      if (!navigator.mediaDevices?.getUserMedia) {
        showToast({ title: 'Camera unavailable', text: 'Use Upload Image instead.', tone: 'gold' });
        return;
      }
      try {
        ui.cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        ui.cameraActive = true;
        renderModal();
        const video = document.getElementById('camera-video');
        if (video) video.srcObject = ui.cameraStream;
      } catch {
        showToast({ title: 'Camera permission denied', text: 'Please upload an image file instead.', tone: 'gold' });
      }
    });

    document.querySelector('[data-action="stop-camera"]')?.addEventListener('click', () => {
      syncDonateDraftInputs();
      stopCamera();
      renderModal();
    });

    document.querySelector('[data-action="snap-photo"]')?.addEventListener('click', () => {
      const video = document.getElementById('camera-video');
      if (!video) return;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 480;
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      ui.donateDraft.imageUrl = canvas.toDataURL('image/jpeg', 0.8);
      canvas.toBlob((blob) => {
        if (blob) {
          ui.donateDraft.pendingImageFile = new File([blob], 'capture.jpg', { type: 'image/jpeg' });
        }
      }, 'image/jpeg', 0.8);
      stopCamera();
      renderModal();
    });

    document.getElementById('donate-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      syncDonateDraftInputs();
      const check = validateDonationInput(ui.donateDraft);
      if (!check.ok) {
        ui.donateDraft.error = check.error;
        renderModal();
        return;
      }

      ui.donateBusy = true;
      ui.donateDraft.error = '';
      renderModal();

      let finalImageUrl = check.data.image_url;
      if (ui.donateDraft.pendingImageFile) {
        try {
          const uploaded = await uploadFoodImage(ui.donateDraft.pendingImageFile, appState.session.user.id);
          finalImageUrl = uploaded.url;
        } catch {
          finalImageUrl = ui.donateDraft.imageUrl || null;
        }
      }
      check.data.image_url = finalImageUrl || null;

      let res;
      if (ui.donateDraft.editingId) {
        const existing = appState.donations.find((x) => x.id === ui.donateDraft.editingId);
        res = await updateDonationRecord(ui.donateDraft.editingId, existing, check.data);
      } else {
        res = await createDonationRecord(appState.profile, check.data);
      }

      ui.donateBusy = false;
      if (!res.ok) {
        ui.donateDraft.error = res.error;
        renderModal();
        return;
      }

      const wasEdit = Boolean(ui.donateDraft.editingId);
      await closeModal();
      await refreshAuthenticatedData({ quiet: true });
      ui.activeTab = 'available';
      render();
      showToast({
        title: wasEdit ? 'Donation updated' : 'Donation published live!',
        text: wasEdit ? 'Your changes are live on Available Food.' : 'Other users can now view and accept your donation.',
        tone: 'primary'
      });
    });
  }

  if (ui.modal?.type === 'detail') {
    const d = appState.donations.find((x) => x.id === ui.modal.donationId);
    if (d && Number.isFinite(Number(d.latitude)) && Number.isFinite(Number(d.longitude))) {
      renderSinglePinMap('detail-map', {
        lat: Number(d.latitude),
        lng: Number(d.longitude),
        title: d.title
      });
    }
    document.querySelector('[data-action="open-accept"]')?.addEventListener('click', (e) => {
      openAcceptModal(e.currentTarget.getAttribute('data-id'));
    });
  }

  if (ui.modal?.type === 'accept') {
    const confirmed = ui.acceptDraft.confirmedPickup;
    if (confirmed?.pickup_info) {
      const p = confirmed.pickup_info;
      if (Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude))) {
        renderSinglePinMap('accept-pickup-map', {
          lat: Number(p.latitude),
          lng: Number(p.longitude),
          title: p.title
        });
      }
      document.querySelector('[data-action="go-receiving"]')?.addEventListener('click', async () => {
        await closeModal();
        ui.activeTab = 'dashboard';
        ui.dashboardSection = 'receiving';
        render();
      });
      return;
    }

    document.getElementById('accept-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const qty = Number.parseInt(document.getElementById('accept-qty').value, 10);
      ui.acceptDraft.quantity = qty;
      ui.acceptDraft.busy = true;
      ui.acceptDraft.error = '';
      renderModal();

      const res = await acceptDonationRecord(ui.acceptDraft.donationId, qty);
      ui.acceptDraft.busy = false;
      if (!res.ok) {
        ui.acceptDraft.error = res.error;
        renderModal();
        return;
      }

      ui.acceptDraft.confirmedPickup = res;
      await refreshAuthenticatedData({ quiet: true });
      render();
      showToast({
        title: 'Reservation confirmed!',
        text: 'The donor has been notified and will display a QR code at pickup.',
        tone: 'primary'
      });
    });
  }

  if (ui.modal?.type === 'scan_qr') {
    const personalInput = document.getElementById('qr-personal-msg');
    personalInput?.addEventListener('input', (e) => {
      ui.qrScan.personalMessage = e.target.value;
    });

    const handleVerifyToken = async (rawText) => {
      if (ui.qrScan.busy) return;
      const { reservationId, token } = parseQrPayload(rawText);
      if (!token) {
        ui.qrScan.error = 'No valid verification code detected.';
        renderModal();
        return;
      }
      await stopQrScanner();
      ui.qrScan.scanning = false;
      ui.qrScan.busy = true;
      ui.qrScan.error = '';
      renderModal();

      const res = await verifyPickupQrCode({
        qrToken: token,
        reservationId: ui.qrScan.reservationId || reservationId || null,
        personalMessage: ui.qrScan.personalMessage
      });
      ui.qrScan.busy = false;

      if (!res.ok) {
        ui.qrScan.error = res.error;
        renderModal();
        return;
      }

      ui.qrScan.result = res;
      await refreshAuthenticatedData({ quiet: true });
      render();
      showToast({
        title: 'Food successfully received!',
        text: 'Thank-you message sent to donor and pickup verified.',
        tone: 'primary'
      });
    };

    document.querySelector('[data-action="start-qr-scan"]')?.addEventListener('click', async () => {
      ui.qrScan.error = '';
      ui.qrScan.scanning = true;
      renderModal();
      try {
        await startQrScanner('qr-reader', {
          onDecode: (decoded) => handleVerifyToken(decoded)
        });
      } catch (err) {
        ui.qrScan.scanning = false;
        ui.qrScan.error = err?.message || 'Camera access failed. Upload a QR photo or enter the 6-character code below.';
        renderModal();
      }
    });

    document.querySelector('[data-action="stop-qr-scan"]')?.addEventListener('click', async () => {
      await stopQrScanner();
      ui.qrScan.scanning = false;
      renderModal();
    });

    document.getElementById('qr-file-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      ui.qrScan.error = '';
      try {
        const decoded = await scanQrImageFile(file);
        await handleVerifyToken(decoded);
      } catch {
        ui.qrScan.error = 'Could not read a valid QR code from that image.';
        renderModal();
      }
    });

    document.getElementById('qr-manual-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = document.getElementById('qr-manual-code')?.value || '';
      ui.qrScan.manualCode = val;
      await handleVerifyToken(val);
    });
  }

  if (ui.modal?.type === 'rate') {
    document.querySelectorAll('[data-rate-star]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.rateDraft.stars = Number.parseInt(btn.getAttribute('data-rate-star'), 10);
        ui.rateDraft.comment = document.getElementById('rate-comment')?.value || ui.rateDraft.comment;
        renderModal();
      });
    });

    document.querySelectorAll('[data-rate-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.rateDraft.comment = document.getElementById('rate-comment')?.value || ui.rateDraft.comment;
        const tag = btn.getAttribute('data-rate-tag');
        if (ui.rateDraft.selectedTags.includes(tag)) {
          ui.rateDraft.selectedTags = ui.rateDraft.selectedTags.filter((t) => t !== tag);
        } else {
          ui.rateDraft.selectedTags.push(tag);
        }
        renderModal();
      });
    });

    document.getElementById('rate-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const note = document.getElementById('rate-comment')?.value?.trim() || '';
      const combined = [ui.rateDraft.selectedTags.join(', '), note].filter(Boolean).join(' — ');
      ui.rateDraft.busy = true;
      ui.rateDraft.error = '';
      renderModal();

      const res = await submitDonorRating({
        donationId: ui.rateDraft.donationId,
        reservationId: ui.rateDraft.reservationId,
        donorId: ui.rateDraft.donorId,
        receiverId: appState.session.user.id,
        receiverName: appState.profile?.full_name || 'Receiver',
        stars: ui.rateDraft.stars,
        comment: combined
      });
      ui.rateDraft.busy = false;
      if (!res.ok) {
        ui.rateDraft.error = res.error;
        renderModal();
        return;
      }

      await closeModal();
      await refreshAuthenticatedData({ quiet: true });
      render();
      showToast({ title: 'Rating submitted', text: 'Thank you for rating your donor!', tone: 'primary' });
    });
  }
}

/* Start Application */
bootApp();
