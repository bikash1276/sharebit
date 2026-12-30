import { getSupabaseClient } from './supabaseClient.js';
import { DEFAULT_REWARD_CONFIG } from './config.js';
import { makeInitials } from './store.js';

function requireClient() {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase backend is not configured.');
  }
  return client;
}

function isMissingSchemaError(err) {
  const code = err?.code || '';
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === '42P01' ||
    code === '42703' ||
    msg.includes('schema cache') ||
    msg.includes('does not exist')
  );
}

/**
 * Checks whether the connected Supabase project has the v2 schema installed
 * (reservations, notifications, reward_config, RPC functions).
 */
export async function checkSchemaStatus() {
  const client = requireClient();
  const { error } = await client.from('reward_config').select('key').limit(1);
  if (!error) return { ready: true };
  if (isMissingSchemaError(error)) {
    return {
      ready: false,
      reason: 'missing_v2_schema',
      message: error.message
    };
  }
  return { ready: true };
}

/* ============================================================
   Authentication & Profiles
   ============================================================ */

export async function getCurrentSession() {
  const client = requireClient();
  const { data, error } = await client.auth.getSession();
  if (error) return null;
  return data?.session || null;
}

export function onAuthStateChange(callback) {
  const client = requireClient();
  return client.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });
}

export async function signUpAccount({ fullName, email, password, phone = '', neighborhood = '', organization = '' }) {
  const client = requireClient();
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      data: {
        full_name: fullName,
        phone,
        neighborhood,
        organization
      }
    }
  });
  if (error) {
    return { ok: false, error: error.message };
  }

  // If Supabase requires email confirmation, session is null until verified
  if (!data?.session) {
    return {
      ok: true,
      needsEmailConfirmation: true,
      user: data?.user || null,
      message: 'Account created! Please check your email inbox to verify your account, then sign in.'
    };
  }

  return { ok: true, needsEmailConfirmation: false, session: data.session, user: data.user };
}

export async function signInAccount({ email, password }) {
  const client = requireClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    const friendly = /invalid login credentials/i.test(error.message)
      ? 'Invalid email or password. Please check your credentials and try again.'
      : /email not confirmed/i.test(error.message)
      ? 'Please confirm your email address from your inbox before signing in.'
      : error.message;
    return { ok: false, error: friendly };
  }
  return { ok: true, session: data.session, user: data.user };
}

export async function signOutAccount() {
  const client = requireClient();
  const { error } = await client.auth.signOut();
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function fetchMyProfile(user) {
  if (!user?.id) return null;
  const client = requireClient();

  const { data, error } = await client
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }

  if (data) return data;

  // Backfill profile if auth user was created before schema trigger existed
  const meta = user.user_metadata || {};
  const fallbackName = meta.full_name || user.email?.split('@')[0] || 'ShareBite Member';
  const insertRow = {
    id: user.id,
    full_name: fallbackName,
    email: String(user.email || '').toLowerCase(),
    phone: meta.phone || '',
    neighborhood: meta.neighborhood || '',
    organization: meta.organization || '',
    avatar_initials: makeInitials(fallbackName)
  };
  const { data: created, error: createErr } = await client
    .from('profiles')
    .upsert(insertRow, { onConflict: 'id' })
    .select('*')
    .single();
  if (createErr) throw createErr;
  return created;
}

export async function updateMyProfile(userId, updates) {
  const client = requireClient();
  const safePayload = {
    full_name: String(updates.full_name || '').trim(),
    phone: String(updates.phone || '').trim(),
    address: String(updates.address || '').trim(),
    neighborhood: String(updates.neighborhood || '').trim(),
    organization: String(updates.organization || '').trim(),
    bio: String(updates.bio || '').trim(),
    avatar_initials: makeInitials(updates.full_name || 'SB')
  };
  const { data, error } = await client
    .from('profiles')
    .update(safePayload)
    .eq('id', userId)
    .select('*')
    .single();
  if (error) return { ok: false, error: error.message };
  return { ok: true, profile: data };
}

/* ============================================================
   Platform Stats & Configurable Rewards
   ============================================================ */

export async function fetchPlatformPublicStats() {
  const client = requireClient();
  const { data, error } = await client.rpc('get_platform_public_stats');
  if (error || !data) {
    return {
      total_users: 0,
      active_donors: 0,
      available_donations: 0,
      completed_donations: 0,
      total_meals_shared: 0
    };
  }
  return data;
}

export async function fetchRewardConfig() {
  const client = requireClient();
  const { data, error } = await client.from('reward_config').select('*');
  if (error || !Array.isArray(data) || !data.length) return DEFAULT_REWARD_CONFIG;

  const map = new Map(data.map((row) => [row.key, row]));
  const points = map.get('points_per_donation')?.value_int ?? DEFAULT_REWARD_CONFIG.pointsPerDonation;
  const thankYou =
    map.get('default_thank_you_message')?.value_text ?? DEFAULT_REWARD_CONFIG.defaultThankYouMessage;

  const milestones = [
    {
      key: 'food_hero',
      label: map.get('badge_food_hero')?.value_text || 'Food Hero',
      count: map.get('badge_food_hero')?.value_int ?? 5,
      description: `Complete ${map.get('badge_food_hero')?.value_int ?? 5} verified donations`
    },
    {
      key: 'community_champion',
      label: map.get('badge_community_champion')?.value_text || 'Community Champion',
      count: map.get('badge_community_champion')?.value_int ?? 10,
      description: `Complete ${map.get('badge_community_champion')?.value_int ?? 10} verified donations`
    },
    {
      key: 'super_donor',
      label: map.get('badge_super_donor')?.value_text || 'Super Donor',
      count: map.get('badge_super_donor')?.value_int ?? 25,
      description: `Complete ${map.get('badge_super_donor')?.value_int ?? 25} verified donations`
    }
  ].sort((a, b) => a.count - b.count);

  return {
    pointsPerDonation: points,
    defaultThankYouMessage: thankYou,
    milestones
  };
}

export async function fetchLeaderboard(limit = 25) {
  const client = requireClient();
  const { data, error } = await client.rpc('get_leaderboard', { p_limit: limit });
  if (error) return [];
  return data || [];
}

export async function fetchDonorSummaries(donorIds = []) {
  const uniqueIds = [...new Set(donorIds.filter(Boolean))];
  if (!uniqueIds.length) return {};
  const client = requireClient();
  const { data, error } = await client.rpc('get_donor_summaries', { p_donor_ids: uniqueIds });
  if (error || !Array.isArray(data)) return {};
  return Object.fromEntries(data.map((row) => [row.donor_id, row]));
}

export async function fetchUserBadges(userId) {
  const client = requireClient();
  const { data, error } = await client
    .from('user_badges')
    .select('*')
    .eq('user_id', userId)
    .order('milestone_count', { ascending: true });
  if (error) return [];
  return data || [];
}

export async function fetchRewardLedger(userId) {
  const client = requireClient();
  const { data, error } = await client
    .from('reward_ledger')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return [];
  return data || [];
}

/* ============================================================
   Donations CRUD
   ============================================================ */

export async function expireOverdueDonations() {
  const client = requireClient();
  await client.rpc('expire_overdue_donations');
}

export async function fetchAllVisibleDonations() {
  const client = requireClient();
  // Fire-and-forget expiry cleanup so listings stay fresh
  await client.rpc('expire_overdue_donations');

  const { data, error } = await client
    .from('donations')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
  return data || [];
}

export async function createDonationRecord(profile, payload) {
  const client = requireClient();
  const row = {
    ...payload,
    donor_id: profile.id,
    donor_name: profile.full_name,
    quantity_available: payload.quantity_total,
    status: 'available'
  };
  const { data, error } = await client
    .from('donations')
    .insert(row)
    .select('*')
    .single();
  if (error) return { ok: false, error: error.message };
  return { ok: true, donation: data };
}

export async function updateDonationRecord(donationId, existingDonation, payload) {
  const client = requireClient();
  const claimedSoFar = Math.max(
    0,
    Number(existingDonation.quantity_total) - Number(existingDonation.quantity_available)
  );
  if (payload.quantity_total < claimedSoFar) {
    return {
      ok: false,
      error: `Quantity cannot be less than ${claimedSoFar} (already reserved by receivers).`
    };
  }
  const newAvailable = payload.quantity_total - claimedSoFar;
  const newStatus =
    existingDonation.status === 'cancelled' || existingDonation.status === 'received'
      ? existingDonation.status
      : newAvailable > 0 && new Date(payload.available_until).getTime() > Date.now()
      ? 'available'
      : 'pending_pickup';

  const { data, error } = await client
    .from('donations')
    .update({
      ...payload,
      quantity_available: newAvailable,
      status: newStatus,
      updated_at: new Date().toISOString()
    })
    .eq('id', donationId)
    .select('*')
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, donation: data };
}

export async function cancelDonationRecord(donationId) {
  const client = requireClient();
  const { data, error } = await client.rpc('cancel_donation', {
    p_donation_id: donationId
  });
  if (error) return { ok: false, error: error.message };
  return data;
}

/* ============================================================
   Reservations & Single-Use QR Verification
   ============================================================ */

export async function acceptDonationRecord(donationId, quantity) {
  const client = requireClient();
  const { data, error } = await client.rpc('accept_donation', {
    p_donation_id: donationId,
    p_quantity: Number.parseInt(quantity, 10)
  });
  if (error) return { ok: false, error: error.message };
  return data;
}

export async function cancelReservationRecord(reservationId) {
  const client = requireClient();
  const { data, error } = await client.rpc('cancel_reservation', {
    p_reservation_id: reservationId
  });
  if (error) return { ok: false, error: error.message };
  return data;
}

export async function fetchMyReservations(userId) {
  const client = requireClient();
  const { data, error } = await client
    .from('reservations')
    .select('*, donation:donations(*)')
    .eq('receiver_id', userId)
    .order('created_at', { ascending: false });
  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
  return data || [];
}

export async function fetchDonorReservations(userId) {
  const client = requireClient();
  const { data, error } = await client
    .from('reservations')
    .select('*, donation:donations(*)')
    .eq('donor_id', userId)
    .order('created_at', { ascending: false });
  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
  return data || [];
}

/**
 * Fetches the raw QR token & 6-character manual code ONLY for the owning donor.
 * RLS strictly blocks receivers from reading this table.
 */
export async function fetchQrSecretForDonor(reservationId) {
  const client = requireClient();
  const { data, error } = await client
    .from('reservation_qr_secrets')
    .select('*')
    .eq('reservation_id', reservationId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!data) {
    return {
      ok: false,
      error: 'QR code is no longer active (already verified or cancelled).'
    };
  }
  return { ok: true, secret: data };
}

export async function verifyPickupQrCode({ qrToken, reservationId = null, personalMessage = '' }) {
  const client = requireClient();
  const { data, error } = await client.rpc('verify_pickup_qr', {
    p_qr_token: qrToken,
    p_reservation_id: reservationId || null,
    p_personal_message: personalMessage || ''
  });
  if (error) return { ok: false, error: error.message };
  return data;
}

/* ============================================================
   Ratings & Notifications
   ============================================================ */

export async function fetchMyRatingsGiven(userId) {
  const client = requireClient();
  const { data, error } = await client
    .from('ratings')
    .select('*')
    .eq('receiver_id', userId);
  if (error) return [];
  return data || [];
}

export async function submitDonorRating({ donationId, reservationId, donorId, receiverId, receiverName, stars, comment }) {
  const client = requireClient();
  const { data, error } = await client
    .from('ratings')
    .insert({
      donation_id: donationId,
      reservation_id: reservationId,
      donor_id: donorId,
      receiver_id: receiverId,
      receiver_name: receiverName,
      stars: Number.parseInt(stars, 10),
      comment: String(comment || '').trim()
    })
    .select('*')
    .single();
  if (error) return { ok: false, error: error.message };
  return { ok: true, rating: data };
}

export async function fetchNotifications(userId) {
  const client = requireClient();
  const { data, error } = await client
    .from('notifications')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(60);
  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
  return data || [];
}

export async function markNotificationRead(notificationId) {
  const client = requireClient();
  await client
    .from('notifications')
    .update({ is_read: true })
    .eq('id', notificationId);
}

export async function markAllNotificationsRead(userId) {
  const client = requireClient();
  await client
    .from('notifications')
    .update({ is_read: true })
    .eq('user_id', userId)
    .eq('is_read', false);
}

/* ============================================================
   Realtime Subscriptions
   ============================================================ */

export function subscribeToPlatformUpdates(userId, onChange) {
  const client = requireClient();
  const channel = client
    .channel(`sharebite-live-${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'donations' },
      () => onChange('donations')
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'reservations', filter: `donor_id=eq.${userId}` },
      () => onChange('reservations')
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'reservations', filter: `receiver_id=eq.${userId}` },
      () => onChange('reservations')
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
      (payload) => onChange('notifications', payload?.new)
    )
    .subscribe();

  return () => {
    try {
      client.removeChannel(channel);
    } catch {
      // ignore cleanup error
    }
  };
}
