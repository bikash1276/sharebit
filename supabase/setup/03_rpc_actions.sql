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

