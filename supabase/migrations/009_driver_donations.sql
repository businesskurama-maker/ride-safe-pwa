-- 009: one free month for drivers, then a monthly donation checked by DinkyKong admins.
alter table public.driver_profiles add column access_until timestamptz;
update public.driver_profiles set access_until = now() + interval '1 month' where status in ('verified','suspended');

create table public.driver_donations (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.profiles(id) on delete cascade,
  amount numeric(10,2) not null check (amount >= 50 and amount <= 100000),
  method text not null check (method in ('gcash','gotyme','instapay')),
  reference text not null check (char_length(reference) between 6 and 40),
  receipt_path text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz, reviewed_by text
);
create unique index driver_donations_reference_key on public.driver_donations (lower(reference)) where status <> 'rejected';
create unique index driver_donations_one_pending on public.driver_donations (driver_id) where status = 'pending';
create index driver_donations_driver_idx on public.driver_donations (driver_id, created_at desc);
alter table public.driver_donations enable row level security;
create policy driver_donations_own on public.driver_donations for select to authenticated using (driver_id = (select auth.uid()));
grant select on public.driver_donations to authenticated;
grant all on public.driver_donations to service_role;

-- May this driver work right now? Yes while the paid/free period runs, and for up to 48 hours while a donation
-- waits for an admin to check it (not if a donation of theirs was rejected in the last 14 days).
create function public._driver_access_ok(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select d.access_until is null or d.access_until > now() from public.driver_profiles d where d.user_id = p_user), false)
      or (exists(select 1 from public.driver_donations x where x.driver_id = p_user and x.status = 'pending' and x.created_at > now() - interval '48 hours')
          and not exists(select 1 from public.driver_donations x where x.driver_id = p_user and x.status = 'rejected' and x.reviewed_at > now() - interval '14 days'));
$$;

create or replace function public.is_online_driver(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.driver_profiles where user_id = p_user and status = 'verified' and is_online)
     and public._driver_access_ok(p_user);
$$;

-- Drivers whose period has ended are taken offline (unless they are in the middle of a trip).
create function public._expire_driver_access(p_only uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.locations l set sharing = false, latitude = null, longitude = null, accuracy_m = null, heading = null, speed_mps = null, updated_at = now()
   from public.driver_profiles d
   where l.user_id = d.user_id and d.is_online and (p_only is null or d.user_id = p_only) and not public._driver_access_ok(d.user_id)
     and not exists(select 1 from public.trips t where t.driver_id = d.user_id and t.status in ('accepted','in_progress'));
  update public.driver_profiles d set is_online = false
   where d.is_online and (p_only is null or d.user_id = p_only) and not public._driver_access_ok(d.user_id)
     and not exists(select 1 from public.trips t where t.driver_id = d.user_id and t.status in ('accepted','in_progress'));
end;$$;

create or replace function public.refresh_my_driver_status()
returns text language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  perform public._lift_expired_bans(auth.uid());
  perform public._expire_driver_access(auth.uid());
  return (select status from public.driver_profiles where user_id = auth.uid());
end;$$;

create or replace function public.set_driver_online(p_online boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_missing text[];
begin
  perform public._lift_expired_bans(auth.uid());
  if coalesce(p_online, false) then
    v_missing := public._driver_missing(auth.uid());
    if cardinality(v_missing) > 0 then raise exception 'Complete your driver requirements first: %.', array_to_string(v_missing, ', '); end if;
    if not public._driver_access_ok(auth.uid()) then raise exception 'Your free month has ended. Send a donation to keep driving with RIDE-SAFE.'; end if;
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

-- The driver sends a donation: amount, how it was paid, the reference number and a photo of the receipt.
create function public.submit_driver_donation(p_amount numeric, p_method text, p_reference text, p_receipt_path text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_ref text := upper(regexp_replace(coalesce(p_reference,''), '\s+', '', 'g')); v_prefix text := auth.uid()::text || '/';
begin
  if not exists(select 1 from public.driver_profiles where user_id = auth.uid() and status = 'verified') then
    raise exception 'Only verified drivers can send a donation.';
  end if;
  if p_amount is null or p_amount < 50 or p_amount > 100000 then raise exception 'The donation is at least ₱50.'; end if;
  if coalesce(p_method,'') not in ('gcash','gotyme','instapay') then raise exception 'Choose how you paid.'; end if;
  if char_length(v_ref) not between 6 and 40 then raise exception 'Enter the reference number from your receipt.'; end if;
  if left(coalesce(p_receipt_path,''), char_length(v_prefix)) <> v_prefix then raise exception 'Attach a photo of your receipt.'; end if;
  if exists(select 1 from public.driver_donations where driver_id = auth.uid() and status = 'pending') then
    raise exception 'Your last donation is still being checked.';
  end if;
  if exists(select 1 from public.driver_donations where lower(reference) = lower(v_ref) and status <> 'rejected') then
    raise exception 'That reference number was already used.';
  end if;
  if not public._rate_limit('donation:' || auth.uid()::text, 5, interval '1 day') then raise exception 'Too many attempts today. Try again tomorrow.'; end if;
  insert into public.driver_donations(driver_id, amount, method, reference, receipt_path)
  values (auth.uid(), round(p_amount, 2), p_method, v_ref, p_receipt_path) returning id into v_id;
  return v_id;
end;$$;

-- Admin decision. Approving adds one month, counted from the end of the current period if it is still running.
create function public._admin_review_donation(p_id uuid, p_approve boolean, p_note text, p_admin_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_driver uuid;
begin
  if not exists(select 1 from public.app_admins where email = lower(p_admin_email)) then raise exception 'Not an admin account.'; end if;
  update public.driver_donations set status = case when p_approve then 'approved' else 'rejected' end,
         note = left(nullif(btrim(coalesce(p_note,'')), ''), 300), reviewed_at = now(), reviewed_by = lower(p_admin_email)
   where id = p_id and status = 'pending' returning driver_id into v_driver;
  if not found then raise exception 'This donation was already checked.'; end if;
  if p_approve then
    update public.driver_profiles set access_until = greatest(coalesce(access_until, now()), now()) + interval '1 month' where user_id = v_driver;
  else
    perform public._expire_driver_access(v_driver);
  end if;
end;$$;

revoke all on function public._driver_access_ok(uuid), public._expire_driver_access(uuid), public._admin_review_donation(uuid, boolean, text, text),
  public.submit_driver_donation(numeric, text, text, text) from public, anon, authenticated;
grant execute on function public._driver_access_ok(uuid) to authenticated, service_role;       -- used through is_online_driver in a row policy
grant execute on function public._expire_driver_access(uuid), public._admin_review_donation(uuid, boolean, text, text) to service_role;
grant execute on function public.submit_driver_donation(numeric, text, text, text) to authenticated, service_role;
