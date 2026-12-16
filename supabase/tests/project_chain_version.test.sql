-- ============================================================================
-- qdit — pgTAP
-- supabase/tests/project_chain_version.test.sql
--
-- Covers 20261216050000_project_chain_version.sql (QDIT-80, WP-4.10): a
-- project is on contract v1 unless told otherwise, and only 1 and 2 exist.
--
-- Run with `supabase test db` against a local stack (`supabase start` first).
-- Everything happens inside one transaction that is rolled back.
-- ============================================================================

begin;

create extension if not exists pgtap with schema extensions;

select plan(6);

insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', 'a8000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
   'chain-version@qdit.test', '{"provider":"email","providers":["email"]}', '{"full_name":"Owner","username":"chain_version"}', now(), now());

insert into public.projects (id, owner_id, name, slug)
values ('b8000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001', 'Chain version', 'chain-version');

select col_not_null('public', 'projects', 'chain_version', 'chain_version is never null');

select is(
  (select chain_version from public.projects where id = 'b8000000-0000-4000-8000-000000000001'),
  1::smallint,
  'a project that names no contract version is on v1');

select lives_ok(
  $$update public.projects set chain_version = 2 where id = 'b8000000-0000-4000-8000-000000000001'$$,
  '2 is allowed');

select throws_ok(
  $$update public.projects set chain_version = 0 where id = 'b8000000-0000-4000-8000-000000000001'$$,
  '23514', null, '0 is refused');

select throws_ok(
  $$update public.projects set chain_version = 3 where id = 'b8000000-0000-4000-8000-000000000001'$$,
  '23514', null, '3 is refused');

select throws_ok(
  $$update public.projects set chain_version = null where id = 'b8000000-0000-4000-8000-000000000001'$$,
  '23502', null, 'null is refused');

select * from finish();

rollback;
