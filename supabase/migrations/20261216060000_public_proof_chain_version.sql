-- ============================================================================
-- qdit — Stellar Builder Task Hub
-- 20261216060000_public_proof_chain_version.sql
--
-- QDIT-81 (WP-4.10): the public proof page reads a v2 project's roster,
-- threshold and approvals from milestone_proof_v2, and needs two things for
-- it: that the project is on v2, and the id it is registered under.
--
-- public_milestone_proof() adds chainVersion and projectId for a project with
-- chain_version 2. The id is already public there: registering puts it on the
-- ledger. A v1 project's answer is unchanged, key for key.
--
-- The rest of the body is 20261026120000_doqtri_origin_doc_url_check.sql's.
-- Signature and grants are unchanged.
-- ============================================================================

create or replace function public.public_milestone_proof(
  p_slug         text,
  p_milestone_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'projectName',  p.name,
    'projectSlug',  p.slug,
    'milestoneId',  m.id,
    'title',        m.title,
    'status',       m.status,
    'dueDate',      m.due_date,
    'network',      p.chain_network,
    'contractId',   p.chain_contract_id,
    'registeredTx', p.chain_registered_tx,
    'ownerAddress', p.chain_owner_address,

    -- Every anchor, oldest first: the sequence is the story a funder is being
    -- shown — submitted, rejected, resubmitted, approved — and each entry names
    -- the transaction that proves it.
    'anchors', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'action',        a.action,
          'proofHash',     a.proof_hash,
          'version',       a.version,
          'txHash',        a.tx_hash,
          'network',       a.network,
          'signerAddress', a.signer_address,
          'ledger',        a.ledger,
          'createdAt',     a.created_at
        )
        order by a.created_at
      )
      from public.milestone_anchors a
      where a.milestone_id = m.id
    ), '[]'::jsonb),

    -- Decisions carry their reason. A rejection published without one is the
    -- complaint this feature and public.milestone_reviews both answer; the
    -- reviewer's identity is deliberately absent, because a public page is not
    -- the place to name a person who never chose to be on one.
    'reviews', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'fromStatus', r.from_status,
          'toStatus',   r.to_status,
          'reason',     r.reason,
          'createdAt',  r.created_at
        )
        order by r.created_at
      )
      from public.milestone_reviews r
      where r.milestone_id = m.id
    ), '[]'::jsonb)
  )
  -- WP-3.2: the doqtri doc this milestone is linked to. No row, no key. Never
  -- the doc's title, the node id (WP-2.12) or the doc URL (WP-2.14, D-95).
  || coalesce((
    select jsonb_build_object(
      'docSource', jsonb_build_object(
        'docId',      l.doc_id,
        'nodeLabel',  l.node_label,
        'docVersion', l.doc_version,
        'projectId',  case when p.chain_contract_id is not null then p.id end
      )
    )
    from public.milestone_external_links l
    where l.milestone_id = m.id
  ), '{}'::jsonb)
  -- QDIT-81: what the page needs to read a v2 project on chain. No keys for v1.
  || case when p.chain_version = 2
       then jsonb_build_object('chainVersion', 2, 'projectId', p.id)
       else '{}'::jsonb
     end
  from public.milestones m
  join public.projects p on p.id = m.project_id
  where p.slug = p_slug
    and m.id = p_milestone_id
    and p.public_proofs;
$$;

comment on function public.public_milestone_proof(text, uuid) is
  'The published view of one milestone, for callers with no account. Returns null unless projects.public_proofs is true. Hand-listed fields only — never row_to_json. A project on milestone_proof_v2 adds chainVersion and projectId. A milestone linked to a doqtri heading adds docSource (doc id, node label, doc version, and the project id once the project is registered on chain; never the doc title, the doc URL (D-95) or the node id, which the page server reads with public_milestone_node_id()).';
