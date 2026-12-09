-- 007: admin bans (days / weeks / months, permanent, or suspend until reinstated) and driver requirement checks.
alter table public.driver_profiles
  add column suspended_until timestamptz,                      -- set for a timed ban; null = until an admin lifts it
  add column ban_permanent boolean not null default false;

-- What a driver is still missing. Empty = complete.
create function public._driver_missing(p_user uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  select array_remove(array[
    case when p.avatar_url is null then 'a selfie for your driver photo' end,
    case when d.license_path is null then 'a photo of your driver''s licence' end,
    case when d.selfie_license_path is null then 'a selfie with your licence' end,
    case when d.selfie_trike_path is null then 'a selfie with your vehicle number' end,
    case when d.trike_police_number is null then 'your police or plate number' end,
    case when d.phone is null then 'your mobile number' end], null)
  from public.profiles p left join public.driver_profiles d on d.user_id = p.id
  where p.id = p_user;
$$;

-- A timed ban ends by itself. Called when the driver opens the app and whenever admins open their list.
create function public._lift_expired_bans(p_only uuid default null)
returns void language sql security definer set search_path = '' as $$
  update public.driver_profiles set status = 'verified', suspended_until = null, rejection_reason = null
   where status = 'suspended' and not ban_permanent and suspended_until is not null and suspended_until <= now()
     and (p_only is null or user_id = p_only);
$$;
create function public.refresh_my_driver_status()
returns text language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  perform public._lift_expired_bans(auth.uid());
  return (select status from public.driver_profiles where user_id = auth.uid());
end;$$;

-- Admin ban. p_days = length of a timed ban; p_permanent = permanent ban; neither = suspended until reinstated.
create function public._admin_ban_driver(p_driver uuid, p_days integer, p_permanent boolean, p_reason text, p_admin_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_perm boolean := coalesce(p_permanent, false); r record;
begin
  if not exists(select 1 from public.app_admins where email = lower(p_admin_email)) then raise exception 'Not an admin account.'; end if;
  if not v_perm and p_days is not null and p_days not between 1 and 366 then raise exception 'A timed ban must be 1 to 366 days.'; end if;
  update public.driver_profiles set status = 'suspended', is_online = false, ban_permanent = v_perm,
         suspended_until = case when v_perm or p_days is null then null else now() + make_interval(days => p_days) end,
         reviewed_at = now(), reviewed_by = lower(p_admin_email),
         rejection_reason = left(coalesce(nullif(btrim(p_reason), ''),
           case when v_perm then 'Permanently banned by DinkyKong admins.' when p_days is null then 'Suspended by DinkyKong admins.'
                else 'Banned for ' || p_days || ' day' || case when p_days = 1 then '' else 's' end || ' by DinkyKong admins.' end), 300)
   where user_id = p_driver and status in ('verified', 'suspended');
  if not found then raise exception 'Only a verified or already suspended driver can be banned.'; end if;
  -- Off the map at once; bookings that have not started are cancelled and the rider's family is told.
  update public.locations set sharing = false, latitude = null, longitude = null, accuracy_m = null, heading = null, speed_mps = null, updated_at = now()
   where user_id = p_driver;
  for r in update public.trips set status = 'cancelled', ended_at = now()
            where driver_id = p_driver and status in ('requested', 'accepted') returning rider_id, dest_label loop
    perform public._family_system_message(r.rider_id, 'The ride to ' || left(r.dest_label, 80) || ' was cancelled: the driver is no longer available.');
  end loop;
end;$$;

-- Approve / reinstate now also clears any ban.
create or replace function public._admin_review_driver(p_driver uuid, p_action text, p_reason text, p_admin_email text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.app_admins where email = lower(p_admin_email)) then raise exception 'Not an admin account.'; end if;
  if p_action = 'approve' then
    if cardinality(public._driver_missing(p_driver)) > 0 then
      raise exception 'This driver is still missing: %.', array_to_string(public._driver_missing(p_driver), ', ');
    end if;
    update public.driver_profiles set status = 'verified', reviewed_at = now(), reviewed_by = lower(p_admin_email),
           rejection_reason = null, suspended_until = null, ban_permanent = false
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

-- A driver with anything missing cannot go online (so cannot be seen or take bookings).
create or replace function public.set_driver_online(p_online boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_missing text[];
begin
  perform public._lift_expired_bans(auth.uid());
  if coalesce(p_online, false) then
    v_missing := public._driver_missing(auth.uid());
    if cardinality(v_missing) > 0 then raise exception 'Complete your driver requirements first: %.', array_to_string(v_missing, ', '); end if;
  end if;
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

-- The selfie is a requirement: needed before sending documents, and a driver cannot remove it afterwards.
create or replace function public.submit_driver_verification(
  p_vehicle_type text, p_trike_number text, p_phone text, p_vehicle_desc text,
  p_license_path text, p_selfie_license_path text, p_selfie_trike_path text, p_consent boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_prefix text := auth.uid()::text || '/';
begin
  if not exists(select 1 from public.profiles where id = auth.uid() and role = 'driver') then
    raise exception 'Driver account required.';
  end if;
  if exists(select 1 from public.profiles where id = auth.uid() and avatar_url is null) then
    raise exception 'Take a selfie for your driver photo first.';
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
    where public.driver_profiles.status in ('draft','rejected')
       or (public.driver_profiles.status = 'verified' and (public.driver_profiles.license_path is null
           or public.driver_profiles.selfie_license_path is null or public.driver_profiles.selfie_trike_path is null));
  if not found then raise exception 'Your verification is already submitted.'; end if;
end;$$;

create or replace function public.update_my_profile(p_full_name text, p_avatar_url text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_full_name,''));
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if char_length(v_name) not between 2 and 80 then raise exception 'Enter your full name (2-80 characters).'; end if;
  if p_avatar_url is not null and (char_length(p_avatar_url) > 60000
     or p_avatar_url !~ '^(data:image/(jpeg|png|webp);base64,|https://)') then
    raise exception 'That photo cannot be used. Try a smaller picture.';
  end if;
  if p_avatar_url is null and exists(select 1 from public.driver_profiles where user_id = auth.uid() and status in ('pending','verified','suspended')) then
    raise exception 'Drivers must keep a selfie as their photo. Choose a new photo instead of removing it.';
  end if;
  update public.profiles set full_name = v_name, avatar_url = p_avatar_url,
         onboarded = (role is not null)
   where id = auth.uid();
end;$$;

-- Verified drivers who are missing something are taken offline now; they see what is missing in the app.
update public.driver_profiles d set is_online = false
 where d.is_online and cardinality(public._driver_missing(d.user_id)) > 0;

revoke all on function public._driver_missing(uuid), public._lift_expired_bans(uuid), public._admin_ban_driver(uuid, integer, boolean, text, text),
  public.refresh_my_driver_status() from public, anon, authenticated;
grant execute on function public._driver_missing(uuid), public._lift_expired_bans(uuid), public._admin_ban_driver(uuid, integer, boolean, text, text) to service_role;
grant execute on function public.refresh_my_driver_status() to authenticated, service_role;
