import Link from "next/link";

import { CreateProjectDialog } from "@/components/entity-dialogs";
import { Button } from "@/components/ui/button";
import { chainConfig } from "@/lib/chain/client";
import { ICON } from "@/lib/icons";

const ANCHORING = Boolean(process.env.NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID);
/** Whether it also has a v2 contract, for projects with several approvers. */
const TEAM_APPROVALS = chainConfig(2) !== null;

/** The first step for somebody with no project yet. */
export function CreateFirstProject() {
  return (
    <CreateProjectDialog
      label="Create a project"
      anchoring={ANCHORING}
      teamApprovals={TEAM_APPROVALS}
    />
  );
}

/**
 * The way out of an empty cross-project list. Its rows are made inside a
 * project, so it leads to one, or starts the first.
 */
export function NoRowsAction({ hasProjects }: { hasProjects: boolean }) {
  if (!hasProjects) return <CreateFirstProject />;

  return (
    <Button asChild variant="outline">
      <Link href="/projects">
        <ICON.project data-icon="inline-start" />
        Go to projects
      </Link>
    </Button>
  );
}
