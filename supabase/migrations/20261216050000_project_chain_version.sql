-- ============================================================================
-- qdit — Stellar Builder Task Hub
-- 20261216050000_project_chain_version.sql
--
-- QDIT-80 (WP-4.10): which milestone_proof contract a project anchors on.
--   1  milestone_proof      every existing project
--   2  milestone_proof_v2   roster, M-of-N approval and batches
--
-- A project picks its contract once, so the choice is stored per project, next
-- to chain_contract_id, and not read from the environment.
--
-- The constant default fills existing rows without rewriting the table. Writes
-- fall under the row policies already on public.projects.
-- ============================================================================

alter table public.projects
  add column chain_version smallint not null default 1,
  add constraint projects_chain_version_known check (chain_version in (1, 2));

comment on column public.projects.chain_version is
  'Which contract this project anchors on: 1 milestone_proof, 2 milestone_proof_v2.';
