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

-- ----------------------------------------------------------------------------
-- 9. Row Level Security Policies
-- ----------------------------------------------------------------------------
alter table public.reward_config enable row level security;
alter table public.profiles enable row level security;
alter table public.donations enable row level security;
alter table public.reservations enable row level security;
alter table public.reservation_qr_secrets enable row level security;
alter table public.notifications enable row level security;
alter table public.reward_ledger enable row level security;
alter table public.user_badges enable row level security;
alter table public.ratings enable row level security;

-- Drop existing policies cleanly so script is idempotent
do $$
declare
  r record;
begin
  for r in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in (
        'reward_config', 'profiles', 'donations', 'reservations',
        'reservation_qr_secrets', 'notifications', 'reward_ledger',
        'user_badges', 'ratings'
      )
  loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

-- reward_config: read-only for everyone (non-sensitive rules)
create policy "reward_config_read_all" on public.reward_config
  for select to anon, authenticated using (true);

-- profiles: strictly owner-only read & update (server columns protected by trigger)
create policy "profiles_select_own" on public.profiles
  for select to authenticated using (auth.uid() = id);
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check (auth.uid() = id);
create policy "profiles_update_own" on public.profiles
  for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- donations: authenticated users can browse active/available listings or view ones they own/reserved
create policy "donations_select_visible" on public.donations
  for select to authenticated using (
    donor_id = auth.uid()
    or (status = 'available' and quantity_available > 0 and available_until > now())
    or exists (
      select 1 from public.reservations res
      where res.donation_id = donations.id and res.receiver_id = auth.uid()
    )
  );

create policy "donations_insert_own" on public.donations
  for insert to authenticated with check (
    auth.uid() = donor_id
    and quantity_available = quantity_total
    and status = 'available'
  );

create policy "donations_update_own" on public.donations
  for update to authenticated
  using (auth.uid() = donor_id)
  with check (auth.uid() = donor_id);

-- reservations: visible ONLY to the donor or the receiver on that reservation
create policy "reservations_select_participants" on public.reservations
  for select to authenticated using (
    auth.uid() = donor_id or auth.uid() = receiver_id
  );
-- No direct client insert/update/delete on reservations — MUST go through atomic RPCs!

-- reservation_qr_secrets: strictly DONOR ONLY! Receivers can NEVER read tokens!
create policy "qr_secrets_select_donor_only" on public.reservation_qr_secrets
  for select to authenticated using (auth.uid() = donor_id);

-- notifications: strictly owner-only read & mark-read
create policy "notifications_select_own" on public.notifications
  for select to authenticated using (auth.uid() = user_id);
create policy "notifications_update_own" on public.notifications
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- reward_ledger: strictly owner-only read; NO client writes!
create policy "reward_ledger_select_own" on public.reward_ledger
  for select to authenticated using (auth.uid() = user_id);

-- user_badges: readable by authenticated users (for donor trust/badges); NO client writes!
create policy "user_badges_select_auth" on public.user_badges
  for select to authenticated using (true);

-- ratings: readable by authenticated users; insert only by verified receiver of that reservation
create policy "ratings_select_auth" on public.ratings
  for select to authenticated using (true);

create policy "ratings_insert_verified_receiver" on public.ratings
  for insert to authenticated with check (
    auth.uid() = receiver_id
    and exists (
      select 1 from public.reservations res
      where res.id = reservation_id
        and res.donation_id = ratings.donation_id
        and res.donor_id = ratings.donor_id
        and res.receiver_id = auth.uid()
        and res.status = 'received'
    )
  );

-- Explicit grants
grant usage on schema public to anon, authenticated;
grant select on public.reward_config to anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update on public.donations to authenticated;
grant select on public.reservations to authenticated;
grant select on public.reservation_qr_secrets to authenticated;
grant select, update on public.notifications to authenticated;
grant select on public.reward_ledger to authenticated;
grant select on public.user_badges to authenticated;
grant select, insert on public.ratings to authenticated;

-- ----------------------------------------------------------------------------
-- 10. Atomic Server-Side RPC Functions (Concurrency & Fraud Protection)
-- ----------------------------------------------------------------------------

-- 10a. Mark overdue listings as expired automatically
create or replace function public.expire_overdue_donations()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.donations
  set status = 'expired',
      updated_at = now()
  where status = 'available'
    and available_until <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 10b. Atomically accept/reserve a donation (full or partial quantity)
create or replace function public.accept_donation(
  p_donation_id uuid,
  p_quantity integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_receiver public.profiles%rowtype;
  v_donation public.donations%rowtype;
  v_qty integer;
  v_new_avail integer;
  v_new_status text;
  v_raw_token text;
  v_short_code text;
  v_token_hash text;
  v_short_hash text;
  v_reservation public.reservations%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Please sign in to accept a donation.');
  end if;

  select * into v_receiver from public.profiles where id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'User profile not found.');
  end if;

  -- Row-level lock prevents two users from claiming the same remaining quantity
  select * into v_donation from public.donations where id = p_donation_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Donation listing not found.');
  end if;

  if v_donation.donor_id = v_uid then
    return jsonb_build_object('ok', false, 'error', 'You cannot accept your own donation.');
  end if;

  if v_donation.status in ('cancelled', 'received', 'expired') then
    return jsonb_build_object('ok', false, 'error', 'This donation is no longer available.');
  end if;

  if v_donation.available_until <= now() then
    update public.donations set status = 'expired', updated_at = now() where id = v_donation.id;
    return jsonb_build_object('ok', false, 'error', 'This donation has expired.');
  end if;

  if v_donation.quantity_available <= 0 then
    return jsonb_build_object('ok', false, 'error', 'All quantities of this donation have already been reserved.');
  end if;

  v_qty := coalesce(p_quantity, v_donation.quantity_available);
  if v_qty < 1 or v_qty > v_donation.quantity_available then
    return jsonb_build_object(
      'ok', false,
      'error', format('Please select a quantity between 1 and %s.', v_donation.quantity_available)
    );
  end if;

  v_new_avail := v_donation.quantity_available - v_qty;
  v_new_status := case when v_new_avail = 0 then 'pending_pickup' else 'available' end;

  update public.donations
  set quantity_available = v_new_avail,
      status = v_new_status,
      updated_at = now()
  where id = v_donation.id;

  -- Generate cryptographically secure, unique single-use QR token & 6-char manual code
  v_raw_token := encode(gen_random_bytes(24), 'hex');
  v_short_code := upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));
  v_token_hash := encode(digest(v_raw_token, 'sha256'), 'hex');
  v_short_hash := encode(digest(v_short_code, 'sha256'), 'hex');

  insert into public.reservations (
    donation_id, donor_id, receiver_id, receiver_name,
    quantity_claimed, status, qr_token_hash, qr_short_code_hash
  ) values (
    v_donation.id, v_donation.donor_id, v_uid, v_receiver.full_name,
    v_qty, 'pending_pickup', v_token_hash, v_short_hash
  )
  returning * into v_reservation;

  -- Store raw secret ONLY for the donor to display as a QR code
  insert into public.reservation_qr_secrets (
    reservation_id, donor_id, qr_token, qr_short_code
  ) values (
    v_reservation.id, v_donation.donor_id, v_raw_token, v_short_code
  );

  -- Notify the donor
  insert into public.notifications (
    user_id, type, title, message, related_donation_id, related_reservation_id
  ) values (
    v_donation.donor_id,
    'donation_accepted',
    'Your donation was accepted!',
    format(
      '%s accepted %s %s of "%s". Open your Dashboard to display the unique verification QR code at pickup.',
      v_receiver.full_name, v_qty, v_donation.quantity_unit, v_donation.title
    ),
    v_donation.id,
    v_reservation.id
  );

  return jsonb_build_object(
    'ok', true,
    'reservation', jsonb_build_object(
      'id', v_reservation.id,
      'donation_id', v_reservation.donation_id,
      'quantity_claimed', v_reservation.quantity_claimed,
      'status', v_reservation.status,
      'accepted_at', v_reservation.accepted_at
    ),
    'pickup_info', jsonb_build_object(
      'title', v_donation.title,
      'donor_name', v_donation.donor_name,
      'donor_contact', v_donation.donor_contact,
      'pickup_address', v_donation.pickup_address,
      'pickup_instructions', v_donation.pickup_instructions,
      'available_from', v_donation.available_from,
      'available_until', v_donation.available_until,
      'latitude', v_donation.latitude,
      'longitude', v_donation.longitude,
      'quantity_unit', v_donation.quantity_unit
    )
  );
end;
$$;

-- 10c. Cancel a donation (donor only)
create or replace function public.cancel_donation(p_donation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_donation public.donations%rowtype;
  v_res record;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Authentication required.');
  end if;

  select * into v_donation from public.donations where id = p_donation_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Donation not found.');
  end if;

  if v_donation.donor_id <> v_uid then
    return jsonb_build_object('ok', false, 'error', 'Only the donor can cancel this listing.');
  end if;

  if v_donation.status in ('received', 'cancelled') then
    return jsonb_build_object('ok', false, 'error', 'This donation can no longer be cancelled.');
  end if;

  update public.donations
  set status = 'cancelled', quantity_available = 0, updated_at = now()
  where id = v_donation.id;

  -- Cancel any pending reservations and notify affected receivers
  for v_res in
    select * from public.reservations
    where donation_id = v_donation.id and status in ('accepted', 'pending_pickup')
    for update
  loop
    update public.reservations
    set status = 'cancelled', cancelled_at = now()
    where id = v_res.id;

    delete from public.reservation_qr_secrets where reservation_id = v_res.id;

    insert into public.notifications (
      user_id, type, title, message, related_donation_id, related_reservation_id
    ) values (
      v_res.receiver_id,
      'donation_cancelled',
      'Donation cancelled by donor',
      format('"%s" was cancelled by %s. Please browse Available Food for other listings.', v_donation.title, v_donation.donor_name),
      v_donation.id,
      v_res.id
    );
  end loop;

  return jsonb_build_object('ok', true);
end;
$$;

-- 10d. Cancel a pending reservation & restore quantity to listing
create or replace function public.cancel_reservation(p_reservation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_res public.reservations%rowtype;
  v_donation public.donations%rowtype;
  v_notify_user uuid;
  v_actor_label text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Authentication required.');
  end if;

  select * into v_res from public.reservations where id = p_reservation_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Reservation not found.');
  end if;

  if v_res.receiver_id <> v_uid and v_res.donor_id <> v_uid then
    return jsonb_build_object('ok', false, 'error', 'Not authorized to cancel this reservation.');
  end if;

  if v_res.status not in ('accepted', 'pending_pickup') then
    return jsonb_build_object('ok', false, 'error', 'Only pending reservations can be cancelled.');
  end if;

  select * into v_donation from public.donations where id = v_res.donation_id for update;

  update public.reservations
  set status = 'cancelled', cancelled_at = now()
  where id = v_res.id;

  delete from public.reservation_qr_secrets where reservation_id = v_res.id;

  -- Restore quantity if the listing isn't cancelled/expired
  if v_donation.status not in ('cancelled', 'expired') and v_donation.available_until > now() then
    update public.donations
    set quantity_available = least(quantity_total, quantity_available + v_res.quantity_claimed),
        status = 'available',
        updated_at = now()
    where id = v_donation.id;
  end if;

  if v_uid = v_res.receiver_id then
    v_notify_user := v_res.donor_id;
    v_actor_label := v_res.receiver_name || ' released their reservation';
  else
    v_notify_user := v_res.receiver_id;
    v_actor_label := v_donation.donor_name || ' cancelled the reservation';
  end if;

  insert into public.notifications (
    user_id, type, title, message, related_donation_id, related_reservation_id
  ) values (
    v_notify_user,
    'reservation_cancelled',
    'Reservation cancelled',
    format('%s for "%s" (%s %s).', v_actor_label, v_donation.title, v_res.quantity_claimed, v_donation.quantity_unit),
    v_donation.id,
    v_res.id
  );

  return jsonb_build_object('ok', true);
end;
$$;

-- 10e. Verify single-use QR code, complete handoff, send thank-you, award points ONCE & unlock badges
create or replace function public.verify_pickup_qr(
  p_qr_token text,
  p_reservation_id uuid default null,
  p_personal_message text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_token text := trim(coalesce(p_qr_token, ''));
  v_token_hash text;
  v_short_hash text;
  v_res public.reservations%rowtype;
  v_donation public.donations%rowtype;
  v_default_msg text;
  v_personal text := trim(coalesce(p_personal_message, ''));
  v_full_thank_you text;
  v_points_cfg integer := 10;
  v_ledger_id uuid;
  v_points_awarded integer := 0;
  v_new_completed integer := 0;
  v_new_badges jsonb := '[]'::jsonb;
  v_pending_remaining integer := 0;
  v_milestone record;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Please sign in to verify a pickup QR code.');
  end if;

  if v_clean_token = '' then
    return jsonb_build_object('ok', false, 'error', 'Invalid or empty QR verification code.');
  end if;

  -- Strip ShareBite QR URI prefix if caller passed raw URI
  if v_clean_token like '%tok=%' then
    v_clean_token := substring(v_clean_token from 'tok=([^&\s]+)');
  end if;

  v_token_hash := encode(digest(v_clean_token, 'sha256'), 'hex');
  v_short_hash := encode(digest(upper(v_clean_token), 'sha256'), 'hex');

  if p_reservation_id is not null then
    select * into v_res from public.reservations where id = p_reservation_id for update;
  else
    select * into v_res
    from public.reservations
    where receiver_id = v_uid
      and (qr_token_hash = v_token_hash or qr_short_code_hash = v_short_hash)
    order by created_at desc
    limit 1
    for update;
  end if;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'QR code does not match any of your active reservations.');
  end if;

  if v_res.receiver_id <> v_uid then
    return jsonb_build_object('ok', false, 'error', 'This QR code belongs to a different receiver reservation.');
  end if;

  if v_res.qr_used or v_res.status = 'received' then
    return jsonb_build_object('ok', false, 'error', 'This QR code has already been used and verified.');
  end if;

  if v_res.status not in ('accepted', 'pending_pickup') then
    return jsonb_build_object('ok', false, 'error', 'This reservation is cancelled or expired and cannot be verified.');
  end if;

  if v_res.qr_token_hash <> v_token_hash and v_res.qr_short_code_hash <> v_short_hash then
    return jsonb_build_object('ok', false, 'error', 'Invalid QR verification token for this donation.');
  end if;

  select * into v_donation from public.donations where id = v_res.donation_id for update;

  -- Load configurable default thank-you message
  select value_text into v_default_msg
  from public.reward_config where key = 'default_thank_you_message';
  v_default_msg := coalesce(
    v_default_msg,
    'Thank you for your kindness and generosity! Your donation has made a difference. We truly appreciate your contribution.'
  );

  if v_personal <> '' then
    v_full_thank_you := v_default_msg || E'\n\nPersonal note: "' || v_personal || '"';
  else
    v_full_thank_you := v_default_msg;
  end if;

  -- Mark reservation received and invalidate single-use QR token permanently
  update public.reservations
  set status = 'received',
      qr_used = true,
      qr_used_at = now(),
      received_at = now(),
      thank_you_message = v_full_thank_you
  where id = v_res.id;

  delete from public.reservation_qr_secrets where reservation_id = v_res.id;

  -- Update receiver completed count
  update public.profiles
  set received_donations_count = received_donations_count + 1
  where id = v_uid;

  -- Update parent donation status if fully claimed & collected
  select count(*) into v_pending_remaining
  from public.reservations
  where donation_id = v_donation.id
    and status in ('accepted', 'pending_pickup');

  if v_donation.quantity_available = 0 and v_pending_remaining = 0 then
    update public.donations
    set status = 'received', updated_at = now()
    where id = v_donation.id;
  end if;

  -- Load configurable points value
  select coalesce(value_int, 10) into v_points_cfg
  from public.reward_config where key = 'points_per_donation';

  -- Award donor points STRICTLY ONCE per verified donation (UNIQUE constraint on donation_id)
  insert into public.reward_ledger (user_id, donation_id, reservation_id, points, reason)
  values (
    v_donation.donor_id,
    v_donation.id,
    v_res.id,
    v_points_cfg,
    format('Verified pickup for "%s"', v_donation.title)
  )
  on conflict (donation_id) do nothing
  returning id into v_ledger_id;

  if v_ledger_id is not null then
    v_points_awarded := v_points_cfg;

    update public.profiles
    set reward_points = reward_points + v_points_cfg,
        completed_donations_count = completed_donations_count + 1
    where id = v_donation.donor_id
    returning completed_donations_count into v_new_completed;

    -- Check milestone badges from reward_config
    for v_milestone in
      select key, value_int as threshold, value_text as label
      from public.reward_config
      where key in ('badge_food_hero', 'badge_community_champion', 'badge_super_donor')
        and value_int is not null
        and v_new_completed >= value_int
      order by value_int asc
    loop
      insert into public.user_badges (user_id, badge_key, badge_label, milestone_count)
      values (v_donation.donor_id, replace(v_milestone.key, 'badge_', ''), v_milestone.label, v_milestone.threshold)
      on conflict (user_id, badge_key) do nothing;

      if found then
        v_new_badges := v_new_badges || jsonb_build_object(
          'key', replace(v_milestone.key, 'badge_', ''),
          'label', v_milestone.label,
          'milestone', v_milestone.threshold
        );
        insert into public.notifications (
          user_id, type, title, message, related_donation_id
        ) values (
          v_donation.donor_id,
          'badge_earned',
          format('Badge Unlocked: %s!', v_milestone.label),
          format('Congratulations! You completed %s verified food donations and earned the %s badge.', v_milestone.threshold, v_milestone.label),
          v_donation.id
        );
      end if;
    end loop;
  end if;

  -- Send automatic Thank You message to donor
  insert into public.notifications (
    user_id, type, title, message, related_donation_id, related_reservation_id
  ) values (
    v_donation.donor_id,
    'thank_you',
    format('Thank you from %s!', v_res.receiver_name),
    format(
      'Pickup verified for "%s" (%s %s)%s%s%s',
      v_donation.title,
      v_res.quantity_claimed,
      v_donation.quantity_unit,
      case when v_points_awarded > 0 then format(' · +%s reward points earned!', v_points_awarded) else '' end,
      E'\n\n',
      v_full_thank_you
    ),
    v_donation.id,
    v_res.id
  );

  -- Send confirmation notification to receiver
  insert into public.notifications (
    user_id, type, title, message, related_donation_id, related_reservation_id
  ) values (
    v_uid,
    'pickup_verified',
    'Food successfully received!',
    format(
      'Verified pickup of %s %s of "%s" from %s. Your thank-you note has been sent!',
      v_res.quantity_claimed, v_donation.quantity_unit, v_donation.title, v_donation.donor_name
    ),
    v_donation.id,
    v_res.id
  );

  return jsonb_build_object(
    'ok', true,
    'reservation_id', v_res.id,
    'donation_id', v_donation.id,
    'donation_title', v_donation.title,
    'donor_name', v_donation.donor_name,
    'quantity_claimed', v_res.quantity_claimed,
    'quantity_unit', v_donation.quantity_unit,
    'points_awarded', v_points_awarded,
    'thank_you_message', v_full_thank_you,
    'badges_unlocked', v_new_badges
  );
end;
$$;

-- 10f. Safe public platform statistics (zero fake numbers, no personal data)
create or replace function public.get_platform_public_stats()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'total_users', (select count(*) from public.profiles),
    'active_donors', (select count(distinct donor_id) from public.donations),
    'available_donations', (
      select count(*) from public.donations
      where status = 'available' and quantity_available > 0 and available_until > now()
    ),
    'completed_donations', (
      select count(*) from public.reservations where status = 'received'
    ),
    'total_meals_shared', (
      select coalesce(sum(quantity_claimed), 0) from public.reservations where status = 'received'
    )
  );
$$;

-- 10g. Safe donor leaderboard (NO emails, phones, or addresses exposed)
create or replace function public.get_leaderboard(p_limit integer default 25)
returns table (
  user_id uuid,
  full_name text,
  avatar_initials text,
  neighborhood text,
  reward_points integer,
  completed_donations_count integer,
  avg_rating numeric,
  rating_count bigint,
  badges jsonb
)
language sql
security definer
set search_path = public
stable
as $$
  select
    p.id as user_id,
    p.full_name,
    p.avatar_initials,
    p.neighborhood,
    p.reward_points,
    p.completed_donations_count,
    coalesce(round(avg(rt.stars)::numeric, 1), 0) as avg_rating,
    count(distinct rt.id) as rating_count,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object('key', b.badge_key, 'label', b.badge_label, 'milestone', b.milestone_count)
          order by b.milestone_count asc
        )
        from public.user_badges b
        where b.user_id = p.id
      ),
      '[]'::jsonb
    ) as badges
  from public.profiles p
  left join public.ratings rt on rt.donor_id = p.id
  where p.reward_points > 0 or p.completed_donations_count > 0
  group by p.id, p.full_name, p.avatar_initials, p.neighborhood, p.reward_points, p.completed_donations_count
  order by p.reward_points desc, p.completed_donations_count desc, p.created_at asc
  limit least(greatest(coalesce(p_limit, 25), 1), 100);
$$;

-- 10h. Safe donor summary lookup for donation cards
create or replace function public.get_donor_summaries(p_donor_ids uuid[])
returns table (
  donor_id uuid,
  avg_rating numeric,
  rating_count bigint,
  completed_donations_count integer,
  reward_points integer,
  badges jsonb
)
language sql
security definer
set search_path = public
stable
as $$
  select
    p.id as donor_id,
    coalesce(round(avg(rt.stars)::numeric, 1), 0) as avg_rating,
    count(distinct rt.id) as rating_count,
    p.completed_donations_count,
    p.reward_points,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object('key', b.badge_key, 'label', b.badge_label, 'milestone', b.milestone_count)
          order by b.milestone_count asc
        )
        from public.user_badges b
        where b.user_id = p.id
      ),
      '[]'::jsonb
    ) as badges
  from public.profiles p
  left join public.ratings rt on rt.donor_id = p.id
  where p.id = any(p_donor_ids)
  group by p.id, p.completed_donations_count, p.reward_points;
$$;

-- Grant RPC execution permissions
grant execute on function public.expire_overdue_donations() to anon, authenticated;
grant execute on function public.accept_donation(uuid, integer) to authenticated;
grant execute on function public.cancel_donation(uuid) to authenticated;
grant execute on function public.cancel_reservation(uuid) to authenticated;
grant execute on function public.verify_pickup_qr(text, uuid, text) to authenticated;
grant execute on function public.get_platform_public_stats() to anon, authenticated;
grant execute on function public.get_leaderboard(integer) to authenticated;
grant execute on function public.get_donor_summaries(uuid[]) to authenticated;

-- ----------------------------------------------------------------------------
-- 11. Storage Bucket for Optional Food Photos
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('food-images', 'food-images', true)
on conflict (id) do nothing;

drop policy if exists "food_images_public_read" on storage.objects;
create policy "food_images_public_read" on storage.objects
  for select using (bucket_id = 'food-images');

drop policy if exists "food_images_auth_upload" on storage.objects;
create policy "food_images_auth_upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'food-images' and (storage.foldername(name))[1] = auth.uid()::text);

-- ----------------------------------------------------------------------------
-- 12. Realtime Publication (Live Available Food & Instant Notifications)
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.donations;
    exception when duplicate_object then null; end;
    begin
      alter publication supabase_realtime add table public.reservations;
    exception when duplicate_object then null; end;
    begin
      alter publication supabase_realtime add table public.notifications;
    exception when duplicate_object then null; end;
  end if;
end $$;
