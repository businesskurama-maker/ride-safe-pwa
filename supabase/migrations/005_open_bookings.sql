-- RIDE-SAFE 005: bookings with pickup + destination + a fare proposed by the rider.
-- A booking is either OPEN (any verified online driver may take it) or DIRECT (offered to one driver).

alter table public.trips alter column driver_id drop not null;
alter table public.trips alter column dest_lat set not null, alter column dest_lng set not null;
create index trips_open_idx on public.trips(created_at desc) where driver_id is null and status = 'requested';

create function public.is_online_driver(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.driver_profiles where user_id = p_user and status = 'verified' and is_online);
$$;

-- Online verified drivers may see open bookings (pickup, destination, proposed fare) and the rider's name.
drop policy trips_read on public.trips;
create policy trips_read on public.trips for select to authenticated using (
  rider_id = (select auth.uid()) or driver_id = (select auth.uid()) or public.shares_family(rider_id)
  or (driver_id is null and status = 'requested' and public.is_online_driver((select auth.uid()))));

create or replace function public.can_view_profile(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user = (select auth.uid())
      or public.shares_family(p_user)
      or public._is_verified_driver(p_user)
      or exists(select 1 from public.trips t
                where (t.rider_id = (select auth.uid()) and t.driver_id = p_user)
                   or (t.driver_id = (select auth.uid()) and t.rider_id = p_user)
                   or (t.rider_id = p_user and t.driver_id is null and t.status = 'requested'
                       and public.is_online_driver((select auth.uid()))));
$$;

create or replace function public._expire_stale_requests()
returns void language sql security definer set search_path = '' as $$
  update public.trips set status = 'expired', ended_at = now()
   where status = 'requested' and created_at < now() - interval '20 minutes';
$$;

drop function public.request_trip(uuid, double precision, double precision, text, double precision, double precision, text, text);
create function public.create_booking(
  p_driver uuid, p_pickup_lat double precision, p_pickup_lng double precision, p_pickup_label text,
  p_dest_lat double precision, p_dest_lng double precision, p_dest_label text,
  p_fare numeric default null, p_note text default null)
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
  insert into public.trips(rider_id, driver_id, pickup_lat, pickup_lng, pickup_label, dest_lat, dest_lng, dest_label, note, fare, fare_set_by)
  values (auth.uid(), p_driver, p_pickup_lat, p_pickup_lng,
          left(coalesce(nullif(btrim(coalesce(p_pickup_label,'')),''),'Pickup point'),120),
          p_dest_lat, p_dest_lng, v_dest, nullif(left(btrim(coalesce(p_note,'')),300),''),
          round(p_fare, 2), case when p_fare is not null then auth.uid() end)
  returning id into v_id;
  perform public._family_system_message(auth.uid(),
    v_me.full_name || ' booked a ride to ' || left(v_dest,80) ||
    case when p_driver is not null then ' with verified driver ' || v_driver_name || ' (no. ' || coalesce(v_no,'n/a') || ').'
         else ' and is waiting for a verified driver.' end);
  return v_id;
end;$$;

-- A verified online driver takes a booking: an open one, or one offered directly to them.
-- Accepting also accepts the fare the rider proposed.
create function public.accept_booking(p_trip uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_trip public.trips%rowtype; v_name text; v_no text;
begin
  perform public._expire_stale_requests();
  if not public.is_online_driver(auth.uid()) then raise exception 'Go online as a verified driver to accept bookings.'; end if;
  if exists(select 1 from public.trips where driver_id = auth.uid() and status in ('accepted','in_progress')) then
    raise exception 'Finish your current trip first.';
  end if;
  update public.trips set driver_id = auth.uid(), status = 'accepted', accepted_at = now(),
         fare_confirmed = (fare is not null)
   where id = p_trip and status = 'requested' and (driver_id is null or driver_id = auth.uid()) and rider_id <> auth.uid()
  returning * into v_trip;
  if not found then raise exception 'This booking was already taken or is no longer open.'; end if;
  select p.full_name, d.trike_police_number into v_name, v_no
    from public.profiles p join public.driver_profiles d on d.user_id = p.id where p.id = auth.uid();
  perform public._family_system_message(v_trip.rider_id,
    'Verified driver ' || v_name || ' (no. ' || coalesce(v_no,'n/a') || ') accepted the ride and is on the way.');
end;$$;

-- respond_trip stays for declining a direct offer; accepting goes through accept_booking.
create or replace function public.respond_trip(p_trip uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_accept, false) then perform public.accept_booking(p_trip); return; end if;
  update public.trips set status = 'declined', ended_at = now()
   where id = p_trip and driver_id = auth.uid() and status = 'requested';
  if not found then raise exception 'This request is no longer open.'; end if;
end;$$;

revoke all on function public.create_booking(uuid, double precision, double precision, text, double precision, double precision, text, numeric, text),
  public.accept_booking(uuid), public.is_online_driver(uuid) from public, anon, authenticated;
-- is_online_driver is used inside a row policy, so signed-in users must be able to call it.
-- It only reveals whether an account is an online verified driver, which riders can already see.
grant execute on function public.create_booking(uuid, double precision, double precision, text, double precision, double precision, text, numeric, text),
  public.accept_booking(uuid), public.is_online_driver(uuid) to authenticated, service_role;

-- A user may switch their own role between Parent, Passenger and Driver from Settings.
-- Not allowed while in a family circle (the circle decides the role), for code-only child accounts,
-- or during an active booking. Becoming a driver still requires DinkyKong verification before going online.
create function public.change_my_role(p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles%rowtype;
begin
  select * into v_me from public.profiles where id = auth.uid();
  if not found or v_me.role is null then raise exception 'Finish setting up your account first.'; end if;
  if p_role not in ('parent','passenger','driver') then raise exception 'Choose Parent, Passenger or Driver.'; end if;
  if v_me.role = p_role then return; end if;
  if v_me.managed or v_me.role = 'child' then raise exception 'This account is managed by a family circle and cannot change role.'; end if;
  if exists(select 1 from public.family_members where user_id = auth.uid()) then
    raise exception 'Leave your family circle first. Your role there is set by the circle.';
  end if;
  if exists(select 1 from public.trips where auth.uid() in (rider_id, driver_id) and status in ('requested','accepted','in_progress')) then
    raise exception 'Finish or cancel your current booking first.';
  end if;
  if v_me.role = 'driver' then
    update public.driver_profiles set is_online = false where user_id = auth.uid();
    update public.locations set sharing = false, latitude = null, longitude = null, accuracy_m = null,
           heading = null, speed_mps = null, updated_at = now() where user_id = auth.uid();
  end if;
  update public.profiles set role = p_role where id = auth.uid();
end;$$;
revoke all on function public.change_my_role(text) from public, anon;
grant execute on function public.change_my_role(text) to authenticated, service_role;
