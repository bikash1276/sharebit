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

