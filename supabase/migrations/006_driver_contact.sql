-- 006: riders can see a verified driver's contact number (shown in the driver card when they tap the driver's pin).
-- Same visibility rule as before: only verified drivers, and only to signed-in, onboarded users.
drop function public.list_drivers();
create function public.list_drivers()
returns table (
  user_id uuid, full_name text, avatar_url text, vehicle_type text, trike_police_number text, vehicle_desc text, phone text,
  rating_avg numeric, rating_count integer, is_online boolean, is_trusted boolean, busy boolean,
  latitude double precision, longitude double precision, accuracy_m double precision, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.user_id, p.full_name, p.avatar_url, d.vehicle_type, d.trike_police_number, d.vehicle_desc, d.phone,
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
         or exists(select 1 from public.trips x where x.driver_id = d.user_id and x.created_at > now() - interval '2 days'
                   and (x.rider_id = (select auth.uid()) or public.shares_family(x.rider_id))));
$$;
revoke all on function public.list_drivers() from public, anon;
grant execute on function public.list_drivers() to authenticated, service_role;
