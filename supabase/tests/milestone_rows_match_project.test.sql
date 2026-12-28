-- ============================================================================
-- qdit — pgTAP
-- supabase/tests/milestone_rows_match_project.test.sql
--
-- Covers 20261228100000_milestone_rows_match_project.sql: an anchor or a
-- review is recorded only under the project its milestone belongs to.
--
-- Run with `supabase test db` against a local stack (`supabase start` first).
-- Everything happens inside one transaction that is rolled back.
-- ============================================================================

begin;

create extension if not exists pgtap with schema extensions;

select plan(4);

insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('a9200000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated',
       'rows-' || n || '@qdit.test', '{"provider":"email","providers":["email"]}',
       jsonb_build_object('full_name', 'Person ' || n, 'username', 'rows_' || n), now(), now()
from generate_series(1, 2) n;

-- Each person owns the project and the milestone with their number.
insert into public.projects (id, owner_id, name, slug)
select ('b9200000-0000-4000-8000-00000000000' || n)::uuid, ('a9200000-0000-4000-8000-00000000000' || n)::uuid, 'Rows ' || n, 'rows-' || n
from generate_series(1, 2) n;
insert into public.milestones (id, project_id, title)
select ('c9200000-0000-4000-8000-00000000000' || n)::uuid, ('b9200000-0000-4000-8000-00000000000' || n)::uuid, 'Milestone ' || n
from generate_series(1, 2) n;

-- Both write to project 2, as its owner.
create function pg_temp.anchor(p_milestone int) returns void language sql as $$
  insert into public.milestone_anchors
    (milestone_id, project_id, action, proof_hash, version, contract_id, tx_hash, signer_address, created_by)
  values (('c9200000-0000-4000-8000-00000000000' || p_milestone)::uuid, 'b9200000-0000-4000-8000-000000000002',
    'submit', repeat('a', 64), 1, 'C', repeat(p_milestone::text, 64), 'G', 'a9200000-0000-4000-8000-000000000002');
$$;
create function pg_temp.review(p_milestone int) returns void language sql as $$
  insert into public.milestone_reviews (milestone_id, project_id, from_status, to_status, reason, reviewer_id)
  values (('c9200000-0000-4000-8000-00000000000' || p_milestone)::uuid, 'b9200000-0000-4000-8000-000000000002',
    'submitted', 'rejected', 'Reason', 'a9200000-0000-4000-8000-000000000002');
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a9200000-0000-4000-8000-000000000002","role":"authenticated"}', true);

select lives_ok('select pg_temp.anchor(2)', 'an anchor is recorded under its milestone''s project');
select lives_ok('select pg_temp.review(2)', 'a review is recorded under its milestone''s project');
select throws_ok('select pg_temp.anchor(1)', '42501', null, 'an anchor is refused under another project');
select throws_ok('select pg_temp.review(1)', '42501', null, 'a review is refused under another project');

select * from finish();
rollback;
