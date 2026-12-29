import { describe, it, expect, beforeEach } from 'vitest';
import { createSeedState } from '../src/js/seedData.js';
import {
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
  filterDonations,
  calculateDistanceKm,
  buildGoogleMapsUrl,
  loadState,
  saveState,
  resetState
} from '../src/js/store.js';

describe('ShareBite — All Portals Test Suite', () => {
  let state;

  beforeEach(() => {
    localStorage.clear();
    state = createSeedState();
  });

  describe('1. Auth & Portal Login', () => {
    it('logs in Donor, Member, Pending Member, and Admin using Test IDs', () => {
      const donor = loginUser(state, { identifier: 'DONOR-101', passcode: 'donor123', expectedRole: 'donor' });
      expect(donor.ok).toBe(true);
      expect(donor.user.fullName).toBe('Priya Sharma');

      logoutUser(state);
      const member = loginUser(state, { identifier: 'MEMBER-201', passcode: 'member123', expectedRole: 'member' });
      expect(member.ok).toBe(true);
      expect(member.user.approvalStatus).toBe('approved');

      const pending = loginUser(state, { identifier: 'MEMBER-202', passcode: 'member123', expectedRole: 'member' });
      expect(pending.ok).toBe(true);
      expect(pending.user.approvalStatus).toBe('pending');

      const admin = loginUser(state, { identifier: 'ADMIN-001', passcode: 'admin123', expectedRole: 'admin' });
      expect(admin.ok).toBe(true);
      expect(admin.user.role).toBe('admin');
    });

    it('rejects wrong passcode and cross-portal role mismatch', () => {
      const badPass = loginUser(state, { identifier: 'DONOR-101', passcode: 'wrong' });
      expect(badPass.ok).toBe(false);
      expect(badPass.error).toMatch(/Incorrect passcode/i);

      const wrongPortal = loginUser(state, { identifier: 'DONOR-101', passcode: 'donor123', expectedRole: 'admin' });
      expect(wrongPortal.ok).toBe(false);
      expect(wrongPortal.error).toMatch(/DONOR portal/i);
    });

    it('registers new Member as pending and new Donor as approved', () => {
      const newMember = registerUser(state, {
        fullName: 'Vikram Rao',
        email: 'vikram@example.com',
        passcode: 'pass1234',
        role: 'member',
        neighborhood: 'BTM Layout'
      });
      expect(newMember.ok).toBe(true);
      expect(newMember.user.role).toBe('member');
      expect(newMember.user.approvalStatus).toBe('pending');
      expect(newMember.user.testId).toMatch(/^MEMBER-/);

      const newDonor = registerUser(state, {
        fullName: 'Kala Kitchen',
        email: 'kala@example.com',
        passcode: 'pass1234',
        role: 'donor',
        neighborhood: 'Malleswaram'
      });
      expect(newDonor.ok).toBe(true);
      expect(newDonor.user.approvalStatus).toBe('approved');
      expect(newDonor.user.testId).toMatch(/^DONOR-/);
    });
  });

  describe('2. Admin Approver Portal', () => {
    it('blocks non-admin users from approving members', () => {
      const donor = state.users.find((u) => u.testId === 'DONOR-101');
      const res = setMemberApproval(state, {
        adminUser: donor,
        targetTestId: 'MEMBER-202',
        status: 'approved'
      });
      expect(res.ok).toBe(false);
      expect(state.users.find((u) => u.testId === 'MEMBER-202').approvalStatus).toBe('pending');
    });

    it('allows ADMIN-001 to approve and reject members with audit trail', () => {
      const admin = state.users.find((u) => u.testId === 'ADMIN-001');
      const approveRes = setMemberApproval(state, {
        adminUser: admin,
        targetTestId: 'MEMBER-202',
        status: 'approved'
      });
      expect(approveRes.ok).toBe(true);
      expect(approveRes.member.approvalStatus).toBe('approved');
      expect(approveRes.member.approvedBy).toBe('ADMIN-001');
      expect(state.activityLog[0].action).toBe('Approved Member');

      const rejectRes = setMemberApproval(state, {
        adminUser: admin,
        targetTestId: 'MEMBER-203',
        status: 'rejected'
      });
      expect(rejectRes.ok).toBe(true);
      expect(rejectRes.member.approvalStatus).toBe('rejected');
    });
  });

  describe('3. Donor Portal (Photo + Date/Time + GPS + Stats)', () => {
    it('creates a donation with photo, pickup-by date/time, GPS, and increments donor count', () => {
      const donor = state.users.find((u) => u.testId === 'DONOR-101');
      const before = getDonorStats(state, donor.testId);

      const res = createDonation(state, {
        donorUser: donor,
        input: {
          title: 'Warm Chapati & Curry Packs',
          category: 'Cooked Meals',
          servings: 10,
          quantityLabel: '10 Packs',
          pickupDate: '2026-12-30',
          pickupTime: '20:15',
          addressLabel: 'Indiranagar 12th Main, Bengaluru',
          lat: 12.9718,
          lng: 77.6387,
          imageUrl: 'data:image/jpeg;base64,fakeimg',
          dietaryTags: ['Vegetarian', 'Eco Packed']
        }
      });

      expect(res.ok).toBe(true);
      expect(res.donation.pickupDate).toBe('2026-12-30');
      expect(res.donation.pickupTime).toBe('20:15');
      expect(res.donation.lat).toBe(12.9718);
      expect(res.donation.lng).toBe(77.6387);
      expect(res.donation.pickupCode).toMatch(/^\d{4}$/);

      const after = getDonorStats(state, donor.testId);
      expect(after.totalItemsDonated).toBe(before.totalItemsDonated + 1);
      expect(after.totalServings).toBe(before.totalServings + 10);
    });

    it('validates required donation fields and blocks non-donors', () => {
      const donor = state.users.find((u) => u.testId === 'DONOR-101');
      const missingDate = createDonation(state, {
        donorUser: donor,
        input: { title: 'Test', servings: 2, pickupDate: '', pickupTime: '19:00', addressLabel: 'Here', lat: 12.9, lng: 77.6 }
      });
      expect(missingDate.ok).toBe(false);
      expect(missingDate.error).toMatch(/pickup-by date/i);

      const missingTime = createDonation(state, {
        donorUser: donor,
        input: { title: 'Test', servings: 2, pickupDate: '2026-12-30', pickupTime: '', addressLabel: 'Here', lat: 12.9, lng: 77.6 }
      });
      expect(missingTime.ok).toBe(false);
      expect(missingTime.error).toMatch(/pickup-by time/i);

      const member = state.users.find((u) => u.testId === 'MEMBER-201');
      const blocked = createDonation(state, {
        donorUser: member,
        input: { title: 'Test', servings: 2, pickupDate: '2026-12-30', pickupTime: '19:00', addressLabel: 'Here', lat: 12.9, lng: 77.6 }
      });
      expect(blocked.ok).toBe(false);
    });
  });

  describe('4. Member Portal (Approval Gate + Accept + GPS + Pickup + Rate)', () => {
    it('blocks pending member from accepting until Admin approves them', () => {
      const pendingMember = state.users.find((u) => u.testId === 'MEMBER-202');
      const blocked = acceptDonation(state, { memberUser: pendingMember, donationId: 'don-001' });
      expect(blocked.ok).toBe(false);
      expect(blocked.error).toMatch(/pending Admin approval/i);

      const admin = state.users.find((u) => u.testId === 'ADMIN-001');
      setMemberApproval(state, { adminUser: admin, targetTestId: 'MEMBER-202', status: 'approved' });

      const accepted = acceptDonation(state, { memberUser: pendingMember, donationId: 'don-001' });
      expect(accepted.ok).toBe(true);
      expect(accepted.donation.status).toBe('accepted');
      expect(accepted.donation.acceptedByTestId).toBe('MEMBER-202');
      expect(accepted.donation.addressLabel).toContain('Indiranagar');
      expect(accepted.donation.lat).toBe(12.9784);
      expect(accepted.donation.lng).toBe(77.6408);
    });

    it('prevents double-claiming and supports full accept -> pickup -> rate flow', () => {
      const member = state.users.find((u) => u.testId === 'MEMBER-201');
      const accepted = acceptDonation(state, { memberUser: member, donationId: 'don-002' });
      expect(accepted.ok).toBe(true);

      const doubleClaim = acceptDonation(state, { memberUser: member, donationId: 'don-002' });
      expect(doubleClaim.ok).toBe(false);

      const picked = markDonationPickedUp(state, { actorUser: member, donationId: 'don-002' });
      expect(picked.ok).toBe(true);
      expect(picked.donation.status).toBe('picked_up');

      const rated = submitDonorRating(state, {
        memberUser: member,
        donationId: 'don-002',
        stars: 4,
        comment: 'Warm croissants and easy GPS pickup!'
      });
      expect(rated.ok).toBe(true);

      const bakeryStats = getDonorStats(state, 'DONOR-102');
      expect(bakeryStats.ratingCount).toBe(1);
      expect(bakeryStats.avgRating).toBe(4);

      const dupRate = submitDonorRating(state, { memberUser: member, donationId: 'don-002', stars: 5 });
      expect(dupRate.ok).toBe(false);

      const memberStats = getMemberStats(state, 'MEMBER-201');
      expect(memberStats.ratingsGiven).toBe(3);
    });

    it('rejects out-of-range star ratings', () => {
      const member = state.users.find((u) => u.testId === 'MEMBER-201');
      const bad = submitDonorRating(state, { memberUser: member, donationId: 'don-004', stars: 6 });
      expect(bad.ok).toBe(false);
    });
  });

  describe('5. Search, Filtering, GPS Utils & Persistence', () => {
    it('filters by category, status, and search query', () => {
      expect(filterDonations(state.donations, { category: 'Bakery' })).toHaveLength(1);
      expect(filterDonations(state.donations, { status: 'available' })).toHaveLength(2);
      expect(filterDonations(state.donations, { query: 'biryani' })).toHaveLength(1);
      expect(filterDonations(state.donations, { query: 'Koramangala' })).toHaveLength(1);
    });

    it('computes GPS distance and Google Maps URL accurately', () => {
      const km = calculateDistanceKm(12.9784, 77.6408, 12.9352, 77.6245);
      expect(km).toBeGreaterThan(4);
      expect(km).toBeLessThan(7);
      const url = buildGoogleMapsUrl(12.9784, 77.6408);
      expect(url).toContain('google.com/maps');
      expect(url).toContain('12.9784');
    });

    it('persists, reloads, and resets state cleanly', () => {
      state.currentUserTestId = 'DONOR-101';
      saveState(state);
      const reloaded = loadState();
      expect(reloaded.currentUserTestId).toBe('DONOR-101');
      expect(getPlatformStats(reloaded).totalDonations).toBe(5);

      const reset = resetState();
      expect(reset.currentUserTestId).toBeNull();
    });
  });
});
