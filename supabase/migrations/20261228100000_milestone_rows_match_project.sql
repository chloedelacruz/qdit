-- ============================================================================
-- qdit — milestone_anchors and milestone_reviews name a milestone in their own project
-- supabase/migrations/20261228100000_milestone_rows_match_project.sql
--
-- Both tables carry project_id beside milestone_id. Their insert policies now
-- also require the two to agree, as milestone_external_links already does.
-- ============================================================================

alter policy "milestone_anchors: insert as member"
  on public.milestone_anchors
  with check (
    public.is_project_member(project_id, 'member')
    and created_by = (select auth.uid())
    and exists (
      select 1 from public.milestones m
      where m.id = milestone_id
        and m.project_id = milestone_anchors.project_id
    )
  );

alter policy "milestone_reviews: insert as member"
  on public.milestone_reviews
  with check (
    public.is_project_member(project_id, 'member')
    and reviewer_id = (select auth.uid())
    and exists (
      select 1 from public.milestones m
      where m.id = milestone_id
        and m.project_id = milestone_reviews.project_id
    )
  );
