import type { Metadata } from "next";

import { CreateGate } from "@/components/create-gate";
import { CreateTaskDialog } from "@/components/entity-dialogs";
import { MilestoneStatusMenu } from "@/components/milestone-status-menu";
import { CreateFirstProject } from "@/components/no-rows-action";
import { PageHeader } from "@/components/page-header";
import {
  MilestoneListRow,
  ProjectListRow,
  ProofListRow,
  TaskListRow,
} from "@/components/rows";
import { Section } from "@/components/section";
import { StatTile } from "@/components/stat-tile";
import { ICON } from "@/lib/icons";
import { EMPTY_FILTERS } from "@/lib/filters";
import {
  canContribute,
  getCurrentUserId,
  getWorkspaceSummary,
  listMemberOptionsByProject,
  listMilestoneOptionsByProject,
  listMilestones,
  listProjectOptions,
  listProjectOwners,
  listProjectRoles,
  listProjects,
  listProofs,
  listTasks,
  taskProjects,
} from "@/lib/queries";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  // Every panel here is explicitly capped. A dashboard that grows with the
  // workspace stops being an overview and becomes a worse projects page.
  const userId = await getCurrentUserId();

  const [
    summary,
    projects,
    myTasks,
    attention,
    proofs,
    projectOptions,
    roles,
    owners,
    milestonesByProject,
    membersByProject,
  ] = await Promise.all([
    getWorkspaceSummary(),
    listProjects({ ...EMPTY_FILTERS, status: ["active"], limit: 5 }),
    listTasks(
      {},
      {
        ...EMPTY_FILTERS,
        assignee: userId ? [userId] : [],
        status: ["todo", "in_progress"],
        sort: "due",
        limit: 5,
      },
    ),
    listMilestones({}, { ...EMPTY_FILTERS, status: ["submitted"], limit: 4 }),
    // Already ordered newest-first by `listProofs`, so the cap is the whole
    // filter: the last few things this workspace put on-chain.
    listProofs({}, { ...EMPTY_FILTERS, limit: 4 }),
    listProjectOptions(),
    listProjectRoles(),
    listProjectOwners(),
    listMilestoneOptionsByProject(),
    listMemberOptionsByProject(),
  ]);

  if (summary.projectCount === 0) return <GetStarted />;

  const creatable = taskProjects(projectOptions, roles, milestonesByProject, membersByProject);
  const myTasksHref = `/tasks?assignee=${userId ?? ""}&status=todo,in_progress`;

  const progress = summary.taskCount === 0 ? 0 : summary.doneCount / summary.taskCount;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Dashboard"
        info="Build progress, milestone state and deployment proof across every project."
        actions={
          <CreateGate allowed={creatable.length > 0} label="New task">
            <CreateTaskDialog projects={creatable} />
          </CreateGate>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* The page's primary object: what this person has to do next.
            Everything else on the dashboard is context for it. */}
        <Section
          priority
          icon={ICON.assignedToMe}
          title="My open tasks"
          count={summary.myOpenTaskCount}
          href={myTasksHref}
          empty="Nothing assigned to you right now."
        >
          {myTasks.rows.map((task) => (
            <TaskListRow
              key={task.id}
              task={task}
              showProject
              canEdit={canContribute(roles.get(task.projectId) ?? null)}
            />
          ))}
        </Section>

        <Section
          icon={ICON.awaiting}
          title="Awaiting approval"
          count={attention.matched}
          href="/milestones?status=submitted"
          empty="Nothing waiting on a reviewer."
        >
          {attention.rows.map((milestone) => (
            <MilestoneListRow
              key={milestone.id}
              milestone={milestone}
              showProject
              statusControl={
                <MilestoneStatusMenu
                  milestoneId={milestone.id}
                  status={milestone.status}
                  isOwner={owners.get(milestone.projectId) === userId}
                  canEdit={canContribute(roles.get(milestone.projectId) ?? null)}
                />
              }
            />
          ))}
        </Section>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <StatTile
          label="Assigned to me"
          value={summary.myOpenTaskCount}
          hint="Open tasks"
          href={myTasksHref}
        />
        <StatTile
          label="Tasks complete"
          value={`${summary.doneCount}/${summary.taskCount}`}
          progress={progress}
          hint={`${Math.round(progress * 100)}% across ${summary.projectCount} ${summary.projectCount === 1 ? "project" : "projects"}`}
          href="/tasks?status=done"
        />
        <StatTile
          label="Open milestones"
          value={summary.openMilestoneCount}
          hint="Proposed or submitted"
          href="/milestones?status=proposed,submitted"
        />
        <StatTile
          label="Live on Mainnet"
          value={summary.mainnetLiveCount}
          hint="Contracts serving traffic"
          href="/deployments?status=mainnet_live"
        />
      </div>

      <Section
        className="mt-5"
        icon={ICON.project}
        title="Active projects"
        count={summary.activeProjectCount}
        href="/projects?status=active"
        empty="No active projects."
      >
        {projects.rows.map((project) => (
          <ProjectListRow key={project.id} project={project} />
        ))}
      </Section>

      {/* The claim the product makes, in the rollup that summarises it: what
          has actually been recorded on-chain lately. Read-only like every row
          on this page — each proof is editable from the registry it lives in. */}
      <Section
        className="mt-5"
        icon={ICON.proof}
        title="Recent proof"
        count={proofs.total}
        href="/proofs"
        empty="No proof recorded yet."
      >
        {proofs.rows.map((proof) => (
          <ProofListRow key={proof.id} proof={proof} showProject />
        ))}
      </Section>
    </div>
  );
}

const FIRST_STEPS = [
  "Create a project",
  "Add a milestone",
  "Submit it with proof",
  "Approve it",
];

/** The dashboard before there is any project to report on. */
function GetStarted() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Dashboard" />

      <section
        aria-labelledby="get-started"
        className="surface-primary max-w-lg rounded-xl border border-border-strong p-4"
      >
        <h2 id="get-started" className="text-base font-semibold">
          Get started
        </h2>
        <ol className="mt-3 mb-4 list-inside list-decimal space-y-2 text-sm marker:text-muted-foreground">
          {FIRST_STEPS.map((step, index) => (
            <li key={step} className={index === 0 ? "font-medium" : "text-muted-foreground"}>
              {step}
            </li>
          ))}
        </ol>
        <CreateFirstProject />
      </section>
    </div>
  );
}
