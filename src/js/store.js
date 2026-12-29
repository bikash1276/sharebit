import { createSeedState } from './seedData.js';
import { syncRecordToSupabase } from './supabaseClient.js';

export const STORAGE_KEY = 'sharebite_app_state_v1';

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function makePickupCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function makeInitials(name = 'SB') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SB';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function loadState(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.donations)) {
          return parsed;
        }
      }
    } catch {
      // fall through to seed
    }
  }
  const seeded = createSeedState();
  saveState(seeded, storage);
  return seeded;
}

export function saveState(state, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // handle quota exceeded (e.g. very large camera photos)
  }
}

export function resetState(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const fresh = createSeedState();
  saveState(fresh, storage);
  return fresh;
}

export function getCurrentUser(state) {
  if (!state?.currentUserTestId) return null;
  return state.users.find((u) => u.testId === state.currentUserTestId) || null;
}

export function loginUser(state, { identifier, passcode, expectedRole = null }) {
  const cleanId = (identifier || '').trim().toLowerCase();
  const cleanPass = (passcode || '').trim();
  if (!cleanId) {
    return { ok: false, error: 'Please enter your Test ID or email address.' };
  }
  if (!cleanPass) {
    return { ok: false, error: 'Please enter your passcode.' };
  }

  const user = state.users.find(
    (u) => u.testId.toLowerCase() === cleanId || u.email.toLowerCase() === cleanId
  );
  if (!user) {
    return { ok: false, error: 'Account not found. Try a Test ID like DONOR-101, MEMBER-201, or ADMIN-001.' };
  }
  if (user.passcode !== cleanPass) {
    return { ok: false, error: 'Incorrect passcode for this account.' };
  }
  if (expectedRole && user.role !== expectedRole) {
    return {
      ok: false,
      error: `This ID belongs to the ${user.role.toUpperCase()} portal. Please switch tabs to ${user.role}.`
    };
  }

  state.currentUserTestId = user.testId;
  return { ok: true, user };
}

export function logoutUser(state) {
  state.currentUserTestId = null;
  return state;
}

export function registerUser(state, payload) {
  const fullName = (payload.fullName || '').trim();
  const email = (payload.email || '').trim().toLowerCase();
  const passcode = (payload.passcode || '').trim();
  const role = payload.role === 'donor' ? 'donor' : 'member';
  const organization = (payload.organization || '').trim();
  const neighborhood = (payload.neighborhood || '').trim();
  const phone = (payload.phone || '').trim();

  if (!fullName) return { ok: false, error: 'Full name is required.' };
  if (!email || !email.includes('@')) return { ok: false, error: 'A valid email address is required.' };
  if (passcode.length < 4) return { ok: false, error: 'Passcode must be at least 4 characters.' };
  if (state.users.some((u) => u.email.toLowerCase() === email)) {
    return { ok: false, error: 'An account with this email already exists.' };
  }

  const prefix = role === 'donor' ? 'DONOR' : 'MEMBER';
  const existingCount = state.users.filter((u) => u.role === role).length;
  const testId = `${prefix}-${(role === 'donor' ? 101 : 201) + existingCount}`;

  // Members require Admin approval before claiming donations; donors are active immediately.
  const approvalStatus = role === 'member' ? 'pending' : 'approved';

  const user = {
    id: makeId('u'),
    testId,
    fullName,
    email,
    passcode,
    role,
    phone,
    organization: organization || (role === 'donor' ? 'Community Donor' : 'Community Member'),
    neighborhood: neighborhood || 'Bengaluru',
    avatarInitials: makeInitials(fullName),
    approvalStatus,
    approvedBy: approvalStatus === 'approved' ? 'AUTO-DONOR' : null,
    approvedAt: approvalStatus === 'approved' ? new Date().toISOString() : null,
    bio: (payload.bio || '').trim() || `New ${role} on ShareBite.`,
    createdAt: new Date().toISOString()
  };

  state.users.push(user);
  state.currentUserTestId = user.testId;
  addLog(
    state,
    user.testId,
    user.role,
    role === 'member' ? 'Member Registered (Pending)' : 'Donor Registered',
    `${user.fullName} (${user.testId})`,
    approvalStatus === 'pending' ? 'Awaiting Admin-001 approval.' : 'Activated for posting donations.'
  );

  syncRecordToSupabase('profiles', {
    test_id: user.testId,
    full_name: user.fullName,
    email: user.email,
    passcode: user.passcode,
    role: user.role,
    phone: user.phone,
    organization: user.organization,
    neighborhood: user.neighborhood,
    avatar_initials: user.avatarInitials,
    approval_status: user.approvalStatus,
    bio: user.bio
  }, 'test_id');

  return { ok: true, user };
}

export function setMemberApproval(state, { adminUser, targetTestId, status, note = '' }) {
  if (!adminUser || adminUser.role !== 'admin') {
    return { ok: false, error: 'Only Admin approvers can approve or reject members.' };
  }
  if (!['approved', 'rejected', 'pending'].includes(status)) {
    return { ok: false, error: 'Invalid approval status.' };
  }
  const member = state.users.find((u) => u.testId === targetTestId);
  if (!member) {
    return { ok: false, error: 'Member account not found.' };
  }

  member.approvalStatus = status;
  member.approvedBy = adminUser.testId;
  member.approvedAt = new Date().toISOString();

  const label = status === 'approved' ? 'Approved Member' : status === 'rejected' ? 'Rejected Member' : 'Reset Approval';
  addLog(
    state,
    adminUser.testId,
    'admin',
    label,
    `${member.fullName} (${member.testId})`,
    note || `Status changed to ${status}.`
  );

  syncRecordToSupabase('profiles', {
    test_id: member.testId,
    full_name: member.fullName,
    email: member.email,
    passcode: member.passcode,
    role: member.role,
    approval_status: member.approvalStatus,
    approved_by: member.approvedBy,
    approved_at: member.approvedAt
  }, 'test_id');

  return { ok: true, member };
}

export function createDonation(state, { donorUser, input }) {
  if (!donorUser || donorUser.role !== 'donor') {
    return { ok: false, error: 'Only logged-in donors can post food donations.' };
  }

  const title = (input.title || '').trim();
  const category = (input.category || 'Cooked Meals').trim();
  const description = (input.description || '').trim();
  const servings = Number.parseInt(input.servings, 10);
  const quantityLabel = (input.quantityLabel || `${servings || 1} Servings`).trim();
  const pickupDate = (input.pickupDate || '').trim();
  const pickupTime = (input.pickupTime || '').trim();
  const addressLabel = (input.addressLabel || '').trim();
  const lat = Number.parseFloat(input.lat);
  const lng = Number.parseFloat(input.lng);
  const imageUrl = (input.imageUrl || '/images/veg-meals.jpg').trim();

  if (!title) return { ok: false, error: 'Please add a food item title.' };
  if (!Number.isFinite(servings) || servings < 1) {
    return { ok: false, error: 'Please enter a valid number of servings/items (at least 1).' };
  }
  if (!pickupDate) return { ok: false, error: 'Please choose a pickup-by date.' };
  if (!pickupTime) return { ok: false, error: 'Please choose a pickup-by time.' };
  if (!addressLabel) return { ok: false, error: 'Please provide the pickup address or landmark.' };
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, error: 'Please select a valid GPS location on the map or use GPS detect.' };
  }

  const dietaryTags = Array.isArray(input.dietaryTags)
    ? input.dietaryTags.map((t) => String(t).trim()).filter(Boolean)
    : String(input.dietaryTags || '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

  const donation = {
    id: makeId('don'),
    donorId: donorUser.id,
    donorTestId: donorUser.testId,
    donorName: donorUser.fullName,
    donorOrg: donorUser.organization || donorUser.fullName,
    title,
    category,
    description: description || 'Fresh food shared with love via ShareBite.',
    quantityLabel,
    servings,
    imageUrl,
    pickupDate,
    pickupTime,
    addressLabel,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    dietaryTags: dietaryTags.length ? dietaryTags : ['Freshly Shared'],
    allergens: (input.allergens || 'None declared').trim(),
    storageNote: (input.storageNote || 'Keep sealed until pickup').trim(),
    pickupCode: makePickupCode(),
    status: 'available',
    acceptedById: null,
    acceptedByTestId: null,
    acceptedByName: null,
    acceptedAt: null,
    pickedUpAt: null,
    createdAt: new Date().toISOString()
  };

  state.donations.unshift(donation);
  addLog(
    state,
    donorUser.testId,
    'donor',
    'Posted Donation',
    donation.title,
    `${donation.servings} servings · Pickup by ${donation.pickupDate} ${donation.pickupTime} at (${donation.lat}, ${donation.lng})`
  );

  return { ok: true, donation };
}

export function acceptDonation(state, { memberUser, donationId }) {
  if (!memberUser || memberUser.role !== 'member') {
    return { ok: false, error: 'Please log in as a Member to accept donations.' };
  }
  if (memberUser.approvalStatus !== 'approved') {
    return {
      ok: false,
      error: 'Your member account is pending Admin approval. Use ADMIN-001 to approve your ID first.'
    };
  }
  const donation = state.donations.find((d) => d.id === donationId);
  if (!donation) return { ok: false, error: 'Donation not found.' };
  if (donation.status !== 'available') {
    return { ok: false, error: 'This food donation has already been claimed or completed.' };
  }

  donation.status = 'accepted';
  donation.acceptedById = memberUser.id;
  donation.acceptedByTestId = memberUser.testId;
  donation.acceptedByName = memberUser.fullName;
  donation.acceptedAt = new Date().toISOString();

  addLog(
    state,
    memberUser.testId,
    'member',
    'Accepted Donation',
    donation.title,
    `Pickup GPS shared: ${donation.addressLabel} (${donation.lat}, ${donation.lng})`
  );

  return { ok: true, donation };
}

export function markDonationPickedUp(state, { actorUser, donationId }) {
  const donation = state.donations.find((d) => d.id === donationId);
  if (!donation) return { ok: false, error: 'Donation not found.' };
  if (donation.status !== 'accepted') {
    return { ok: false, error: 'Only accepted donations can be marked as picked up.' };
  }

  const isClaimer = actorUser?.testId === donation.acceptedByTestId;
  const isDonor = actorUser?.testId === donation.donorTestId;
  const isAdmin = actorUser?.role === 'admin';
  if (!isClaimer && !isDonor && !isAdmin) {
    return { ok: false, error: 'Only the accepting member, donor, or admin can confirm pickup.' };
  }

  donation.status = 'picked_up';
  donation.pickedUpAt = new Date().toISOString();

  addLog(
    state,
    actorUser.testId,
    actorUser.role,
    'Confirmed Pickup',
    donation.title,
    `Completed handoff between ${donation.donorName} and ${donation.acceptedByName}.`
  );

  return { ok: true, donation };
}

export function submitDonorRating(state, { memberUser, donationId, stars, comment = '' }) {
  if (!memberUser || memberUser.role !== 'member') {
    return { ok: false, error: 'Only members can rate donors.' };
  }
  const donation = state.donations.find((d) => d.id === donationId);
  if (!donation) return { ok: false, error: 'Donation not found.' };
  if (donation.acceptedByTestId !== memberUser.testId) {
    return { ok: false, error: 'You can only rate donations that you accepted.' };
  }
  if (!['accepted', 'picked_up'].includes(donation.status)) {
    return { ok: false, error: 'Accept this donation before rating the donor.' };
  }
  const parsedStars = Number.parseInt(stars, 10);
  if (!Number.isFinite(parsedStars) || parsedStars < 1 || parsedStars > 5) {
    return { ok: false, error: 'Please select a star rating from 1 to 5.' };
  }
  if (state.ratings.some((r) => r.donationId === donationId)) {
    return { ok: false, error: 'You have already rated this donation.' };
  }

  // Automatically mark picked up if member is satisfied and rating right away
  if (donation.status === 'accepted') {
    donation.status = 'picked_up';
    donation.pickedUpAt = new Date().toISOString();
  }

  const rating = {
    id: makeId('rat'),
    donationId,
    donorTestId: donation.donorTestId,
    memberTestId: memberUser.testId,
    memberName: memberUser.fullName,
    stars: parsedStars,
    comment: (comment || '').trim(),
    createdAt: new Date().toISOString()
  };

  state.ratings.unshift(rating);
  addLog(
    state,
    memberUser.testId,
    'member',
    'Rated Donor',
    `${donation.donorName} · ${parsedStars}/5 ★`,
    rating.comment || 'No comment left.'
  );

  return { ok: true, rating };
}

export function getDonorStats(state, donorTestId) {
  const donorDonations = state.donations.filter((d) => d.donorTestId === donorTestId);
  const totalItemsDonated = donorDonations.length;
  const totalServings = donorDonations.reduce((acc, d) => acc + (Number(d.servings) || 0), 0);
  const activeCount = donorDonations.filter((d) => d.status === 'available').length;
  const acceptedCount = donorDonations.filter((d) => d.status === 'accepted').length;
  const completedCount = donorDonations.filter((d) => d.status === 'picked_up').length;
  const donorRatings = state.ratings.filter((r) => r.donorTestId === donorTestId);
  const ratingCount = donorRatings.length;
  const avgRating = ratingCount
    ? Number((donorRatings.reduce((acc, r) => acc + r.stars, 0) / ratingCount).toFixed(1))
    : 0;

  return {
    totalItemsDonated,
    totalServings,
    activeCount,
    acceptedCount,
    completedCount,
    ratingCount,
    avgRating,
    ratings: donorRatings
  };
}

export function getMemberStats(state, memberTestId) {
  const claimed = state.donations.filter((d) => d.acceptedByTestId === memberTestId);
  const totalClaimed = claimed.length;
  const totalServingsReceived = claimed.reduce((acc, d) => acc + (Number(d.servings) || 0), 0);
  const awaitingPickup = claimed.filter((d) => d.status === 'accepted').length;
  const completed = claimed.filter((d) => d.status === 'picked_up').length;
  const ratingsGiven = state.ratings.filter((r) => r.memberTestId === memberTestId).length;
  return { totalClaimed, totalServingsReceived, awaitingPickup, completed, ratingsGiven };
}

export function getPlatformStats(state) {
  const totalDonations = state.donations.length;
  const availableDonations = state.donations.filter((d) => d.status === 'available').length;
  const acceptedDonations = state.donations.filter((d) => d.status === 'accepted').length;
  const completedDonations = state.donations.filter((d) => d.status === 'picked_up').length;
  const totalServings = state.donations.reduce((acc, d) => acc + (Number(d.servings) || 0), 0);
  const co2SavedKg = Number((totalServings * 0.72).toFixed(1));
  const pendingMembers = state.users.filter((u) => u.role === 'member' && u.approvalStatus === 'pending').length;
  const approvedMembers = state.users.filter((u) => u.role === 'member' && u.approvalStatus === 'approved').length;
  const totalDonors = state.users.filter((u) => u.role === 'donor').length;
  return {
    totalDonations,
    availableDonations,
    acceptedDonations,
    completedDonations,
    totalServings,
    co2SavedKg,
    pendingMembers,
    approvedMembers,
    totalDonors
  };
}

export function getRatingForDonation(state, donationId) {
  return state.ratings.find((r) => r.donationId === donationId) || null;
}

export function calculateDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(1));
}

export function filterDonations(donations, { query = '', category = 'All', status = 'all' } = {}) {
  const q = query.trim().toLowerCase();
  return donations.filter((d) => {
    if (category && category !== 'All' && d.category !== category) return false;
    if (status && status !== 'all' && d.status !== status) return false;
    if (q) {
      const haystack = `${d.title} ${d.description} ${d.addressLabel} ${d.donorName} ${d.category} ${(d.dietaryTags || []).join(' ')}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function addLog(state, actorTestId, actorRole, action, targetLabel, details) {
  if (!Array.isArray(state.activityLog)) state.activityLog = [];
  state.activityLog.unshift({
    id: makeId('log'),
    actorTestId,
    actorRole,
    action,
    targetLabel,
    details,
    createdAt: new Date().toISOString()
  });
  if (state.activityLog.length > 60) {
    state.activityLog = state.activityLog.slice(0, 60);
  }
}

export function buildGoogleMapsUrl(lat, lng, label = '') {
  const coords = `${lat},${lng}`;
  const query = label ? `${coords}` : coords;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
