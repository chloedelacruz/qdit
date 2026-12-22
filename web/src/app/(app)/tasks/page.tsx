import type { Metadata } from "next";
import Link from "next/link";

import { CreateGate } from "@/components/create-gate";
import { DataList } from "@/components/data-list";
import { CreateTaskDialog } from "@/components/entity-dialogs";
import { TaskRowActions } from "@/components/entity-row-actions";
import { FilterBar } from "@/components/filter-bar";
import { CreateFirstProject } from "@/components/no-rows-action";
import { PageHeader } from "@/components/page-header";
import { TaskListRow } from "@/components/rows";
import { Button } from "@/components/ui/button";
import { TASK_PRIORITY, TASK_PRIORITY_ORDER, TASK_STATUS } from "@/lib/constants";
import { ICON } from "@/lib/icons";
import {
  DEFAULT_LIMIT,
  EMPTY_FILTERS,
  parseFilters,
  serialiseFilters,
  type SearchParams,
} from "@/lib/filters";
import {
  canContribute,
  getCurrentUserId,
  listMemberOptionsByProject,
  listMembers,
  listMilestoneOptionsByProject,
  listProjectOptions,
  listProjectRoles,
  listTasks,
  taskProjects,
} from "@/lib/queries";

export const metadata: Metadata = { title: "All tasks" };

/**
 * The cross-project view is a list, not a board. A board's value is seeing one
 * project's flow; across 40 projects the columns stop meaning anything, so
 * this is a flat filterable list instead.
 */
export default async function AllTasksPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const filters = parseFilters(await searchParams);
  const [
    page,
    members,
    projects,
    roles,
    milestonesByProject,
    membersByProject,
    userId,
  ] = await Promise.all([
    listTasks({}, filters),
    listMembers(),
    listProjectOptions(),
    // Rows here span projects, and the caller's role can differ in each.
    listProjectRoles(),
    listMilestoneOptionsByProject(),
    // A task's edit dialog offers its own project's members, nobody else.
    listMemberOptionsByProject(),
    getCurrentUserId(),
  ]);

  const creatable = taskProjects(projects, roles, milestonesByProject, membersByProject);
  const newTask = (
    <CreateGate allowed={creatable.length > 0} label="New task">
      <CreateTaskDialog projects={creatable} />
    </CreateGate>
  );

  const open = { ...EMPTY_FILTERS, status: ["todo", "in_progress"] };
  const views = [
    ...(userId ? [{ label: "My open tasks", filters: { ...open, assignee: [userId] } }] : []),
    { label: "All open", filters: open },
    { label: "Everything", filters: EMPTY_FILTERS },
  ].map((view) => ({ label: view.label, query: serialiseFilters(view.filters) }));
  // Sorting or loading more is still the same view.
  const current = serialiseFilters({ ...filters, sort: "updated", limit: DEFAULT_LIMIT });

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="All tasks"
        info="Every task in every project you can see."
        // With no tasks at all, the empty state below holds the button.
        actions={page.total > 0 ? newTask : undefined}
      />

      <nav aria-label="Task views" className="mb-3 flex flex-wrap items-center gap-2">
        {views.map((view) => (
          <Button
            key={view.label}
            asChild
            variant={view.query === current ? "secondary" : "ghost"}
            size="sm"
            className="pointer-coarse:h-11"
          >
            <Link
              href={view.query ? `/tasks?${view.query}` : "/tasks"}
              aria-current={view.query === current ? "true" : undefined}
            >
              {view.label}
            </Link>
          </Button>
        ))}
      </nav>

      <FilterBar
        filters={filters}
        placeholder="Search tasks…"
        sorts={["due", "priority", "name"]}
        defaultSort="due"
        facets={[
          {
            key: "project",
            label: "Project",
            options: projects.map((project) => ({
              value: project.id,
              label: project.name,
            })),
          },
          {
            key: "status",
            label: "Status",
            options: Object.entries(TASK_STATUS).map(([value, meta]) => ({
              value,
              label: meta.label,
            })),
          },
          {
            key: "priority",
            label: "Priority",
            // Most important first, matching the order the chips read in.
            options: TASK_PRIORITY_ORDER.map((value) => ({
              value,
              label: TASK_PRIORITY[value].label,
            })),
          },
          {
            key: "assignee",
            label: "Assignee",
            options: members.map((member) => ({ value: member.id, label: member.name })),
          },
        ]}
      />

      <DataList
        filters={filters}
        total={page.total}
        matched={page.matched}
        shown={page.rows.length}
        noun="tasks"
        empty={{
          icon: ICON.task,
          title: "No tasks yet",
          description:
            projects.length > 0
              ? "Tasks from every project show up here."
              : "Tasks live in a project. Create one to start.",
          action: projects.length > 0 ? newTask : <CreateFirstProject />,
        }}
      >
        {page.rows.map((task) => (
          <TaskListRow
            key={task.id}
            task={task}
            showProject
            canEdit={canContribute(roles.get(task.projectId) ?? null)}
            actions={
              <TaskRowActions
                task={task}
                milestones={milestonesByProject.get(task.projectId) ?? []}
                members={membersByProject.get(task.projectId) ?? []}
                canEdit={canContribute(roles.get(task.projectId) ?? null)}
              />
            }
          />
        ))}
      </DataList>
    </div>
  );
}
