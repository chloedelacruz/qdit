-- ============================================================================
-- qdit — Stellar Builder Task Hub
-- 20261228110000_milestone_batches.sql
--
-- QDIT-91 (WP-4.10): batches anchored with milestone_proof_v2's anchor_batch.
--
--   milestone_batches       one row per anchor_batch transaction
--   milestone_batch_proofs  one qdit-inclusion-proof/v2 file per milestone in it
--
-- Both are append only, like public.milestone_anchors, and for the same reason:
-- a row points at a ledger entry, and the ledger is authoritative.
--
-- record_milestone_batch() writes a batch and its proofs together, so a batch
-- never exists without them. public_inclusion_proof() is the only way in for a
-- signed-out caller, under the rule public_milestone_proof() already applies.
-- ============================================================================

create table public.milestone_batches (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null references public.projects (id) on delete cascade,
  -- The id passed to anchor_batch. The contract allows 64 bytes.
  batch_id       text not null check (octet_length(batch_id) between 1 and 64),
  root           text not null check (root ~ '^[0-9a-f]{64}$'),
  leaf_count     integer not null check (leaf_count between 1 and 65536),
  contract_id    text not null,
  network        public.stellar_network not null default 'testnet',
  tx_hash        text not null check (tx_hash ~ '^[0-9a-f]{64}$'),
  ledger         bigint not null,
  -- Read from the submitted transaction, never from profiles.wallet_address.
  signer_address text not null,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),

  constraint milestone_batches_tx_hash_unique unique (tx_hash),
  constraint milestone_batches_batch_id_unique unique (project_id, batch_id),
  -- Lets a proof row be tied to a batch of its own project.
  constraint milestone_batches_id_project_unique unique (id, project_id)
);

comment on table public.milestone_batches is
  'Append-only log of milestone_proof_v2 anchor_batch transactions. The ledger, not this table, is authoritative.';

create table public.milestone_batch_proofs (
  batch_id     uuid not null,
  milestone_id uuid not null references public.milestones (id) on delete cascade,
  project_id   uuid not null,
  -- The qdit-inclusion-proof/v2 file (docs/merkle/SPEC.md, section 7).
  proof        jsonb not null,
  created_at   timestamptz not null default now(),

  primary key (batch_id, milestone_id),
  foreign key (batch_id, project_id)
    references public.milestone_batches (id, project_id) on delete cascade,
  -- coalesce, because a check that comes out null passes.
  constraint milestone_batch_proofs_names_its_row check (coalesce(
    proof ->> 'format' = 'qdit-inclusion-proof/v2'
    and proof ->> 'milestone_id' = milestone_id::text
    and proof ->> 'project_id' = project_id::text,
    false
  ))
);

comment on table public.milestone_batch_proofs is
  'One qdit-inclusion-proof/v2 file per milestone in a batch. Append only.';

create index milestone_batches_created_by_idx on public.milestone_batches (created_by);
create index milestone_batch_proofs_milestone_id_idx on public.milestone_batch_proofs (milestone_id);
create index milestone_batch_proofs_project_id_idx on public.milestone_batch_proofs (project_id);


-- ----------------------------------------------------------------------------
-- Row Level Security: the milestone_anchors rules. No UPDATE and no DELETE
-- policy, and nothing read or written by an OAuth client (20261024110000): no
-- /api/v1 answer is built from these tables.
-- ----------------------------------------------------------------------------

alter table public.milestone_batches enable row level security;
alter table public.milestone_batch_proofs enable row level security;

create policy "milestone_batches: read as member"
  on public.milestone_batches for select to authenticated
  using (public.is_project_member(project_id, 'viewer'));

create policy "milestone_batches: insert as member"
  on public.milestone_batches for insert to authenticated
  with check (
    public.is_project_member(project_id, 'member')
    and created_by = (select auth.uid())
  );

create policy "milestone_batch_proofs: read as member"
  on public.milestone_batch_proofs for select to authenticated
  using (public.is_project_member(project_id, 'viewer'));

-- The milestone has to be the project's own, or a member of one project could
-- attach a proof to another project's milestone.
create policy "milestone_batch_proofs: insert as member"
  on public.milestone_batch_proofs for insert to authenticated
  with check (
    public.is_project_member(project_id, 'member')
    and exists (
      select 1 from public.milestones m
      where m.id = milestone_id
        and m.project_id = milestone_batch_proofs.project_id
    )
  );

create policy "milestone_batches: no read by oauth clients"
  on public.milestone_batches as restrictive for select to public
  using (((select auth.jwt()) ->> 'client_id') is null);
create policy "milestone_batches: no insert by oauth clients"
  on public.milestone_batches as restrictive for insert to public
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy "milestone_batches: no update by oauth clients"
  on public.milestone_batches as restrictive for update to public
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy "milestone_batches: no delete by oauth clients"
  on public.milestone_batches as restrictive for delete to public
  using (((select auth.jwt()) ->> 'client_id') is null);

create policy "milestone_batch_proofs: no read by oauth clients"
  on public.milestone_batch_proofs as restrictive for select to public
  using (((select auth.jwt()) ->> 'client_id') is null);
create policy "milestone_batch_proofs: no insert by oauth clients"
  on public.milestone_batch_proofs as restrictive for insert to public
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy "milestone_batch_proofs: no update by oauth clients"
  on public.milestone_batch_proofs as restrictive for update to public
  using (((select auth.jwt()) ->> 'client_id') is null)
  with check (((select auth.jwt()) ->> 'client_id') is null);
create policy "milestone_batch_proofs: no delete by oauth clients"
  on public.milestone_batch_proofs as restrictive for delete to public
  using (((select auth.jwt()) ->> 'client_id') is null);


-- ----------------------------------------------------------------------------
-- record_milestone_batch: a batch and all its proofs, or neither.
-- SECURITY INVOKER, so the policies above decide who may.
-- ----------------------------------------------------------------------------

create function public.record_milestone_batch(
  p_project_id     uuid,
  p_batch_id       text,
  p_root           text,
  p_contract_id    text,
  p_network        public.stellar_network,
  p_tx_hash        text,
  p_ledger         bigint,
  p_signer_address text,
  p_proofs         jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.milestone_batches
    (project_id, batch_id, root, leaf_count, contract_id, network, tx_hash, ledger, signer_address, created_by)
  values
    (p_project_id, p_batch_id, p_root, jsonb_array_length(p_proofs), p_contract_id, p_network, p_tx_hash,
     p_ledger, p_signer_address, (select auth.uid()))
  returning id into v_id;

  insert into public.milestone_batch_proofs (batch_id, milestone_id, project_id, proof)
  select v_id, (file ->> 'milestone_id')::uuid, p_project_id, file
  from jsonb_array_elements(p_proofs) as file;

  return v_id;
end;
$$;

revoke all on function public.record_milestone_batch(uuid, text, text, text, public.stellar_network, text, bigint, text, jsonb)
  from public, anon;
grant execute on function public.record_milestone_batch(uuid, text, text, text, public.stellar_network, text, bigint, text, jsonb)
  to authenticated;


-- ----------------------------------------------------------------------------
-- public_inclusion_proof: a published milestone's proof file, or null.
-- ----------------------------------------------------------------------------

create function public.public_inclusion_proof(p_slug text, p_milestone_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select b.proof
  from public.milestone_batch_proofs b
  join public.milestones m on m.id = b.milestone_id and m.project_id = b.project_id
  join public.projects p on p.id = m.project_id
  where p.slug = p_slug
    and m.id = p_milestone_id
    and p.public_proofs
  order by b.created_at
  limit 1;
$$;

comment on function public.public_inclusion_proof(text, uuid) is
  'The qdit-inclusion-proof/v2 file of one published milestone, for callers with no account. Null unless projects.public_proofs is true and the milestone is in a batch.';

revoke all on function public.public_inclusion_proof(text, uuid) from public;
grant execute on function public.public_inclusion_proof(text, uuid) to anon, authenticated;
