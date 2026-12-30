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
