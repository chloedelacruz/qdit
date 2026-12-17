-- ============================================================================
-- qdit — Stellar Builder Task Hub
-- 20261217060000_project_invites.sql
--
-- Inviting someone who has no qdit account yet (WP-2.9).
--
-- ---------------------------------------------------------------------------
-- WHAT THIS FIXES
-- ---------------------------------------------------------------------------
-- The three add_project_member_by_* functions only reach people who already
-- have an account. Testers read "no account found" as a dead end, and one did
-- a whole team's work from their own account because of it.
--
-- An invite is a row. It can be listed, sent again and cancelled, and it waits
-- for the person to make an account.
--
-- ---------------------------------------------------------------------------
-- THE LINK IS THE PROOF, NOT THE EMAIL ADDRESS
-- ---------------------------------------------------------------------------
-- qdit does not verify the address an account registers with: registration
-- proves a wallet, and the account is created with its email already marked
-- confirmed. "Whoever registered with the invited address" is therefore
-- anybody who cared to type it, and matching on it would hand out membership.
--
-- What proves the invite is the secret in the link, which went to that inbox
-- or was passed on by an admin. Any account may use it, once. The row keeps
-- who did.
--
-- The secret is made by the app and only its SHA-256 is stored, so reading this
-- table, or a backup of it, does not let anyone into a project. It also means
-- a lost link cannot be shown again: sending again makes a new one, and the
-- old one stops working.
--
-- ---------------------------------------------------------------------------
-- WHAT AN ADMIN CAN NO LONGER ASK
-- ---------------------------------------------------------------------------
-- 20260810034700_member_invite_by_email.sql said: "If email delivery is ever
-- added, invert this: send an invitation to any address and stop answering the
-- existence question at all." Section 7 does that. An address now always gets
-- an invite, whether or not an account uses it.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Invites
-- ----------------------------------------------------------------------------

create table public.project_invites (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.projects (id) on delete cascade,
  -- Where it was sent, for the list. Never used to decide who may accept.
  email        text not null check (email = lower(btrim(email)) and char_length(email) between 3 and 320),
  role         public.member_role not null check (role <> 'owner'),
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- Whoever sent it last. An invite is only as good as this person's right to
  -- give it: see project_invite_state().
  invited_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz not null default now(),
  expires_at   timestamptz not null,
  accepted_at  timestamptz,
  accepted_by  uuid references auth.users (id) on delete set null,
  cancelled_at timestamptz,
  constraint project_invites_one_ending check (accepted_at is null or cancelled_at is null)
);

comment on table public.project_invites is
  'An invitation to join a project, for someone who may have no account yet. Written only by the functions in this migration.';
comment on column public.project_invites.token_hash is
  'SHA-256 of the secret in the link. Not readable by clients, and the secret itself is never stored.';

-- One open invite per address and project, so inviting twice is a resend.
create unique index project_invites_open_key
  on public.project_invites (project_id, email)
  where accepted_at is null and cancelled_at is null;

alter table public.project_invites enable row level security;

create policy "project_invites: read as admin"
  on public.project_invites
  for select
  to authenticated
  using (public.is_project_member(project_id, 'admin'));

-- D-03: an app never sees who was invited. No policy permits a write to begin
-- with; the write guards keep that true for apps if one is ever added.
create policy "project_invites: no select by oauth clients"
  on public.project_invites
  as restrictive
  for select
  to public
  using (((select auth.jwt()) ->> 'client_id') is null);

create policy "project_invites: no insert by oauth clients"
  on public.project_invites
  as restrictive
  for insert
  to public
  with check (((select auth.jwt()) ->> 'client_id') is null);

create policy "project_invites: no update by oauth clients"
  on public.project_invites
  as restrictive
  for update
  to public
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);

create policy "project_invites: no delete by oauth clients"
  on public.project_invites
  as restrictive
  for delete
  to public
  using (((select auth.jwt()) ->> 'client_id') is null);

-- Columns rather than the table, so that token_hash stays out of reach.
revoke all on public.project_invites from public, anon, authenticated;
grant select (id, project_id, email, role, invited_by, created_at, sent_at, expires_at, accepted_at, accepted_by, cancelled_at)
  on public.project_invites to authenticated;


-- ----------------------------------------------------------------------------
-- 2. Sends
--
-- An invite is an email to an address of the caller's choosing, from qdit's
-- domain. Without a limit that is a way to mail strangers. The count is kept
-- here and not read from project_invites, because deleting a project deletes
-- its invites and would reset it.
-- ----------------------------------------------------------------------------

create table public.project_invite_sends (
  id        bigint generated always as identity primary key,
  sender_id uuid not null references auth.users (id) on delete cascade,
  sent_at   timestamptz not null default now()
);

comment on table public.project_invite_sends is
  'One row per invite sent or sent again, for the daily limit. No client reads or writes it.';

create index project_invite_sends_sender_idx
  on public.project_invite_sends (sender_id, sent_at desc);

alter table public.project_invite_sends enable row level security;

create policy "project_invite_sends: no select by oauth clients"
  on public.project_invite_sends
  as restrictive
  for select
  to public
  using (((select auth.jwt()) ->> 'client_id') is null);

create policy "project_invite_sends: no insert by oauth clients"
  on public.project_invite_sends
  as restrictive
  for insert
  to public
  with check (((select auth.jwt()) ->> 'client_id') is null);

create policy "project_invite_sends: no update by oauth clients"
  on public.project_invite_sends
  as restrictive
  for update
  to public
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);

create policy "project_invite_sends: no delete by oauth clients"
  on public.project_invite_sends
  as restrictive
  for delete
  to public
  using (((select auth.jwt()) ->> 'client_id') is null);

revoke all on public.project_invite_sends from public, anon, authenticated;

-- Counts one send for the caller, or refuses it.
create or replace function public.count_project_invite_send()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sender uuid := (select auth.uid());
begin
  -- One at a time per sender, or parallel calls would all read the same count.
  perform pg_advisory_xact_lock(hashtextextended('project_invite_sends:' || v_sender::text, 0));

  delete from public.project_invite_sends
   where sender_id = v_sender and sent_at < now() - interval '1 day';

  if (select count(*) from public.project_invite_sends where sender_id = v_sender) >= 50 then
    raise exception 'You can send 50 invites a day. Try again tomorrow.'
      using errcode = '54000';
  end if;

  insert into public.project_invite_sends (sender_id) values (v_sender);
end;
$$;

revoke all on function public.count_project_invite_send() from public, anon, authenticated;


-- ----------------------------------------------------------------------------
-- 3. What state an invite is in
--
-- 'withdrawn' is the case worth explaining. An admin who is removed may have
-- an open invite, and its link in a drawer; honouring it would let them back
-- in as an admin. So an invite counts only while the person who sent it could
-- still send it. Another admin sending it again makes it theirs, and good.
-- ----------------------------------------------------------------------------

create or replace function public.project_invite_state(p_invite public.project_invites)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_invite.accepted_at is not null then 'accepted'
    when p_invite.cancelled_at is not null then 'cancelled'
    when not exists (
      select 1
        from public.project_members pm
       where pm.project_id = p_invite.project_id
         and pm.user_id = p_invite.invited_by
         and public.member_role_rank(pm.role) >= public.member_role_rank('admin')
    ) then 'withdrawn'
    when p_invite.expires_at <= now() then 'expired'
    else 'open'
  end;
$$;

revoke all on function public.project_invite_state(public.project_invites) from public, anon, authenticated;


-- ----------------------------------------------------------------------------
-- 4. Sending, sending again, cancelling
--
-- The first two steps are the ones every member function has: no OAuth client,
-- then the caller must be an admin of that project, before anything is read.
-- ----------------------------------------------------------------------------

create or replace function public.create_project_invite(
  p_project_id uuid,
  p_email      text,
  p_role       public.member_role,
  p_token_hash text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_id    uuid;
begin
  perform public.assert_first_party_session();

  if not public.is_project_member(p_project_id, 'admin') then
    raise exception 'Not authorized to invite people to this project.' using errcode = '42501';
  end if;

  if p_role = 'owner' then
    raise exception 'Ownership is transferred, not granted.' using errcode = '22023';
  end if;

  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'That is not an email address.' using errcode = '22023';
  end if;

  -- An invite nobody can use any more must not block a new one.
  update public.project_invites i
     set cancelled_at = now()
   where i.project_id = p_project_id
     and i.email = v_email
     and public.project_invite_state(i) in ('expired', 'withdrawn');

  -- 23505 from project_invites_open_key when one is already open.
  insert into public.project_invites (project_id, email, role, token_hash, invited_by, expires_at)
  values (p_project_id, v_email, p_role, p_token_hash, (select auth.uid()), now() + interval '14 days')
  returning id into v_id;

  -- Last, so a refused invite is not counted as one sent.
  perform public.count_project_invite_send();

  return v_id;
end;
$$;

comment on function public.create_project_invite(uuid, text, public.member_role, text) is
  'SECURITY DEFINER. Opens an invite for 14 days. Says nothing about whether an account uses the address. 42501 not an admin, 22023 bad input, 23505 already invited, 54000 daily limit.';


create or replace function public.resend_project_invite(p_invite_id uuid, p_token_hash text)
returns table (project_id uuid, email text, role public.member_role)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_invite public.project_invites;
begin
  perform public.assert_first_party_session();

  select * into v_invite from public.project_invites i where i.id = p_invite_id for update;

  -- One answer for "no such invite" and "not yours to see".
  if v_invite.id is null or not public.is_project_member(v_invite.project_id, 'admin') then
    raise exception 'No such invite.' using errcode = 'P0002';
  end if;

  if v_invite.accepted_at is not null or v_invite.cancelled_at is not null then
    raise exception 'That invite is already closed.' using errcode = '55000';
  end if;

  if v_invite.sent_at > now() - interval '1 minute' then
    raise exception 'That invite was sent less than a minute ago.' using errcode = '55P03';
  end if;

  perform public.count_project_invite_send();

  update public.project_invites i
     set token_hash = p_token_hash,
         invited_by = (select auth.uid()),
         sent_at    = now(),
         expires_at = now() + interval '14 days'
   where i.id = p_invite_id;

  return query select v_invite.project_id, v_invite.email, v_invite.role;
end;
$$;

comment on function public.resend_project_invite(uuid, text) is
  'SECURITY DEFINER. Replaces the link of an open or expired invite, so the old one stops working, and starts 14 days over. P0002 no such invite, 55000 closed, 55P03 sent under a minute ago, 54000 daily limit.';


create or replace function public.cancel_project_invite(p_invite_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_invite public.project_invites;
begin
  perform public.assert_first_party_session();

  select * into v_invite from public.project_invites i where i.id = p_invite_id for update;

  if v_invite.id is null or not public.is_project_member(v_invite.project_id, 'admin') then
    raise exception 'No such invite.' using errcode = 'P0002';
  end if;

  -- Said rather than ignored: the person is in, and cancelling won't undo it.
  if v_invite.accepted_at is not null then
    raise exception 'That invite was already accepted.' using errcode = '55000';
  end if;

  update public.project_invites i
     set cancelled_at = coalesce(i.cancelled_at, now())
   where i.id = p_invite_id;
end;
$$;

comment on function public.cancel_project_invite(uuid) is
  'SECURITY DEFINER. Closes an open invite, so its link stops working. P0002 no such invite, 55000 already accepted.';


-- ----------------------------------------------------------------------------
-- 5. Reading an invite from its link
--
-- For anon too: the reader may have no account yet. Holding the secret is what
-- entitles them, and an unknown one gets null. The invited address is left out,
-- as a forwarded link should not disclose it.
-- ----------------------------------------------------------------------------

create or replace function public.project_invite_by_token(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'state', public.project_invite_state(i),
    'project_name', p.name,
    'role', i.role,
    'inviter_name', (select coalesce(nullif(btrim(pr.display_name), ''), pr.username)
                       from public.profiles pr where pr.id = i.invited_by),
    'expires_at', i.expires_at
  )
  from public.project_invites i
  join public.projects p on p.id = i.project_id
  where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
$$;

comment on function public.project_invite_by_token(text) is
  'SECURITY DEFINER, anon. What the invite page shows to whoever holds the link, or null. Leaves out the invited address.';


-- ----------------------------------------------------------------------------
-- 6. Accepting
-- ----------------------------------------------------------------------------

create or replace function public.accept_project_invite(p_token text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_invite public.project_invites;
  v_slug   text;
  v_state  text;
begin
  perform public.assert_first_party_session();

  if v_user is null then
    raise exception 'Sign in to accept an invite.' using errcode = '42501';
  end if;

  -- Locked, so two people racing on one link cannot both get in.
  select * into v_invite
    from public.project_invites i
   where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
     for update;

  if v_invite.id is null then
    raise exception 'No such invite.' using errcode = 'P0002';
  end if;

  select p.slug into v_slug from public.projects p where p.id = v_invite.project_id;

  -- Already in: take them there. The invite stays open for whoever it was
  -- meant for. An admin checking their own link must not use it up, and an
  -- invite must not change a role somebody already has.
  if exists (
    select 1 from public.project_members pm
     where pm.project_id = v_invite.project_id and pm.user_id = v_user
  ) then
    return v_slug;
  end if;

  v_state := public.project_invite_state(v_invite);
  if v_state <> 'open' then
    raise exception 'This invite is %.', v_state using errcode = '55000';
  end if;

  insert into public.project_members (project_id, user_id, role)
  values (v_invite.project_id, v_user, v_invite.role);

  update public.project_invites i
     set accepted_at = now(), accepted_by = v_user
   where i.id = v_invite.id;

  return v_slug;
end;
$$;

comment on function public.accept_project_invite(text) is
  'SECURITY DEFINER. Adds the caller to the project with the role on the invite, once, and returns the project slug. A member already gets the slug and the invite stays open. P0002 no such invite, 55000 no longer open.';


-- ----------------------------------------------------------------------------
-- 7. Grants
-- ----------------------------------------------------------------------------

revoke all on function public.create_project_invite(uuid, text, public.member_role, text) from public, anon;
revoke all on function public.resend_project_invite(uuid, text) from public, anon;
revoke all on function public.cancel_project_invite(uuid) from public, anon;
revoke all on function public.accept_project_invite(text) from public, anon;
revoke all on function public.project_invite_by_token(text) from public;

grant execute on function public.create_project_invite(uuid, text, public.member_role, text) to authenticated;
grant execute on function public.resend_project_invite(uuid, text) to authenticated;
grant execute on function public.cancel_project_invite(uuid) to authenticated;
grant execute on function public.accept_project_invite(text) to authenticated;
grant execute on function public.project_invite_by_token(text) to anon, authenticated;

-- Adding by email answered "does this address have an account?". The app sends
-- an invite instead, so nobody signed in needs it. service_role keeps it.
revoke execute on function
  public.add_project_member_by_email(uuid, text, public.member_role) from authenticated;
