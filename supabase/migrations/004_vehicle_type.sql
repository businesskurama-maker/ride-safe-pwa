-- RIDE-SAFE 004: two kinds of verified driver — trike and single motorcycle.
alter table public.driver_profiles
  add column vehicle_type text not null default 'trike' check (vehicle_type in ('trike','motorcycle'));

drop function public.submit_driver_verification(text, text, text, text, text, text, boolean);
create function public.submit_driver_verification(
  p_vehicle_type text, p_trike_number text, p_phone text, p_vehicle_desc text,
  p_license_path text, p_selfie_license_path text, p_selfie_trike_path text, p_consent boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_prefix text := auth.uid()::text || '/';
begin
  if not exists(select 1 from public.profiles where id = auth.uid() and role = 'driver') then
    raise exception 'Driver account required.';
  end if;
  if coalesce(p_vehicle_type,'') not in ('trike','motorcycle') then raise exception 'Choose trike or single motorcycle.'; end if;
  if not coalesce(p_consent, false) then raise exception 'Please agree to the verification notice.'; end if;
  if char_length(btrim(coalesce(p_trike_number,''))) not between 1 and 20 then raise exception 'Enter your police or plate number.'; end if;
  if char_length(btrim(coalesce(p_phone,''))) not between 7 and 20 then raise exception 'Enter a mobile number.'; end if;
  if left(coalesce(p_license_path,''), char_length(v_prefix)) <> v_prefix
     or left(coalesce(p_selfie_license_path,''), char_length(v_prefix)) <> v_prefix
     or left(coalesce(p_selfie_trike_path,''), char_length(v_prefix)) <> v_prefix then
    raise exception 'Upload all three photos first.';
  end if;
  insert into public.driver_profiles(user_id, status, vehicle_type, trike_police_number, phone, vehicle_desc,
      license_path, selfie_license_path, selfie_trike_path, consent_at, submitted_at)
  values (auth.uid(), 'pending', p_vehicle_type, upper(btrim(p_trike_number)), btrim(p_phone), nullif(btrim(coalesce(p_vehicle_desc,'')),''),
      p_license_path, p_selfie_license_path, p_selfie_trike_path, now(), now())
  on conflict (user_id) do update set status = 'pending', vehicle_type = excluded.vehicle_type,
      trike_police_number = excluded.trike_police_number, phone = excluded.phone, vehicle_desc = excluded.vehicle_desc,
      license_path = excluded.license_path, selfie_license_path = excluded.selfie_license_path,
      selfie_trike_path = excluded.selfie_trike_path, consent_at = now(), submitted_at = now(),
      rejection_reason = null, reviewed_at = null, reviewed_by = null, is_online = false
    where public.driver_profiles.status in ('draft','rejected');
  if not found then raise exception 'Your verification is already submitted.'; end if;
end;$$;

drop function public.list_drivers();
create function public.list_drivers()
returns table (
  user_id uuid, full_name text, avatar_url text, vehicle_type text, trike_police_number text, vehicle_desc text,
  rating_avg numeric, rating_count integer, is_online boolean, is_trusted boolean, busy boolean,
  latitude double precision, longitude double precision, accuracy_m double precision, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.user_id, p.full_name, p.avatar_url, d.vehicle_type, d.trike_police_number, d.vehicle_desc,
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

revoke all on function public.submit_driver_verification(text, text, text, text, text, text, text, boolean), public.list_drivers() from public, anon;
grant execute on function public.submit_driver_verification(text, text, text, text, text, text, text, boolean), public.list_drivers() to authenticated, service_role;
