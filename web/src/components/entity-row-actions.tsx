"use client";

import { usePathname } from "next/navigation";

import {
  EditMemberRoleDialog,
  EditMilestoneDialog,
  EditProjectDialog,
  EditProofDialog,
  EditTaskDialog,
} from "@/components/entity-dialogs";
import { MilestoneAnchorDialog } from "@/components/milestone-anchor";
import { nextAnchorActions } from "@/lib/anchor-state";
import { ShareLinkButton } from "@/components/share-link";
import type { AnchorAction } from "@/lib/chain/actions";
import { RowActions } from "@/components/row-actions";
import { ICON, type IconComponent } from "@/lib/icons";
import {
  deleteDeployment,
  deleteMilestone,
  deleteProject,
  deleteProof,
  deleteTask,
  removeProjectMember,
} from "@/lib/actions";
import type {
  DeploymentRow,
  MilestoneRow,
  ProjectMember,
  ProjectRow,
  ProofRow,
  TaskRow,
} from "@/lib/queries";

/**
 * One wrapper per entity, binding a row to its edit dialog and its delete
 * action.
 *
 * These exist because `RowActions` takes a render prop for the edit dialog, and
 * a function cannot cross the server/client boundary. The row components in
 * `rows.tsx` stay server-rendered and receive one of these as an already-built
 * element; the closure over the dialog stays on this side of the line.
 *
 * `canEdit` is decided by the caller from `getProjectRole`, because the rule
 * differs per entity — see the RLS table in the migrations.
 */

type Options = { id: string; title: string }[];

export function TaskRowActions({
  task,
  milestones,
  members,
  canEdit,
}: {
  task: TaskRow;
  milestones: Options;
  members: { id: string; name: string }[];
  canEdit: boolean;
}) {
  return (
    <RowActions
      label="task"
      canEdit={canEdit}
      canDelete={canEdit}
      deleteTitle="Delete this task?"
      deleteDescription={`"${task.title}" will be removed. This cannot be undone.`}
      onDelete={deleteTask.bind(null, task.id)}
      renderEdit={(props) => (
        <EditTaskDialog
          taskId={task.id}
          projectId={task.projectId}
          milestones={milestones}
          members={members}
          defaults={{
            title: task.title,
            description: task.description,
            status: task.status,
            priority: task.priority,
            milestoneId: task.milestoneId,
            assigneeId: task.assigneeId,
            dueDate: task.dueDate,
          }}
          {...props}
        />
      )}
    />
  );
}

/**
 * `anchoring` gates the on-chain items.
 *
 * False when this deployment has no contract configured, in which case the
 * whole feature is absent rather than present-and-broken. Approve and reject
 * are offered only to the project owner, matching both `MILESTONE_OWNER_ONLY`
 * and the contract's own auth check.
 */
export function MilestoneRowActions({
  milestone,
  canEdit,
  anchoring = false,
  isOwner = false,
}: {
  milestone: MilestoneRow;
  canEdit: boolean;
  anchoring?: boolean;
  isOwner?: boolean;
}) {
  // Deleted from its own page, that page is gone too: go to the list instead.
  const onOwnPage =
    usePathname() === `/projects/${milestone.projectSlug}/milestones/${milestone.id}`;

  /*
    History, the certificate and the public link live on the milestone's own
    page now (QDIT-34), one click from any row — not in dialogs behind this
    menu. The share control stays on the row as well: public proof links answer
    the loudest complaint in the tester round, and a feature nobody can see is
    a feature nobody uses.
  */
  /*
    Only what the contract would accept next, read from the newest anchor: an
    approval is final (nothing more), and approve or reject needs a submission
    to decide on. Offering the rest only led to "not in a status that permits
    this transition" after the click.
  */
  const next = nextAnchorActions(milestone.anchor, { v2: milestone.chainVersion === 2, isOwner });
  /*
    An unregistered project cannot anchor anything, so the item says so where
    it stands instead of opening a dialog that only explains it cannot.
  */
  const unregistered = !milestone.chainContractId
    ? {
        reason: "Register this project on chain first.",
        fix: {
          href: `/projects/${milestone.projectSlug}#chain`,
          label: "Go to the project overview",
        },
      }
    : undefined;

  const anchorItems: {
    key: AnchorAction;
    label: string;
    icon: IconComponent;
    disabled?: typeof unregistered;
  }[] =
    anchoring && canEdit && next.submit
      ? [
          { key: "submit", label: "Anchor proof on chain", icon: ICON.anchor, disabled: unregistered },
          ...(next.decide
            ? [
                { key: "approve" as const, label: "Approve on chain", icon: ICON.selected },
                { key: "reject" as const, label: "Reject on chain", icon: ICON.close },
              ]
            : []),
        ]
      : [];

  // Anchors and reviews cascade with the milestone, so say so before it goes.
  const recordsLost = milestone.anchor
    ? " Its approval history and on-chain records in qdit are deleted too. The transactions stay on the ledger."
    : milestone.reviews.length > 0
      ? " Its approval history is deleted too."
      : "";

  return (
    <span className="flex items-center gap-0.5">
      {milestone.publicProofs ? (
        <ShareLinkButton
          projectSlug={milestone.projectSlug}
          milestoneId={milestone.id}
          anchored={Boolean(milestone.anchor)}
          anchoring={anchoring}
        />
      ) : null}

      <RowActions
        label="milestone"
        canEdit={canEdit}
        canDelete={canEdit}
        deleteTitle="Delete this milestone?"
        deleteDescription={`"${milestone.title}" will be removed. Its tasks stay, without a milestone.${recordsLost}`}
        onDelete={deleteMilestone.bind(
          null,
          milestone.id,
          onOwnPage ? milestone.projectSlug : undefined,
        )}
          extraItems={[
          ...anchorItems.map((item) => ({
            key: item.key,
            label: item.label,
            icon: item.icon,
            disabled: item.disabled,
            render: (props: { open: boolean; onOpenChange: (open: boolean) => void }) => (
              <MilestoneAnchorDialog
                milestoneId={milestone.id}
                milestoneTitle={milestone.title}
                action={item.key}
                reviewedHash={milestone.submittedHash}
                network={milestone.network}
          chainVersion={milestone.chainVersion}
                registered={Boolean(milestone.chainContractId)}
                {...props}
              />
            ),
          })),
        ]}
        renderEdit={(props) => (
          <EditMilestoneDialog
            milestoneId={milestone.id}
            projectId={milestone.projectId}
            defaults={{
              title: milestone.title,
              description: milestone.description,
              dueDate: milestone.dueDate,
            }}
            titleLocked={Boolean(milestone.link)}
            {...props}
          />
        )}
      />
    </span>
  );
}

export function ProofRowActions({
  proof,
  milestones,
  canEdit,
}: {
  proof: ProofRow;
  milestones: Options;
  canEdit: boolean;
}) {
  return (
    <RowActions
      label="proof"
      canEdit={canEdit}
      canDelete={canEdit}
      deleteTitle="Delete this proof?"
      deleteDescription="Only this record is removed. The transaction stays on-chain."
      onDelete={deleteProof.bind(null, proof.id)}
      renderEdit={(props) => (
        <EditProofDialog
          proofId={proof.id}
          projectId={proof.projectId}
          milestones={milestones}
          defaults={{
            milestoneId: proof.milestoneId,
            contractId: proof.contractId,
            txHash: proof.txHash,
            network: proof.network,
            walletAddress: proof.walletAddress,
            proofUrl: proof.proofUrl,
            notes: proof.notes,
          }}
          {...props}
        />
      )}
    />
  );
}

export function ProjectRowActions({
  project,
  canAdminister,
}: {
  project: ProjectRow;
  canAdminister: boolean;
}) {
  // Deleted from its own page, that page is gone too: go to the list instead.
  const onOwnPage = usePathname() === `/projects/${project.slug}`;

  return (
    <RowActions
      label="project"
      canEdit={canAdminister}
      canDelete={canAdminister}
      deleteTitle="Delete this project?"
      deleteDescription={`"${project.name}" and all its tasks, milestones, deployments and proofs will be removed. This cannot be undone.`}
      onDelete={deleteProject.bind(null, project.id, onOwnPage)}
      renderEdit={(props) => (
        <EditProjectDialog
          projectId={project.id}
          slug={project.slug}
          defaults={{
            name: project.name,
            description: project.description,
            status: project.status,
            repoUrl: project.repoUrl,
            demoUrl: project.demoUrl,
            docsUrl: project.docsUrl,
          }}
          {...props}
        />
      )}
    />
  );
}

/**
 * Delete only. The deployment log is append-only — a release that happened
 * cannot be edited into a different one; recording the next one is how the
 * current state changes. Delete stays for rows entered by mistake.
 */
export function DeploymentRowActions({
  deployment,
  canAdminister,
}: {
  deployment: DeploymentRow;
  canAdminister: boolean;
}) {
  return (
    <RowActions
      label="deployment"
      canEdit={false}
      canDelete={canAdminister}
      deleteTitle="Delete this deployment record?"
      deleteDescription="This rewrites the release log. Prefer recording a correction."
      onDelete={deleteDeployment.bind(null, deployment.id)}
    />
  );
}

/**
 * Change a member's role, or remove them from the project.
 *
 * `canManage` is decided by the page from `canAdminister(role)`, matching the
 * `project_members` insert/update/delete policies. The two rules RLS does not
 * encode — an admin may not touch the owner's row, and may not change their
 * own — are enforced in the actions, and shown here as disabled items with the
 * reason. Hiding the controls instead would leave an admin wondering why their
 * own row looks different from everyone else's.
 */
export function MemberRowActions({
  projectId,
  member,
  canManage,
  isSelf = false,
}: {
  projectId: string;
  member: ProjectMember;
  canManage: boolean;
  /** This row is the signed-in person. */
  isSelf?: boolean;
}) {
  // The two rules RLS does not encode, said up front now (QDIT-34) rather than
  // after the form is submitted. The actions still enforce both.
  const owner = member.role === "owner";
  const editBlocked = owner
    ? "The owner's role can't be changed."
    : isSelf
      ? "You can't change your own role. Ask an admin or the owner."
      : undefined;
  const deleteBlocked = owner
    ? "The owner can't be removed."
    : isSelf
      ? "You can't remove yourself from a project you administer."
      : undefined;

  return (
    <RowActions
      label="member"
      canEdit={canManage}
      canDelete={canManage}
      editBlocked={editBlocked}
      deleteBlocked={deleteBlocked}
      deleteTitle={`Remove ${member.name}?`}
      deletedMessage="Member removed"
      deleteDescription="They lose access now. What they created stays; you can add them back."
      onDelete={removeProjectMember.bind(null, projectId, member.id)}
      renderEdit={(props) => (
        <EditMemberRoleDialog
          projectId={projectId}
          member={{ id: member.id, name: member.name, role: member.role }}
          {...props}
        />
      )}
    />
  );
}
