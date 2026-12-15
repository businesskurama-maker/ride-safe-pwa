-- 010: one bargain offer per driver per booking (max 15% above the suggested fare, rider approves or declines),
--      20 bargain offers a day plus bought credits, first-month 2-for-1 donation promo, open donation amount.

-- ───────────── Bargain offers ─────────────
alter table public.driver_profiles
  add column bargain_credits integer not null default 0 check (bargain_credits >= 0),
  add column free_until timestamptz,                    -- end of the free first month (the promo window)
  add column promo_used boolean not null default false;
update public.driver_profiles d set free_until = access_until
 where access_until is not null and not exists(select 1 from public.driver_donations x where x.driver_id = d.user_id and x.status = 'approved');

create table public.trip_bargains (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  driver_id uuid not null references public.profiles(id) on delete cascade,
  fare numeric(10,2) not null check (fare >= 1 and fare <= 100000),
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  used_credit boolean not null default false,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  unique (trip_id, driver_id)                           -- one bargain offer per driver per booking
);
create index trip_bargains_driver_idx on public.trip_bargains (driver_id, created_at desc);
alter table public.trip_bargains enable row level security;
-- The driver who made it, the rider it was made to, and the rider's family can see a bargain offer. Other drivers cannot.
create policy trip_bargains_read on public.trip_bargains for select to authenticated using (
  driver_id = (select auth.uid())
  or exists(select 1 from public.trips t where t.id = trip_id and (t.rider_id = (select auth.uid()) or public.shares_family(t.rider_id))));
grant select on public.trip_bargains to authenticated;
grant all on public.trip_bargains to service_role;
alter publication supabase_realtime add table public.trip_bargains;

-- The most a driver may ask: 15% above the suggested fare. Bookings without a stored suggestion have no cap.
create or replace function public._driver_fare_cap(p_trip uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select ceil(t.suggested_fare * 1.15) from public.trips t where t.id = p_trip;
$$;

-- Start of today in the Philippines; the daily bargain allowance resets there.
create function public._manila_day_start()
returns timestamptz language sql stable set search_path = '' as $$
  select date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila';
$$;

-- The driver asks a higher fare WITHOUT taking the booking. The booking stays open: the rider can approve or
-- decline, and any other driver can still accept the rider's own offer in the meantime.
create function public.offer_bargain(p_trip uuid, p_fare numeric)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_trip public.trips%rowtype; v_cap numeric; v_used integer; v_credit boolean := false; v_id uuid;
begin
  perform public._expire_stale_requests();
  if not public.is_online_driver(auth.uid()) then raise exception 'Go online as a verified driver to bargain.'; end if;
  if exists(select 1 from public.trips where driver_id = auth.uid() and status in ('accepted','in_progress')) then
    raise exception 'Finish your current trip first.';
  end if;
  select * into v_trip from public.trips where id = p_trip and status = 'requested'
     and (driver_id is null or driver_id = auth.uid()) and rider_id <> auth.uid();
  if not found then raise exception 'This booking was already taken or is no longer open.'; end if;
  if p_fare is null or p_fare < 1 or p_fare > 100000 then raise exception 'Enter a valid fare.'; end if;
  if v_trip.fare is not null and p_fare <= v_trip.fare then raise exception 'A bargain offer must be higher than the rider''s offer. To take the rider''s offer, accept the booking.'; end if;
  v_cap := public._driver_fare_cap(p_trip);
  if v_cap is not null and p_fare > v_cap then raise exception 'You can ask at most ₱% for this booking (15%% above the suggested fare).', v_cap; end if;
  if exists(select 1 from public.trip_bargains where trip_id = p_trip and driver_id = auth.uid()) then
    raise exception 'You already used your one bargain offer on this booking.';
  end if;
  perform 1 from public.driver_profiles where user_id = auth.uid() for update;      -- serialise the daily count
  select count(*) into v_used from public.trip_bargains
   where driver_id = auth.uid() and not used_credit and created_at >= public._manila_day_start();
  if v_used >= 20 then
    update public.driver_profiles set bargain_credits = bargain_credits - 1 where user_id = auth.uid() and bargain_credits > 0;
    if not found then raise exception 'You have used your 20 bargain offers for today. Donate to get 50 more bargain credits, or wait until tomorrow.'; end if;
    v_credit := true;
  end if;
  insert into public.trip_bargains(trip_id, driver_id, fare, used_credit) values (p_trip, auth.uid(), round(p_fare, 2), v_credit) returning id into v_id;
  insert into public.trip_messages(trip_id, sender_id, body) values (p_trip, auth.uid(), 'I can take this ride for ₱' || round(p_fare) || '.');
  return v_id;
end;$$;

-- The rider answers a bargain offer. Approving gives the booking to that driver at the bargained fare.
create function public.answer_bargain(p_bargain uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_b public.trip_bargains%rowtype; v_trip public.trips%rowtype; v_name text; v_no text;
begin
  select * into v_b from public.trip_bargains where id = p_bargain for update;
  if not found or v_b.status <> 'pending' then raise exception 'This bargain offer was already answered.'; end if;
  select * into v_trip from public.trips where id = v_b.trip_id and rider_id = auth.uid();
  if not found then raise exception 'Only the rider can answer a bargain offer.'; end if;
  if not coalesce(p_approve, false) then
    update public.trip_bargains set status = 'declined', answered_at = now() where id = p_bargain;
    return;
  end if;
  if v_trip.status <> 'requested' then raise exception 'This booking is no longer open.'; end if;
  if not public.is_online_driver(v_b.driver_id)
     or exists(select 1 from public.trips where driver_id = v_b.driver_id and status in ('accepted','in_progress')) then
    raise exception 'That driver is no longer available.';
  end if;
  update public.trips set driver_id = v_b.driver_id, status = 'accepted', accepted_at = now(),
         fare = v_b.fare, fare_set_by = v_b.driver_id, fare_confirmed = true
   where id = v_trip.id and status = 'requested' and (driver_id is null or driver_id = v_b.driver_id);
  if not found then raise exception 'This booking is no longer open.'; end if;
  update public.trip_bargains set status = case when id = p_bargain then 'approved' else 'declined' end, answered_at = now()
   where trip_id = v_trip.id and status = 'pending';
  select p.full_name, d.trike_police_number into v_name, v_no
    from public.profiles p join public.driver_profiles d on d.user_id = p.id where p.id = v_b.driver_id;
  perform public._family_system_message(v_trip.rider_id,
    'Verified driver ' || v_name || ' (no. ' || coalesce(v_no,'n/a') || ') takes the ride for ₱' || round(v_b.fare) || ' and is on the way.');
end;$$;

-- Accepting takes the rider's own offer as it is. A different fare is asked with offer_bargain, not here.
create or replace function public.accept_booking(p_trip uuid, p_fare numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_trip public.trips%rowtype; v_name text; v_no text;
begin
  perform public._expire_stale_requests();
  if not public.is_online_driver(auth.uid()) then raise exception 'Go online as a verified driver to accept bookings.'; end if;
  if exists(select 1 from public.trips where driver_id = auth.uid() and status in ('accepted','in_progress')) then
    raise exception 'Finish your current trip first.';
  end if;
  if p_fare is not null and exists(select 1 from public.trips t where t.id = p_trip and t.fare is distinct from round(p_fare, 2)) then
    raise exception 'To ask a different fare, send your one bargain offer before accepting.';
  end if;
  update public.trips set driver_id = auth.uid(), status = 'accepted', accepted_at = now(), fare_confirmed = (fare is not null)
   where id = p_trip and status = 'requested' and (driver_id is null or driver_id = auth.uid()) and rider_id <> auth.uid()
  returning * into v_trip;
  if not found then raise exception 'This booking was already taken or is no longer open.'; end if;
  update public.trip_bargains set status = 'declined', answered_at = now() where trip_id = p_trip and status = 'pending';
  select p.full_name, d.trike_police_number into v_name, v_no
    from public.profiles p join public.driver_profiles d on d.user_id = p.id where p.id = auth.uid();
  perform public._family_system_message(v_trip.rider_id,
    'Verified driver ' || v_name || ' (no. ' || coalesce(v_no,'n/a') || ') accepted the ride and is on the way.');
end;$$;

-- After accepting, a driver can lower the fare or name one where the rider gave none, never raise it.
create or replace function public.set_trip_fare(p_trip uuid, p_fare numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cap numeric; v_old numeric;
begin
  if p_fare is null or p_fare < 0 or p_fare > 100000 then raise exception 'Enter a valid fare.'; end if;
  if exists(select 1 from public.trips where id = p_trip and driver_id = auth.uid()) then
    select fare into v_old from public.trips where id = p_trip;
    if v_old is not null and p_fare > v_old then raise exception 'A driver can only raise the fare with the one bargain offer made before accepting.'; end if;
    v_cap := public._driver_fare_cap(p_trip);
    if v_cap is not null and p_fare > v_cap then raise exception 'You can ask at most ₱% for this booking (15%% above the suggested fare).', v_cap; end if;
  end if;
  update public.trips set fare = round(p_fare, 2), fare_set_by = auth.uid(), fare_confirmed = false
   where id = p_trip and auth.uid() in (rider_id, driver_id) and status in ('requested','accepted');
  if not found then raise exception 'The fare can only be set before the trip starts.'; end if;
end;$$;

-- ───────────── Donations: any amount, two purposes, first-month promo ─────────────
alter table public.driver_donations drop constraint driver_donations_amount_check;
alter table public.driver_donations add constraint driver_donations_amount_check check (amount >= 1 and amount <= 100000);
alter table public.driver_donations
  add column purpose text not null default 'access' check (purpose in ('access','bargain')),
  add column months_granted integer, add column credits_granted integer;
drop index public.driver_donations_one_pending;
create unique index driver_donations_one_pending on public.driver_donations (driver_id, purpose) where status = 'pending';

-- Only a donation for driving time keeps a driver working while it is being checked.
create or replace function public._driver_access_ok(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select d.access_until is null or d.access_until > now() from public.driver_profiles d where d.user_id = p_user), false)
      or (exists(select 1 from public.driver_donations x where x.driver_id = p_user and x.purpose = 'access' and x.status = 'pending' and x.created_at > now() - interval '48 hours')
          and not exists(select 1 from public.driver_donations x where x.driver_id = p_user and x.purpose = 'access' and x.status = 'rejected' and x.reviewed_at > now() - interval '14 days'));
$$;

create or replace function public._admin_review_driver(p_driver uuid, p_action text, p_reason text, p_admin_email text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.app_admins where email = lower(p_admin_email)) then raise exception 'Not an admin account.'; end if;
  if p_action = 'approve' then
    if cardinality(public._driver_missing(p_driver)) > 0 then
      raise exception 'This driver is still missing: %.', array_to_string(public._driver_missing(p_driver), ', ');
    end if;
    update public.driver_profiles set status = 'verified', reviewed_at = now(), reviewed_by = lower(p_admin_email),
           rejection_reason = null, suspended_until = null, ban_permanent = false,
           free_until = case when access_until is null then now() + interval '1 month' else free_until end,
           access_until = coalesce(access_until, now() + interval '1 month')      -- the free first month starts at approval
     where user_id = p_driver and status in ('pending','suspended');
  elsif p_action = 'reject' then
    update public.driver_profiles set status = 'rejected', reviewed_at = now(), reviewed_by = lower(p_admin_email),
           rejection_reason = left(coalesce(nullif(btrim(p_reason),''),'Requirements not met.'), 300), is_online = false,
           license_path = null, selfie_license_path = null, selfie_trike_path = null
     where user_id = p_driver and status = 'pending';
  elsif p_action = 'suspend' then
    perform public._admin_ban_driver(p_driver, null, false, p_reason, p_admin_email);
    return;
  else
    raise exception 'Unknown action.';
  end if;
  if not found then raise exception 'Driver is not in a state that allows this action.'; end if;
end;$$;

drop function public.submit_driver_donation(numeric, text, text, text);
create function public.submit_driver_donation(p_amount numeric, p_method text, p_reference text, p_receipt_path text, p_purpose text default 'access')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_ref text := upper(regexp_replace(coalesce(p_reference,''), '\s+', '', 'g')); v_prefix text := auth.uid()::text || '/';
        v_purpose text := coalesce(p_purpose, 'access');
begin
  if not exists(select 1 from public.driver_profiles where user_id = auth.uid() and status = 'verified') then
    raise exception 'Only verified drivers can send a donation.';
  end if;
  if v_purpose not in ('access','bargain') then raise exception 'Choose what the donation is for.'; end if;
  if p_amount is null or p_amount < 1 or p_amount > 100000 then raise exception 'Enter the amount you sent.'; end if;
  if coalesce(p_method,'') not in ('gcash','gotyme','instapay') then raise exception 'Choose how you paid.'; end if;
  if char_length(v_ref) not between 6 and 40 then raise exception 'Enter the reference number from your receipt.'; end if;
  if left(coalesce(p_receipt_path,''), char_length(v_prefix)) <> v_prefix then raise exception 'Attach a photo of your receipt.'; end if;
  if exists(select 1 from public.driver_donations where driver_id = auth.uid() and purpose = v_purpose and status = 'pending') then
    raise exception 'Your last donation is still being checked.';
  end if;
  if exists(select 1 from public.driver_donations where lower(reference) = lower(v_ref) and status <> 'rejected') then
    raise exception 'That reference number was already used.';
  end if;
  if not public._rate_limit('donation:' || auth.uid()::text, 5, interval '1 day') then raise exception 'Too many attempts today. Try again tomorrow.'; end if;
  insert into public.driver_donations(driver_id, amount, method, reference, receipt_path, purpose)
  values (auth.uid(), round(p_amount, 2), p_method, v_ref, p_receipt_path, v_purpose) returning id into v_id;
  return v_id;
end;$$;

-- Admin decision. A donation for driving time adds one month (two months, once, if it was sent during the free
-- first month). A donation for bargain credits adds 50 credits.
create or replace function public._admin_review_donation(p_id uuid, p_approve boolean, p_note text, p_admin_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_d public.driver_donations%rowtype; v_months integer;
begin
  if not exists(select 1 from public.app_admins where email = lower(p_admin_email)) then raise exception 'Not an admin account.'; end if;
  update public.driver_donations set status = case when p_approve then 'approved' else 'rejected' end,
         note = left(nullif(btrim(coalesce(p_note,'')), ''), 300), reviewed_at = now(), reviewed_by = lower(p_admin_email)
   where id = p_id and status = 'pending' returning * into v_d;
  if not found then raise exception 'This donation was already checked.'; end if;
  if not p_approve then
    perform public._expire_driver_access(v_d.driver_id);
  elsif v_d.purpose = 'bargain' then
    update public.driver_profiles set bargain_credits = bargain_credits + 50 where user_id = v_d.driver_id;
    update public.driver_donations set credits_granted = 50 where id = p_id;
  else
    select case when not promo_used and free_until is not null and v_d.created_at <= free_until then 2 else 1 end into v_months
      from public.driver_profiles where user_id = v_d.driver_id;
    update public.driver_profiles set access_until = greatest(coalesce(access_until, now()), now()) + make_interval(months => v_months),
           promo_used = promo_used or v_months = 2 where user_id = v_d.driver_id;
    update public.driver_donations set months_granted = v_months where id = p_id;
  end if;
end;$$;

-- Lets the app show the admin page link to DinkyKong admins. The admin function does its own check.
create function public.am_i_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.app_admins where email = lower(coalesce((select auth.jwt()) ->> 'email', '')));
$$;

revoke all on function public._manila_day_start(), public.offer_bargain(uuid, numeric), public.answer_bargain(uuid, boolean),
  public.submit_driver_donation(numeric, text, text, text, text), public.am_i_admin() from public, anon, authenticated;
grant execute on function public._manila_day_start() to service_role;
grant execute on function public.offer_bargain(uuid, numeric), public.answer_bargain(uuid, boolean),
  public.submit_driver_donation(numeric, text, text, text, text), public.am_i_admin() to authenticated, service_role;
