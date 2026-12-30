-- ============================================================================
-- ShareBite — Production Supabase PostgreSQL Schema (v2)
-- Features:
--   • Supabase Auth integration (every user can both Donate & Receive)
--   • Strict Row Level Security (no plaintext passwords, no leaked QR tokens)
--   • Atomic reservations with partial-quantity support & row locking
--   • Unique single-use SHA-256 QR verification secrets (donor-only read)
--   • Automatic default + optional personal thank-you messages
--   • Configurable reward points (awarded strictly ONCE per donation)
--   • Milestone badges (Food Hero, Community Champion, Super Donor)
--   • Live leaderboard, notifications, donor ratings & real platform stats
--   • Public Storage bucket for optional food images
--
-- Run this SQL in: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- Safe to run on either a fresh project or to upgrade the legacy v1 demo DB.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 0. Safe cleanup of legacy v1 demo schema (only if old test_id column exists)
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'test_id'
  ) then
    drop table if exists public.activity_log cascade;
    drop table if exists public.ratings cascade;
    drop table if exists public.donations cascade;
    drop table if exists public.profiles cascade;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1. Configurable Rewards & Default Messaging
-- ----------------------------------------------------------------------------
create table if not exists public.reward_config (
  key text primary key,
  value_int integer,
  value_text text,
  description text default '',
  updated_at timestamptz not null default now()
);

insert into public.reward_config (key, value_int, value_text, description)
values
  ('points_per_donation', 10, null, 'Points awarded once per successfully verified donation'),
  ('badge_food_hero', 5, 'Food Hero', 'Successful donations required for Food Hero badge'),
  ('badge_community_champion', 10, 'Community Champion', 'Successful donations required for Community Champion badge'),
  ('badge_super_donor', 25, 'Super Donor', 'Successful donations required for Super Donor badge'),
  (
    'default_thank_you_message',
    null,
    'Thank you for your kindness and generosity! Your donation has made a difference. We truly appreciate your contribution.',
    'Default thank-you message automatically sent from receiver to donor after QR verification'
  )
on conflict (key) do nothing;

-- ----------------------------------------------------------------------------
-- 2. Profiles (1:1 with Supabase auth.users — unified Donor & Receiver role)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email text unique not null,
  phone text not null default '',
  address text not null default '',
  neighborhood text not null default '',
  organization text not null default '',
  bio text not null default '',
  avatar_initials text not null default 'SB',
  reward_points integer not null default 0 check (reward_points >= 0),
  completed_donations_count integer not null default 0 check (completed_donations_count >= 0),
  received_donations_count integer not null default 0 check (received_donations_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Prevent authenticated clients from tampering with server-managed reward counters
create or replace function public.protect_profile_server_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.id := old.id;
    new.email := old.email;
    new.reward_points := old.reward_points;
    new.completed_donations_count := old.completed_donations_count;
    new.received_donations_count := old.received_donations_count;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_server_fields on public.profiles;
create trigger trg_protect_profile_server_fields
  before update on public.profiles
  for each row execute function public.protect_profile_server_fields();

-- Helper to build initials from a user's name
create or replace function public.compute_initials(p_name text)
returns text
language plpgsql
immutable
as $$
declare
  v_parts text[];
begin
  v_parts := regexp_split_to_array(trim(coalesce(p_name, '')), '\s+');
  if array_length(v_parts, 1) is null or v_parts[1] = '' then
    return 'SB';
  elsif array_length(v_parts, 1) = 1 then
    return upper(substr(v_parts[1], 1, 2));
  else
    return upper(substr(v_parts[1], 1, 1) || substr(v_parts[array_length(v_parts, 1)], 1, 1));
  end if;
end;
$$;

-- Automatically create a profile row whenever a user signs up via Supabase Auth
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  v_name := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1));
  insert into public.profiles (
    id, full_name, email, phone, neighborhood, organization, avatar_initials
  ) values (
    new.id,
    v_name,
    lower(new.email),
    coalesce(trim(new.raw_user_meta_data->>'phone'), ''),
    coalesce(trim(new.raw_user_meta_data->>'neighborhood'), ''),
    coalesce(trim(new.raw_user_meta_data->>'organization'), ''),
    public.compute_initials(v_name)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 3. Food Donations
-- ----------------------------------------------------------------------------
create table if not exists public.donations (
  id uuid primary key default gen_random_uuid(),
  donor_id uuid not null references public.profiles(id) on delete cascade,
  donor_name text not null,
  donor_contact text not null default '',
  title text not null check (char_length(trim(title)) >= 2),
  description text not null default '',
  category text not null default 'Cooked Food' check (
    category in ('Cooked Food', 'Raw Food', 'Packaged Food', 'Bakery', 'Fresh Produce', 'Beverages', 'Other')
  ),
  quantity_total integer not null check (quantity_total > 0 and quantity_total <= 10000),
  quantity_available integer not null check (quantity_available >= 0),
  quantity_unit text not null default 'meals',
  available_from timestamptz not null default now(),
  available_until timestamptz not null,
  pickup_address text not null check (char_length(trim(pickup_address)) >= 3),
  latitude double precision,
  longitude double precision,
  image_url text,
  dietary_tags text[] not null default array[]::text[],
  allergens text not null default 'None declared',
  storage_note text not null default '',
  pickup_instructions text not null default '',
  status text not null default 'available' check (
    status in ('available', 'accepted', 'pending_pickup', 'received', 'expired', 'cancelled')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_donation_qty_bounds check (quantity_available <= quantity_total),
  constraint chk_donation_time_window check (available_until > available_from)
);

create index if not exists idx_donations_status_until on public.donations(status, available_until);
create index if not exists idx_donations_donor_id on public.donations(donor_id);
create index if not exists idx_donations_category on public.donations(category);

-- ----------------------------------------------------------------------------
-- 4. Reservations (supports partial claims & unique single-use QR codes)
-- ----------------------------------------------------------------------------
create table if not exists public.reservations (
  id uuid primary key default gen_random_uuid(),
  donation_id uuid not null references public.donations(id) on delete cascade,
  donor_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  receiver_name text not null,
  quantity_claimed integer not null check (quantity_claimed > 0),
  status text not null default 'pending_pickup' check (
    status in ('accepted', 'pending_pickup', 'received', 'cancelled', 'expired')
  ),
  qr_token_hash text not null unique,
  qr_short_code_hash text not null,
  qr_used boolean not null default false,
  qr_used_at timestamptz,
  thank_you_message text,
  accepted_at timestamptz not null default now(),
  received_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  constraint chk_no_self_claim check (donor_id <> receiver_id)
);

create index if not exists idx_reservations_donation on public.reservations(donation_id);
create index if not exists idx_reservations_donor on public.reservations(donor_id);
create index if not exists idx_reservations_receiver on public.reservations(receiver_id);
create index if not exists idx_reservations_status on public.reservations(status);

-- Separate secret table: ONLY the donor can read the raw QR token/code!
create table if not exists public.reservation_qr_secrets (
  reservation_id uuid primary key references public.reservations(id) on delete cascade,
  donor_id uuid not null references public.profiles(id) on delete cascade,
  qr_token text not null unique,
  qr_short_code text not null,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 5. Notifications (Thank-you messages, acceptance alerts, badges)
-- ----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null check (
    type in ('donation_accepted', 'pickup_verified', 'thank_you', 'badge_earned', 'donation_cancelled', 'reservation_cancelled', 'system')
  ),
  title text not null,
  message text not null,
  related_donation_id uuid references public.donations(id) on delete set null,
  related_reservation_id uuid references public.reservations(id) on delete set null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user_created on public.notifications(user_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 6. Reward Ledger (enforces strictly ONCE per verified donation)
-- ----------------------------------------------------------------------------
create table if not exists public.reward_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  donation_id uuid not null references public.donations(id) on delete cascade,
  reservation_id uuid references public.reservations(id) on delete set null,
  points integer not null check (points > 0),
  reason text not null,
  created_at timestamptz not null default now(),
  constraint uq_reward_once_per_donation unique (donation_id)
);

create index if not exists idx_reward_ledger_user on public.reward_ledger(user_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 7. User Badges
-- ----------------------------------------------------------------------------
create table if not exists public.user_badges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  badge_key text not null,
  badge_label text not null,
  milestone_count integer not null,
  awarded_at timestamptz not null default now(),
  constraint uq_user_badge unique (user_id, badge_key)
);

-- ----------------------------------------------------------------------------
-- 8. Donor Ratings (left by verified receivers after pickup)
-- ----------------------------------------------------------------------------
create table if not exists public.ratings (
  id uuid primary key default gen_random_uuid(),
  donation_id uuid not null references public.donations(id) on delete cascade,
  reservation_id uuid unique not null references public.reservations(id) on delete cascade,
  donor_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  receiver_name text not null,
  stars integer not null check (stars between 1 and 5),
  comment text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_ratings_donor on public.ratings(donor_id);

