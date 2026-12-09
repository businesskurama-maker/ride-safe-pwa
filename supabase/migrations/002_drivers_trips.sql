-- RIDE-SAFE 002: verified drivers, bookings/trips, trip chat, ratings, reports,
-- trusted drivers, saved places, plus the profile/location policies and function grants.
-- Run after 001. SQL only.

-- ───────────────────────── Tables ─────────────────────────
create table public.driver_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft','pending','verified','rejected','suspended')),
  trike_police_number text check (trike_police_number is null or char_length(trike_police_number) between 1 and 20),
  vehicle_desc text check (vehicle_desc is null or char_length(vehicle_desc) <= 80),
  phone text check (phone is null or char_length(phone) between 7 and 20),
  license_path text,
  selfie_license_path text,
  selfie_trike_path text,
  consent_at timestamptz,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by text,
  rejection_reason text,
  is_online boolean not null default false,
  rating_avg numeric(3,2),
  rating_count integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null references public.profiles(id) on delete cascade,
  driver_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'requested'
    check (status in ('requested','accepted','in_progress','completed','declined','cancelled','expired')),
  pickup_lat double precision not null check (pickup_lat between -90 and 90),
  pickup_lng double precision not null check (pickup_lng between -180 and 180),
  pickup_label text not null check (char_length(pickup_label) between 1 and 120),
  dest_lat double precision check (dest_lat is null or dest_lat between -90 and 90),
  dest_lng double precision check (dest_lng is null or dest_lng between -180 and 180),
  dest_label text not null check (char_length(dest_label) between 1 and 120),
  note text check (note is null or char_length(note) <= 300),
  fare numeric(8,2) check (fare is null or fare between 0 and 100000),
  fare_set_by uuid references public.profiles(id) on delete set null,
  fare_confirmed boolean not null default false,
  arrived_confirmed boolean not null default false,    -- rider tapped "Arrived safely"
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  started_at timestamptz,
  ended_at timestamptz,
  check (rider_id <> driver_id)
);
create unique index trips_one_active_per_rider on public.trips(rider_id)
  where status in ('requested','accepted','in_progress');
create unique index trips_one_active_per_driver on public.trips(driver_id)
  where status in ('accepted','in_progress');
create index trips_driver_idx on public.trips(driver_id, created_at desc);
create index trips_rider_idx on public.trips(rider_id, created_at desc);

create table public.trip_messages (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index trip_messages_trip_idx on public.trip_messages(trip_id, created_at);

create table public.driver_ratings (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  rider_id uuid not null references public.profiles(id) on delete cascade,
  driver_id uuid not null references public.profiles(id) on delete cascade,
  stars smallint not null check (stars between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 300),
  created_at timestamptz not null default now()
);
create index driver_ratings_driver_idx on public.driver_ratings(driver_id);

create table public.driver_reports (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid references public.trips(id) on delete set null,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  driver_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(reason) between 2 and 80),
  details text check (details is null or char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open','resolved')),
  resolved_by text,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index driver_reports_status_idx on public.driver_reports(status, created_at desc);

create table public.trusted_drivers (
  rider_id uuid not null references public.profiles(id) on delete cascade,
  driver_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (rider_id, driver_id)
);

create table public.saved_places (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null default 'other' check (kind in ('home','school','work','other')),
  label text not null check (char_length(label) between 1 and 60),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  created_at timestamptz not null default now()
);
create index saved_places_user_idx on public.saved_places(user_id);

-- ───────────────────── Visibility helpers ─────────────────────
create function public._is_verified_driver(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.driver_profiles where user_id = p_user and status = 'verified');
$$;

-- Who may see a profile (name + avatar): yourself, your family, anyone you share a trip with,
-- the driver of a family member's trip, and verified drivers (so riders can choose one).
create function public.can_view_profile(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user = (select auth.uid())
      or public.shares_family(p_user)
      or public._is_verified_driver(p_user)
      or exists(select 1 from public.trips t
                where (t.rider_id = (select auth.uid()) and t.driver_id = p_user)
                   or (t.driver_id = (select auth.uid()) and t.rider_id = p_user));
$$;

-- Who may see a live position: yourself, your family, verified drivers who are online,
-- your rider/driver while a trip is accepted or in progress, and the driver carrying a family member.
create function public.can_view_location(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user = (select auth.uid())
      or public.shares_family(p_user)
      or exists(select 1 from public.driver_profiles d
                where d.user_id = p_user and d.status = 'verified' and d.is_online)
      or exists(select 1 from public.trips t
                where t.status in ('accepted','in_progress')
                  and ((t.driver_id = (select auth.uid()) and t.rider_id = p_user)
                    or (t.driver_id = p_user and public.shares_family(t.rider_id))));
$$;

create function public.can_view_trip(p_trip uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.trips t where t.id = p_trip
     and (t.rider_id = (select auth.uid()) or t.driver_id = (select auth.uid())
          or public.shares_family(t.rider_id)));
$$;

-- ───────────────────── Driver verification ─────────────────────
create function public.submit_driver_verification(
  p_trike_number text, p_phone text, p_vehicle_desc text,
  p_license_path text, p_selfie_license_path text, p_selfie_trike_path text, p_consent boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_prefix text := auth.uid()::text || '/';
begin
  if not exists(select 1 from public.profiles where id = auth.uid() and role = 'driver') then
    raise exception 'Driver account required.';
  end if;
  if not coalesce(p_consent, false) then raise exception 'Please agree to the verification notice.'; end if;
  if char_length(btrim(coalesce(p_trike_number,''))) not between 1 and 20 then raise exception 'Enter your trike police number.'; end if;
  if char_length(btrim(coalesce(p_phone,''))) not between 7 and 20 then raise exception 'Enter a mobile number.'; end if;
  if left(coalesce(p_license_path,''), char_length(v_prefix)) <> v_prefix
     or left(coalesce(p_selfie_license_path,''), char_length(v_prefix)) <> v_prefix
     or left(coalesce(p_selfie_trike_path,''), char_length(v_prefix)) <> v_prefix then
    raise exception 'Upload all three photos first.';
  end if;
  insert into public.driver_profiles(user_id, status, trike_police_number, phone, vehicle_desc,
      license_path, selfie_license_path, selfie_trike_path, consent_at, submitted_at)
  values (auth.uid(), 'pending', upper(btrim(p_trike_number)), btrim(p_phone), nullif(btrim(coalesce(p_vehicle_desc,'')),''),
      p_license_path, p_selfie_license_path, p_selfie_trike_path, now(), now())
  on conflict (user_id) do update set status = 'pending',
      trike_police_number = excluded.trike_police_number, phone = excluded.phone, vehicle_desc = excluded.vehicle_desc,
      license_path = excluded.license_path, selfie_license_path = excluded.selfie_license_path,
      selfie_trike_path = excluded.selfie_trike_path, consent_at = now(), submitted_at = now(),
      rejection_reason = null, reviewed_at = null, reviewed_by = null, is_online = false
    where public.driver_profiles.status in ('draft','rejected');
  if not found then raise exception 'Your verification is already submitted.'; end if;
end;$$;

create function public.set_driver_online(p_online boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.driver_profiles set is_online = coalesce(p_online, false)
   where user_id = auth.uid() and status = 'verified';
  if not found then raise exception 'Only verified drivers can go online.'; end if;
  if not coalesce(p_online, false) then
    if exists(select 1 from public.trips where driver_id = auth.uid() and status in ('accepted','in_progress')) then
      raise exception 'Finish your current trip before going offline.';
    end if;
    update public.locations set sharing = false, latitude = null, longitude = null, accuracy_m = null,
           heading = null, speed_mps = null, updated_at = now() where user_id = auth.uid();
  end if;
end;$$;

-- Owner review. Service role only (called by the owner-admin Edge Function).
create function public._admin_review_driver(p_driver uuid, p_action text, p_reason text, p_admin_email text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.app_admins where email = lower(p_admin_email)) then
    raise exception 'Not an owner account.';
  end if;
  if p_action = 'approve' then
    update public.driver_profiles set status = 'verified', reviewed_at = now(), reviewed_by = lower(p_admin_email),
           rejection_reason = null where user_id = p_driver and status in ('pending','suspended');
  elsif p_action = 'reject' then
    update public.driver_profiles set status = 'rejected', reviewed_at = now(), reviewed_by = lower(p_admin_email),
           rejection_reason = left(coalesce(nullif(btrim(p_reason),''),'Requirements not met.'), 300), is_online = false,
           license_path = null, selfie_license_path = null, selfie_trike_path = null
     where user_id = p_driver and status = 'pending';
  elsif p_action = 'suspend' then
    update public.driver_profiles set status = 'suspended', reviewed_at = now(), reviewed_by = lower(p_admin_email),
           rejection_reason = left(coalesce(nullif(btrim(p_reason),''),'Suspended by DinkyKong.'), 300), is_online = false
     where user_id = p_driver and status = 'verified';
  else
    raise exception 'Unknown action.';
  end if;
  if not found then raise exception 'Driver is not in a state that allows this action.'; end if;
end;$$;

-- ───────────────────── Driver discovery ─────────────────────
create function public.list_drivers()
returns table (
  user_id uuid, full_name text, avatar_url text, trike_police_number text, vehicle_desc text,
  rating_avg numeric, rating_count integer, is_online boolean, is_trusted boolean, busy boolean,
  latitude double precision, longitude double precision, accuracy_m double precision, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.user_id, p.full_name, p.avatar_url, d.trike_police_number, d.vehicle_desc,
         d.rating_avg, d.rating_count, d.is_online,
         exists(select 1 from public.trusted_drivers t where t.rider_id = (select auth.uid()) and t.driver_id = d.user_id),
         exists(select 1 from public.trips x where x.driver_id = d.user_id and x.status in ('accepted','in_progress')),
         case when d.is_online and l.sharing then l.latitude end,
         case when d.is_online and l.sharing then l.longitude end,
         case when d.is_online and l.sharing then l.accuracy_m end,
         case when d.is_online and l.sharing then l.updated_at end
  from public.driver_profiles d
  join public.profiles p on p.id = d.user_id
  left join public.locations l on l.user_id = d.user_id
  where d.status = 'verified'
    and exists(select 1 from public.profiles me where me.id = (select auth.uid()) and me.onboarded)
    and (d.is_online
         or exists(select 1 from public.trusted_drivers t where t.rider_id = (select auth.uid()) and t.driver_id = d.user_id)
         -- the driver of a recent ride of mine or of a family member (so the trike number stays visible)
         or exists(select 1 from public.trips x where x.driver_id = d.user_id and x.created_at > now() - interval '2 days'
                   and (x.rider_id = (select auth.uid()) or public.shares_family(x.rider_id))));
$$;

create function public.set_trusted_driver(p_driver uuid, p_trusted boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if coalesce(p_trusted, false) then
    if not public._is_verified_driver(p_driver) then raise exception 'Only verified drivers can be trusted.'; end if;
    insert into public.trusted_drivers(rider_id, driver_id) values (auth.uid(), p_driver) on conflict do nothing;
  else
    delete from public.trusted_drivers where rider_id = auth.uid() and driver_id = p_driver;
  end if;
end;$$;

-- ───────────────────── Booking & trips ─────────────────────
create function public._expire_stale_requests()
returns void language sql security definer set search_path = '' as $$
  update public.trips set status = 'expired', ended_at = now()
   where status = 'requested' and created_at < now() - interval '10 minutes';
$$;

create function public.request_trip(
  p_driver uuid, p_pickup_lat double precision, p_pickup_lng double precision, p_pickup_label text,
  p_dest_lat double precision, p_dest_lng double precision, p_dest_label text, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_me public.profiles%rowtype; v_driver_name text; v_trike text;
begin
  select * into v_me from public.profiles where id = auth.uid();
  if not found or not v_me.onboarded or v_me.role not in ('parent','child','sibling','passenger') then
    raise exception 'Finish setting up a rider profile to book a driver.';
  end if;
  perform public._expire_stale_requests();
  select p.full_name, d.trike_police_number into v_driver_name, v_trike
    from public.driver_profiles d join public.profiles p on p.id = d.user_id
   where d.user_id = p_driver and d.status = 'verified' and d.is_online;
  if not found then raise exception 'That driver is not available right now.'; end if;
  if exists(select 1 from public.trips where driver_id = p_driver and status in ('accepted','in_progress')) then
    raise exception 'That driver is on another trip.';
  end if;
  if exists(select 1 from public.trips where rider_id = auth.uid() and status in ('requested','accepted','in_progress')) then
    raise exception 'You already have an active booking.';
  end if;
  if not public._rate_limit('trip:' || auth.uid()::text, 10, interval '1 hour') then
    raise exception 'Too many booking requests. Try again later.';
  end if;
  insert into public.trips(rider_id, driver_id, pickup_lat, pickup_lng, pickup_label, dest_lat, dest_lng, dest_label, note)
  values (auth.uid(), p_driver, p_pickup_lat, p_pickup_lng, left(btrim(coalesce(nullif(btrim(p_pickup_label),''),'Current location')),120),
          p_dest_lat, p_dest_lng, left(btrim(p_dest_label),120), nullif(left(btrim(coalesce(p_note,'')),300),''))
  returning id into v_id;
  perform public._family_system_message(auth.uid(),
    v_me.full_name || ' requested a ride to ' || left(btrim(p_dest_label),80) || ' with verified driver ' ||
    v_driver_name || ' (trike no. ' || coalesce(v_trike,'n/a') || ').');
  return v_id;
end;$$;

create function public.respond_trip(p_trip uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_trip public.trips%rowtype; v_name text;
begin
  perform public._expire_stale_requests();
  select * into v_trip from public.trips where id = p_trip and driver_id = auth.uid() and status = 'requested' for update;
  if not found then raise exception 'This request is no longer open.'; end if;
  if coalesce(p_accept, false) then
    if exists(select 1 from public.trips where driver_id = auth.uid() and status in ('accepted','in_progress')) then
      raise exception 'Finish your current trip first.';
    end if;
    update public.trips set status = 'accepted', accepted_at = now() where id = p_trip;
    select full_name into v_name from public.profiles where id = auth.uid();
    perform public._family_system_message(v_trip.rider_id, 'Driver ' || v_name || ' accepted the ride and is on the way.');
  else
    update public.trips set status = 'declined', ended_at = now() where id = p_trip;
  end if;
end;$$;

create function public.set_trip_fare(p_trip uuid, p_fare numeric)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_fare is null or p_fare < 0 or p_fare > 100000 then raise exception 'Enter a valid fare.'; end if;
  update public.trips set fare = round(p_fare, 2), fare_set_by = auth.uid(), fare_confirmed = false
   where id = p_trip and auth.uid() in (rider_id, driver_id) and status in ('requested','accepted');
  if not found then raise exception 'The fare can only be set before the trip starts.'; end if;
end;$$;

create function public.confirm_trip_fare(p_trip uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.trips set fare_confirmed = true
   where id = p_trip and auth.uid() in (rider_id, driver_id) and fare is not null
     and fare_set_by is distinct from auth.uid() and status in ('requested','accepted');
  if not found then raise exception 'There is no fare offer from the other person to confirm.'; end if;
end;$$;

create function public.start_trip(p_trip uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_trip public.trips%rowtype;
begin
  update public.trips set status = 'in_progress', started_at = now()
   where id = p_trip and auth.uid() in (rider_id, driver_id) and status = 'accepted'
  returning * into v_trip;
  if not found then raise exception 'This trip cannot be started.'; end if;
  perform public._family_system_message(v_trip.rider_id, 'Ride started. Heading to ' || left(v_trip.dest_label,80) || '.');
end;$$;

create function public.complete_trip(p_trip uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_trip public.trips%rowtype;
begin
  update public.trips set status = 'completed', ended_at = now(),
         arrived_confirmed = (auth.uid() = rider_id)
   where id = p_trip and auth.uid() in (rider_id, driver_id) and status = 'in_progress'
  returning * into v_trip;
  if not found then raise exception 'This trip is not in progress.'; end if;
  perform public._family_system_message(v_trip.rider_id,
    case when v_trip.arrived_confirmed then 'Arrived safely at ' || left(v_trip.dest_label,80) || '.'
         else 'The driver marked the ride to ' || left(v_trip.dest_label,80) || ' as finished.' end);
end;$$;

create function public.cancel_trip(p_trip uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_trip public.trips%rowtype;
begin
  update public.trips set status = 'cancelled', ended_at = now()
   where id = p_trip and auth.uid() in (rider_id, driver_id) and status in ('requested','accepted')
  returning * into v_trip;
  if not found then raise exception 'This booking can no longer be cancelled.'; end if;
  perform public._family_system_message(v_trip.rider_id, 'The ride to ' || left(v_trip.dest_label,80) || ' was cancelled.');
end;$$;

create function public.send_trip_message(p_trip uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_body text := btrim(coalesce(p_body,''));
begin
  if char_length(v_body) not between 1 and 500 then raise exception 'Messages must be 1-500 characters.'; end if;
  if not exists(select 1 from public.trips where id = p_trip and auth.uid() in (rider_id, driver_id)
                and status in ('requested','accepted','in_progress')) then
    raise exception 'This booking chat is closed.';
  end if;
  if not public._rate_limit('tripchat:' || auth.uid()::text, 30, interval '1 minute') then
    raise exception 'You are sending messages too quickly.';
  end if;
  insert into public.trip_messages(trip_id, sender_id, body) values (p_trip, auth.uid(), v_body) returning id into v_id;
  return v_id;
end;$$;

create function public.rate_driver(p_trip uuid, p_stars integer, p_comment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_driver uuid;
begin
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'Choose 1 to 5 stars.'; end if;
  select driver_id into v_driver from public.trips where id = p_trip and rider_id = auth.uid() and status = 'completed';
  if not found then raise exception 'You can rate a driver after a completed trip.'; end if;
  insert into public.driver_ratings(trip_id, rider_id, driver_id, stars, comment)
  values (p_trip, auth.uid(), v_driver, p_stars, nullif(left(btrim(coalesce(p_comment,'')),300),''));
  update public.driver_profiles d set
    rating_count = s.n, rating_avg = s.avg
  from (select count(*)::int n, round(avg(stars)::numeric, 2) avg from public.driver_ratings where driver_id = v_driver) s
  where d.user_id = v_driver;
exception when unique_violation then
  raise exception 'You already rated this trip.';
end;$$;

create function public.report_driver(p_trip uuid, p_reason text, p_details text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_driver uuid; v_id uuid;
begin
  select driver_id into v_driver from public.trips t where t.id = p_trip
     and (t.rider_id = auth.uid() or public.shares_family(t.rider_id));
  if not found then raise exception 'You can report a driver from one of your trips or a family member''s trip.'; end if;
  if char_length(btrim(coalesce(p_reason,''))) not between 2 and 80 then raise exception 'Choose a reason.'; end if;
  if not public._rate_limit('report:' || auth.uid()::text, 5, interval '1 day') then
    raise exception 'Too many reports today.';
  end if;
  insert into public.driver_reports(trip_id, reporter_id, driver_id, reason, details)
  values (p_trip, auth.uid(), v_driver, btrim(p_reason), nullif(left(btrim(coalesce(p_details,'')),1000),''))
  returning id into v_id;
  return v_id;
end;$$;

-- ───────────────────── Row Level Security ─────────────────────
alter table public.driver_profiles enable row level security;
alter table public.trips           enable row level security;
alter table public.trip_messages   enable row level security;
alter table public.driver_ratings  enable row level security;
alter table public.driver_reports  enable row level security;
alter table public.trusted_drivers enable row level security;
alter table public.saved_places    enable row level security;

create policy profiles_read on public.profiles
  for select to authenticated using (public.can_view_profile(id));
create policy locations_read on public.locations
  for select to authenticated using (public.can_view_location(user_id));
create policy driver_profiles_own_read on public.driver_profiles      -- documents and phone: driver only
  for select to authenticated using (user_id = (select auth.uid()));
create policy trips_read on public.trips
  for select to authenticated using (
    rider_id = (select auth.uid()) or driver_id = (select auth.uid()) or public.shares_family(rider_id));
create policy trip_messages_read on public.trip_messages
  for select to authenticated using (public.can_view_trip(trip_id));
create policy driver_ratings_read on public.driver_ratings
  for select to authenticated using (rider_id = (select auth.uid()) or driver_id = (select auth.uid()));
create policy driver_reports_own_read on public.driver_reports
  for select to authenticated using (reporter_id = (select auth.uid()));
create policy trusted_drivers_own_read on public.trusted_drivers
  for select to authenticated using (rider_id = (select auth.uid()));
create policy saved_places_own_all on public.saved_places
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.driver_profiles, public.trips, public.trip_messages, public.driver_ratings,
              public.driver_reports, public.trusted_drivers, public.saved_places from anon, authenticated;
grant select on public.driver_profiles, public.trips, public.trip_messages, public.driver_ratings,
                public.driver_reports, public.trusted_drivers to authenticated;
grant select, insert, update, delete on public.saved_places to authenticated;

alter publication supabase_realtime add table public.trips, public.trip_messages, public.driver_profiles;

-- ───────────────────── Private storage for driver documents ─────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('driver-docs', 'driver-docs', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy driver_docs_own_read on storage.objects for select to authenticated
  using (bucket_id = 'driver-docs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy driver_docs_own_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'driver-docs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy driver_docs_own_update on storage.objects for update to authenticated
  using (bucket_id = 'driver-docs' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'driver-docs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy driver_docs_own_delete on storage.objects for delete to authenticated
  using (bucket_id = 'driver-docs' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ───────────────────── Function privileges ─────────────────────
-- Nothing is callable by anonymous visitors. Functions whose name starts with "_" are internal:
-- only the service role (Edge Functions) may call them. Everything else needs a signed-in user,
-- and each function checks auth.uid() itself.
do $$
declare r record;
begin
  for r in select p.oid::regprocedure as sig, p.proname
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    if left(r.proname, 1) = '_' then
      execute format('grant execute on function %s to service_role', r.sig);
    else
      execute format('grant execute on function %s to authenticated, service_role', r.sig);
    end if;
  end loop;
end $$;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
