import {
  DEFAULT_REWARD_CONFIG,
  DEFAULT_THANK_YOU_MESSAGE,
  STATUS_META,
  DONATION_CATEGORIES
} from './config.js';

export function makeInitials(name = 'SB') {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SB';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function isDonationExpired(donation, nowMs = Date.now()) {
  if (!donation) return true;
  if (donation.status === 'expired') return true;
  if (!donation.available_until) return false;
  const untilMs = new Date(donation.available_until).getTime();
  return Number.isFinite(untilMs) && untilMs <= nowMs;
}

export function getEffectiveDonationStatus(donation, nowMs = Date.now()) {
  if (!donation) return 'expired';
  if (donation.status === 'cancelled') return 'cancelled';
  if (donation.status === 'received') return 'received';
  if (isDonationExpired(donation, nowMs) && donation.status !== 'received') {
    return donation.status === 'pending_pickup' || donation.status === 'accepted'
      ? donation.status
      : 'expired';
  }
  if (donation.status === 'available' && Number(donation.quantity_available) <= 0) {
    return 'pending_pickup';
  }
  return donation.status || 'available';
}

export function getStatusMeta(status) {
  return STATUS_META[status] || { label: status || 'Unknown', className: 'badge-expired' };
}

export function filterLiveAvailableDonations(donations = [], { query = '', category = 'All', nowMs = Date.now() } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return donations.filter((d) => {
    const status = getEffectiveDonationStatus(d, nowMs);
    if (status !== 'available') return false;
    if (Number(d.quantity_available) <= 0) return false;
    if (isDonationExpired(d, nowMs)) return false;
    if (category && category !== 'All' && d.category !== category) return false;
    if (q) {
      const haystack = [
        d.title,
        d.description,
        d.pickup_address,
        d.donor_name,
        d.category,
        ...(d.dietary_tags || [])
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function validateRegistrationInput({ fullName, email, password }) {
  const cleanName = String(fullName || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '');

  if (cleanName.length < 2) return { ok: false, error: 'Please enter your full name (at least 2 characters).' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (cleanPassword.length < 6) {
    return { ok: false, error: 'Password must be at least 6 characters long.' };
  }
  return { ok: true, data: { fullName: cleanName, email: cleanEmail, password: cleanPassword } };
}

export function validateDonationInput(input = {}) {
  const title = String(input.title || '').trim();
  const description = String(input.description || '').trim();
  const category = String(input.category || 'Cooked Food').trim();
  const quantityTotal = Number.parseInt(input.quantityTotal, 10);
  const quantityUnit = String(input.quantityUnit || 'meals').trim() || 'meals';
  const availableFromRaw = String(input.availableFrom || '').trim();
  const availableUntilRaw = String(input.availableUntil || '').trim();
  const pickupAddress = String(input.pickupAddress || '').trim();
  const donorContact = String(input.donorContact || '').trim();
  const pickupInstructions = String(input.pickupInstructions || '').trim();
  const allergens = String(input.allergens || 'None declared').trim() || 'None declared';
  const storageNote = String(input.storageNote || '').trim();

  if (title.length < 2) return { ok: false, error: 'Please enter the food item name.' };
  if (!DONATION_CATEGORIES.includes(category)) {
    return { ok: false, error: 'Please choose a valid food category.' };
  }
  if (!Number.isFinite(quantityTotal) || quantityTotal < 1 || quantityTotal > 10000) {
    return { ok: false, error: 'Quantity must be between 1 and 10,000.' };
  }
  if (!availableFromRaw || !availableUntilRaw) {
    return { ok: false, error: 'Please set both Available From and Available Until times.' };
  }

  const fromDate = new Date(availableFromRaw);
  const untilDate = new Date(availableUntilRaw);
  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(untilDate.getTime())) {
    return { ok: false, error: 'Please provide valid date and time values.' };
  }
  if (untilDate.getTime() <= fromDate.getTime()) {
    return { ok: false, error: 'Available Until must be later than Available From.' };
  }
  if (pickupAddress.length < 3) {
    return { ok: false, error: 'Please enter the complete pickup location / address.' };
  }

  const hasLat = input.latitude !== '' && input.latitude !== null && input.latitude !== undefined;
  const hasLng = input.longitude !== '' && input.longitude !== null && input.longitude !== undefined;
  let latitude = null;
  let longitude = null;
  if (hasLat && hasLng) {
    const parsedLat = Number.parseFloat(input.latitude);
    const parsedLng = Number.parseFloat(input.longitude);
    if (Number.isFinite(parsedLat) && Number.isFinite(parsedLng) && Math.abs(parsedLat) <= 90 && Math.abs(parsedLng) <= 180) {
      latitude = Number(parsedLat.toFixed(6));
      longitude = Number(parsedLng.toFixed(6));
    }
  }

  const dietaryTags = Array.isArray(input.dietaryTags)
    ? input.dietaryTags.map((t) => String(t).trim()).filter(Boolean)
    : [];

  return {
    ok: true,
    data: {
      title,
      description,
      category,
      quantity_total: quantityTotal,
      quantity_unit: quantityUnit,
      available_from: fromDate.toISOString(),
      available_until: untilDate.toISOString(),
      pickup_address: pickupAddress,
      donor_contact: donorContact,
      pickup_instructions: pickupInstructions,
      latitude,
      longitude,
      image_url: input.imageUrl ? String(input.imageUrl).trim() : null,
      dietary_tags: dietaryTags,
      allergens,
      storage_note: storageNote
    }
  };
}

export function buildThankYouMessage(personalMessage = '', defaultMessage = DEFAULT_THANK_YOU_MESSAGE) {
  const base = String(defaultMessage || DEFAULT_THANK_YOU_MESSAGE).trim();
  const personal = String(personalMessage || '').trim();
  if (!personal) return base;
  return `${base}\n\nPersonal note: "${personal}"`;
}

export function computeEarnedMilestones(completedDonationsCount = 0, rewardConfig = DEFAULT_REWARD_CONFIG) {
  const count = Math.max(0, Number(completedDonationsCount) || 0);
  const milestones = rewardConfig?.milestones || DEFAULT_REWARD_CONFIG.milestones;
  return milestones.map((m) => ({
    ...m,
    unlocked: count >= m.count,
    remaining: Math.max(0, m.count - count),
    progressPct: Math.min(100, Math.round((count / Math.max(1, m.count)) * 100))
  }));
}

export function getNextMilestone(completedDonationsCount = 0, rewardConfig = DEFAULT_REWARD_CONFIG) {
  const list = computeEarnedMilestones(completedDonationsCount, rewardConfig);
  return list.find((m) => !m.unlocked) || null;
}

export function computeDashboardSummary({
  userId,
  profile,
  myDonations = [],
  donorReservations = [],
  myReservations = [],
  notifications = [],
  nowMs = Date.now()
}) {
  const activeListings = myDonations.filter((d) => getEffectiveDonationStatus(d, nowMs) === 'available').length;
  const pendingDonorPickups = donorReservations.filter((r) =>
    ['accepted', 'pending_pickup'].includes(r.status)
  ).length;
  const completedDonations = Number(profile?.completed_donations_count ?? 0) ||
    new Set(donorReservations.filter((r) => r.status === 'received').map((r) => r.donation_id)).size;

  const pendingReceives = myReservations.filter((r) =>
    ['accepted', 'pending_pickup'].includes(r.status)
  ).length;
  const completedReceives = myReservations.filter((r) => r.status === 'received').length;

  const unreadNotifications = notifications.filter((n) => !n.is_read).length;

  return {
    userId,
    totalDonationsMade: myDonations.length,
    totalFoodReceived: completedReceives,
    activeListings,
    pendingDonations: pendingDonorPickups,
    pendingReceives,
    successfullyCompleted: completedDonations,
    totalRewardPoints: Number(profile?.reward_points ?? 0),
    unreadNotifications
  };
}

export function buildGoogleMapsUrl(lat, lng, address = '') {
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address || '')}`;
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
