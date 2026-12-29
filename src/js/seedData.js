function futureDateOffset(daysFromToday = 0) {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function hoursAgoISO(hours) {
  return new Date(Date.now() - hours * 3600 * 1000).toISOString();
}

export const PRESET_LOCATIONS = [
  { label: 'Indiranagar 100ft Rd, Bengaluru', lat: 12.9784, lng: 77.6408 },
  { label: 'Koramangala 4th Block, Bengaluru', lat: 12.9352, lng: 77.6245 },
  { label: 'Jayanagar 3rd Block, Bengaluru', lat: 12.9299, lng: 77.5824 },
  { label: 'HSR Layout Sector 2, Bengaluru', lat: 12.9121, lng: 77.6446 },
  { label: 'MG Road Metro Plaza, Bengaluru', lat: 12.9756, lng: 77.6066 },
  { label: 'Whitefield Main Rd, Bengaluru', lat: 12.9698, lng: 77.7499 }
];

export const SAMPLE_FOOD_PHOTOS = [
  { label: 'Cooked Meals', url: '/images/veg-meals.jpg' },
  { label: 'Bakery Basket', url: '/images/bakery-bread.jpg' },
  { label: 'Fresh Produce', url: '/images/fresh-produce.jpg' },
  { label: 'Sandwiches & Fruit', url: '/images/fruit-sandwiches.jpg' }
];

export const TEST_ACCOUNTS_DIRECTORY = [
  {
    role: 'admin',
    label: 'Admin Approver',
    testId: 'ADMIN-001',
    passcode: 'admin123',
    name: 'Meera Krishnan',
    note: 'Approve / reject pending members & inspect all data'
  },
  {
    role: 'donor',
    label: 'Donor Portal',
    testId: 'DONOR-101',
    passcode: 'donor123',
    name: 'Priya Sharma',
    note: 'Profile stats on top left, donate food with camera + GPS'
  },
  {
    role: 'member',
    label: 'Member (Approved)',
    testId: 'MEMBER-201',
    passcode: 'member123',
    name: 'Rahul Verma',
    note: 'Browse pop-ups, accept food, view GPS, rate donor'
  },
  {
    role: 'member',
    label: 'Member (Pending)',
    testId: 'MEMBER-202',
    passcode: 'member123',
    name: 'Ananya Nair',
    note: 'Blocked from claiming until Admin-001 approves her'
  }
];

export function createSeedState() {
  const users = [
    {
      id: 'u-admin-001',
      testId: 'ADMIN-001',
      fullName: 'Meera Krishnan',
      email: 'admin@sharebite.org',
      passcode: 'admin123',
      role: 'admin',
      phone: '+91 98450 11001',
      organization: 'ShareBite Verification Desk',
      neighborhood: 'MG Road, Bengaluru',
      avatarInitials: 'MK',
      approvalStatus: 'approved',
      approvedBy: 'SYSTEM',
      approvedAt: hoursAgoISO(240),
      bio: 'Reviews member IDs, verifies pickup safety, and keeps community food sharing trustworthy.',
      createdAt: hoursAgoISO(240)
    },
    {
      id: 'u-donor-101',
      testId: 'DONOR-101',
      fullName: 'Priya Sharma',
      email: 'priya@sharebite.org',
      passcode: 'donor123',
      role: 'donor',
      phone: '+91 98450 22101',
      organization: 'Sharma Home Kitchen',
      neighborhood: 'Indiranagar 100ft Rd, Bengaluru',
      avatarInitials: 'PS',
      approvalStatus: 'approved',
      approvedBy: 'ADMIN-001',
      approvedAt: hoursAgoISO(200),
      bio: 'Sharing extra freshly cooked family meals and community event trays every week.',
      createdAt: hoursAgoISO(210)
    },
    {
      id: 'u-donor-102',
      testId: 'DONOR-102',
      fullName: 'Green Bowl Bakery',
      email: 'bakery@sharebite.org',
      passcode: 'donor123',
      role: 'donor',
      phone: '+91 98450 22102',
      organization: 'Green Bowl Artisan Bakery',
      neighborhood: 'Koramangala 4th Block, Bengaluru',
      avatarInitials: 'GB',
      approvalStatus: 'approved',
      approvedBy: 'ADMIN-001',
      approvedAt: hoursAgoISO(190),
      bio: 'Day-end artisan sourdough loaves, whole wheat rolls, and breakfast bakes packed warm.',
      createdAt: hoursAgoISO(195)
    },
    {
      id: 'u-member-201',
      testId: 'MEMBER-201',
      fullName: 'Rahul Verma',
      email: 'rahul@sharebite.org',
      passcode: 'member123',
      role: 'member',
      phone: '+91 98450 33201',
      organization: 'Asha Neighborhood Kitchen',
      neighborhood: 'Jayanagar 3rd Block, Bengaluru',
      avatarInitials: 'RV',
      approvalStatus: 'approved',
      approvedBy: 'ADMIN-001',
      approvedAt: hoursAgoISO(160),
      bio: 'Volunteer coordinator collecting fresh meals for evening community study groups.',
      createdAt: hoursAgoISO(170)
    },
    {
      id: 'u-member-202',
      testId: 'MEMBER-202',
      fullName: 'Ananya Nair',
      email: 'ananya@sharebite.org',
      passcode: 'member123',
      role: 'member',
      phone: '+91 98450 33202',
      organization: 'Hope Hostel Residents',
      neighborhood: 'HSR Layout Sector 2, Bengaluru',
      avatarInitials: 'AN',
      approvalStatus: 'pending',
      approvedBy: null,
      approvedAt: null,
      bio: 'Community student leader awaiting approval to pick up surplus meals and fresh produce.',
      createdAt: hoursAgoISO(6)
    },
    {
      id: 'u-member-203',
      testId: 'MEMBER-203',
      fullName: 'Suresh Gowda',
      email: 'suresh@sharebite.org',
      passcode: 'member123',
      role: 'member',
      phone: '+91 98450 33203',
      organization: 'Sunrise Senior Care',
      neighborhood: 'Whitefield Main Rd, Bengaluru',
      avatarInitials: 'SG',
      approvalStatus: 'pending',
      approvedBy: null,
      approvedAt: null,
      bio: 'Coordinator for 18 senior residents looking for daily bakery and fresh vegetable crates.',
      createdAt: hoursAgoISO(3)
    }
  ];

  const donations = [
    {
      id: 'don-001',
      donorId: 'u-donor-101',
      donorTestId: 'DONOR-101',
      donorName: 'Priya Sharma',
      donorOrg: 'Sharma Home Kitchen',
      title: 'Vegetable Biryani & Dal Bowls',
      category: 'Cooked Meals',
      description: 'Freshly cooked vegetarian paneer biryani with yellow dal, cucumber raita, and wooden spoons packed in sealed kraft bowls.',
      quantityLabel: '8 Meal Bowls',
      servings: 8,
      imageUrl: '/images/veg-meals.jpg',
      pickupDate: futureDateOffset(0),
      pickupTime: '19:30',
      addressLabel: 'Indiranagar 100ft Rd, Near CMH Metro, Bengaluru',
      lat: 12.9784,
      lng: 77.6408,
      dietaryTags: ['Vegetarian', 'Freshly Cooked', 'Eco Packed'],
      allergens: 'Dairy (paneer, yogurt)',
      storageNote: 'Keep warm; best enjoyed before 21:00',
      pickupCode: '4821',
      status: 'available',
      acceptedById: null,
      acceptedByTestId: null,
      acceptedByName: null,
      acceptedAt: null,
      pickedUpAt: null,
      createdAt: hoursAgoISO(1.2)
    },
    {
      id: 'don-002',
      donorId: 'u-donor-102',
      donorTestId: 'DONOR-102',
      donorName: 'Green Bowl Bakery',
      donorOrg: 'Green Bowl Artisan Bakery',
      title: 'Sourdough Loaves & Croissants Basket',
      category: 'Bakery',
      description: 'Unsold morning bake: 4 artisan sourdough boules, 6 whole wheat dinner rolls, and 6 flaky butter croissants.',
      quantityLabel: '16 Bakery Pieces',
      servings: 16,
      imageUrl: '/images/bakery-bread.jpg',
      pickupDate: futureDateOffset(0),
      pickupTime: '20:00',
      addressLabel: 'Koramangala 4th Block, 80ft Road, Bengaluru',
      lat: 12.9352,
      lng: 77.6245,
      dietaryTags: ['Vegetarian', 'Baked Today'],
      allergens: 'Gluten, Dairy',
      storageNote: 'Stored in clean linen-lined bakery boxes',
      pickupCode: '7390',
      status: 'available',
      acceptedById: null,
      acceptedByTestId: null,
      acceptedByName: null,
      acceptedAt: null,
      pickedUpAt: null,
      createdAt: hoursAgoISO(2.5)
    },
    {
      id: 'don-003',
      donorId: 'u-donor-101',
      donorTestId: 'DONOR-101',
      donorName: 'Priya Sharma',
      donorOrg: 'Sharma Home Kitchen',
      title: 'Fresh Organic Vegetable & Fruit Crate',
      category: 'Produce',
      description: 'Extra weekly market crate with ripe vine tomatoes, crisp spinach bunches, sweet oranges, apples, carrots, and bell peppers.',
      quantityLabel: '12 Produce Bundles',
      servings: 12,
      imageUrl: '/images/fresh-produce.jpg',
      pickupDate: futureDateOffset(1),
      pickupTime: '11:00',
      addressLabel: 'Indiranagar 12th Main, Bengaluru',
      lat: 12.9718,
      lng: 77.6387,
      dietaryTags: ['Vegan', 'Gluten-Free', 'Organic'],
      allergens: 'None',
      storageNote: 'Wash before use; stored in cool shade',
      pickupCode: '2154',
      status: 'picked_up',
      acceptedById: 'u-member-201',
      acceptedByTestId: 'MEMBER-201',
      acceptedByName: 'Rahul Verma',
      acceptedAt: hoursAgoISO(18),
      pickedUpAt: hoursAgoISO(15),
      createdAt: hoursAgoISO(22)
    },
    {
      id: 'don-004',
      donorId: 'u-donor-102',
      donorTestId: 'DONOR-102',
      donorName: 'Green Bowl Bakery',
      donorOrg: 'Green Bowl Artisan Bakery',
      title: 'Wrapped Veg Sandwiches & Fruit Cups',
      category: 'Cooked Meals',
      description: 'Surplus afternoon conference catering: individually wrapped veggie sandwiches with sealed fresh seasonal fruit boxes.',
      quantityLabel: '10 Combo Packs',
      servings: 10,
      imageUrl: '/images/fruit-sandwiches.jpg',
      pickupDate: futureDateOffset(0),
      pickupTime: '18:30',
      addressLabel: 'MG Road Metro Plaza, West Gate, Bengaluru',
      lat: 12.9756,
      lng: 77.6066,
      dietaryTags: ['Vegetarian', 'Sealed Packs'],
      allergens: 'Gluten',
      storageNote: 'Chilled under 5°C until pickup',
      pickupCode: '6042',
      status: 'accepted',
      acceptedById: 'u-member-201',
      acceptedByTestId: 'MEMBER-201',
      acceptedByName: 'Rahul Verma',
      acceptedAt: hoursAgoISO(1),
      pickedUpAt: null,
      createdAt: hoursAgoISO(4)
    },
    {
      id: 'don-005',
      donorId: 'u-donor-101',
      donorTestId: 'DONOR-101',
      donorName: 'Priya Sharma',
      donorOrg: 'Sharma Home Kitchen',
      title: 'Family-Style Dal Khichdi Packs',
      category: 'Cooked Meals',
      description: 'Comforting warm moong dal khichdi prepared with light spices for an earlier neighborhood drive.',
      quantityLabel: '6 Meal Packs',
      servings: 6,
      imageUrl: '/images/veg-meals.jpg',
      pickupDate: futureDateOffset(-1),
      pickupTime: '19:00',
      addressLabel: 'Indiranagar 100ft Rd, Bengaluru',
      lat: 12.9784,
      lng: 77.6408,
      dietaryTags: ['Vegetarian', 'Gluten-Free'],
      allergens: 'Ghee (dairy)',
      storageNote: 'Delivered hot',
      pickupCode: '9125',
      status: 'picked_up',
      acceptedById: 'u-member-201',
      acceptedByTestId: 'MEMBER-201',
      acceptedByName: 'Rahul Verma',
      acceptedAt: hoursAgoISO(30),
      pickedUpAt: hoursAgoISO(28),
      createdAt: hoursAgoISO(34)
    }
  ];

  const ratings = [
    {
      id: 'rat-001',
      donationId: 'don-003',
      donorTestId: 'DONOR-101',
      memberTestId: 'MEMBER-201',
      memberName: 'Rahul Verma',
      stars: 5,
      comment: 'Super fresh vegetables and punctual handoff at the exact GPS pin. Thank you Priya!',
      createdAt: hoursAgoISO(14)
    },
    {
      id: 'rat-002',
      donationId: 'don-005',
      donorTestId: 'DONOR-101',
      memberTestId: 'MEMBER-201',
      memberName: 'Rahul Verma',
      stars: 5,
      comment: 'Warm, hygienic packing and kids loved the mild khichdi. Five stars!',
      createdAt: hoursAgoISO(27)
    }
  ];

  const activityLog = [
    {
      id: 'log-001',
      actorTestId: 'ADMIN-001',
      actorRole: 'admin',
      action: 'Approved Member',
      targetLabel: 'Rahul Verma (MEMBER-201)',
      details: 'Verified Asha Neighborhood Kitchen volunteer ID.',
      createdAt: hoursAgoISO(160)
    },
    {
      id: 'log-002',
      actorTestId: 'DONOR-101',
      actorRole: 'donor',
      action: 'Posted Donation',
      targetLabel: 'Vegetable Biryani & Dal Bowls',
      details: '8 servings at Indiranagar 100ft Rd (12.9784, 77.6408).',
      createdAt: hoursAgoISO(1.2)
    },
    {
      id: 'log-003',
      actorTestId: 'MEMBER-201',
      actorRole: 'member',
      action: 'Accepted Donation',
      targetLabel: 'Wrapped Veg Sandwiches & Fruit Cups',
      details: 'Claimed 10 combo packs from Green Bowl Bakery.',
      createdAt: hoursAgoISO(1)
    }
  ];

  return {
    version: 1,
    users,
    donations,
    ratings,
    activityLog,
    currentUserTestId: null
  };
}
