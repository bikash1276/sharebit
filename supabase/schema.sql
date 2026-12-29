-- ShareBite Food Donation Platform — Supabase PostgreSQL Schema
-- Run this SQL in your Supabase Dashboard -> SQL Editor to enable cloud sync.

create extension if not exists "pgcrypto";

-- 1. User profiles (Donors, Members, Admin Approvers)
create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  test_id text unique not null,
  full_name text not null,
  email text unique not null,
  passcode text not null,
  role text not null check (role in ('donor', 'member', 'admin')),
  phone text default '',
  organization text default '',
  neighborhood text default '',
  avatar_initials text default 'SB',
  approval_status text not null default 'approved' check (approval_status in ('pending', 'approved', 'rejected')),
  approved_by text,
  approved_at timestamptz,
  bio text default '',
  created_at timestamptz not null default now()
);

-- 2. Food donations with GPS coordinates and pickup deadline date/time
create table if not exists public.donations (
  id uuid primary key default gen_random_uuid(),
  donor_id uuid not null references public.profiles(id) on delete cascade,
  donor_test_id text not null,
  title text not null,
  category text not null default 'Cooked Meals',
  description text default '',
  quantity_label text not null,
  servings integer not null default 1 check (servings > 0),
  image_url text default '/images/veg-meals.jpg',
  pickup_date date not null,
  pickup_time text not null,
  address_label text not null,
  latitude double precision not null,
  longitude double precision not null,
  dietary_tags text[] default array[]::text[],
  allergens text default 'None declared',
  storage_note text default 'Keep sealed & chilled',
  pickup_code text not null,
  status text not null default 'available' check (status in ('available', 'accepted', 'picked_up', 'cancelled')),
  accepted_by_id uuid references public.profiles(id) on delete set null,
  accepted_by_test_id text,
  accepted_by_name text,
  accepted_at timestamptz,
  picked_up_at timestamptz,
  created_at timestamptz not null default now()
);

-- 3. Donor ratings left by members after accepting/receiving food
create table if not exists public.ratings (
  id uuid primary key default gen_random_uuid(),
  donation_id uuid unique not null references public.donations(id) on delete cascade,
  donor_test_id text not null,
  member_test_id text not null,
  member_name text not null,
  stars integer not null check (stars between 1 and 5),
  comment text default '',
  created_at timestamptz not null default now()
);

-- 4. Admin approval & platform audit log
create table if not exists public.activity_log (
  id uuid primary key default gen_random_uuid(),
  actor_test_id text not null,
  actor_role text not null,
  action text not null,
  target_label text default '',
  details text default '',
  created_at timestamptz not null default now()
);

-- Helpful indexes
create index if not exists idx_donations_status on public.donations(status);
create index if not exists idx_donations_donor on public.donations(donor_test_id);
create index if not exists idx_ratings_donor on public.ratings(donor_test_id);
create index if not exists idx_profiles_role_status on public.profiles(role, approval_status);

-- Row Level Security (demo-friendly open policies for quick setup;
-- tighten with Supabase Auth JWT claims before public production launch)
alter table public.profiles enable row level security;
alter table public.donations enable row level security;
alter table public.ratings enable row level security;
alter table public.activity_log enable row level security;

create policy "Allow anon read profiles" on public.profiles for select using (true);
create policy "Allow anon insert profiles" on public.profiles for insert with check (true);
create policy "Allow anon update profiles" on public.profiles for update using (true);

create policy "Allow anon read donations" on public.donations for select using (true);
create policy "Allow anon insert donations" on public.donations for insert with check (true);
create policy "Allow anon update donations" on public.donations for update using (true);

create policy "Allow anon read ratings" on public.ratings for select using (true);
create policy "Allow anon insert ratings" on public.ratings for insert with check (true);

create policy "Allow anon read activity" on public.activity_log for select using (true);
create policy "Allow anon insert activity" on public.activity_log for insert with check (true);
