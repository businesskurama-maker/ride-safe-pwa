-- 011: a parent can rate the driver of their child's ride (as well as the rider); driver cards show how many
--      rides the driver completed; drivers of a family's rides stay listed for 60 days as the ride record.
alter table public.driver_ratings drop constraint driver_ratings_pkey;
alter table public.driver_ratings add primary key (trip_id, rider_id);          -- rider_id = the person who gave the rating

create or replace function public.rate_driver(p_trip uuid, p_stars integer, p_comment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_driver uuid;
begin
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'Choose 1 to 5 stars.'; end if;
  select t.driver_id into v_driver from public.trips t where t.id = p_trip and t.status = 'completed'
     and (t.rider_id = auth.uid()
          or (public.shares_family(t.rider_id) and exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'parent')));
  if not found then raise exception 'You can rate a driver after a completed trip of yours or of your child.'; end if;
  insert into public.driver_ratings(trip_id, rider_id, driver_id, stars, comment)
  values (p_trip, auth.uid(), v_driver, p_stars, nullif(left(btrim(coalesce(p_comment,'')),300),''));
  update public.driver_profiles d set rating_count = s.n, rating_avg = s.avg
  from (select count(*)::int n, round(avg(stars)::numeric, 2) avg from public.driver_ratings where driver_id = v_driver) s
  where d.user_id = v_driver;
exception when unique_violation then
  raise exception 'You already rated this trip.';
end;$$;

drop function public.list_drivers();
create function public.list_drivers()
returns table (
  user_id uuid, full_name text, avatar_url text, vehicle_type text, trike_police_number text, vehicle_desc text, phone text,
  rating_avg numeric, rating_count integer, is_online boolean, is_trusted boolean, busy boolean,
  latitude double precision, longitude double precision, accuracy_m double precision, updated_at timestamptz, safe_rides integer)
language sql stable security definer set search_path = '' as $$
  select d.user_id, p.full_name, p.avatar_url, d.vehicle_type, d.trike_police_number, d.vehicle_desc, d.phone,
         d.rating_avg, d.rating_count, d.is_online,
         exists(select 1 from public.trusted_drivers t where t.rider_id = (select auth.uid()) and t.driver_id = d.user_id),
         exists(select 1 from public.trips x where x.driver_id = d.user_id and x.status in ('accepted','in_progress')),
         case when d.is_online and l.sharing then l.latitude end,
         case when d.is_online and l.sharing then l.longitude end,
         case when d.is_online and l.sharing then l.accuracy_m end,
         case when d.is_online and l.sharing then l.updated_at end,
         (select count(*)::int from public.trips x where x.driver_id = d.user_id and x.status = 'completed')
  from public.driver_profiles d
  join public.profiles p on p.id = d.user_id
  left join public.locations l on l.user_id = d.user_id
  where d.status = 'verified'
    and exists(select 1 from public.profiles me where me.id = (select auth.uid()) and me.onboarded)
    and (d.is_online
         or exists(select 1 from public.trusted_drivers t where t.rider_id = (select auth.uid()) and t.driver_id = d.user_id)
         or exists(select 1 from public.trips x where x.driver_id = d.user_id and x.created_at > now() - interval '60 days'
                   and (x.rider_id = (select auth.uid()) or public.shares_family(x.rider_id))));
$$;
revoke all on function public.list_drivers() from public, anon;
grant execute on function public.list_drivers() to authenticated, service_role;
