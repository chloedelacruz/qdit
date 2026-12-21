-- ============================================================================
-- qdit — pgTAP
-- supabase/tests/anchor_approval_counts.test.sql
--
-- Covers 20261221030000_anchor_approval_counts.sql (QDIT-85, WP-4.10): a v2
-- row (approval counts set) carries a proof hash on every action, a v1 row
-- keeps the old rule, and the two counts come as a pair.
--
-- Run with `supabase test db` against a local stack (`supabase start` first).
-- Everything happens inside one transaction that is rolled back.
-- ============================================================================

begin;

create extension if not exists pgtap with schema extensions;

select plan(13);

insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', 'a8500000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
   'approval-counts@qdit.test', '{"provider":"email","providers":["email"]}', '{"full_name":"Owner","username":"approval_counts"}', now(), now());

insert into public.projects (id, owner_id, name, slug, chain_version)
values ('b8500000-0000-4000-8000-000000000001', 'a8500000-0000-4000-8000-000000000001', 'Approval counts', 'approval-counts', 2);

insert into public.milestones (id, project_id, title)
values ('c8500000-0000-4000-8000-000000000001', 'b8500000-0000-4000-8000-000000000001', 'First');

-- One helper per shape keeps each assertion to the column under test.
create function pg_temp.anchor(
  p_action public.anchor_action, p_hash text, p_needed integer, p_count integer, p_tx text,
  p_approved boolean default null
) returns void language sql as $$
  insert into public.milestone_anchors
    (milestone_id, project_id, action, proof_hash, version, contract_id, tx_hash, signer_address,
     approvals_needed, approvals_count, approved_on_chain)
  values
    ('c8500000-0000-4000-8000-000000000001', 'b8500000-0000-4000-8000-000000000001', p_action, p_hash, 1,
     'CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB', p_tx,
     'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7', p_needed, p_count,
     coalesce(p_approved, case when p_needed is null then null else false end))
$$;

-- v2 rows
select lives_ok($$select pg_temp.anchor('submit', repeat('a', 64), 2, 0, repeat('1', 64))$$,
  'a v2 submit with a hash is accepted');
select lives_ok($$select pg_temp.anchor('approve', repeat('a', 64), 2, 1, repeat('2', 64))$$,
  'a v2 approval with a hash is accepted');
select lives_ok($$select pg_temp.anchor('reject', repeat('a', 64), 2, 1, repeat('3', 64))$$,
  'a v2 rejection with a hash is accepted');
select throws_ok($$select pg_temp.anchor('approve', null, 2, 1, repeat('4', 64))$$,
  '23514', null, 'a v2 approval without a hash is refused');
select lives_ok($$select pg_temp.anchor('approve', repeat('a', 64), 1, 2, repeat('5', 64))$$,
  'a count above a since-lowered threshold is accepted');

-- v1 rows keep the old rule
select lives_ok($$select pg_temp.anchor('submit', repeat('b', 64), null, null, repeat('6', 64))$$,
  'a v1 submit with a hash is still accepted');
select throws_ok($$select pg_temp.anchor('approve', repeat('b', 64), null, null, repeat('7', 64))$$,
  '23514', null, 'a v1 approval with a hash is still refused');
select throws_ok($$select pg_temp.anchor('submit', null, null, null, repeat('8', 64))$$,
  '23514', null, 'a v1 submit without a hash is still refused');

-- The pair and its range
select throws_ok($$select pg_temp.anchor('submit', repeat('c', 64), 2, null, repeat('9', 64))$$,
  '23514', null, 'a threshold without a count is refused');
select throws_ok($$select pg_temp.anchor('submit', repeat('c', 64), 0, 0, repeat('a', 64))$$,
  '23514', null, 'a threshold of 0 is refused');
select throws_ok($$select pg_temp.anchor('submit', repeat('c', 64), 2, -1, repeat('b', 64))$$,
  '23514', null, 'a negative count is refused');
select lives_ok($$select pg_temp.anchor('approve', repeat('a', 64), 2, 2, repeat('c', 64), true)$$,
  'a v2 approval that reached Approved is accepted');
select throws_ok($$
  insert into public.milestone_anchors
    (milestone_id, project_id, action, proof_hash, version, contract_id, tx_hash, signer_address,
     approvals_needed, approvals_count)
  values ('c8500000-0000-4000-8000-000000000001', 'b8500000-0000-4000-8000-000000000001', 'approve',
          repeat('a', 64), 1, 'CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB', repeat('d', 64),
          'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7', 2, 1)$$,
  '23514', null, 'counts without the status are refused');

select * from finish();

rollback;
