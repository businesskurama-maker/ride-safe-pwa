-- RIDE-SAFE 001: profiles, family circles, pairing codes, live location, family chat.
-- Run once on a NEW, empty Supabase project. SQL only.
-- Clients never write tables directly (except own saved places / trusted drivers in 002):
-- every sensitive change goes through a SECURITY DEFINER function that checks auth.uid().

create extension if not exists pgcrypto with schema extensions;

-- ───────────────────────── Tables ─────────────────────────
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default 'Member' check (char_length(full_name) between 2 and 80),
  role text check (role in ('parent','child','sibling','passenger','driver')),
  avatar_url text check (avatar_url is null or char_length(avatar_url) <= 60000),
  onboarded boolean not null default false,
  managed boolean not null default false,          -- code-only account created for a child
  created_at timestamptz not null default now()
);

create table public.families (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 55),
  created_at timestamptz not null default now()
);

create table public.family_members (
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null unique references public.profiles(id) on delete cascade, -- one circle per person
  relation text not null check (relation in ('parent','son','daughter','sibling')),
  joined_at timestamptz not null default now(),
  primary key (family_id, user_id)
);
create index family_members_family_idx on public.family_members(family_id);

create table public.pairing_codes (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  member_name text not null check (char_length(member_name) between 2 and 80),
  relation text not null check (relation in ('parent','son','daughter','sibling')),
  code_sha256 text not null unique,                 -- the code itself is never stored
  code_hint text not null,                          -- last 4 characters, for the parent's list
  expires_at timestamptz not null default (now() + interval '7 days'),
  used_by uuid references public.profiles(id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index pairing_codes_family_idx on public.pairing_codes(family_id);

create table public.member_devices (                -- binds a code-only account to one browser
  user_id uuid primary key references public.profiles(id) on delete cascade,
  token_sha256 text not null,
  paired_at timestamptz not null default now()
);

create table public.rate_limits (
  key text primary key,
  attempts integer not null default 0,
  reset_at timestamptz not null
);

create table public.locations (                     -- latest position only, never a trail
  user_id uuid primary key references public.profiles(id) on delete cascade,
  sharing boolean not null default false,
  latitude double precision check (latitude is null or latitude between -90 and 90),
  longitude double precision check (longitude is null or longitude between -180 and 180),
  accuracy_m double precision check (accuracy_m is null or accuracy_m between 0 and 100000),
  heading double precision,
  speed_mps double precision,
  updated_at timestamptz not null default now()
);

create table public.family_messages (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'message' check (kind in ('message','emergency','quick','system')),
  body text not null check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index family_messages_recent_idx on public.family_messages(family_id, created_at desc);

create table public.message_templates (
  id smallint generated always as identity primary key,
  kind text not null check (kind in ('emergency','quick')),
  body text not null,
  sort smallint not null,
  unique (kind, sort)
);

create table public.app_admins (                    -- DinkyKong owners; server-side only
  email text primary key check (email = lower(email))
);

insert into public.app_admins(email) values
  ('dinkykongsupport@gmail.com'), ('chiomegadeveloper@gmail.com');

insert into public.message_templates(kind, sort, body) values
  ('emergency',1,'I need help right now.'),
  ('emergency',2,'Please call me immediately.'),
  ('emergency',3,'I feel unsafe. Please contact me.'),
  ('emergency',4,'I am lost. Please help me.'),
  ('emergency',5,'Please pick me up.'),
  ('emergency',6,'I need emergency assistance.'),
  ('emergency',7,'My phone battery is running low.'),
  ('emergency',8,'I am safe, but I need to talk.'),
  ('emergency',9,'Please check my current location.'),
  ('emergency',10,'This is an emergency. Please respond.'),
  ('quick',1,'I''m safe.'),
  ('quick',2,'I''m leaving now.'),
  ('quick',3,'I''m on my way home.'),
  ('quick',4,'I''ve arrived.'),
  ('quick',5,'Please pick me up.'),
  ('quick',6,'I''m lost.'),
  ('quick',7,'I need help.'),
  ('quick',8,'Please call me.'),
  ('quick',9,'My battery is low.'),
  ('quick',10,'I cannot talk right now.');

-- ───────────────────── Auth trigger ─────────────────────
create function public._on_auth_user_created()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  v_name := left(btrim(coalesce(
    nullif(new.raw_user_meta_data->>'full_name',''),
    nullif(new.raw_user_meta_data->>'name',''),
    'Member')), 80);
  if char_length(v_name) < 2 then v_name := 'Member'; end if;
  insert into public.profiles(id, full_name, avatar_url, managed)
  values (
    new.id, v_name,
    case when new.raw_user_meta_data->>'avatar_url' ~ '^https://' and char_length(new.raw_user_meta_data->>'avatar_url') < 2000
         then new.raw_user_meta_data->>'avatar_url' end,
    coalesce(new.raw_app_meta_data->>'managed','') = 'true'   -- app metadata is not user-editable
  );
  return new;
end;$$;
create trigger ride_safe_on_auth_user_created after insert on auth.users
for each row execute function public._on_auth_user_created();

-- ───────────────────── Access helpers ─────────────────────
create function public.my_family_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select family_id from public.family_members where user_id = (select auth.uid());
$$;

create function public.is_family_member(p_family uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.family_members
                where family_id = p_family and user_id = (select auth.uid()));
$$;

create function public.shares_family(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.family_members a
    join public.family_members b on b.family_id = a.family_id
    where a.user_id = (select auth.uid()) and b.user_id = p_user);
$$;

create function public._rate_limit(p_key text, p_max integer, p_window interval)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_attempts integer;
begin
  insert into public.rate_limits(key, attempts, reset_at) values (p_key, 1, now() + p_window)
  on conflict (key) do update set
    attempts = case when public.rate_limits.reset_at <= now() then 1 else public.rate_limits.attempts + 1 end,
    reset_at = case when public.rate_limits.reset_at <= now() then now() + p_window else public.rate_limits.reset_at end
  returning attempts into v_attempts;
  return v_attempts <= p_max;
end;$$;

create function public._sha256_hex(p_text text)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_text, 'UTF8')), 'hex');
$$;

create function public._family_system_message(p_user uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_family uuid;
begin
  select family_id into v_family from public.family_members where user_id = p_user;
  if v_family is not null then
    insert into public.family_messages(family_id, sender_id, kind, body)
    values (v_family, p_user, 'system', left(p_body, 500));
  end if;
end;$$;

-- ───────────────────── Onboarding & profile ─────────────────────
create function public.complete_onboarding(p_role text, p_full_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_full_name,''));
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_role not in ('parent','passenger','driver') then
    raise exception 'Choose Parent, Passenger or Driver. Children and siblings join with a family code.';
  end if;
  if char_length(v_name) not between 2 and 80 then raise exception 'Enter your full name (2-80 characters).'; end if;
  update public.profiles set role = p_role, full_name = v_name, onboarded = true
   where id = auth.uid() and role is null and not managed;
  if not found then raise exception 'This account already has a role.'; end if;
end;$$;

create function public.update_my_profile(p_full_name text, p_avatar_url text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_full_name,''));
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if char_length(v_name) not between 2 and 80 then raise exception 'Enter your full name (2-80 characters).'; end if;
  if p_avatar_url is not null and (char_length(p_avatar_url) > 60000
     or p_avatar_url !~ '^(data:image/(jpeg|png|webp);base64,|https://)') then
    raise exception 'That photo cannot be used. Try a smaller picture.';
  end if;
  update public.profiles set full_name = v_name, avatar_url = p_avatar_url,
         onboarded = (role is not null)
   where id = auth.uid();
end;$$;

-- ───────────────────── Family circle ─────────────────────
create function public.create_family(p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not exists(select 1 from public.profiles where id = auth.uid() and role = 'parent' and onboarded) then
    raise exception 'Only a parent account can create a family circle.';
  end if;
  if exists(select 1 from public.family_members where user_id = auth.uid()) then
    raise exception 'You already belong to a family circle.';
  end if;
  if char_length(btrim(coalesce(p_name,''))) not between 2 and 55 then raise exception 'Enter a family name (2-55 characters).'; end if;
  insert into public.families(owner_id, name) values (auth.uid(), btrim(p_name)) returning id into v_id;
  insert into public.family_members(family_id, user_id, relation) values (v_id, auth.uid(), 'parent');
  return v_id;
end;$$;

-- Returns the 16-character code ONCE. Only its SHA-256 is stored.
create function public.create_pairing_code(p_name text, p_relation text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_family uuid; v_code text := ''; v_bytes bytea; i integer;
  c_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- 32 symbols, no 0/O/1/I
begin
  select id into v_family from public.families where owner_id = auth.uid();
  if v_family is null then raise exception 'Only the family owner can add members.'; end if;
  if p_relation not in ('son','daughter','sibling','parent') then raise exception 'Choose a relationship.'; end if;
  if char_length(btrim(coalesce(p_name,''))) not between 2 and 80 then raise exception 'Enter the member''s name.'; end if;
  if (select count(*) from public.pairing_codes
      where family_id = v_family and used_by is null and expires_at > now()) >= 10 then
    raise exception 'Too many unused codes. Delete one first.';
  end if;
  v_bytes := extensions.gen_random_bytes(16);                         -- 80 bits of entropy
  for i in 0..15 loop
    v_code := v_code || substr(c_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  insert into public.pairing_codes(family_id, created_by, member_name, relation, code_sha256, code_hint)
  values (v_family, auth.uid(), btrim(p_name), p_relation, public._sha256_hex(v_code), right(v_code, 4));
  return v_code;
end;$$;

create function public.delete_pairing_code(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.pairing_codes c using public.families f
   where c.id = p_id and c.family_id = f.id and f.owner_id = auth.uid() and c.used_by is null;
  if not found then raise exception 'Code not found or already used.'; end if;
end;$$;

-- Shared, atomic redemption. Never callable from the browser directly.
create function public._redeem_pairing_code(p_code text, p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_row public.pairing_codes%rowtype; v_role text; v_profile public.profiles%rowtype;
begin
  select * into v_profile from public.profiles where id = p_user;
  if not found then raise exception 'Account not found.'; end if;
  if v_profile.role = 'driver' then raise exception 'Driver accounts cannot join a family circle.'; end if;
  if exists(select 1 from public.family_members where user_id = p_user) then
    raise exception 'This account already belongs to a family circle.';
  end if;
  select * into v_row from public.pairing_codes
   where code_sha256 = public._sha256_hex(upper(regexp_replace(coalesce(p_code,''), '[^A-Za-z0-9]', '', 'g')))
     and used_by is null and expires_at > now()
   for update;
  if not found then raise exception 'Invalid, expired or already used code.'; end if;
  v_role := case v_row.relation when 'sibling' then 'sibling' when 'parent' then 'parent' else 'child' end;
  insert into public.family_members(family_id, user_id, relation) values (v_row.family_id, p_user, v_row.relation);
  update public.profiles set role = v_role, onboarded = false,
         full_name = case when full_name = 'Member' then v_row.member_name else full_name end
   where id = p_user;
  update public.pairing_codes set used_by = p_user, used_at = now() where id = v_row.id;
  perform public._family_system_message(p_user, v_row.member_name || ' joined the family circle.');
  return v_row.family_id;
end;$$;

-- Signed-in (Google / Facebook / email) users join with a code.
create function public.redeem_pairing_code(p_code text)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not public._rate_limit('redeem:' || auth.uid()::text, 8, interval '15 minutes') then
    raise exception 'Too many attempts. Try again in 15 minutes.';
  end if;
  return public._redeem_pairing_code(p_code, auth.uid());
end;$$;

-- Code-only child accounts: the Edge Function creates the user, then calls this (service role only).
create function public._claim_pairing_code_managed(p_code text, p_user uuid, p_device_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_family uuid;
begin
  if p_device_token is null or p_device_token !~ '^[a-f0-9]{64}$' then raise exception 'Invalid device binding.'; end if;
  v_family := public._redeem_pairing_code(p_code, p_user);
  insert into public.member_devices(user_id, token_sha256) values (p_user, public._sha256_hex(p_device_token));
  return v_family;
end;$$;

create function public.remove_family_member(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_family uuid; v_managed boolean;
begin
  select id into v_family from public.families where owner_id = auth.uid();
  if v_family is null then raise exception 'Only the family owner can remove members.'; end if;
  if p_user = auth.uid() then raise exception 'The owner cannot be removed.'; end if;
  if not exists(select 1 from public.family_members where family_id = v_family and user_id = p_user) then
    raise exception 'That person is not in your family circle.';
  end if;
  select managed into v_managed from public.profiles where id = p_user;
  -- Retention policy: on removal the member's last position, device binding, used code and
  -- their messages in this family are deleted immediately.
  delete from public.family_messages where family_id = v_family and sender_id = p_user;
  delete from public.locations where user_id = p_user;
  delete from public.member_devices where user_id = p_user;
  delete from public.pairing_codes where family_id = v_family and used_by = p_user;
  delete from public.family_members where family_id = v_family and user_id = p_user;
  if v_managed then
    -- Code-only accounts exist only for this family: end their sessions.
    begin
      delete from auth.sessions where user_id = p_user;
    exception when others then null;
    end;
  else
    update public.profiles set role = 'passenger' where id = p_user;
  end if;
end;$$;

create function public.leave_family()
returns void language plpgsql security definer set search_path = '' as $$
declare v_family uuid; v_role text;
begin
  select m.family_id, p.role into v_family, v_role from public.family_members m
    join public.profiles p on p.id = m.user_id where m.user_id = auth.uid();
  if v_family is null then raise exception 'You are not in a family circle.'; end if;
  if v_role = 'child' then raise exception 'Ask a parent to manage your family membership.'; end if;
  if exists(select 1 from public.families where id = v_family and owner_id = auth.uid()) then
    raise exception 'The owner cannot leave their own family circle.';
  end if;
  delete from public.family_members where user_id = auth.uid();
  update public.profiles set role = 'passenger' where id = auth.uid();
end;$$;

-- ───────────────────── Live location ─────────────────────
create function public.publish_location(
  p_lat double precision, p_lng double precision, p_accuracy double precision,
  p_heading double precision default null, p_speed double precision default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180
     or p_accuracy is null or p_accuracy not between 0 and 100000 then
    raise exception 'Invalid GPS reading.';
  end if;
  if not exists(select 1 from public.profiles where id = auth.uid() and role is not null and onboarded) then
    raise exception 'Finish setting up your profile first.';
  end if;
  insert into public.locations(user_id, sharing, latitude, longitude, accuracy_m, heading, speed_mps, updated_at)
  values (auth.uid(), true, p_lat, p_lng, p_accuracy, p_heading, p_speed, now())
  on conflict (user_id) do update set sharing = true, latitude = excluded.latitude, longitude = excluded.longitude,
    accuracy_m = excluded.accuracy_m, heading = excluded.heading, speed_mps = excluded.speed_mps, updated_at = now();
end;$$;

-- Children have no in-app way to stop sharing; device permissions still apply.
create function public.stop_sharing()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.profiles where id = auth.uid() and role = 'child') then
    raise exception 'Location sharing is managed by your family.';
  end if;
  update public.locations set sharing = false, latitude = null, longitude = null, accuracy_m = null,
         heading = null, speed_mps = null, updated_at = now()
   where user_id = auth.uid();
end;$$;

-- ───────────────────── Family chat ─────────────────────
create function public.send_family_message(p_body text, p_kind text default 'message')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_family uuid := public.my_family_id(); v_id uuid; v_body text := btrim(coalesce(p_body,''));
begin
  if v_family is null then raise exception 'Join a family circle to use the chat.'; end if;
  if char_length(v_body) not between 1 and 500 then raise exception 'Messages must be 1-500 characters.'; end if;
  if coalesce(p_kind,'message') not in ('message','emergency','quick') then raise exception 'Invalid message type.'; end if;
  if not public._rate_limit('chat:' || auth.uid()::text, 30, interval '1 minute') then
    raise exception 'You are sending messages too quickly.';
  end if;
  insert into public.family_messages(family_id, sender_id, kind, body)
  values (v_family, auth.uid(), coalesce(p_kind,'message'), v_body) returning id into v_id;
  return v_id;
end;$$;

-- ───────────────────── Row Level Security ─────────────────────
alter table public.profiles          enable row level security;
alter table public.families          enable row level security;
alter table public.family_members    enable row level security;
alter table public.pairing_codes     enable row level security;
alter table public.member_devices    enable row level security;
alter table public.rate_limits       enable row level security;
alter table public.locations         enable row level security;
alter table public.family_messages   enable row level security;
alter table public.message_templates enable row level security;
alter table public.app_admins        enable row level security;

create policy families_members_read on public.families
  for select to authenticated using (public.is_family_member(id));
create policy family_members_read on public.family_members
  for select to authenticated using (public.is_family_member(family_id));
create policy pairing_codes_owner_read on public.pairing_codes
  for select to authenticated using (
    exists(select 1 from public.families f where f.id = family_id and f.owner_id = (select auth.uid())));
create policy family_messages_members_read on public.family_messages
  for select to authenticated using (public.is_family_member(family_id));
create policy message_templates_read on public.message_templates
  for select to authenticated using (true);            -- built-in wording only, no personal data
-- profiles and locations policies are created in 002 (they also depend on trips and drivers).
-- member_devices, rate_limits, app_admins: no policies = no client access at all.

revoke all on all tables in schema public from anon, authenticated;
grant select on public.profiles, public.families, public.family_members,
                public.locations, public.family_messages, public.message_templates to authenticated;
grant select (id, family_id, member_name, relation, code_hint, expires_at, used_by, used_at, created_at)
  on public.pairing_codes to authenticated;           -- the hash column is never readable

alter publication supabase_realtime add table public.locations, public.family_messages, public.family_members;
