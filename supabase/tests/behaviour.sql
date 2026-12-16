-- Behaviour tests for the RIDE-SAFE schema. Each block raises if an expectation fails.
\set QUIET on
\pset tuples_only on
\o /dev/null
create schema t;
grant usage on schema t to authenticated, anon;
create table t.ids (name text primary key, id uuid);
create table t.vals (name text primary key, val text);
grant all on t.ids, t.vals to authenticated, anon;
create function t.uid(n text) returns uuid language sql stable as $$ select id from t.ids where name = n $$;
create function t.login(n text) returns void language sql as $$ select set_config('request.jwt.claim.sub', (select id::text from t.ids where name = n), false) $$;
create function t.fails(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;

-- users (as Supabase Auth would create them)
with u as (insert into auth.users(email, raw_user_meta_data, raw_app_meta_data) values
  ('pa@x.co','{"full_name":"Parent A"}','{}'), ('pb@x.co','{"name":"Parent B"}','{}'),
  ('kid@example.com','{}','{"managed":"true"}'), ('sis@x.co','{"full_name":"Sis A"}','{}'),
  ('drv@x.co','{"full_name":"Driver One"}','{}'), ('pax@x.co','{"full_name":"Pax One"}','{}'),
  ('evil@x.co','{"full_name":"E","role":"parent","managed":"true"}','{}') returning id, email)
insert into t.ids select split_part(email,'@',1), id from u;
do $$ begin
  assert (select count(*) from public.profiles) = 7, 'profile per auth user';
  assert (select managed from public.profiles where id = t.uid('kid')), 'managed flag from app metadata';
  assert not (select managed from public.profiles where id = t.uid('evil')), 'user metadata cannot set managed';
  assert (select role from public.profiles where id = t.uid('evil')) is null, 'user metadata cannot set role';
  assert (select full_name from public.profiles where id = t.uid('evil')) = 'Member', 'short names sanitised';
end $$;

-- anonymous visitors: nothing
set role anon;
do $$ begin
  assert t.fails('select * from public.profiles'), 'anon cannot read profiles';
  assert t.fails('select * from public.locations'), 'anon cannot read locations';
  assert t.fails($q$select public.redeem_pairing_code('AAAA')$q$), 'anon cannot call functions';
  assert t.fails('select public.list_drivers()'), 'anon cannot list drivers';
end $$;
reset role;

-- Parent A: onboarding, family, pairing codes
set role authenticated; select t.login('pa');
do $$ declare c text; begin
  assert t.fails($q$select public.create_family('Fam A')$q$), 'no family before onboarding';
  assert t.fails($q$select public.complete_onboarding('child','Parent A')$q$), 'cannot self-assign child';
  perform public.complete_onboarding('parent','Parent A');
  assert t.fails($q$select public.complete_onboarding('driver','Parent A')$q$), 'role is permanent';
  perform public.create_family('Family A');
  assert t.fails($q$select public.create_family('Again')$q$), 'one family per owner';
  c := public.create_pairing_code('Kid A','son');
  assert c ~ '^[A-HJ-NP-Z2-9]{16}$', 'code is 16 unambiguous characters: ' || c;
  insert into t.vals values ('kid_code', c);
  insert into t.vals values ('sis_code', public.create_pairing_code('Sis A','sibling'));
  insert into t.vals values ('old_code', public.create_pairing_code('Late Kid','daughter'));
  assert (select count(*) from public.pairing_codes) = 3, 'owner lists codes';
  assert t.fails('select code_sha256 from public.pairing_codes'), 'hash column unreadable';
  assert t.fails($q$select public._redeem_pairing_code('X', auth.uid())$q$), 'internal redeem not callable';
  assert t.fails($q$select public._claim_pairing_code_managed('X', auth.uid(), repeat('a',64))$q$), 'internal claim not callable';
  assert t.fails($q$insert into public.family_members values ((select id from public.families), auth.uid(), 'son')$q$), 'no direct writes';
  assert t.fails($q$update public.profiles set role='driver'$q$), 'no direct profile writes';
end $$;
reset role;
update public.pairing_codes set expires_at = now() - interval '1 minute' where member_name = 'Late Kid';

-- Code-only child (what the Edge Function does with the service role)
do $$ begin
  assert t.fails(format($q$select public._claim_pairing_code_managed(%L, %L, 'short')$q$, (select val from t.vals where name='kid_code'), t.uid('kid'))), 'device token required';
  assert t.fails(format($q$select public._claim_pairing_code_managed(%L, %L, repeat('a',64))$q$, (select val from t.vals where name='old_code'), t.uid('kid'))), 'expired code rejected';
  assert t.fails(format($q$select public._claim_pairing_code_managed('ZZZZZZZZZZZZZZZZ', %L, repeat('a',64))$q$, t.uid('kid'))), 'invalid code rejected';
  perform public._claim_pairing_code_managed(lower((select val from t.vals where name='kid_code')), t.uid('kid'), repeat('a',64));
  assert (select role from public.profiles where id = t.uid('kid')) = 'child', 'child role assigned by code';
  assert (select full_name from public.profiles where id = t.uid('kid')) = 'Kid A', 'name prefilled from invite';
  assert not (select onboarded from public.profiles where id = t.uid('kid')), 'child must complete profile';
end $$;

-- Reuse of a redeemed code, by another signed-in user
set role authenticated; select t.login('pb');
do $$ begin
  assert t.fails(format($q$select public.redeem_pairing_code(%L)$q$, (select val from t.vals where name='kid_code'))), 'used code cannot be reused';
  perform public.complete_onboarding('parent','Parent B');
  perform public.create_family('Family B');
  assert (select count(*) from public.families) = 1, 'B sees only own family';
  assert (select count(*) from public.profiles) = 1, 'B sees only own profile';
end $$;

-- Sibling joins with Google-style account + code
select t.login('sis');
do $$ begin
  perform public.redeem_pairing_code((select val from t.vals where name='sis_code'));
  assert (select role from public.profiles where id = auth.uid()) = 'sibling', 'sibling role';
  perform public.update_my_profile('Sis A', 'data:image/jpeg;base64,AAAA');
  assert (select onboarded from public.profiles where id = auth.uid()), 'profile completed';
  assert t.fails($q$select public.update_my_profile('Sis A','javascript:alert(1)')$q$), 'bad avatar rejected';
end $$;

-- Child: profile, location, chat
select t.login('kid');
do $$ begin
  assert t.fails('select public.publish_location(11.24, 125.0, 12)'), 'no GPS before profile completion';
  perform public.update_my_profile('Kid A', null);
  perform public.publish_location(11.24, 125.0, 12);
  assert t.fails('select public.publish_location(111, 125.0, 12)'), 'invalid latitude rejected';
  assert t.fails('select public.stop_sharing()'), 'child cannot stop sharing';
  assert t.fails($q$select public.create_pairing_code('X','son')$q$), 'child cannot create codes';
  assert t.fails(format('select public.remove_family_member(%L)', t.uid('sis'))), 'child cannot remove members';
  perform public.send_family_message('I''m safe.', 'quick');
  assert t.fails($q$select public.send_family_message('x','system')$q$), 'cannot forge system messages';
  assert (select count(*) from public.family_members) = 3, 'child sees whole circle';
  assert (select count(*) from public.message_templates) = 20, '20 templates';
end $$;

select t.login('pa');
do $$ begin
  perform public.publish_location(11.24, 125.0, 9);   -- same coordinates as the child
  assert (select count(*) from public.locations where sharing) = 2, 'parent sees self + child';
  assert (select count(*) from public.family_messages where kind='quick') = 1, 'parent reads child quick message';
  assert (select count(*) from public.family_messages where kind='system') = 2, 'join notices recorded';
  perform public.stop_sharing();
  assert (select latitude from public.locations where user_id = auth.uid()) is null, 'parent stop clears coordinates';
end $$;

select t.login('pb');
do $$ begin
  assert (select count(*) from public.locations) = 0, 'other family sees no locations';
  assert (select count(*) from public.family_messages) = 0, 'other family sees no messages';
  assert (select count(*) from public.family_members) = 1, 'other family sees no members';
  assert t.fails(format('select public.remove_family_member(%L)', t.uid('kid'))), 'cannot remove another family''s child';
end $$;

-- Driver verification
select t.login('drv');
do $$ begin
  perform public.complete_onboarding('driver','Driver One');
  assert t.fails('select public.set_driver_online(true)'), 'unverified driver cannot go online';
  assert t.fails(format($q$select public.submit_driver_verification('trike','T-123','09171234567','Blue trike','%s/a.jpg','%s/b.jpg','%s/c.jpg', true)$q$, t.uid('pa'), t.uid('pa'), t.uid('pa'))), 'cannot reference another user''s files';
  assert t.fails(format($q$select public.submit_driver_verification('trike','T-123','09171234567','Blue trike','%s/a.jpg','%s/b.jpg','%s/c.jpg', false)$q$, auth.uid(), auth.uid(), auth.uid())), 'consent required';
  assert t.fails(format($q$select public.submit_driver_verification('car','T-1','09171234567','x','%s/a.jpg','%s/b.jpg','%s/c.jpg', true)$q$, auth.uid(), auth.uid(), auth.uid())), 'unknown vehicle type rejected';
  assert t.fails(format($q$select public.submit_driver_verification('motorcycle','t-123','09171234567','Blue trike','%s/a.jpg','%s/b.jpg','%s/c.jpg', true)$q$, auth.uid(), auth.uid(), auth.uid())), 'selfie required before sending documents';
  perform public.update_my_profile('Driver One', 'data:image/webp;base64,AAAA');
  perform public.submit_driver_verification('motorcycle','t-123','09171234567','Blue trike', auth.uid()||'/a.jpg', auth.uid()||'/b.jpg', auth.uid()||'/c.jpg', true);
  assert (select status from public.driver_profiles) = 'pending', 'pending after submit';
  assert t.fails($q$select public.update_my_profile('Driver One', null)$q$), 'driver cannot remove the selfie';
  assert t.fails($q$update public.driver_profiles set status='verified'$q$), 'driver cannot self-verify';
  assert t.fails(format($q$select public._admin_review_driver(%L,'approve',null,'dinkykongsupport@gmail.com')$q$, auth.uid())), 'review is server-only';
  assert t.fails(format($q$select public.redeem_pairing_code(%L)$q$, 'AAAAAAAAAAAAAAAA')), 'drivers cannot join families';
  insert into storage.objects(bucket_id, name) values ('driver-docs', auth.uid()||'/a.jpg');
  assert t.fails(format($q$insert into storage.objects(bucket_id,name) values ('driver-docs','%s/x.jpg')$q$, t.uid('pa'))), 'cannot upload into another folder';
end $$;

select t.login('pax');
do $$ begin
  perform public.complete_onboarding('passenger','Pax One');
  assert (select count(*) from public.list_drivers()) = 0, 'pending driver is not listed';
  assert (select count(*) from public.driver_profiles) = 0, 'driver documents invisible to riders';
  assert (select count(*) from storage.objects) = 0, 'driver files invisible to riders';
  assert t.fails(format($q$select public.create_booking(%L, 11.2,125.0,'Here', 11.3,125.1,'School')$q$, t.uid('drv'))), 'cannot book unverified driver';
end $$;
reset role;
do $$ begin
  assert t.fails(format($q$select public._admin_review_driver(%L,'approve',null,'stranger@gmail.com')$q$, t.uid('drv'))), 'only listed owners approve';
  perform public._admin_review_driver(t.uid('drv'),'approve',null,'DinkyKongSupport@gmail.com');
end $$;

set role authenticated; select t.login('drv');
do $$ begin
  perform public.set_driver_online(true);
  perform public.publish_location(11.25, 125.01, 15);
  assert t.fails(format($q$select public.create_booking(%L, 11.2,125.0,'Here', 11.3,125.1,'School')$q$, auth.uid())), 'drivers cannot book';
end $$;

select t.login('pax');
do $$ begin
  assert (select count(*) from public.list_drivers() where latitude is not null) = 1, 'verified online driver listed with position';
  assert (select count(*) from public.locations) = 1, 'passenger sees online driver only';
  assert (select count(*) from public.profiles) = 2, 'passenger sees self + verified driver';
  perform public.set_trusted_driver(t.uid('drv'), true);
  assert (select is_trusted and vehicle_type = 'motorcycle' from public.list_drivers()), 'trusted flag + vehicle type';
  assert (select phone is not null from public.list_drivers()), 'riders see the verified driver contact number';
  insert into public.saved_places(kind,label,latitude,longitude) values ('home','Home',11.2,125.0);
  assert t.fails(format($q$insert into public.saved_places(user_id,label,latitude,longitude) values (%L,'x',1,1)$q$, t.uid('pa'))), 'cannot save places for others';
end $$;

-- Child books; family watches the trip
select t.login('kid');
do $$ declare v uuid; begin
  v := public.create_booking(t.uid('drv'), 11.24,125.0,'Current location', 11.3,125.1,'School', 35);
  insert into t.vals values ('trip', v::text);
  assert t.fails(format($q$select public.create_booking(%L, 11.2,125.0,'Here', 11.3,125.1,'Home')$q$, t.uid('drv'))), 'one active booking per rider';
  perform public.send_trip_message(v, 'How much to school?');
end $$;

select t.login('drv');
do $$ declare v uuid := (select val::uuid from t.vals where name='trip'); begin
  assert (select count(*) from public.locations where user_id = t.uid('kid')) = 0, 'driver cannot see rider before accepting';
  perform public.respond_trip(v, true);
  assert (select fare = 35 and fare_confirmed from public.trips where id = v), 'accepting agrees to the proposed fare';
  assert (select count(*) from public.locations where user_id = t.uid('kid')) = 1, 'driver sees rider during trip';
  assert (select count(*) from public.locations where user_id = t.uid('pa')) = 0, 'driver never sees rider''s family';
  assert (select count(*) from public.family_messages) = 0, 'driver cannot read family chat';
  perform public.set_trip_fare(v, 30);
  assert t.fails(format('select public.set_trip_fare(%L, 40)', v)), 'driver cannot raise the fare after accepting';
  assert t.fails(format('select public.confirm_trip_fare(%L)', v)), 'cannot confirm own offer';
  perform public.send_trip_message(v, '30 pesos');
end $$;

select t.login('pax');
do $$ declare v uuid := (select val::uuid from t.vals where name='trip'); begin
  assert (select count(*) from public.trips) = 0, 'outsider cannot see the trip';
  assert (select count(*) from public.trip_messages) = 0, 'outsider cannot read trip chat';
  assert t.fails(format($q$select public.send_trip_message(%L,'hi')$q$, v)), 'outsider cannot write trip chat';
  assert t.fails(format('select public.start_trip(%L)', v)), 'outsider cannot start trip';
  assert t.fails(format($q$select public.create_booking(%L, 11.2,125.0,'Here', 11.3,125.1,'Mall')$q$, t.uid('drv'))), 'busy driver cannot be double-booked';
  assert (select busy from public.list_drivers()), 'driver shown as busy';
end $$;

select t.login('pa');
do $$ declare v uuid := (select val::uuid from t.vals where name='trip'); begin
  assert (select count(*) from public.trips where status='accepted') = 1, 'parent sees child''s trip';
  assert (select count(*) from public.trip_messages) = 2, 'parent can read booking chat';
  assert (select count(*) from public.locations where user_id = t.uid('drv')) = 1, 'parent sees driver position';
  assert t.fails(format($q$select public.send_trip_message(%L,'hi')$q$, v)), 'parent reads but does not write trip chat';
  assert (select count(*) from public.family_messages where kind='system' and body like '%booked a ride%(no. T-123)%') = 1, 'family notified of booking with trike number';
end $$;

select t.login('kid');
do $$ declare v uuid := (select val::uuid from t.vals where name='trip'); begin
  perform public.confirm_trip_fare(v);
  perform public.start_trip(v);
  assert t.fails(format('select public.cancel_trip(%L)', v)), 'cannot cancel once moving';
  assert t.fails(format($q$select public.rate_driver(%L,5)$q$, v)), 'cannot rate before completion';
  perform public.complete_trip(v);
  assert (select arrived_confirmed and fare = 30 and fare_confirmed from public.trips where id = v), 'arrival + fare recorded';
  perform public.rate_driver(v, 5, 'Safe driver');
  assert t.fails(format($q$select public.rate_driver(%L,1)$q$, v)), 'one rating per trip';
  perform public.report_driver(v, 'Overcharging', 'test');
  assert (select count(*) from public.family_messages where body like 'Arrived safely%') = 1, 'arrived-safely message';
end $$;

select t.login('drv');
do $$ begin
  assert (select rating_avg = 5 and rating_count = 1 from public.driver_profiles), 'rating aggregated';
  assert (select count(*) from public.locations where user_id = t.uid('kid')) = 0, 'driver loses rider position after trip';
  assert (select count(*) from public.driver_reports) = 0, 'driver cannot read reports';
  perform public.set_driver_online(false);
end $$;
-- contact number on every profile; driver sales report
select t.login('pa');
do $$ begin
  perform public.set_my_phone('0917 123 4567');
  assert (select phone = '0917 123 4567' from public.profiles where id = auth.uid()), 'phone saved';
  assert t.fails($q$select public.set_my_phone('call me')$q$), 'a phone must be a number';
  perform public.set_my_phone('');
  assert (select phone is null from public.profiles where id = auth.uid()), 'a non-driver can clear the number';
  assert (public.driver_sales_report() ->> 'all_rides')::int = 0, 'a non-driver has no sales';
end $$;
select t.login('drv');
do $$ declare r jsonb := public.driver_sales_report(); begin
  assert (r ->> 'all_rides')::int = 1 and (r ->> 'all_total')::numeric = 30, 'sales report counts the completed ride and its fare';
  assert (r -> 'days' -> 0 ->> 'rides')::int = 1 and (r -> 'days' -> 0 ->> 'day') = (r ->> 'today'), 'the ride is in today''s row';
  assert t.fails($q$select public.set_my_phone('')$q$), 'a driver cannot clear the contact number';
  perform public.set_my_phone('09181112222');
  assert (select phone = '09181112222' from public.driver_profiles where user_id = auth.uid()), 'driver number kept in step';
end $$;
-- the rider's parent can rate too; a sibling cannot
select t.login('sis');
do $$ begin assert t.fails(format($q$select public.rate_driver(%L,1)$q$, (select val from t.vals where name='trip'))), 'a sibling cannot rate the ride'; end $$;
select t.login('pa');
do $$ declare v uuid := (select val::uuid from t.vals where name='trip'); begin
  perform public.rate_driver(v, 3, 'Arrived late');
  assert t.fails(format($q$select public.rate_driver(%L,5)$q$, v)), 'the parent rates once';
  assert (select safe_rides = 1 and rating_count = 2 and rating_avg = 4 from public.list_drivers() where user_id = t.uid('drv')), 'safe rides and both ratings shown on the driver card';
end $$;
select t.login('pa');
do $$ begin
  assert (select trike_police_number from public.list_drivers() where not is_online) = 'T-123', 'family still sees the trike number of a recent ride after the driver goes offline';
  assert (select latitude from public.list_drivers()) is null, 'offline driver position is never exposed';
end $$;
select t.login('pb');
do $$ begin assert (select count(*) from public.list_drivers()) = 0, 'unrelated users do not see offline drivers'; end $$;

-- Open bookings: any verified online driver may take one
select t.login('drv'); do $$ begin perform public.set_driver_online(true); perform public.publish_location(11.25,125.01,15); end $$;
select t.login('pax');
do $$ declare v uuid; begin
  assert t.fails($q$select public.create_booking(null, 11.2,125.0,'Here', null,null,'Mall')$q$), 'destination point required';
  v := public.create_booking(null, 11.2,125.0,'Plaza', 11.21,125.02,'Mall', 60, 'two bags');
  insert into t.vals values ('open', v::text);
  assert (select driver_id is null and fare = 60 and not fare_confirmed from public.trips where id = v), 'open booking with proposed fare';
end $$;
select t.login('pb');
do $$ begin
  assert (select count(*) from public.trips) = 0, 'non-drivers cannot see open bookings';
  assert t.fails(format('select public.accept_booking(%L)', (select val from t.vals where name='open'))), 'non-drivers cannot accept';
end $$;
select t.login('pax');
do $$ begin assert t.fails(format('select public.accept_booking(%L)', (select val from t.vals where name='open'))), 'rider cannot accept own booking'; end $$;
select t.login('drv');
do $$ declare v uuid := (select val::uuid from t.vals where name='open'); begin
  assert (select count(*) from public.trips where id = v) = 1, 'online driver sees the open booking';
  assert (select count(*) from public.profiles where id = t.uid('pax')) = 1, 'and the rider name';
  assert (select count(*) from public.locations where user_id = t.uid('pax')) = 0, 'but not the rider live position before accepting';
  perform public.accept_booking(v);
  assert (select driver_id = auth.uid() and status = 'accepted' and fare_confirmed from public.trips where id = v), 'booking assigned + fare agreed';
  assert t.fails(format('select public.accept_booking(%L)', v)), 'cannot accept twice';
  perform public.start_trip(v); perform public.complete_trip(v);
  perform public.set_driver_online(false);
  assert (select count(*) from public.trips where driver_id is null) = 0, 'offline driver sees no open bookings';
end $$;

-- Changing role from Settings
select t.login('pax');
do $$ begin
  perform public.change_my_role('driver');
  assert (select role from public.profiles where id = auth.uid()) = 'driver', 'passenger can become a driver';
  assert t.fails('select public.set_driver_online(true)'), 'but is not verified by switching role';
  assert t.fails($q$select public.change_my_role('child')$q$), 'cannot switch to child';
  perform public.change_my_role('passenger');
end $$;
select t.login('kid'); do $$ begin assert t.fails($q$select public.change_my_role('parent')$q$), 'child cannot change role'; end $$;
select t.login('sis'); do $$ begin assert t.fails($q$select public.change_my_role('driver')$q$), 'family member cannot change role'; end $$;
select t.login('pa'); do $$ begin assert t.fails($q$select public.change_my_role('passenger')$q$), 'family owner cannot change role'; end $$;

-- Bargaining: one offer per driver per booking, 15% cap, rider approves or declines; chat before accepting
reset role;
do $$ begin
  update public.profiles set role = 'driver' where id = t.uid('drv');
  update public.driver_profiles set status = 'verified', is_online = true where user_id = t.uid('drv');
  insert into public.driver_profiles(user_id, status, is_online) values (t.uid('evil'), 'verified', true)
    on conflict (user_id) do update set status = 'verified', is_online = true;      -- a second driver
  update public.trips set status = 'cancelled' where status in ('requested','accepted','in_progress');
  delete from public.rate_limits;
end $$;
set role authenticated; select t.login('pax');
do $$ declare v uuid; begin
  v := public.create_booking(null, 11.2,125.0,'Plaza', 11.21,125.02,'Mall', 100, null, 100);
  insert into t.vals values ('bar', v) on conflict (name) do update set val = excluded.val;
  assert (select suggested_fare = 100 from public.trips where id = v), 'suggested fare stored';
  assert not public.am_i_admin(), 'a rider is not an admin';
end $$;
select t.login('drv');
do $$ declare v uuid := (select val from t.vals where name='bar'); b uuid; begin
  perform public.send_trip_message(v, 'Is the pickup at the gate?');
  assert t.fails(format('select public.accept_booking(%L, 110)', v)), 'accepting cannot change the fare';
  assert t.fails(format('select public.offer_bargain(%L, 116)', v)), 'cannot ask more than 15% above the suggested fare';
  assert t.fails(format('select public.offer_bargain(%L, 100)', v)), 'a bargain must be above the rider''s offer';
  b := public.offer_bargain(v, 115);
  insert into t.vals values ('bid', b) on conflict (name) do update set val = excluded.val;
  assert (select status = 'requested' and driver_id is null and fare = 100 from public.trips where id = v), 'a bargain offer does not take the booking';
  assert (select count(*) from public.trip_messages where trip_id = v) = 2, 'the bargain is posted in the booking chat';
  assert t.fails(format('select public.offer_bargain(%L, 110)', v)), 'only one bargain offer per booking';
  assert t.fails(format('select public.answer_bargain(%L, true)', b)), 'the driver cannot approve their own bargain';
end $$;
select t.login('evil');
do $$ begin assert (select count(*) from public.trip_bargains) = 0, 'another driver cannot see the bargain'; end $$;
select t.login('pax');
do $$ declare b uuid := (select val from t.vals where name='bid'); begin
  assert (select count(*) from public.trip_bargains) = 1, 'the rider sees the bargain';
  perform public.answer_bargain(b, false);
  assert (select status = 'declined' from public.trip_bargains where id = b), 'rider declined';
  assert t.fails(format('select public.answer_bargain(%L, true)', b)), 'a bargain is answered once';
end $$;
select t.login('drv');
do $$ declare v uuid := (select val from t.vals where name='bar'); begin
  assert t.fails(format('select public.offer_bargain(%L, 105)', v)), 'no second bargain after a decline';
  perform public.accept_booking(v);                                        -- the driver takes the rider's last offer
  assert (select status = 'accepted' and fare = 100 and fare_confirmed from public.trips where id = v), 'driver takes the last offer after a declined bargain';
  assert t.fails(format('select public.set_trip_fare(%L, 110)', v)), 'the driver cannot raise the fare after accepting';
  perform public.set_trip_fare(v, 95);
end $$;
select t.login('pax');
do $$ declare v uuid := (select val from t.vals where name='bar'); begin
  perform public.confirm_trip_fare(v);
  perform public.set_trip_fare(v, 500);   -- the rider may offer more (a tip); only the driver is limited
  perform public.cancel_trip(v);
  v := public.create_booking(null, 11.2,125.0,'Plaza', 11.21,125.02,'Mall', 100, null, 100);
  insert into t.vals values ('bar', v) on conflict (name) do update set val = excluded.val;
end $$;
select t.login('pa');
do $$ begin
  assert t.fails(format($q$select public.send_trip_message(%L, 'hi')$q$, (select val from t.vals where name='bar'))), 'a non-driver stranger cannot write in an open booking chat';
  assert not public.can_view_trip((select val::uuid from t.vals where name='bar')), 'and cannot read it';
  assert t.fails(format('select public.offer_bargain(%L, 110)', (select val from t.vals where name='bar'))), 'a non-driver cannot bargain';
end $$;
-- rider approves a bargain: that driver gets the booking at the bargained fare
select t.login('drv');
do $$ declare v uuid := (select val from t.vals where name='bar'); b uuid; begin
  b := public.offer_bargain(v, 110);
  insert into t.vals values ('bid', b) on conflict (name) do update set val = excluded.val;
end $$;
select t.login('pax');
do $$ declare v uuid := (select val from t.vals where name='bar'); begin
  perform public.answer_bargain((select val::uuid from t.vals where name='bid'), true);
  assert (select status = 'accepted' and fare = 110 and fare_confirmed and driver_id = t.uid('drv') from public.trips where id = v), 'approved bargain assigns the driver at the new fare';
  perform public.cancel_trip(v);
  v := public.create_booking(null, 11.2,125.0,'Plaza', 11.21,125.02,'Mall', 100, null, 100);
  insert into t.vals values ('bar', v) on conflict (name) do update set val = excluded.val;
end $$;
-- while one driver bargains, another driver can take the rider's offer
select t.login('drv');
do $$ begin insert into t.vals values ('bid', public.offer_bargain((select val::uuid from t.vals where name='bar'), 112)) on conflict (name) do update set val = excluded.val; end $$;
select t.login('evil');
do $$ declare v uuid := (select val from t.vals where name='bar'); begin
  perform public.accept_booking(v);
  assert (select driver_id = t.uid('evil') and fare = 100 from public.trips where id = v), 'another driver took the rider''s offer';
end $$;
select t.login('pax');
do $$ begin
  assert (select status = 'declined' from public.trip_bargains where id = (select val::uuid from t.vals where name='bid')), 'the open bargain closed when the booking was taken';
  perform public.cancel_trip((select val::uuid from t.vals where name='bar'));
end $$;
-- 20 bargain offers a day, then bought credits
reset role;
do $$ declare i int; v uuid; begin
  delete from public.trip_bargains where driver_id = t.uid('drv');
  for i in 1..20 loop
    insert into public.trips(rider_id, pickup_lat, pickup_lng, pickup_label, dest_lat, dest_lng, dest_label, fare, suggested_fare, status)
    values (t.uid('pb'), 11.2,125.0,'P', 11.21,125.02,'D', 100, 100, 'cancelled') returning id into v;
    insert into public.trip_bargains(trip_id, driver_id, fare, status) values (v, t.uid('drv'), 110, 'declined');
  end loop;
  update public.driver_profiles set is_online = false where user_id = t.uid('evil');
  delete from public.rate_limits;
end $$;
set role authenticated; select t.login('pax');
do $$ begin insert into t.vals values ('bar', public.create_booking(null, 11.2,125.0,'Plaza', 11.21,125.02,'Mall', 100, null, 100)) on conflict (name) do update set val = excluded.val; end $$;
select t.login('drv');
do $$ begin assert t.fails(format('select public.offer_bargain(%L, 110)', (select val from t.vals where name='bar'))), 'the 21st bargain of the day needs credits'; end $$;
reset role; update public.driver_profiles set bargain_credits = 2 where user_id = t.uid('drv');
set role authenticated; select t.login('drv');
do $$ declare v uuid := (select val from t.vals where name='bar'); begin
  perform public.offer_bargain(v, 110);
  assert (select bargain_credits = 1 from public.driver_profiles where user_id = auth.uid()), 'a credit is used after the daily 20';
  assert (select used_credit from public.trip_bargains where trip_id = v), 'and recorded on the bargain';
  perform public.accept_booking(v);
  perform public.cancel_trip(v);
  perform public.set_driver_online(false);
end $$;

-- Free month, then a donation checked by an admin
reset role;
do $$ begin
  update public.driver_profiles set status = 'verified', is_online = false, access_until = now() - interval '1 hour', free_until = now() - interval '1 hour' where user_id = t.uid('drv');
  delete from public.rate_limits;
end $$;
set role authenticated; select t.login('drv');
do $$ declare v uuid; begin
  assert t.fails('select public.set_driver_online(true)'), 'cannot go online after the free month';
  assert t.fails(format($q$select public.submit_driver_donation(0, 'gcash', 'REF123456', '%s/r.webp')$q$, auth.uid())), 'a donation needs an amount';
  assert t.fails(format($q$select public.submit_driver_donation(50, 'gcash', 'REF123456', '%s/r.webp', 'other')$q$, auth.uid())), 'unknown purpose refused';
  assert t.fails($q$select public.submit_driver_donation(50, 'gcash', 'REF123456', 'someone-else/r.webp')$q$), 'receipt must be the driver''s own upload';
  v := public.submit_driver_donation(50, 'gcash', 'ref 123456', auth.uid() || '/r.webp');
  assert (select reference = 'REF123456' and status = 'pending' from public.driver_donations where id = v), 'donation recorded';
  assert t.fails(format($q$select public.submit_driver_donation(50, 'gcash', 'OTHER99999', '%s/r.webp')$q$, auth.uid())), 'one pending donation at a time';
  insert into t.vals values ('cred', public.submit_driver_donation(50, 'gcash', 'CREDIT0001', auth.uid() || '/c.webp', 'bargain')) on conflict (name) do update set val = excluded.val;
  perform public.set_driver_online(true);          -- grace while the donation is being checked
  assert t.fails(format('select public._admin_review_donation(%L, true, null, %L)', v, 'dinkykongsupport@gmail.com')), 'review is server-only';
  insert into t.vals values ('don', v) on conflict (name) do update set val = excluded.val;
end $$;
reset role;
do $$ declare v uuid := (select val::uuid from t.vals where name='don'); begin
  assert t.fails(format('select public._admin_review_donation(%L, true, null, %L)', v, 'stranger@gmail.com')), 'only admins review donations';
  perform public._admin_review_donation(v, true, null, 'dinkykongsupport@gmail.com');
  assert (select access_until > now() + interval '27 days' and access_until < now() + interval '32 days' from public.driver_profiles where user_id = t.uid('drv')), 'approval adds one month from now';
  assert t.fails(format('select public._admin_review_donation(%L, true, null, %L)', v, 'dinkykongsupport@gmail.com')), 'a donation is reviewed once';
  assert (select months_granted = 1 from public.driver_donations where id = v), 'a donation after the free month gives one month';
  perform public._admin_review_donation((select val::uuid from t.vals where name='cred'), true, null, 'dinkykongsupport@gmail.com');
  assert (select bargain_credits = 51 from public.driver_profiles where user_id = t.uid('drv')), 'a bargain donation adds 50 credits and no driving time';
  assert (select access_until < now() + interval '32 days' from public.driver_profiles where user_id = t.uid('drv')), 'credits do not add months';
  -- a rejected donation: no grace, taken offline
  update public.driver_profiles set access_until = now() - interval '1 hour', is_online = true where user_id = t.uid('drv');
end $$;
set role authenticated; select t.login('drv');
do $$ declare v uuid; begin
  assert t.fails(format($q$select public.submit_driver_donation(50, 'instapay', 'REF123456', '%s/r.webp')$q$, auth.uid())), 'a reference number cannot be reused';
  v := public.submit_driver_donation(100, 'gotyme', 'NEWREF7777', auth.uid() || '/r2.webp');
  insert into t.vals values ('don', v) on conflict (name) do update set val = excluded.val;
end $$;
reset role;
do $$ declare v uuid := (select val::uuid from t.vals where name='don'); begin
  perform public._admin_review_donation(v, false, 'Receipt not readable', 'dinkykongsupport@gmail.com');
  assert (select not is_online from public.driver_profiles where user_id = t.uid('drv')), 'rejected donation takes an expired driver offline';
  assert not public.is_online_driver(t.uid('drv')), 'and they cannot take bookings';
  update public.driver_profiles set access_until = now() + interval '1 month' where user_id = t.uid('drv');
end $$;

-- First-month promo: a donation sent during the free month gives two months, once
reset role;
do $$ begin
  update public.driver_profiles set access_until = now() + interval '20 days', free_until = now() + interval '20 days', promo_used = false, is_online = false where user_id = t.uid('drv');
  delete from public.driver_donations where driver_id = t.uid('drv'); delete from public.rate_limits;
end $$;
set role authenticated; select t.login('drv');
do $$ begin insert into t.vals values ('don', public.submit_driver_donation(50, 'gcash', 'PROMO00001', auth.uid() || '/p.webp')) on conflict (name) do update set val = excluded.val; end $$;
reset role;
do $$ begin
  perform public._admin_review_donation((select val::uuid from t.vals where name='don'), true, null, 'dinkykongsupport@gmail.com');
  assert (select promo_used and access_until > now() + interval '78 days' and access_until < now() + interval '83 days' from public.driver_profiles where user_id = t.uid('drv')), 'first-month donation gives two months on top of the free month';
end $$;
set role authenticated; select t.login('drv');
do $$ begin insert into t.vals values ('don', public.submit_driver_donation(50, 'gcash', 'PROMO00002', auth.uid() || '/p2.webp')) on conflict (name) do update set val = excluded.val; end $$;
reset role;
do $$ begin
  perform public._admin_review_donation((select val::uuid from t.vals where name='don'), true, null, 'dinkykongsupport@gmail.com');
  assert (select months_granted = 1 from public.driver_donations where id = (select val::uuid from t.vals where name='don')), 'the promo works only once';
  update public.driver_profiles set access_until = now() + interval '1 month' where user_id = t.uid('drv');
end $$;

-- Bans: timed, permanent, lifted by time or by an admin
reset role;
do $$ begin
  update public.profiles set role = 'driver' where id = t.uid('drv');
  update public.driver_profiles set status = 'verified' where user_id = t.uid('drv');
  assert t.fails(format($q$select public._admin_ban_driver(%L, 7, false, 'x', 'stranger@gmail.com')$q$, t.uid('drv'))), 'only admins ban';
  assert t.fails(format($q$select public._admin_ban_driver(%L, 999, false, 'x', 'dinkykongsupport@gmail.com')$q$, t.uid('drv'))), 'ban length is limited';
  perform public._admin_ban_driver(t.uid('drv'), 7, false, 'Overcharging', 'dinkykongsupport@gmail.com');
  assert (select status = 'suspended' and suspended_until > now() + interval '6 days' and not ban_permanent and not is_online from public.driver_profiles where user_id = t.uid('drv')), '7-day ban recorded';
end $$;
set role authenticated; select t.login('drv');
do $$ begin
  assert t.fails(format($q$select public._admin_ban_driver(%L, 1, false, 'x', 'dinkykongsupport@gmail.com')$q$, auth.uid())), 'ban is server-only';
  assert public.refresh_my_driver_status() = 'suspended', 'ban still running';
  assert t.fails('select public.set_driver_online(true)'), 'banned driver cannot go online';
end $$;
select t.login('pax'); do $$ begin assert (select count(*) from public.list_drivers() where is_online) = 0, 'banned driver not shown as available'; end $$;
reset role; update public.driver_profiles set suspended_until = now() - interval '1 minute' where user_id = t.uid('drv');
set role authenticated; select t.login('drv');
do $$ begin
  assert public.refresh_my_driver_status() = 'verified', 'timed ban ends by itself';
  perform public.set_driver_online(true); perform public.set_driver_online(false);
end $$;
reset role;
do $$ begin
  perform public._admin_ban_driver(t.uid('drv'), null, true, null, 'dinkykongsupport@gmail.com');
  perform public._lift_expired_bans();
  assert (select status = 'suspended' and ban_permanent and suspended_until is null from public.driver_profiles where user_id = t.uid('drv')), 'permanent ban never expires';
  perform public._admin_review_driver(t.uid('drv'), 'approve', null, 'dinkykongsupport@gmail.com');
  assert (select status = 'verified' and not ban_permanent from public.driver_profiles where user_id = t.uid('drv')), 'admin can lift a ban';
  -- missing requirement: no selfie = cannot go online, cannot be approved
  update public.profiles set avatar_url = null where id = t.uid('drv');
  perform public._admin_ban_driver(t.uid('drv'), null, false, null, 'dinkykongsupport@gmail.com');
  assert t.fails(format($q$select public._admin_review_driver(%L,'approve',null,'dinkykongsupport@gmail.com')$q$, t.uid('drv'))), 'cannot approve a driver with a missing requirement';
  update public.driver_profiles set status = 'verified', suspended_until = null where user_id = t.uid('drv');
end $$;
set role authenticated; select t.login('drv');
do $$ begin
  assert t.fails('select public.set_driver_online(true)'), 'driver missing the selfie cannot go online';
  perform public.update_my_profile('Driver One', 'data:image/webp;base64,AAAA');
  perform public.set_driver_online(true); perform public.set_driver_online(false);
  perform public.change_my_role('passenger');
end $$;

-- Parent removes the child
select t.login('pa');
do $$ begin perform public.remove_family_member(t.uid('kid')); 
  assert (select count(*) from public.family_members) = 2, 'child removed from circle';
  assert (select count(*) from public.family_messages where sender_id = t.uid('kid')) = 0, 'child messages deleted';
end $$;
select t.login('kid');
do $$ begin
  assert (select count(*) from public.family_members) = 0, 'removed child sees no family';
  assert (select count(*) from public.family_messages) = 0, 'removed child sees no chat';
  assert (select count(*) from public.locations) = 0, 'removed child sees no locations';
  assert t.fails($q$select public.send_family_message('hi')$q$), 'removed child cannot post';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.locations where user_id = t.uid('kid')) = 0, 'child position deleted';
  assert (select count(*) from public.member_devices) = 0, 'device binding deleted';
  -- every public table has RLS on
  assert (select count(*) from pg_tables where schemaname='public' and not rowsecurity) = 0, 'RLS enabled everywhere';
  raise notice 'ALL BEHAVIOUR TESTS PASSED';
end $$;
