-- RIDE-SAFE 003: let the server-side role used by Edge Functions read and write tables.
-- Newer Supabase projects no longer grant table privileges automatically, so this is explicit.
-- service_role is never available to browsers; anon and authenticated are unchanged.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
