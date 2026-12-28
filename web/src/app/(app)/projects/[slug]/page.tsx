import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ChainRoster } from "@/components/chain-roster";
import { MilestoneBatch } from "@/components/milestone-batch";
import { ProjectRowActions } from "@/components/entity-row-actions";
import { HashLink } from "@/components/hash-link";
import { PageHeader } from "@/components/page-header";
import { ProjectChainRegistration } from "@/components/project-chain";
import { ProjectLinksMenu } from "@/components/project-links";
import { ProjectPublishing } from "@/components/project-publishing";
import { Section } from "@/components/section";
import { MilestoneListRow, PlanDocListRow, ProofListRow } from "@/components/rows";
import { StatTile } from "@/components/stat-tile";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { chainConfig } from "@/lib/chain/client";
import { DEPLOYMENT_STATUS, DOQTRI_NEEDS_V1, PROJECT_STATUS } from "@/lib/constants";
import { EMPTY_FILTERS } from "@/lib/filters";
import { ICON } from "@/lib/icons";
import {
  canAdminister,
  canContribute,
  getCurrentUserId,
  getProject,
  getProjectRole,
  listBatchableMilestones,
  listMilestones,
  listPlanDocs,
  listProjectMembers,
  listProofs,
} from "@/lib/queries";
import { NETWORK_LABELS } from "@/lib/stellar";

/** Anchoring is off unless this deployment names a contract. */
const ANCHORING = Boolean(process.env.NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID);
/** Whether it also has a v2 contract, for projects with several approvers. */
const TEAM_APPROVALS = chainConfig(2) !== null;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const project = await getProject((await params).slug);
  return { title: project?.name ?? "Project" };
}

export default async function ProjectOverviewPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const project = await getProject(slug);
  if (!project) notFound();

  // Capped deliberately: an overview that grows without bound stops being one.
  const preview = { ...EMPTY_FILTERS, limit: 4 };
  const [milestones, proofs, planDocs, role, userId, members, batchable] = await Promise.all([
    listMilestones({ projectId: project.id }, preview),
    listProofs({ projectId: project.id }, preview),
    listPlanDocs(project.id),
    getProjectRole(project.id),
    getCurrentUserId(),
    // For the v2 roster, and to name the owner an unregistered project waits for.
    project.chainRegistration?.version === 1 ? [] : listProjectMembers(project.id),
    TEAM_APPROVALS && project.chainRegistration?.version === 2 ? listBatchableMilestones(project.id) : [],
  ]);

  const registration = project.chainRegistration;
  const isOwner = project.ownerId === userId;
  const chainProps = {
    projectId: project.id,
    network: project.network,
    registration,
    isOwner,
    ownerName: members.find((member) => member.id === project.ownerId)?.name,
    teamApprovals: TEAM_APPROVALS,
    teamBlocked: planDocs.length > 0 ? DOQTRI_NEEDS_V1 : undefined,
  };

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        breadcrumb={[{ label: "Projects", href: "/projects" }]}
        title={project.name}
        description={project.description ?? undefined}
        meta={
          <>
            {project.status !== "active" ? (
              <StatusBadge state={PROJECT_STATUS[project.status]} dot={false} />
            ) : null}
            {project.deployment !== "not_started" ? (
              <StatusBadge state={DEPLOYMENT_STATUS[project.deployment]} dot={false} />
            ) : null}
          </>
        }
        actions={
          <>
            {/* The three external destinations a project can carry. Each is
                optional, so the row collapses to whatever was actually filled
                in rather than showing dead buttons. Buttons from `sm` up, one
                menu below it. */}
            <ProjectLinksMenu
              className="sm:hidden"
              links={[
                project.repoUrl ? { label: "Repo", href: project.repoUrl } : null,
                project.docsUrl ? { label: "Docs", href: project.docsUrl } : null,
                project.demoUrl ? { label: "Demo", href: project.demoUrl } : null,
              ].filter((link): link is { label: string; href: string } => link !== null)}
            />
            <span className="hidden items-center gap-2 sm:flex">
              {project.repoUrl ? (
                <Button asChild variant="outline" size="sm">
                  <a
                    href={project.repoUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Repo
                    <ICON.external data-icon="inline-end" />
                  </a>
                </Button>
              ) : null}
              {project.docsUrl ? (
                <Button asChild variant="outline" size="sm">
                  <a
                    href={project.docsUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Docs
                    <ICON.external data-icon="inline-end" />
                  </a>
                </Button>
              ) : null}
              {project.demoUrl ? (
                <Button asChild variant="outline" size="sm">
                  <a
                    href={project.demoUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Demo
                    <ICON.external data-icon="inline-end" />
                  </a>
                </Button>
              ) : null}
            </span>
            {/* One filled button: Register on chain has it until that is done. */}
            <Button asChild size="sm" variant={ANCHORING && isOwner && !registration ? "outline" : "default"}>
              <Link href={`/projects/${slug}/board`}>
                Open board
                <ICON.next data-icon="inline-end" />
              </Link>
            </Button>
            {/* Editing and deleting the project itself live here rather than on
                its row in the index: this page is the project. */}
            <ProjectRowActions
              project={project}
              canAdminister={canAdminister(role)}
            />
          </>
        }
      />

      {/* Unregistered, nothing here can be anchored, so this comes before the
          work it blocks. Registered, it is reference and moves to the panel
          below, taking the #chain anchor with it. */}
      {ANCHORING && !registration ? (
        <div id="chain" className="surface mb-6 scroll-mt-20 rounded-xl border border-border-strong px-3 py-2">
          <ProjectChainRegistration {...chainProps} />
        </div>
      ) : null}

      {/* Primary: what is still open on this project. */}
      <Section
        priority
        icon={ICON.milestone}
        title="Milestones"
        count={milestones.total}
        href={`/projects/${slug}/milestones`}
        empty="No milestones yet."
      >
        {milestones.rows.map((milestone) => (
          <MilestoneListRow key={milestone.id} milestone={milestone} />
        ))}
      </Section>

      {/* Two-up even on a phone: one tile per row spent a full screen on four
          numbers before the first milestone, and every value here is short. */}
      <div className="mt-6 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <StatTile
          label="Tasks"
          value={`${project.doneCount}/${project.taskCount}`}
          progress={project.progress}
          hint={`${Math.round(project.progress * 100)}% complete`}
        />
        <StatTile
          label="Open milestones"
          value={project.openMilestoneCount}
          hint={`${project.milestoneCount} total`}
        />
        <StatTile label="Proof records" value={proofs.total} />
        <StatTile
          label="Network"
          value={NETWORK_LABELS[project.network]}
          hint={DEPLOYMENT_STATUS[project.deployment].label}
        />
      </div>

      {/* Reference: looked up, not scanned, so it sits below the work. */}
      <Section className="mt-6" icon={ICON.anchor} title="On chain" empty="Nothing on chain yet.">
        <div className="divide-y divide-border">
          {project.contractId ? (
            <div className="flex flex-wrap items-center gap-3 px-3 py-2">
              <span className="text-xs font-medium text-muted-foreground">Contract</span>
              <HashLink
                value={project.contractId}
                kind="contract"
                network={project.network}
                lead={8}
                tail={8}
              />
            </div>
          ) : null}

          {ANCHORING && registration ? (
            <div id="chain" className="scroll-mt-20 px-3 py-2">
              <ProjectChainRegistration {...chainProps} />
              {registration.version === 2 ? (
                <div className="mt-2 border-t border-border pt-2">
                  {/* Streamed: it waits on the chain, and the page shouldn't. */}
                  <Suspense fallback={<Skeleton className="h-5 w-56" />}>
                    <ChainRoster
                      target={{ id: project.id, ...registration }}
                      ownerId={project.ownerId}
                      members={members}
                      userId={userId}
                    />
                  </Suspense>
                </div>
              ) : null}
              {TEAM_APPROVALS && registration.version === 2 && canContribute(role) ? (
                <MilestoneBatch projectId={project.id} network={registration.network} milestones={batchable} />
              ) : null}
            </div>
          ) : null}

          <div id="publishing" className="scroll-mt-20 px-3 py-2">
            <ProjectPublishing
              projectId={project.id}
              publicProofs={project.publicProofs}
              canEdit={canAdminister(role)}
            />
          </div>
        </div>
      </Section>

      {/* The doqtri plans this project's linked milestones come from (D-09).
          Not capped like the previews: a project holds a handful of plans,
          and this is the only place qdit lists them. Linking happens in
          doqtri, so the empty state says where. */}
      <Section
        className="mt-6"
        icon={ICON.planDoc}
        title="Plan docs"
        count={planDocs.length}
        empty={
          registration?.version === 2
            ? "No doqtri plans linked. doqtri can't read a project with team approvals on chain yet."
            : "No doqtri plans linked yet. Link one from its doc in doqtri."
        }
      >
        {planDocs.map((doc) => (
          <PlanDocListRow key={doc.id} doc={doc} />
        ))}
      </Section>

      <Section
        className="mt-6"
        icon={ICON.proof}
        title="Recent proof"
        count={proofs.total}
        href={`/projects/${slug}/proofs`}
        empty="No proof recorded yet."
      >
        {proofs.rows.map((proof) => (
          <ProofListRow key={proof.id} proof={proof} />
        ))}
      </Section>
    </div>
  );
}
