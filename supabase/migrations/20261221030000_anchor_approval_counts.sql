-- ============================================================================
-- qdit — Stellar Builder Task Hub
-- 20261221030000_anchor_approval_counts.sql
--
-- QDIT-85 (WP-4.10): M-of-N approval on milestone_proof_v2.
--
--   approvals_needed  the project's threshold, read from chain after the call
--   approvals_count   how many approvers the record held after the call
--
-- Both are null on a v1 row and both are set on a v2 row, so the pair is what
-- tells the two apart. A v2 approval or rejection names the proof hash the
-- approver reviewed (D-108), so a v2 row carries a hash on every action. A v1
-- row keeps the old rule: only `submit` carries one.
--
-- Nullable columns with no default: existing rows are not rewritten, and the
-- replaced check accepts every row the old one did.
-- ============================================================================

alter table public.milestone_anchors
  add column approvals_needed integer,
  add column approvals_count  integer,
  add constraint milestone_anchors_approvals_pair check (
    (approvals_needed is null) = (approvals_count is null)
  ),
  add constraint milestone_anchors_approvals_range check (
    approvals_needed >= 1 and approvals_count >= 0
  ),
  drop constraint milestone_anchors_hash_matches_action,
  add constraint milestone_anchors_hash_matches_action check (
    (approvals_needed is null
      and ((action = 'submit' and proof_hash is not null)
           or (action <> 'submit' and proof_hash is null)))
    or (approvals_needed is not null and proof_hash is not null)
  );

comment on column public.milestone_anchors.approvals_needed is
  'v2 only: the project threshold read from chain after this call. Null on v1 rows.';
comment on column public.milestone_anchors.approvals_count is
  'v2 only: approvers on the record read from chain after this call. Null on v1 rows.';
