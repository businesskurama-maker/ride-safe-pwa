-- 008: bargaining with a 10% cap, chat before accepting, suggested fare stored on the booking.
alter table public.trips add column suggested_fare numeric(10,2);

-- The most a driver may ask: 10% above the suggested fare. Bookings without a stored suggestion have no cap.
create function public._driver_fare_cap(p_trip uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select ceil(t.suggested_fare * 1.10) from public.trips t where t.id = p_trip;
$$;

drop function public.create_booking(uuid, double precision, double precision, text, double precision, double precision, text, numeric, text);
create function public.create_booking(
  p_driver uuid, p_pickup_lat double precision, p_pickup_lng double precision, p_pickup_label text,
  p_dest_lat double precision, p_dest_lng double precision, p_dest_label text,
  p_fare numeric default null, p_note text default null, p_suggested numeric default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_me public.profiles%rowtype; v_driver_name text; v_no text; v_dest text := left(btrim(coalesce(p_dest_label,'')), 120);
begin
  select * into v_me from public.profiles where id = auth.uid();
  if not found or not v_me.onboarded or v_me.role not in ('parent','child','sibling','passenger') then
    raise exception 'Finish setting up a rider profile to book a ride.';
  end if;
  if p_pickup_lat is null or p_pickup_lng is null then raise exception 'Choose a pickup point.'; end if;
  if p_dest_lat is null or p_dest_lng is null or char_length(v_dest) < 2 then raise exception 'Choose a destination on the map and name it.'; end if;
  if p_fare is not null and (p_fare < 0 or p_fare > 100000) then raise exception 'Enter a valid fare.'; end if;
  if p_suggested is not null and (p_suggested < 1 or p_suggested > 100000) then raise exception 'Enter a valid fare.'; end if;
  perform public._expire_stale_requests();
  if exists(select 1 from public.trips where rider_id = auth.uid() and status in ('requested','accepted','in_progress')) then
    raise exception 'You already have an active booking.';
  end if;
  if p_driver is not null then
    select p.full_name, d.trike_police_number into v_driver_name, v_no
      from public.driver_profiles d join public.profiles p on p.id = d.user_id
     where d.user_id = p_driver and d.status = 'verified' and d.is_online;
    if not found then raise exception 'That driver is not available right now.'; end if;
    if exists(select 1 from public.trips where driver_id = p_driver and status in ('accepted','in_progress')) then
      raise exception 'That driver is on another trip.';
    end if;
  end if;
  if not public._rate_limit('trip:' || auth.uid()::text, 10, interval '1 hour') then
    raise exception 'Too many booking requests. Try again later.';
  end if;
  insert into public.trips(rider_id, driver_id, pickup_lat, pickup_lng, pickup_label, dest_lat, dest_lng, dest_label, note, fare, fare_set_by, suggested_fare)
  values (auth.uid(), p_driver, p_pickup_lat, p_pickup_lng,
          left(coalesce(nullif(btrim(coalesce(p_pickup_label,'')),''),'Pickup point'),120),
          p_dest_lat, p_dest_lng, v_dest, nullif(left(btrim(coalesce(p_note,'')),300),''),
          round(p_fare, 2), case when p_fare is not null then auth.uid() end, round(p_suggested, 2))
  returning id into v_id;
  perform public._family_system_message(auth.uid(),
    v_me.full_name || ' booked a ride to ' || left(v_dest,80) ||
    case when p_driver is not null then ' with verified driver ' || v_driver_name || ' (no. ' || coalesce(v_no,'n/a') || ').'
         else ' and is waiting for a verified driver.' end);
  return v_id;
end;$$;

-- Accept a booking. With p_fare the driver accepts but asks a different fare (at most 10% above the suggested
-- fare); the rider then agrees to it or cancels. Without p_fare the rider's fare is accepted as it is.
drop function public.accept_booking(uuid);
create function public.accept_booking(p_trip uuid, p_fare numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_trip public.trips%rowtype; v_name text; v_no text; v_cap numeric; v_ask boolean;
begin
  perform public._expire_stale_requests();
  if not public.is_online_driver(auth.uid()) then raise exception 'Go online as a verified driver to accept bookings.'; end if;
  if exists(select 1 from public.trips where driver_id = auth.uid() and status in ('accepted','in_progress')) then
    raise exception 'Finish your current trip first.';
  end if;
  if p_fare is not null then
    if p_fare < 1 or p_fare > 100000 then raise exception 'Enter a valid fare.'; end if;
    v_cap := public._driver_fare_cap(p_trip);
    if v_cap is not null and p_fare > v_cap then raise exception 'You can ask at most ₱% for this booking (10%% above the suggested fare).', v_cap; end if;
  end if;
  select (p_fare is not null and p_fare is distinct from t.fare) into v_ask from public.trips t where t.id = p_trip;
  update public.trips set driver_id = auth.uid(), status = 'accepted', accepted_at = now(),
         fare = case when v_ask then round(p_fare, 2) else fare end,
         fare_set_by = case when v_ask then auth.uid() else fare_set_by end,
         fare_confirmed = case when v_ask then false else (fare is not null) end
   where id = p_trip and status = 'requested' and (driver_id is null or driver_id = auth.uid()) and rider_id <> auth.uid()
  returning * into v_trip;
  if not found then raise exception 'This booking was already taken or is no longer open.'; end if;
  select p.full_name, d.trike_police_number into v_name, v_no
    from public.profiles p join public.driver_profiles d on d.user_id = p.id where p.id = auth.uid();
  perform public._family_system_message(v_trip.rider_id,
    'Verified driver ' || v_name || ' (no. ' || coalesce(v_no,'n/a') || ') accepted the ride' ||
    case when v_ask then ' and asks a fare of ₱' || round(p_fare) || '.' else ' and is on the way.' end);
end;$$;

-- The same cap applies when the assigned driver changes the fare later.
create or replace function public.set_trip_fare(p_trip uuid, p_fare numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cap numeric;
begin
  if p_fare is null or p_fare < 0 or p_fare > 100000 then raise exception 'Enter a valid fare.'; end if;
  if exists(select 1 from public.trips where id = p_trip and driver_id = auth.uid()) then
    v_cap := public._driver_fare_cap(p_trip);
    if v_cap is not null and p_fare > v_cap then raise exception 'You can ask at most ₱% for this booking (10%% above the suggested fare).', v_cap; end if;
  end if;
  update public.trips set fare = round(p_fare, 2), fare_set_by = auth.uid(), fare_confirmed = false
   where id = p_trip and auth.uid() in (rider_id, driver_id) and status in ('requested','accepted');
  if not found then raise exception 'The fare can only be set before the trip starts.'; end if;
end;$$;

-- Chat before accepting: an online verified driver may read and write in the chat of a booking that is still
-- open to any driver. Once a driver is assigned, only that driver, the rider and the rider's family can see it.
create or replace function public.can_view_trip(p_trip uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.trips t where t.id = p_trip
     and (t.rider_id = (select auth.uid()) or t.driver_id = (select auth.uid())
          or public.shares_family(t.rider_id)
          or (t.driver_id is null and t.status = 'requested' and public.is_online_driver((select auth.uid())))));
$$;
create or replace function public.send_trip_message(p_trip uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_body text := btrim(coalesce(p_body,''));
begin
  if char_length(v_body) not between 1 and 500 then raise exception 'Messages must be 1-500 characters.'; end if;
  if not exists(select 1 from public.trips t where t.id = p_trip and t.status in ('requested','accepted','in_progress')
                and (auth.uid() in (t.rider_id, t.driver_id)
                     or (t.driver_id is null and t.status = 'requested' and public.is_online_driver(auth.uid())))) then
    raise exception 'This booking chat is closed.';
  end if;
  if not public._rate_limit('tripchat:' || auth.uid()::text, 30, interval '1 minute') then
    raise exception 'You are sending messages too quickly.';
  end if;
  insert into public.trip_messages(trip_id, sender_id, body) values (p_trip, auth.uid(), v_body) returning id into v_id;
  return v_id;
end;$$;
revoke all on function public._driver_fare_cap(uuid),
  public.create_booking(uuid, double precision, double precision, text, double precision, double precision, text, numeric, text, numeric),
  public.accept_booking(uuid, numeric) from public, anon, authenticated;
grant execute on function public._driver_fare_cap(uuid) to service_role;
grant execute on function public.create_booking(uuid, double precision, double precision, text, double precision, double precision, text, numeric, text, numeric),
  public.accept_booking(uuid, numeric) to authenticated, service_role;
