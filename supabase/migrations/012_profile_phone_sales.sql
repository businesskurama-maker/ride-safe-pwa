-- 012: every user has a contact number on their profile; drivers get a sales report.
alter table public.profiles add column phone text check (phone is null or phone ~ '^[0-9+() -]{7,20}$');
update public.profiles p set phone = d.phone from public.driver_profiles d
 where d.user_id = p.id and p.phone is null and d.phone ~ '^[0-9+() -]{7,20}$';

-- Save or clear my contact number. A driver's number is the one riders see, so it is kept in step.
create function public.set_my_phone(p_phone text)
returns void language plpgsql security definer set search_path = '' as $$
declare v text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if v is not null and (v !~ '^[0-9+() -]{7,20}$' or char_length(regexp_replace(v, '[^0-9]', '', 'g')) < 7) then
    raise exception 'Enter a valid mobile number, for example 0917 123 4567.';
  end if;
  if v is null and exists(select 1 from public.driver_profiles where user_id = auth.uid() and status in ('pending','verified','suspended')) then
    raise exception 'Drivers must keep a contact number.';
  end if;
  update public.profiles set phone = v where id = auth.uid();
  update public.driver_profiles set phone = v where user_id = auth.uid() and v is not null;
end;$$;

-- A driver's own sales: completed rides and cash fares, per day for the last 62 days (Philippine days), plus all-time totals.
create function public.driver_sales_report()
returns jsonb language sql stable security definer set search_path = '' as $$
  with mine as (
    select (coalesce(t.ended_at, t.created_at) at time zone 'Asia/Manila')::date as day, coalesce(t.fare, 0) as fare
      from public.trips t where t.driver_id = (select auth.uid()) and t.status = 'completed'),
  days as (
    select day, count(*)::int as rides, sum(fare) as total from mine
     where day > (now() at time zone 'Asia/Manila')::date - 62 group by day)
  select jsonb_build_object(
    'today', (now() at time zone 'Asia/Manila')::date,
    'all_rides', (select count(*) from mine), 'all_total', coalesce((select sum(fare) from mine), 0),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'rides', rides, 'total', total) order by day desc) from days), '[]'::jsonb));
$$;

revoke all on function public.set_my_phone(text), public.driver_sales_report() from public, anon;
grant execute on function public.set_my_phone(text), public.driver_sales_report() to authenticated, service_role;
