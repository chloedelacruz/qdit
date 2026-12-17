-- ============================================================================
-- qdit — pgTAP
-- supabase/tests/project_invites.test.sql
--
-- Covers 20261217060000_project_invites.sql (WP-2.9): an admin invites an
-- address, the link lets one account in with the role given, and it stops
-- working once used, cancelled, expired, replaced by a resend, or when the
-- person who sent it no longer manages the project.
--
-- Run with `supabase test db` against a local stack (`supabase start` first).
-- Everything happens inside one transaction that is rolled back.
-- ============================================================================

begin;

create extension if not exists pgtap with schema extensions;

select plan(54);


-- ----------------------------------------------------------------------------
-- Fixtures (as postgres)
-- ----------------------------------------------------------------------------

-- u1 owner, u2 admin, u3 member, u4 and u5 in no project.
insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('a6000000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', 'inv-' || name || '@qdit.test',
       '{"provider":"email","providers":["email"]}',
       json_build_object('full_name', initcap(name), 'username', 'inv_' || name)::jsonb, now(), now()
  from (values (1, 'owner'), (2, 'admin'), (3, 'member'), (4, 'guest'), (5, 'other')) as u(n, name);

insert into public.projects (id, owner_id, name, slug)
values ('b6000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001', 'Invite project', 'inv-project');

insert into public.project_members (project_id, user_id, role)
values
  ('b6000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000002', 'admin'),
  ('b6000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000003', 'member');

create function pg_temp.as_user(n int, client text default null) returns void
language sql as $$
  select set_config('role', 'authenticated', true);
  select set_config('request.jwt.claims', json_strip_nulls(json_build_object(
    'sub', 'a6000000-0000-4000-8000-00000000000' || n, 'role', 'authenticated',
    'aud', 'authenticated', 'client_id', client))::text, true);
$$;

create function pg_temp.as_anon() returns void
language sql as $$
  select set_config('role', 'anon', true);
  select set_config('request.jwt.claims', '{"role":"anon"}', true);
$$;

create function pg_temp.as_postgres() returns void
language sql as $$
  select set_config('role', 'postgres', true);
  select set_config('request.jwt.claims', '', true);
$$;

create function pg_temp.hash(p_token text) returns text
language sql immutable as $$ select encode(sha256(convert_to(p_token, 'UTF8')), 'hex') $$;

create function pg_temp.invite(p_email text, p_token text, p_role public.member_role default 'member') returns uuid
language sql as $$
  select public.create_project_invite('b6000000-0000-4000-8000-000000000001', p_email, p_role, pg_temp.hash(p_token));
$$;

-- Reads past RLS, whoever the session is.
create function pg_temp.invite_id(p_email text) returns uuid
language sql security definer as $$
  select id from public.project_invites where email = p_email order by cancelled_at desc nulls first limit 1;
$$;

create function pg_temp.resend(p_email text, p_token text) returns text
language sql as $$
  select r.email || ' ' || r.role from public.resend_project_invite(pg_temp.invite_id(p_email), pg_temp.hash(p_token)) r;
$$;

create function pg_temp.state(p_token text) returns text
language sql as $$ select public.project_invite_by_token(p_token) ->> 'state' $$;

-- Reads past RLS, whoever the session is.
create function pg_temp.role_of(n int) returns text
language sql security definer as $$
  select role::text from public.project_members
   where project_id = 'b6000000-0000-4000-8000-000000000001'
     and user_id = ('a6000000-0000-4000-8000-00000000000' || n)::uuid;
$$;


-- ----------------------------------------------------------------------------
-- 1. Who may invite, and what
-- ----------------------------------------------------------------------------

select pg_temp.as_user(3);
select throws_ok($$ select pg_temp.invite('new@example.com', 't-denied') $$, '42501',
  'Not authorized to invite people to this project.', 'a member who is not an admin cannot invite');

select pg_temp.as_user(4);
select throws_ok($$ select pg_temp.invite('new@example.com', 't-denied') $$, '42501', null,
  '... nor can someone outside the project');

select pg_temp.as_anon();
select throws_ok($$ select pg_temp.invite('new@example.com', 't-denied') $$, '42501', null,
  '... nor can a signed-out caller');

select pg_temp.as_user(1, '9b8a7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d');
select throws_ok($$ select pg_temp.invite('new@example.com', 't-denied') $$, '42501',
  'Apps connected through OAuth cannot do this.', '... nor can an app acting for the owner');

select pg_temp.as_user(2);
select throws_ok($$ select pg_temp.invite('new@example.com', 't-denied', 'owner') $$, '22023', null,
  'nobody is invited as an owner');
select throws_ok($$ select pg_temp.invite('not an address', 't-denied') $$, '22023', null,
  'an invite needs an email address');
select lives_ok($$ select pg_temp.invite('  New@Example.com ', 't-new', 'viewer') $$,
  'an admin invites an address nobody has registered');
select lives_ok($$ select pg_temp.invite('inv-guest@qdit.test', 't-guest') $$,
  'an address with an account gets the same answer');
select throws_ok($$ select pg_temp.invite('new@example.com', 't-again') $$, '23505', null,
  'a second open invite to one address is refused');


-- ----------------------------------------------------------------------------
-- 2. Who may read it
-- ----------------------------------------------------------------------------

select results_eq(
  $$ select email, role::text from public.project_invites order by email $$,
  $$ values ('inv-guest@qdit.test', 'member'), ('new@example.com', 'viewer') $$,
  'an admin sees the open invites, addresses normalised');
select throws_ok($$ select token_hash from public.project_invites $$, '42501', null,
  '... but never the hash of a link');
select throws_ok(
  $$ insert into public.project_invites (project_id, email, role, token_hash, expires_at)
     values ('b6000000-0000-4000-8000-000000000001', 'x@example.com', 'admin', repeat('a', 64), now() + interval '1 year') $$,
  '42501', null, '... and cannot write one directly');
select throws_ok($$ update public.project_invites set expires_at = now() + interval '1 year' $$, '42501', null,
  '... or change one');
select throws_ok($$ select * from public.project_invite_sends $$, '42501', null,
  'the send counter is not readable');

select pg_temp.as_user(3);
select is_empty($$ select id from public.project_invites $$, 'a member who is not an admin sees no invites');
select pg_temp.as_user(1, '9b8a7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d');
select is_empty($$ select id from public.project_invites $$, 'an app sees none either');

select pg_temp.as_anon();
select is(public.project_invite_by_token('t-new') - 'expires_at',
  '{"state":"open","project_name":"Invite project","role":"viewer","inviter_name":"Admin"}'::jsonb,
  'the link tells a signed-out visitor who invited them to what, and not the address');
select is(public.project_invite_by_token('t-nope'), null, 'a made-up link tells nothing');
select throws_ok($$ select public.accept_project_invite('t-new') $$, '42501', null,
  'a signed-out visitor cannot accept');


-- ----------------------------------------------------------------------------
-- 3. Accepting
-- ----------------------------------------------------------------------------

select pg_temp.as_user(4, '9b8a7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d');
select throws_ok($$ select public.accept_project_invite('t-new') $$, '42501',
  'Apps connected through OAuth cannot do this.', 'an app cannot accept for its user');

select pg_temp.as_user(3);
select is(public.accept_project_invite('t-new'), 'inv-project', 'someone already in the project is taken to it');
select is(pg_temp.role_of(3), 'member', '... with the role they had');
select is(pg_temp.state('t-new'), 'open', '... and the invite is still there for its recipient');

select pg_temp.as_user(4);
select throws_ok($$ select public.accept_project_invite('t-nope') $$, 'P0002', null, 'a made-up link lets nobody in');
select is(public.accept_project_invite('t-new'), 'inv-project',
  'an account with another address can use the link it was given');
select is(pg_temp.role_of(4), 'viewer', '... and gets the role on the invite');
select is(pg_temp.state('t-new'), 'accepted', 'the invite is used up');

select pg_temp.as_user(5);
select throws_ok($$ select public.accept_project_invite('t-new') $$, '55000', 'This invite is accepted.',
  'nobody else can use the same link');
select is(pg_temp.role_of(5), null, '... and they are not in the project');


-- ----------------------------------------------------------------------------
-- 4. Sending again
-- ----------------------------------------------------------------------------

select pg_temp.as_user(3);
select throws_ok($$ select pg_temp.resend('inv-guest@qdit.test', 't-x') $$, 'P0002', 'No such invite.',
  'a member who is not an admin cannot resend, or learn that the invite exists');

select pg_temp.as_user(1);
select throws_ok($$ select pg_temp.resend('inv-guest@qdit.test', 't-x') $$, '55P03', null,
  'an invite is not sent twice within a minute');

select pg_temp.as_postgres();
update public.project_invites
   set sent_at = now() - interval '20 days', expires_at = now() - interval '6 days'
 where email = 'inv-guest@qdit.test';
select is(pg_temp.state('t-guest'), 'expired', 'an invite runs out');

select pg_temp.as_user(5);
select throws_ok($$ select public.accept_project_invite('t-guest') $$, '55000', 'This invite is expired.',
  '... and cannot be accepted then');

select pg_temp.as_user(1);
select is(pg_temp.resend('inv-guest@qdit.test', 't-guest-2'), 'inv-guest@qdit.test member',
  'an admin sends an expired invite again');
select is(pg_temp.state('t-guest'), null, 'the old link stops working');
select is(pg_temp.state('t-guest-2'), 'open', 'the new one works');
select throws_ok($$ select pg_temp.resend('new@example.com', 't-x') $$, '55000', null,
  'an accepted invite cannot be sent again');


-- ----------------------------------------------------------------------------
-- 5. Cancelling
-- ----------------------------------------------------------------------------

select pg_temp.as_user(3);
select throws_ok($$ select public.cancel_project_invite(pg_temp.invite_id('inv-guest@qdit.test')) $$,
  'P0002', null, 'a member who is not an admin cannot cancel');

select pg_temp.as_user(2);
select lives_ok($$ select public.cancel_project_invite(pg_temp.invite_id('inv-guest@qdit.test')) $$,
  'an admin cancels an invite');
select lives_ok($$ select public.cancel_project_invite(pg_temp.invite_id('inv-guest@qdit.test')) $$,
  '... and twice is harmless');
select is(pg_temp.state('t-guest-2'), 'cancelled', 'its link says so');
select throws_ok($$ select public.cancel_project_invite(pg_temp.invite_id('new@example.com')) $$,
  '55000', null, 'an accepted invite cannot be cancelled');

select pg_temp.as_user(5);
select throws_ok($$ select public.accept_project_invite('t-guest-2') $$, '55000', 'This invite is cancelled.',
  'a cancelled link lets nobody in');

select pg_temp.as_user(2);
select lives_ok($$ select pg_temp.invite('inv-guest@qdit.test', 't-guest-3') $$, 'the address can be invited afresh');


-- ----------------------------------------------------------------------------
-- 6. An invite is only as good as the sender's right to send it
-- ----------------------------------------------------------------------------

select lives_ok($$ select pg_temp.invite('back-door@example.com', 't-door', 'admin') $$,
  'an admin leaves an invite open');

select pg_temp.as_postgres();
delete from public.project_members where user_id = 'a6000000-0000-4000-8000-000000000002';
select is(pg_temp.state('t-door'), 'withdrawn', 'removing that admin closes it');

select pg_temp.as_user(2);
select throws_ok($$ select public.accept_project_invite('t-door') $$, '55000', null,
  '... so they cannot use it to get back in');

select pg_temp.as_user(1);
select lives_ok($$ select pg_temp.invite('back-door@example.com', 't-fresh') $$, 'the owner can invite that address');
select is(pg_temp.state('t-door'), 'cancelled', '... which ends the old invite');


-- ----------------------------------------------------------------------------
-- 7. The daily limit, and the email lookup
-- ----------------------------------------------------------------------------

select pg_temp.as_postgres();
delete from public.project_invite_sends;
insert into public.project_invite_sends (sender_id, sent_at)
select 'a6000000-0000-4000-8000-000000000001', now() - interval '1 hour' from generate_series(1, 49);
insert into public.project_invite_sends (sender_id, sent_at)
select 'a6000000-0000-4000-8000-000000000001', now() - interval '2 days' from generate_series(1, 10);

select pg_temp.as_user(1);
select lives_ok($$ select pg_temp.invite('fifty@example.com', 't-50') $$, 'the 50th invite of the day goes out');
select throws_ok($$ select pg_temp.invite('fifty-one@example.com', 't-51') $$, '54000', null, 'the 51st is refused');
select is(pg_temp.state('t-51'), null, '... and leaves no invite behind');

select throws_ok(
  $$ select public.add_project_member_by_email('b6000000-0000-4000-8000-000000000001', 'inv-other@qdit.test', 'member') $$,
  '42501', null, 'the owner can no longer ask whether an address has an account');

select pg_temp.as_postgres();
select lives_ok($$ delete from public.projects where id = 'b6000000-0000-4000-8000-000000000001' $$,
  'a project with invites can be deleted');


select * from finish();
rollback;
