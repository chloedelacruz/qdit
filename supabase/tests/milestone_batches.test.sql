-- ============================================================================
-- qdit — pgTAP
-- supabase/tests/milestone_batches.test.sql
--
-- Covers 20261228110000_milestone_batches.sql (QDIT-91, WP-4.10): who can read
-- and record a batch, that nobody can change or delete one, the two uniqueness
-- rules, and that a private project's proof is not readable signed out.
--
-- Run with `supabase test db` against a local stack (`supabase start` first).
-- Everything happens inside one transaction that is rolled back.
-- ============================================================================

begin;

create extension if not exists pgtap with schema extensions;

select plan(24);

insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('a9100000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated',
       'batches-' || n || '@qdit.test', '{"provider":"email","providers":["email"]}',
       jsonb_build_object('full_name', 'Person ' || n, 'username', 'batches_' || n), now(), now()
from generate_series(1, 4) n;

-- 1 owns the project, 2 is a member, 3 a viewer, 4 owns another project.
insert into public.projects (id, owner_id, name, slug, chain_version)
values
  ('b9100000-0000-4000-8000-000000000001', 'a9100000-0000-4000-8000-000000000001', 'Batches', 'batches', 2),
  ('b9100000-0000-4000-8000-000000000002', 'a9100000-0000-4000-8000-000000000004', 'Other', 'batches-other', 2);
insert into public.project_members (project_id, user_id, role)
values
  ('b9100000-0000-4000-8000-000000000001', 'a9100000-0000-4000-8000-000000000002', 'member'),
  ('b9100000-0000-4000-8000-000000000001', 'a9100000-0000-4000-8000-000000000003', 'viewer');
insert into public.milestones (id, project_id, title)
values
  ('c9100000-0000-4000-8000-000000000001', 'b9100000-0000-4000-8000-000000000001', 'First'),
  ('c9100000-0000-4000-8000-000000000002', 'b9100000-0000-4000-8000-000000000001', 'Second');

create function pg_temp.act_as(p_user int, p_client text default null) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object(
    'sub', 'a9100000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'client_id', p_client))::text, true);
$$;

create function pg_temp.file(p_milestone int, p_project int default 1) returns jsonb language sql as $$
  select jsonb_build_object('format', 'qdit-inclusion-proof/v2',
    'project_id', 'b9100000-0000-4000-8000-00000000000' || p_project,
    'milestone_id', 'c9100000-0000-4000-8000-00000000000' || p_milestone);
$$;

create function pg_temp.record(p_batch text, p_tx text, p_proofs jsonb, p_project int default 1)
returns uuid language sql as $$
  select public.record_milestone_batch(
    ('b9100000-0000-4000-8000-00000000000' || p_project)::uuid, p_batch, repeat('a', 64),
    'CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB', 'testnet', repeat(p_tx, 64), 7,
    'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7', p_proofs);
$$;

set local role authenticated;

-- Recording
select pg_temp.act_as(2);
select lives_ok($$select pg_temp.record('batch-1', '1', jsonb_build_array(pg_temp.file(1), pg_temp.file(2)))$$,
  'a member records a batch with its proofs');
select is((select leaf_count from public.milestone_batches), 2, 'the leaf count is the number of proofs');
select is((select count(*)::int from public.milestone_batch_proofs), 2, 'one proof is stored per milestone');
select is((select created_by from public.milestone_batches), 'a9100000-0000-4000-8000-000000000002'::uuid,
  'the row names who recorded it');

select throws_ok($$select pg_temp.record('batch-2', '1', jsonb_build_array(pg_temp.file(1)))$$,
  '23505', null, 'the same transaction cannot be stored twice');
select throws_ok($$select pg_temp.record('batch-1', '2', jsonb_build_array(pg_temp.file(1)))$$,
  '23505', null, 'the same batch id cannot be stored twice in one project');
select throws_ok($$select pg_temp.record('batch-3', '3', '[]'::jsonb)$$,
  '23514', null, 'an empty batch is refused');
select throws_ok($$select pg_temp.record('batch-3', '3', jsonb_build_array(pg_temp.file(1) - 'format'))$$,
  '23514', null, 'a file with no format is refused');
select throws_ok($$select pg_temp.record('batch-3', '3', jsonb_build_array(pg_temp.file(1, 2)))$$,
  '23514', null, 'a file naming another project is refused');
select is((select count(*)::int from public.milestone_batches), 1,
  'a batch whose proofs are refused is not stored either');

select pg_temp.act_as(3);
select throws_ok($$select pg_temp.record('batch-4', '4', jsonb_build_array(pg_temp.file(1)))$$,
  '42501', null, 'a viewer cannot record a batch');
select is((select count(*)::int from public.milestone_batch_proofs), 2, 'a viewer can read the proofs');

select pg_temp.act_as(4);
select is((select count(*)::int from public.milestone_batches), 0, 'someone outside the project reads no batch');
select is((select count(*)::int from public.milestone_batch_proofs), 0, 'and no proof');
select throws_ok($$select pg_temp.record('batch-5', '5', jsonb_build_array(pg_temp.file(1, 2)), 2)$$,
  '42501', null, 'a proof cannot be attached to another project''s milestone');

select pg_temp.act_as(2, 'some-oauth-client');
select throws_ok($$select pg_temp.record('batch-6', '6', jsonb_build_array(pg_temp.file(1)))$$,
  '42501', null, 'an OAuth client cannot record a batch');
select is((select count(*)::int from public.milestone_batch_proofs), 0, 'or read a proof');

-- Append only, for the owner too
select pg_temp.act_as(1);
update public.milestone_batches set root = repeat('b', 64);
delete from public.milestone_batches;
update public.milestone_batch_proofs set proof = proof || '{"root":"changed"}';
delete from public.milestone_batch_proofs;
select is((select root from public.milestone_batches), repeat('a', 64), 'nobody can change or delete a batch');
select is((select count(*)::int from public.milestone_batch_proofs where not proof ? 'root'), 2,
  'nobody can change or delete a proof');

-- Signed out
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*)::int from public.milestone_batch_proofs), 0, 'a signed-out caller reads no proof row');
select is(public.public_inclusion_proof('batches', 'c9100000-0000-4000-8000-000000000001'), null,
  'a private project''s proof is not readable signed out');
select throws_ok($$select pg_temp.record('batch-7', '7', jsonb_build_array(pg_temp.file(1)))$$,
  '42501', null, 'a signed-out caller cannot record a batch');

reset role;
update public.projects set public_proofs = true where slug = 'batches';
set local role anon;
select is(public.public_inclusion_proof('batches', 'c9100000-0000-4000-8000-000000000001'), pg_temp.file(1),
  'a published milestone''s proof is readable signed out');
select is(public.public_inclusion_proof('batches-other', 'c9100000-0000-4000-8000-000000000001'), null,
  'but not under another project''s slug');

select * from finish();

rollback;
