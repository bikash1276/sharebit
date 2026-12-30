export const FOOD_CATEGORIES = [
  'All',
  'Cooked Food',
  'Raw Food',
  'Packaged Food',
  'Bakery',
  'Fresh Produce',
  'Beverages',
  'Other'
];

export const DONATION_CATEGORIES = FOOD_CATEGORIES.filter((c) => c !== 'All');

export const QUANTITY_UNITS = [
  'meals',
  'plates',
  'boxes',
  'packs',
  'kg',
  'items',
  'servings'
];

export const DIETARY_OPTIONS = [
  'Vegetarian',
  'Vegan',
  'Gluten-Free',
  'Halal',
  'Freshly Cooked',
  'Sealed Packs',
  'Eco Packed'
];

export const RATING_TAGS = [
  'Fresh & Tasty',
  'Exact Location',
  'On-Time Pickup',
  'Hygienic Packing',
  'Generous Portion'
];

export const STATUS_META = {
  available: { label: 'Available', className: 'badge-available' },
  accepted: { label: 'Accepted', className: 'badge-accepted' },
  pending_pickup: { label: 'Pending Pickup', className: 'badge-pending_pickup' },
  received: { label: 'Successfully Received', className: 'badge-received' },
  expired: { label: 'Expired', className: 'badge-expired' },
  cancelled: { label: 'Cancelled', className: 'badge-cancelled' }
};

export const DEFAULT_THANK_YOU_MESSAGE =
  'Thank you for your kindness and generosity! Your donation has made a difference. We truly appreciate your contribution.';

export const DEFAULT_REWARD_CONFIG = {
  pointsPerDonation: 10,
  defaultThankYouMessage: DEFAULT_THANK_YOU_MESSAGE,
  milestones: [
    { key: 'food_hero', label: 'Food Hero', count: 5, description: 'Complete 5 verified donations' },
    { key: 'community_champion', label: 'Community Champion', count: 10, description: 'Complete 10 verified donations' },
    { key: 'super_donor', label: 'Super Donor', count: 25, description: 'Complete 25 verified donations' }
  ]
};

export const DEFAULT_MAP_CENTER = { lat: 12.9716, lng: 77.5946 };

export const QR_URI_PREFIX = 'sharebite://verify';
