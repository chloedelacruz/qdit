"use client";

import { useParams, useRouter } from "next/navigation";
import { startTransition, useEffect, useOptimistic, useRef, useState } from "react";
import { toast } from "sonner";

import { ContractChoice } from "@/components/contract-choice";
import { Field, FieldRow, FormDialog, SelectField } from "@/components/form-dialog";
import { InviteLinkDialog, type OpenedInvite } from "@/components/invite-link-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FundTestnetButton } from "@/components/wallet/fund-testnet-button";
import {
  DEPLOYMENT_STATUS,
  DEPLOYMENT_STATUS_ORDER,
  MEMBER_ROLE,
  PROJECT_STATUS,
  TASK_PRIORITY,
  TASK_PRIORITY_ORDER,
  TASK_STATUS,
  TASK_STATUS_ORDER,
} from "@/lib/constants";
import {
  addProjectMember,
  addProjectMemberByIdentifier,
  createDeployment,
  createMilestone,
  createProject,
  createProof,
  createTask,
  updateMilestone,
  updateProfile,
  updateProject,
  updateProof,
  updateProjectMemberRole,
  updateTask,
  type ActionState,
} from "@/lib/actions";
import {
  ASSIGNABLE_ROLES,
  fieldErrorsOf,
  projectFormValues,
  projectSchema,
  slugify,
} from "@/lib/schemas";
import {
  createRegisteredProject,
  prepareNewProjectRegistration,
} from "@/lib/chain/actions";
import { signedTxHash } from "@/lib/chain/pending-anchor";
import { clearPendingRegistration, savePendingRegistration } from "@/lib/chain/pending-registration";
import { joinRoster, readContractChoice } from "@/lib/chain/join-roster";
import {
  runRegistration,
  type RegistrationOutcome,
  type RegistrationStage,
} from "@/lib/chain/register-project";
import { startNavigationTo } from "@/lib/navigation-progress";
import { NETWORK_LABELS } from "@/lib/stellar";
import { APP_NETWORK } from "@/lib/wallet";
import { ICON } from "@/lib/icons";

/**
 * Every create and edit form in the app, built on the shared `FormDialog` shell
 * so they behave identically.
 *
 * Create and edit share one field set per entity — the `*Fields` components
 * below — because a field added to one and forgotten in the other is exactly
 * the drift this file exists to prevent. Create renders them with no defaults
 * and owns its trigger; edit renders them with defaults and is opened from a
 * row's overflow menu.
 */

type Option = { id: string; title?: string; name?: string };

/** Open state passed in by whatever opened an edit dialog. */
type EditProps = { open: boolean; onOpenChange: (open: boolean) => void };

/** Opens what a create dialog just made. */
function useOpenPage() {
  const router = useRouter();
  return (href: string) => {
    startNavigationTo(href);
    router.push(href);
  };
}

/** How a create dialog's own button looks. */
type TriggerProps = {
  label?: string;
  /** A small button is outlined unless `variant` says otherwise. */
  size?: React.ComponentProps<typeof Button>["size"];
  variant?: React.ComponentProps<typeof Button>["variant"];
};

/**
 * Must spread `props`.
 *
 * `<DialogTrigger asChild>` clones its child to inject the click handler, the
 * ref and the `aria-expanded`/`aria-controls` wiring. A component that ignores
 * incoming props swallows all of it silently — the button renders and looks
 * correct, and clicking it does nothing at all.
 */
function TriggerButton({
  label,
  size,
  variant = size ? "outline" : "default",
  ...props
}: { label: string } & React.ComponentProps<typeof Button>) {
  return (
    <Button size={size} variant={variant} {...props}>
      <ICON.add data-icon="inline-start" />
      {label}
    </Button>
  );
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export type TaskDefaults = {
  title: string;
  description: string | null;
  status: string;
  priority: string;
  milestoneId: string | null;
  assigneeId: string | null;
  dueDate: string | null;
};

function TaskFields({
  state,
  milestones,
  members,
  defaults,
  defaultMilestoneId = "",
  projectId,
}: {
  state: ActionState;
  milestones: { id: string; title: string }[];
  members: { id: string; name: string }[];
  defaults?: TaskDefaults;
  defaultMilestoneId?: string;
  /** Where it can change: milestone and assignee start over when it does. */
  projectId?: string;
}) {
  return (
    <>
      <Field id="title" label="Title" error={state.fieldErrors?.title}>
        <Input
          id="title"
          name="title"
          required
          autoFocus
          maxLength={300}
          defaultValue={defaults?.title}
        />
      </Field>

      <Field id="description" label="Description" optional>
        <Textarea
          id="description"
          name="description"
          rows={3}
          maxLength={4000}
          defaultValue={defaults?.description ?? ""}
        />
      </Field>

      {/* Status and priority pair because they are the two questions that
          classify a task rather than place it: where it is, and how much it
          matters. */}
      <FieldRow>
        <Field id="status" label="Status">
          <SelectField id="status" name="status" defaultValue={defaults?.status ?? "todo"}>
            {TASK_STATUS_ORDER.map((status) => (
              <option key={status} value={status}>
                {TASK_STATUS[status].label}
              </option>
            ))}
          </SelectField>
        </Field>

        {/* Not marked optional: the column is `not null default 'medium'`, so
            there is no such thing as a task without one — leaving it alone
            picks Medium rather than picking nothing. */}
        <Field id="priority" label="Priority">
          <SelectField
            id="priority"
            name="priority"
            defaultValue={defaults?.priority ?? "medium"}
          >
            {TASK_PRIORITY_ORDER.map((priority) => (
              <option key={priority} value={priority}>
                {TASK_PRIORITY[priority].label}
              </option>
            ))}
          </SelectField>
        </Field>
      </FieldRow>

      <FieldRow>
        <Field id="dueDate" label="Due date" optional error={state.fieldErrors?.dueDate}>
          <Input
            id="dueDate"
            name="dueDate"
            type="date"
            defaultValue={defaults?.dueDate ?? ""}
          />
        </Field>

        <Field id="milestoneId" label="Milestone" optional>
          <SelectField
            key={projectId}
            id="milestoneId"
            name="milestoneId"
            defaultValue={defaults?.milestoneId ?? defaultMilestoneId}
          >
            <option value="">None</option>
            {milestones.map((milestone) => (
              <option key={milestone.id} value={milestone.id}>
                {milestone.title}
              </option>
            ))}
          </SelectField>
        </Field>
      </FieldRow>

      {/* Full width, as the odd one out of five — and the field that most wants
          it, since its options are people's names. */}
      <Field id="assigneeId" label="Assignee" optional>
        <SelectField
          key={projectId}
          id="assigneeId"
          name="assigneeId"
          defaultValue={defaults?.assigneeId ?? ""}
        >
          <option value="">Unassigned</option>
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </SelectField>
      </Field>
    </>
  );
}

/** A project a task can go to, with the choices that depend on it. */
export type TaskProject = {
  id: string;
  name: string;
  milestones: { id: string; title: string }[];
  members: { id: string; name: string }[];
};

/** The task form where the project is not given by the page: it asks first. */
function ProjectTaskFields({
  state,
  projects,
}: {
  state: ActionState;
  projects: TaskProject[];
}) {
  const [projectId, setProjectId] = useState(projects.length === 1 ? projects[0].id : "");
  const project = projects.find((candidate) => candidate.id === projectId);

  return (
    <>
      <Field
        id="t-projectId"
        label="Project"
        error={state.fieldErrors?.projectId ? "Choose a project." : undefined}
      >
        <SelectField
          id="t-projectId"
          name="projectId"
          value={projectId}
          onValueChange={setProjectId}
        >
          <option value="" disabled>
            Choose a project…
          </option>
          {projects.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.name}
            </option>
          ))}
        </SelectField>
      </Field>

      <TaskFields
        state={state}
        milestones={project?.milestones ?? []}
        members={project?.members ?? []}
        projectId={projectId}
      />
    </>
  );
}

/**
 * On a project's page the project is given. Elsewhere pass `projects`, only
 * those the person may add to, and the form asks which one.
 */
export function CreateTaskDialog({
  label = "New task",
  size,
  variant,
  defaultMilestoneId,
  ...target
}: TriggerProps & {
  /** Pre-selects the milestone, for the milestone's own page. */
  defaultMilestoneId?: string;
} & (
    | { projects: TaskProject[] }
    | ({ projectId: string; projects?: undefined } & Pick<TaskProject, "milestones" | "members">)
  )) {
  return (
    <FormDialog
      trigger={<TriggerButton label={label} size={size} variant={variant} />}
      title="New task"
      description="Only a title is required."
      submitLabel="Create task"
      submitIcon={ICON.add}
      successMessage="Task created"
      action={createTask}
    >
      {(state) =>
        target.projects ? (
          <ProjectTaskFields state={state} projects={target.projects} />
        ) : (
          <>
            <input type="hidden" name="projectId" value={target.projectId} />
            <TaskFields
              state={state}
              milestones={target.milestones}
              members={target.members}
              defaultMilestoneId={defaultMilestoneId}
            />
          </>
        )
      }
    </FormDialog>
  );
}

export function EditTaskDialog({
  taskId,
  projectId,
  milestones,
  members,
  defaults,
  open,
  onOpenChange,
}: {
  taskId: string;
  projectId: string;
  milestones: { id: string; title: string }[];
  members: { id: string; name: string }[];
  defaults: TaskDefaults;
} & EditProps) {
  return (
    <FormDialog
      title="Edit task"
      submitLabel="Save changes"
      successMessage="Task updated"
      action={updateTask}
      open={open}
      onOpenChange={onOpenChange}
    >
      {(state) => (
        <>
          <input type="hidden" name="taskId" value={taskId} />
          <input type="hidden" name="projectId" value={projectId} />
          <TaskFields
            state={state}
            milestones={milestones}
            members={members}
            defaults={defaults}
          />
        </>
      )}
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export type ProjectDefaults = {
  name: string;
  description: string | null;
  status: string;
  repoUrl: string | null;
  demoUrl: string | null;
  docsUrl: string | null;
};

/**
 * Everything except name and slug, which differ between create and edit.
 * Status shows only on edit: a new project is active.
 */
function ProjectCommonFields({
  state,
  defaults,
}: {
  state: ActionState;
  defaults?: ProjectDefaults;
}) {
  return (
    <>
      <Field id="description" label="Description" optional>
        <Textarea
          id="description"
          name="description"
          rows={3}
          maxLength={2000}
          defaultValue={defaults?.description ?? ""}
        />
      </Field>

      {defaults ? (
        <Field id="status" label="Status">
          <SelectField id="status" name="status" defaultValue={defaults.status}>
            {Object.entries(PROJECT_STATUS).map(([value, meta]) => (
              <option key={value} value={value}>
                {meta.label}
              </option>
            ))}
          </SelectField>
        </Field>
      ) : null}

      <FieldRow>
        <Field id="repoUrl" label="Repo URL" optional error={state.fieldErrors?.repoUrl}>
          <Input
            id="repoUrl"
            name="repoUrl"
            type="url"
            placeholder="https://"
            defaultValue={defaults?.repoUrl ?? ""}
          />
        </Field>

        <Field id="demoUrl" label="Demo URL" optional error={state.fieldErrors?.demoUrl}>
          <Input
            id="demoUrl"
            name="demoUrl"
            type="url"
            placeholder="https://"
            defaultValue={defaults?.demoUrl ?? ""}
          />
        </Field>
      </FieldRow>

      <Field id="docsUrl" label="Docs URL" optional error={state.fieldErrors?.docsUrl}>
        <Input
          id="docsUrl"
          name="docsUrl"
          type="url"
          placeholder="https://"
          defaultValue={defaults?.docsUrl ?? ""}
        />
      </Field>
    </>
  );
}

/**
 * The optional half of New project, closed at first. Its fields post either
 * way, and it opens itself when one of them is what needs fixing.
 */
function MoreDetails({ state, children }: { state: ActionState; children: React.ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const elsewhere = Object.keys(state.fieldErrors ?? {}).some((field) => field !== "name");
    if (elsewhere && details.current) details.current.open = true;
  }, [state]);

  return (
    <details ref={details} className="group/more">
      <summary className="focus-ring flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md text-sm font-medium pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <ICON.chevronRight
          aria-hidden
          className="transition-qdit size-4 text-muted-foreground group-open/more:rotate-90"
        />
        More details
        <span className="font-normal text-muted-foreground">Optional</span>
      </summary>
      <div className="mt-3.5 space-y-3.5">{children}</div>
    </details>
  );
}

/** Friendbot can fund the signing account right here, on Testnet only. */
function fundableAddress(outcome: RegistrationOutcome): string | null {
  return outcome.kind === "unfunded" && APP_NETWORK === "testnet" ? outcome.address : null;
}

/**
 * What to tell someone whose project wasn't created because registration
 * didn't go through. Each case ends by saying nothing was made, since the
 * whole point of the order is that a project and its registration go together.
 */
function notCreatedMessage(outcome: Exclude<RegistrationOutcome, { kind: "submitted" }>): string {
  switch (outcome.kind) {
    case "declined":
      return "Signing was cancelled. Nothing was created.";
    case "wrong_network":
      return `${outcome.message} Nothing was created.`;
    case "unfunded":
      return `That account doesn't exist on ${NETWORK_LABELS[APP_NETWORK]} yet, so it can't pay the fee. Fund it${fundableAddress(outcome) ? "" : " on the Wallet page"}, then try again. Nothing was created.`;
    case "error":
      return `${outcome.message} Nothing was created.`;
  }
}

type CreateStage = "idle" | RegistrationStage | "roster";

const SUBMIT_LABEL: Record<CreateStage, string> = {
  idle: "Create project",
  wallet: "Waiting for your wallet…",
  submitting: "Creating project…",
  roster: "Adding you to the roster…",
};

export function CreateProjectDialog({
  label = "New project",
  size,
  variant,
  anchoring = false,
  teamApprovals = false,
}: TriggerProps & {
  /**
   * Whether this deployment has a `milestone_proof` contract. When it does,
   * creating a project registers it on chain in the same step (QDIT-36).
   */
  anchoring?: boolean;
  /** Whether it also has a `milestone_proof_v2` contract to offer (QDIT-82). */
  teamApprovals?: boolean;
}) {
  // The slug is derived from the name until the user edits it themselves —
  // after that it is theirs, and retyping the name must not overwrite it.
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);

  // Optimistic because it changes while the form's action is still running. A
  // plain state set in there would wait for the action to end, so "Waiting for
  // your wallet…" would never paint. This also falls back to "idle" by itself
  // when the action ends.
  const [stage, setStage] = useOptimistic<CreateStage>("idle");
  // Shown once registration has failed, so it doesn't invite skipping it.
  const [offerSkip, setOfferSkip] = useState(false);
  // The account that signed but does not exist on Testnet yet.
  const [unfunded, setUnfunded] = useState<{ address: string; funded: boolean } | null>(null);
  const openPage = useOpenPage();
  // Where the wallet chooser renders when no wallet is connected. Inside the
  // dialog, because the dialog blocks clicks on anything outside it.
  const walletSlot = useRef<HTMLDivElement>(null);
  // Set by Create without registering for the one submit it starts.
  const skipRegistration = useRef(false);

  /**
   * The dialog can't be closed while it waits on the wallet. Closing it would
   * unmount the chooser without settling its promise, and the dialog would
   * reopen stuck on "Waiting for your wallet…". The way out is the wallet's
   * own close: the chooser's ✕ or the extension's Reject, which come back as
   * "Signing was cancelled". A ref, not the stage state, because the success
   * close runs in the same tick that the stage is reset.
   */
  const [open, setOpen] = useState(false);
  const busy = useRef(false);
  function changeOpen(next: boolean) {
    if (!next && busy.current) return;
    if (next) {
      // Held here, not in the form, so they would carry over from the last one.
      setSlug("");
      setSlugTouched(false);
      setOfferSkip(false);
      setUnfunded(null);
    }
    setOpen(next);
  }

  /**
   * Create project, then wallet, then confirm, then the project exists.
   *
   * The wallet comes first. The fields are checked here, then the owner signs
   * the registration for an id chosen in advance, and only then is the
   * project created and the transaction sent, together, by
   * `createRegisteredProject`. If the prompt is closed or anything fails,
   * nothing is created and the dialog stays open with the reason.
   *
   * **Create without registering** is the way out for someone with no wallet
   * to hand: they close the chooser, and it appears. It's offered only after a
   * registration attempt has failed, and it creates the project unregistered,
   * as before QDIT-36. Register on chain
   * on the project page covers it later.
   */
  async function create(previous: ActionState, formData: FormData): Promise<ActionState> {
    const skip = skipRegistration.current;
    skipRegistration.current = false;
    if (!anchoring || skip) {
      const result = await createProject(previous, formData);
      if (result.ok) setOfferSkip(false);
      return result;
    }

    // Before the wallet: nobody should sign for a form that's about to bounce.
    const parsed = projectSchema.safeParse(projectFormValues(formData));
    if (!parsed.success) return { fieldErrors: fieldErrorsOf(parsed.error) };

    const choice = readContractChoice(formData);
    const chooserContainer = walletSlot.current ?? undefined;
    let projectId = "";
    let sent = false;
    busy.current = true;
    const outcome = await runRegistration(
      APP_NETWORK,
      {
        prepare: async (signer) => {
          const prepared = await prepareNewProjectRegistration(signer, choice.version);
          if (prepared.ok && prepared.data.projectId) projectId = prepared.data.projectId;
          return prepared;
        },
        submit: async (signedXdr) => {
          formData.set("chainProjectId", projectId);
          formData.set("signedXdr", signedXdr);
          // Kept before it is sent, for the project page to look up if the
          // answer is lost or the network is slow.
          savePendingRegistration(projectId, await signedTxHash(signedXdr, APP_NETWORK), choice.version);
          sent = true;
          const result = await createRegisteredProject(previous, formData);
          if (!result.pending && !result.txHash) clearPendingRegistration(projectId);
          return result;
        },
      },
      {
        chooserContainer,
        // In a transition because the later stages arrive after an await.
        onStage: (next) => startTransition(() => setStage(next)),
      },
    );
    // On v2 the owner signs once more, to join the roster. The project exists
    // by now, so a problem here is a warning and never undoes it.
    let rosterProblem: string | null = null;
    if (choice.version === 2 && outcome.kind === "submitted") {
      const { ok, pending, error } = outcome.result;
      if (ok && !pending && !error) {
        startTransition(() => setStage("roster"));
        rosterProblem = await joinRoster(APP_NETWORK, projectId, choice.role, { chooserContainer });
      }
    }
    busy.current = false;

    if (outcome.kind !== "submitted" && sent) {
      return {
        error:
          "qdit lost the connection while creating this project, so it may already exist. Look for it under Projects before you try again.",
      };
    }
    if (outcome.kind !== "submitted") {
      setOfferSkip(true);
      const address = fundableAddress(outcome);
      setUnfunded(address ? { address, funded: false } : null);
      return { error: notCreatedMessage(outcome) };
    }
    setUnfunded(null);

    const { result } = outcome;
    if (!result.ok) {
      // A field error (a slug already taken) is fixed in the form, not skipped.
      if (!result.fieldErrors) setOfferSkip(true);
      return result;
    }

    setOfferSkip(false);
    // After FormDialog's "Project created", which would otherwise cover it.
    setTimeout(() => {
      if (result.pending) {
        toast.message("Still confirming on chain", {
          description:
            "The project is created. Its registration was sent but isn't confirmed yet. Don't register again: use Check status on the project page.",
          duration: 10_000,
        });
      } else if (result.error) {
        toast.warning(result.error);
      } else if (rosterProblem) {
        toast.warning("You are not on the project's chain roster yet", {
          description: `${rosterProblem} Use Add yourself on the project page to finish.`,
          duration: 10_000,
        });
      }
    });
    return result;
  }

  return (
    <FormDialog
      trigger={<TriggerButton label={label} size={size} variant={variant} />}
      open={open}
      onOpenChange={changeOpen}
      title="New project"
      description="Holds its own tasks, milestones and proof trail."
      submitLabel={SUBMIT_LABEL[stage]}
      submitIcon={ICON.add}
      successMessage="Project created"
      onSuccess={() => openPage(`/projects/${slug}`)}
      action={create}
    >
      {(state) => (
        <>
          <Field id="name" label="Name" error={state.fieldErrors?.name}>
            <Input
              id="name"
              name="name"
              required
              autoFocus
              maxLength={200}
              onChange={(event) => {
                if (!slugTouched) setSlug(slugify(event.target.value));
              }}
            />
          </Field>

          {anchoring && teamApprovals ? <ContractChoice /> : null}

          <MoreDetails state={state}>
            <Field
              id="slug"
              label="URL slug"
              hint="Shown in the URL, taken from the name. Fixed once created."
              error={state.fieldErrors?.slug}
            >
              <Input
                id="slug"
                name="slug"
                required
                value={slug}
                onChange={(event) => {
                  setSlugTouched(true);
                  setSlug(event.target.value);
                }}
              />
            </Field>

            <ProjectCommonFields state={state} />
          </MoreDetails>

          {anchoring ? (
            <p className="text-xs text-muted-foreground">
              Your wallet asks you to confirm before the project is created.
              {teamApprovals
                ? null
                : " The account you sign with is the only one that can approve or reject its milestones on chain."}
            </p>
          ) : null}

          {/* The kit renders its chooser in here, inline, when it needs one. */}
          <div ref={walletSlot} data-slot="wallet-chooser" />

          {unfunded && stage === "idle" ? (
            unfunded.funded ? (
              <p role="status" className="text-xs text-muted-foreground">
                The account is funded. Create the project again.
              </p>
            ) : (
              <FundTestnetButton
                address={unfunded.address}
                onFunded={() => setUnfunded({ ...unfunded, funded: true })}
                label="Fund it with Friendbot"
              />
            )
          ) : null}

          {anchoring && offerSkip && stage === "idle" ? (
            <Button
              // Not a submit button. Pressing Enter in a field submits through
              // the form's first submit button, and that must stay Create.
              type="button"
              variant="link"
              size="sm"
              className="h-auto px-0"
              onClick={(event) => {
                skipRegistration.current = true;
                event.currentTarget.form?.requestSubmit();
              }}
            >
              Create without registering
            </Button>
          ) : null}
        </>
      )}
    </FormDialog>
  );
}

export function EditProjectDialog({
  projectId,
  slug,
  defaults,
  open,
  onOpenChange,
}: {
  projectId: string;
  slug: string;
  defaults: ProjectDefaults;
} & EditProps) {
  return (
    <FormDialog
      title="Edit project"
      submitLabel="Save changes"
      successMessage="Project updated"
      action={updateProject}
      open={open}
      onOpenChange={onOpenChange}
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />

          <Field id="name" label="Name" error={state.fieldErrors?.name}>
            <Input
              id="name"
              name="name"
              required
              autoFocus
              maxLength={200}
              defaultValue={defaults.name}
            />
          </Field>

          {/* Not a field. The slug is in every URL for this project, so it is
              fixed after creation — and `updateProject` would ignore it even if
              this posted a value. Shown because it is worth knowing, disabled
              because it is not a decision available here. */}
          <Field id="slug-fixed" label="URL slug" hint="Fixed after creation.">
            <Input id="slug-fixed" value={slug} disabled readOnly />
          </Field>

          <ProjectCommonFields state={state} defaults={defaults} />
        </>
      )}
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

export type MilestoneDefaults = {
  title: string;
  description: string | null;
  dueDate: string | null;
};

/**
 * Status is not here, in either mode.
 *
 * `milestone_status` is the contract's state machine, and a milestone moves
 * through it via `MilestoneStatusMenu` — which offers only legal transitions
 * and knows approve/reject belong to the project owner. A status select on this
 * form would be a second, permissive path to the same column.
 *
 * `titleLocked` is for a milestone linked to a doqtri heading, whose title
 * doqtri owns (D-12). The input stays in the form, read-only rather than
 * disabled, so the value is still submitted and the schema still passes;
 * `updateMilestone` then leaves the column alone.
 */
function MilestoneFields({
  state,
  defaults,
  titleLocked = false,
}: {
  state: ActionState;
  defaults?: MilestoneDefaults;
  titleLocked?: boolean;
}) {
  return (
    <>
      <Field
        id="m-title"
        label="Title"
        error={state.fieldErrors?.title}
        hint={
          titleLocked
            ? "Managed by doqtri — rename the heading in the plan."
            : undefined
        }
      >
        <Input
          id="m-title"
          name="title"
          required
          autoFocus={!titleLocked}
          readOnly={titleLocked}
          aria-readonly={titleLocked || undefined}
          className={titleLocked ? "text-muted-foreground" : undefined}
          maxLength={300}
          defaultValue={defaults?.title}
        />
      </Field>

      <Field id="m-description" label="Description" optional>
        <Textarea
          id="m-description"
          name="description"
          rows={3}
          maxLength={4000}
          defaultValue={defaults?.description ?? ""}
        />
      </Field>

      <Field id="m-dueDate" label="Due date" optional error={state.fieldErrors?.dueDate}>
        <Input
          id="m-dueDate"
          name="dueDate"
          type="date"
          defaultValue={defaults?.dueDate ?? ""}
        />
      </Field>
    </>
  );
}

export function CreateMilestoneDialog({
  projectId,
  label = "New milestone",
  size,
  variant,
}: TriggerProps & {
  projectId: string;
}) {
  // Rendered only on the project's own pages, whose URL carries the slug.
  const { slug } = useParams<{ slug: string }>();
  const openPage = useOpenPage();

  return (
    <FormDialog
      trigger={<TriggerButton label={label} size={size} variant={variant} />}
      title="New milestone"
      description="Groups tasks whose completion is proved on-chain."
      submitLabel="Create milestone"
      submitIcon={ICON.add}
      successMessage="Milestone created"
      onSuccess={({ id }) => openPage(`/projects/${slug}/milestones/${id}`)}
      action={createMilestone}
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          {/* Every milestone starts Proposed — the contract's initial state. */}
          <input type="hidden" name="status" value="proposed" />
          <MilestoneFields state={state} />
        </>
      )}
    </FormDialog>
  );
}

export function EditMilestoneDialog({
  milestoneId,
  projectId,
  defaults,
  titleLocked = false,
  open,
  onOpenChange,
}: {
  milestoneId: string;
  projectId: string;
  defaults: MilestoneDefaults;
  /** Linked to a doqtri heading: the title is shown read-only (D-12). */
  titleLocked?: boolean;
} & EditProps) {
  return (
    <FormDialog
      title="Edit milestone"
      description="Status changes separately, from the list or the milestone's page."
      submitLabel="Save changes"
      successMessage="Milestone updated"
      action={updateMilestone}
      open={open}
      onOpenChange={onOpenChange}
    >
      {(state) => (
        <>
          <input type="hidden" name="milestoneId" value={milestoneId} />
          <input type="hidden" name="projectId" value={projectId} />
          {/* updateMilestone ignores status; the schema still requires one. */}
          <input type="hidden" name="status" value="proposed" />
          <MilestoneFields state={state} defaults={defaults} titleLocked={titleLocked} />
        </>
      )}
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Proofs
// ---------------------------------------------------------------------------

export type ProofDefaults = {
  milestoneId: string | null;
  contractId: string | null;
  txHash: string | null;
  network: string;
  walletAddress: string | null;
  proofUrl: string | null;
  notes: string | null;
};

function ProofFields({
  state,
  milestones,
  defaults,
}: {
  state: ActionState;
  milestones: Option[];
  defaults?: ProofDefaults;
}) {
  return (
    <>
      <Field
        id="p-contractId"
        label="Contract ID"
        optional
        // The schema requires at least one of contract id / tx hash / URL,
        // mirroring the stellar_proofs_has_evidence CHECK. The refinement
        // reports on this field, so the rule is stated here.
        hint="Needs at least one: contract ID, tx hash or proof link."
        error={state.fieldErrors?.contractId}
      >
        <Input
          id="p-contractId"
          name="contractId"
          placeholder="C…"
          spellCheck={false}
          defaultValue={defaults?.contractId ?? ""}
        />
      </Field>

      <Field id="p-txHash" label="Transaction hash" optional error={state.fieldErrors?.txHash}>
        <Input
          id="p-txHash"
          name="txHash"
          spellCheck={false}
          defaultValue={defaults?.txHash ?? ""}
        />
      </Field>

      <FieldRow>
        <Field id="p-network" label="Network">
          <SelectField
            id="p-network"
            name="network"
            defaultValue={defaults?.network ?? "testnet"}
          >
            {Object.entries(NETWORK_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectField>
        </Field>

        <Field id="p-milestoneId" label="Milestone" optional>
          <SelectField
            id="p-milestoneId"
            name="milestoneId"
            defaultValue={defaults?.milestoneId ?? ""}
          >
            <option value="">None</option>
            {milestones.map((milestone) => (
              <option key={milestone.id} value={milestone.id}>
                {milestone.title ?? milestone.name}
              </option>
            ))}
          </SelectField>
        </Field>
      </FieldRow>

      <Field
        id="p-walletAddress"
        label="Wallet address"
        optional
        hint="The account that sent the transaction."
        error={state.fieldErrors?.walletAddress}
      >
        <Input
          id="p-walletAddress"
          name="walletAddress"
          placeholder="G…"
          spellCheck={false}
          defaultValue={defaults?.walletAddress ?? ""}
        />
      </Field>

      <Field id="p-proofUrl" label="Proof link" optional error={state.fieldErrors?.proofUrl}>
        <Input
          id="p-proofUrl"
          name="proofUrl"
          type="url"
          placeholder="https://"
          defaultValue={defaults?.proofUrl ?? ""}
        />
      </Field>

      <Field id="p-notes" label="Notes" optional>
        <Textarea
          id="p-notes"
          name="notes"
          rows={2}
          maxLength={2000}
          defaultValue={defaults?.notes ?? ""}
        />
      </Field>
    </>
  );
}

export function CreateProofDialog({
  projectId,
  milestones,
  label = "Record proof",
  defaultMilestoneId,
  size,
  variant,
}: TriggerProps & {
  projectId: string;
  milestones: Option[];
  /** Pre-selects the milestone, for the milestone's own page. */
  defaultMilestoneId?: string;
}) {
  const defaults: ProofDefaults | undefined = defaultMilestoneId
    ? {
        milestoneId: defaultMilestoneId,
        contractId: null,
        txHash: null,
        network: "testnet",
        walletAddress: null,
        proofUrl: null,
        notes: null,
      }
    : undefined;

  return (
    <FormDialog
      trigger={
        <TriggerButton
          label={label}
          size={size}
          variant={variant}
          // A small trigger still needs a 44px target under a finger.
          className={size ? "pointer-coarse:h-11" : undefined}
        />
      }
      title="Record proof"
      description="On-chain evidence a reviewer can check."
      submitLabel="Record proof"
      submitIcon={ICON.add}
      successMessage="Proof recorded"
      action={createProof}
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <ProofFields state={state} milestones={milestones} defaults={defaults} />
        </>
      )}
    </FormDialog>
  );
}

export function EditProofDialog({
  proofId,
  projectId,
  milestones,
  defaults,
  open,
  onOpenChange,
}: {
  proofId: string;
  projectId: string;
  milestones: Option[];
  defaults: ProofDefaults;
} & EditProps) {
  return (
    <FormDialog
      title="Edit proof"
      submitLabel="Save changes"
      successMessage="Proof updated"
      action={updateProof}
      open={open}
      onOpenChange={onOpenChange}
    >
      {(state) => (
        <>
          <input type="hidden" name="proofId" value={proofId} />
          <input type="hidden" name="projectId" value={projectId} />
          <ProofFields state={state} milestones={milestones} defaults={defaults} />
        </>
      )}
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Deployments
// ---------------------------------------------------------------------------

/**
 * The deployment log is append-only: recording a release is how the current
 * state changes, so there is a create dialog and no edit one.
 */
export function CreateDeploymentDialog({
  projectId,
  label = "Record deployment",
  size,
  variant,
}: TriggerProps & {
  projectId: string;
}) {
  return (
    <FormDialog
      trigger={<TriggerButton label={label} size={size} variant={variant} />}
      title="Record deployment"
      description="Adds to the release history; the newest entry is current."
      submitLabel="Record deployment"
      submitIcon={ICON.add}
      successMessage="Deployment recorded"
      action={createDeployment}
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />

          <FieldRow>
            <Field id="d-status" label="Status" error={state.fieldErrors?.status}>
              <SelectField id="d-status" name="status" defaultValue="testnet">
                {DEPLOYMENT_STATUS_ORDER.map((status) => (
                  <option key={status} value={status}>
                    {DEPLOYMENT_STATUS[status].label}
                  </option>
                ))}
              </SelectField>
            </Field>

            <Field
              id="d-network"
              label="Network"
              // deployments_network_required: anything past not_started has to
              // say where it happened. The schema reports it on this field.
              hint="Required once past Not Started."
              error={state.fieldErrors?.network}
            >
              <SelectField id="d-network" name="network" defaultValue="testnet">
                <option value="">None</option>
                {Object.entries(NETWORK_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </SelectField>
            </Field>
          </FieldRow>

          <Field
            id="d-contractId"
            label="Contract ID"
            optional
            error={state.fieldErrors?.contractId}
          >
            <Input id="d-contractId" name="contractId" placeholder="C…" spellCheck={false} />
          </Field>

          <Field
            id="d-txHash"
            label="Transaction hash"
            optional
            error={state.fieldErrors?.txHash}
          >
            <Input id="d-txHash" name="txHash" spellCheck={false} />
          </Field>

          <Field id="d-releaseNotes" label="Release notes" optional>
            <Textarea id="d-releaseNotes" name="releaseNotes" rows={3} maxLength={4000} />
          </Field>
        </>
      )}
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

/**
 * The caller's own profile — which is now only their display name.
 *
 * The wallet address used to be a second field here, a free-text `G…` box that
 * wrote straight to `profiles.wallet_address`. It is gone, and not because a
 * typo was likely: an address that is typed is *claimed*, and one that arrives
 * through a signed challenge is *proved*. Every address on every profile is now
 * the second kind, which is what the member roster and the anchoring flow have
 * been quietly assuming all along.
 *
 * The address is shown, and bound for the first time, in Settings via
 * `WalletConnect`. After that it cannot be changed at all — see
 * `profiles_freeze_wallet_address`.
 */
export function EditProfileDialog({
  defaults,
  label = "Edit profile",
}: {
  defaults: { displayName: string };
  label?: string;
}) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline">
          <ICON.edit data-icon="inline-start" />
          {label}
        </Button>
      }
      title="Edit profile"
      description="How you appear to teammates."
      submitLabel="Save profile"
      successMessage="Profile updated"
      action={updateProfile}
    >
      {(state) => (
        <Field id="displayName" label="Display name" error={state.fieldErrors?.displayName}>
          <Input
            id="displayName"
            name="displayName"
            required
            autoFocus
            maxLength={120}
            defaultValue={defaults.displayName}
          />
        </Field>
      )}
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

/**
 * The role picker, shared by add and edit for the usual reason.
 *
 * `owner` is not among the options: `ASSIGNABLE_ROLES` omits it because the
 * owner row mirrors `projects.owner_id`, which the RLS policies and the
 * contract's approver check both key off. Handing it out here would leave a
 * project with two owners and only one of them recorded where it counts.
 */
function RoleField({
  state,
  defaultValue = "member",
}: {
  state: ActionState;
  defaultValue?: string;
}) {
  const [role, setRole] = useState(defaultValue);

  return (
    <Field
      id="m-role"
      label="Role"
      hint={MEMBER_ROLE[role as keyof typeof MEMBER_ROLE]?.description}
      error={state.fieldErrors?.role}
    >
      <SelectField id="m-role" name="role" value={role} onValueChange={setRole}>
        {ASSIGNABLE_ROLES.map((role) => (
          <option key={role} value={role}>
            {MEMBER_ROLE[role].label}
          </option>
        ))}
      </SelectField>
    </Field>
  );
}

/**
 * Adds someone to a project, by identifier or by picking a known teammate.
 *
 * Two paths because neither subsumes the other. The picker only offers people
 * `shares_project_with()` already matches — in a single-project workspace that
 * is nobody, since the visible set *is* the roster — so it cannot grow a team
 * past whoever was seeded. Typing an identifier can reach anyone with an
 * account, but it means knowing one, and `profiles` is invisible to this client
 * for strangers, so the picker cannot show anything to jog a memory.
 *
 * One field takes all three identifiers rather than a tab per kind: the formats
 * cannot collide, so the server works out what it was given (see
 * `classifyMemberIdentifier`). Three tabs would make an admin classify what
 * they are holding before they may paste it.
 *
 * Typing is the default because it is the path that always works. The picker is
 * offered above it only when it has candidates; otherwise it is absent rather
 * than present-and-empty.
 */
export function AddMemberDialog({
  projectId,
  candidates,
  label = "Add member",
}: {
  projectId: string;
  candidates: { id: string; name: string }[];
  label?: string;
}) {
  const [byIdentifier, setByIdentifier] = useState(true);
  const [invite, setInvite] = useState<OpenedInvite | null>(null);
  const canPick = candidates.length > 0;
  const useIdentifier = byIdentifier || !canPick;

  return (
    <>
    <FormDialog
      trigger={
        <Button size="sm">
          <ICON.add data-icon="inline-start" />
          {label}
        </Button>
      }
      title="Add member"
      description="Grant access and pick a role."
      submitLabel="Add member"
      submitIcon={ICON.add}
      // An invite opens a dialog of its own with the link, which says the rest.
      successMessage={(result) => (result.invite ? null : "Member added")}
      onSuccess={(result) => setInvite(result.invite ?? null)}
      // Each invite is an email, so a double click must not be two of them.
      singleSubmit
      // Two actions, one dialog: the typed path resolves the identifier in a
      // SECURITY DEFINER function, the picker already holds a user id and
      // inserts directly. Sharing one action would mean branching on which
      // field happened to be filled in.
      action={useIdentifier ? addProjectMemberByIdentifier : addProjectMember}
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />

          {useIdentifier ? (
            <Field
              id="m-identifier"
              label="Username, email or wallet address"
              hint="An email address gets an invite, with or without a qdit account."
              error={state.fieldErrors?.identifier}
            >
              <Input
                id="m-identifier"
                name="identifier"
                // Deliberately not `type="email"`: the browser would refuse to
                // submit a username or a G-address as "not an email", before
                // the server ever saw which of the three it was.
                required
                autoFocus
                autoCapitalize="none"
                spellCheck={false}
                placeholder="ada · them@example.com · G…"
              />
            </Field>
          ) : (
            <Field id="m-userId" label="Person" error={state.fieldErrors?.userId}>
              <SelectField id="m-userId" name="userId" defaultValue="">
                <option value="" disabled>
                  Choose someone…
                </option>
                {candidates.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </option>
                ))}
              </SelectField>
            </Field>
          )}

          {canPick ? (
            <button
              type="button"
              onClick={() => setByIdentifier((current) => !current)}
              className="focus-ring transition-qdit -mt-1 self-start rounded-sm text-xs text-muted-foreground hover:text-primary"
            >
              {useIdentifier
                ? `Or pick from ${candidates.length} teammate${candidates.length === 1 ? "" : "s"}`
                : "Or add by username, email or wallet"}
            </button>
          ) : null}

          <RoleField state={state} />
        </>
      )}
    </FormDialog>

    <InviteLinkDialog invite={invite} onClose={() => setInvite(null)} />
    </>
  );
}

/** Changes one member's role. Opened from the row's overflow menu. */
export function EditMemberRoleDialog({
  projectId,
  member,
  open,
  onOpenChange,
}: {
  projectId: string;
  member: { id: string; name: string; role: string };
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <FormDialog
      title={`Change ${member.name}'s role`}
      description="Sets what they may create, edit and approve."
      submitLabel="Save role"
      successMessage="Role updated"
      action={updateProjectMemberRole}
      open={open}
      onOpenChange={onOpenChange}
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="userId" value={member.id} />
          <RoleField state={state} defaultValue={member.role} />
        </>
      )}
    </FormDialog>
  );
}
