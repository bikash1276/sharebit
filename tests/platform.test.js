import { describe, it, expect } from 'vitest';
import {
  DEFAULT_REWARD_CONFIG,
  DEFAULT_THANK_YOU_MESSAGE,
  FOOD_CATEGORIES,
  STATUS_META
} from '../src/js/config.js';
import {
  makeInitials,
  isDonationExpired,
  getEffectiveDonationStatus,
  getStatusMeta,
  filterLiveAvailableDonations,
  validateRegistrationInput,
  validateDonationInput,
  buildThankYouMessage,
  computeEarnedMilestones,
  getNextMilestone,
  computeDashboardSummary,
  buildGoogleMapsUrl,
  calculateDistanceKm
} from '../src/js/store.js';
import { buildQrPayload, parseQrPayload, generateQrDataUrl } from '../src/js/qr.js';

describe('ShareBite — Real-World Platform Test Suite', () => {
  describe('1. Authentication & Input Validation', () => {
    it('validates registration fields cleanly', () => {
      expect(validateRegistrationInput({ fullName: 'A', email: 'a@b.com', password: 'password1' }).ok).toBe(false);
      expect(validateRegistrationInput({ fullName: 'Asha', email: 'invalid-email', password: 'password1' }).ok).toBe(false);
      expect(validateRegistrationInput({ fullName: 'Asha', email: 'asha@example.com', password: '123' }).ok).toBe(false);

      const ok = validateRegistrationInput({
        fullName: '  Asha Rao ',
        email: '  ASHA@Example.com ',
        password: 'strongpassword'
      });
      expect(ok.ok).toBe(true);
      expect(ok.data.fullName).toBe('Asha Rao');
      expect(ok.data.email).toBe('asha@example.com');
    });

    it('computes profile initials accurately', () => {
      expect(makeInitials('Asha Rao')).toBe('AR');
      expect(makeInitials('ShareBite')).toBe('SH');
      expect(makeInitials('')).toBe('SB');
    });
  });

  describe('2. Donation Form Validation & Status Lifecycle', () => {
    it('accepts valid donation input and rejects invalid windows or quantities', () => {
      const from = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const until = new Date(Date.now() + 3 * 3600 * 1000).toISOString();

      const valid = validateDonationInput({
        title: 'Fresh Dal & Rice Meals',
        description: 'Warm home-cooked vegetarian meals.',
        category: 'Cooked Food',
        quantityTotal: '12',
        quantityUnit: 'meals',
        availableFrom: from,
        availableUntil: until,
        pickupAddress: '42 Main Road, Gate B',
        donorContact: '+91 90000 00000',
        latitude: 12.9716,
        longitude: 77.5946
      });
      expect(valid.ok).toBe(true);
      expect(valid.data.quantity_total).toBe(12);
      expect(valid.data.image_url).toBeNull();

      const badWindow = validateDonationInput({
        title: 'Bread',
        category: 'Bakery',
        quantityTotal: 2,
        availableFrom: until,
        availableUntil: from,
        pickupAddress: 'Street 1'
      });
      expect(badWindow.ok).toBe(false);

      const badQty = validateDonationInput({
        title: 'Bread',
        category: 'Bakery',
        quantityTotal: 0,
        availableFrom: from,
        availableUntil: until,
        pickupAddress: 'Street 1'
      });
      expect(badQty.ok).toBe(false);
    });

    it('supports all six required donation statuses', () => {
      const keys = Object.keys(STATUS_META);
      expect(keys).toEqual(
        expect.arrayContaining(['available', 'accepted', 'pending_pickup', 'received', 'expired', 'cancelled'])
      );
      expect(getStatusMeta('received').label).toBe('Successfully Received');
      expect(getStatusMeta('pending_pickup').label).toBe('Pending Pickup');
    });

    it('includes required food categories', () => {
      expect(FOOD_CATEGORIES).toEqual(
        expect.arrayContaining(['Cooked Food', 'Raw Food', 'Packaged Food'])
      );
    });
  });

  describe('3. Live Available Food Filtering & Auto-Expiry', () => {
    const now = Date.now();
    const listings = [
      {
        id: '1',
        title: 'Rice Bowls',
        category: 'Cooked Food',
        status: 'available',
        quantity_available: 5,
        available_until: new Date(now + 3600 * 1000).toISOString(),
        pickup_address: 'MG Road',
        donor_name: 'Kiran'
      },
      {
        id: '2',
        title: 'Expired Bread',
        category: 'Bakery',
        status: 'available',
        quantity_available: 4,
        available_until: new Date(now - 60 * 1000).toISOString(),
        pickup_address: 'Indiranagar',
        donor_name: 'Maya'
      },
      {
        id: '3',
        title: 'Fully Claimed Pasta',
        category: 'Cooked Food',
        status: 'available',
        quantity_available: 0,
        available_until: new Date(now + 3600 * 1000).toISOString(),
        pickup_address: 'HSR',
        donor_name: 'Dev'
      },
      {
        id: '4',
        title: 'Cancelled Snacks',
        category: 'Packaged Food',
        status: 'cancelled',
        quantity_available: 10,
        available_until: new Date(now + 3600 * 1000).toISOString(),
        pickup_address: 'Jayanagar',
        donor_name: 'Nina'
      }
    ];

    it('automatically hides expired, zero-quantity, and cancelled listings', () => {
      const live = filterLiveAvailableDonations(listings, { nowMs: now });
      expect(live.map((d) => d.id)).toEqual(['1']);
      expect(isDonationExpired(listings[1], now)).toBe(true);
      expect(getEffectiveDonationStatus(listings[1], now)).toBe('expired');
      expect(getEffectiveDonationStatus(listings[2], now)).toBe('pending_pickup');
      expect(getEffectiveDonationStatus(listings[3], now)).toBe('cancelled');
    });

    it('filters live listings by search query and category', () => {
      expect(filterLiveAvailableDonations(listings, { query: 'rice', nowMs: now })).toHaveLength(1);
      expect(filterLiveAvailableDonations(listings, { category: 'Bakery', nowMs: now })).toHaveLength(0);
    });
  });

  describe('4. Unique QR Code Payload Generation & Parsing', () => {
    it('encodes and decodes unique reservation verification payloads', async () => {
      const p1 = buildQrPayload('res-111', 'token-abc-123');
      const p2 = buildQrPayload('res-222', 'token-xyz-789');
      expect(p1).not.toBe(p2);

      const parsed = parseQrPayload(p1);
      expect(parsed.reservationId).toBe('res-111');
      expect(parsed.token).toBe('token-abc-123');

      const manual = parseQrPayload('A1B2C3');
      expect(manual.reservationId).toBeNull();
      expect(manual.token).toBe('A1B2C3');

      const dataUrl = await generateQrDataUrl(p1, 180);
      expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    });
  });

  describe('5. Automatic Thank-You Messages', () => {
    it('uses the required default message and appends optional personal note', () => {
      expect(buildThankYouMessage('')).toBe(DEFAULT_THANK_YOU_MESSAGE);
      expect(DEFAULT_THANK_YOU_MESSAGE).toBe(
        'Thank you for your kindness and generosity! Your donation has made a difference. We truly appreciate your contribution.'
      );

      const combined = buildThankYouMessage('It helped our whole family tonight!');
      expect(combined).toContain(DEFAULT_THANK_YOU_MESSAGE);
      expect(combined).toContain('It helped our whole family tonight!');
    });
  });

  describe('6. Configurable Rewards, Milestones & Dashboard Summary', () => {
    it('unlocks Food Hero (5), Community Champion (10), and Super Donor (25)', () => {
      expect(DEFAULT_REWARD_CONFIG.pointsPerDonation).toBe(10);

      expect(computeEarnedMilestones(4).filter((m) => m.unlocked)).toHaveLength(0);
      expect(getNextMilestone(4)?.label).toBe('Food Hero');

      expect(computeEarnedMilestones(5).filter((m) => m.unlocked).map((m) => m.label)).toEqual(['Food Hero']);
      expect(computeEarnedMilestones(10).filter((m) => m.unlocked).map((m) => m.label)).toEqual([
        'Food Hero',
        'Community Champion'
      ]);
      expect(computeEarnedMilestones(25).filter((m) => m.unlocked)).toHaveLength(3);
      expect(getNextMilestone(25)).toBeNull();
    });

    it('computes honest dashboard counts from real records (zero fake defaults)', () => {
      const empty = computeDashboardSummary({
        userId: 'u1',
        profile: { reward_points: 0, completed_donations_count: 0 },
        myDonations: [],
        donorReservations: [],
        myReservations: [],
        notifications: []
      });
      expect(empty.totalDonationsMade).toBe(0);
      expect(empty.totalFoodReceived).toBe(0);
      expect(empty.activeListings).toBe(0);
      expect(empty.pendingDonations).toBe(0);
      expect(empty.successfullyCompleted).toBe(0);
      expect(empty.totalRewardPoints).toBe(0);
      expect(empty.unreadNotifications).toBe(0);

      const now = Date.now();
      const summary = computeDashboardSummary({
        userId: 'u1',
        profile: { reward_points: 10, completed_donations_count: 1 },
        myDonations: [
          {
            id: 'd1',
            status: 'available',
            quantity_available: 3,
            available_until: new Date(now + 3600 * 1000).toISOString()
          }
        ],
        donorReservations: [
          { id: 'r1', donation_id: 'd1', status: 'pending_pickup' },
          { id: 'r2', donation_id: 'd0', status: 'received' }
        ],
        myReservations: [{ id: 'mr1', status: 'received' }],
        notifications: [{ id: 'n1', is_read: false }, { id: 'n2', is_read: true }],
        nowMs: now
      });

      expect(summary.totalDonationsMade).toBe(1);
      expect(summary.activeListings).toBe(1);
      expect(summary.pendingDonations).toBe(1);
      expect(summary.successfullyCompleted).toBe(1);
      expect(summary.totalFoodReceived).toBe(1);
      expect(summary.totalRewardPoints).toBe(10);
      expect(summary.unreadNotifications).toBe(1);
    });
  });

  describe('7. Maps & Distance Helpers', () => {
    it('builds Google Maps directions URLs for coordinates and addresses', () => {
      expect(buildGoogleMapsUrl(12.9784, 77.6408)).toContain('12.9784%2C77.6408');
      expect(buildGoogleMapsUrl(null, null, 'Indiranagar, Bengaluru')).toContain('Indiranagar');
      expect(calculateDistanceKm(12.9784, 77.6408, 12.9352, 77.6245)).toBeGreaterThan(4);
    });
  });
});
