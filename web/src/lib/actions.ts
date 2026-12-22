"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { z, type ZodError } from "zod";

import {
  deploymentSchema,
  milestoneSchema,
  profileSchema,
  classifyMemberIdentifier,
  fieldErrorsOf,
  projectFormValues,
  projectMemberIdentifierSchema,
  projectMemberSchema,
  projectSchema,
  projectUpdateSchema,
  proofSchema,
  taskFieldsSchema,
  taskSchema,
  type TaskFieldsInput,
} from "@/lib/schemas";
import {
  MILESTONE_OWNER_ONLY,
  MILESTONE_STATUS,
  MILESTONE_TRANSITIONS,
  type MilestoneStatus,
} from "@/lib/constants";
import { parseClientId } from "@/lib/auth/oauth-grants";
import { openInvite } from "@/lib/invites/send";
import type { EntryCheck } from "@/lib/hackathon/types";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/supabase/server";

/**
 * Every mutation returns this shape rather than throwing, so a form can render
 * the failure inline instead of blowing up to an error boundary.
 *
 * These actions re-validate with the same zod schema the client used. The
 * client copy is a convenience; this one is the boundary, because a POST can be
 * made without ever loading the form.
 */
export type ActionState = {
  ok?: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
  /**
   * An on-chain submission that reached the network but was not confirmed
   * within its budget. Not an error — the transaction may still land — so it
   * carries the hash rather than a message, and the UI shows "still confirming"
   * with a way to check, instead of a failure. Only the anchoring actions in
   * `chain/actions.ts` ever set this.
   */
  pending?: boolean;
  txHash?: string;
  /**
   * The id of the row a create made. Set by `createProject` and
   * `createMilestone`, so the dialog can go on to it.
   */
  id?: string;
  /**
   * The hackathon dialog's pre-submit check (QDIT-55). Set only by
   * `checkHackathonEntry`; never with `ok`, so the dialog stays open on it.
   */
  entryCheck?: EntryCheck;
  /**
   * An invite that was just opened or sent again, with its link. The link is
   * shown this once: only a hash of it is stored. `delivery` says whether it
   * was also emailed.
   */
  invite?: { email: string; link: string; delivery: "sent" | "off" | "failed" };
};

function toFieldErrors(error: ZodError): ActionState {
  return { fieldErrors: fieldErrorsOf(error) };
}

/** Empty strings from a form mean "not set", not "set to empty". */
function orNull(value: FormDataEntryValue | null): string | null {
  const text = String(value ?? "").trim();
  return text === "" ? null : text;
}

/** Raised verbatim by `tasks_guard_assignee` (QDIT-52). */
const ASSIGNEE_NOT_MEMBER = "The assignee is not a member of this project.";

/**
 * Turns a Postgres error into something a person can act on. Anything
 * unrecognised is passed through rather than replaced with a generic message,
 * which would hide the cause.
 */
function friendly(message: string, code?: string): string {
  if (code === "23505") return "That already exists — try a different name or slug.";
  if (code === "42501" || code === "PGRST301") {
    return "You do not have permission to do that in this project.";
  }
  if (code === "23514") {
    // tasks_guard_assignee's own message says which field and why.
    if (message === ASSIGNEE_NOT_MEMBER) return ASSIGNEE_NOT_MEMBER;
    return "That value is not allowed by the database constraints.";
  }
  return message;
}

/**
 * Every mutation revalidates the same way.
 *
 * A row shows up on the board, the project overview, the dashboard rollup and
 * the cross-project list at once, so scoping the path would just be guessing
 * which of the four to leave stale.
 */
function revalidateAll(): void {
  revalidatePath("/", "layout");
}

/**
 * Deletes are all the same shape — an id, one table, RLS deciding whether it
 * lands. Returning `{ ok: true }` on a no-op row is deliberate: a delete whose
 * target is already gone got what it asked for.
 *
 * `leaveTo` is for a delete from the row's own page. Redirecting here, not in
 * the browser afterwards, is what keeps that page from re-rendering as Not
 * found on the way out.
 */
async function deleteRow(
  table: "tasks" | "projects" | "milestones" | "stellar_proofs" | "deployments",
  id: string,
  leaveTo?: string,
): Promise<ActionState> {
  const supabase = await createClient();
  const { error } = await supabase.from(table).delete().eq("id", id);

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  if (leaveTo) redirect(leaveTo, RedirectType.replace);
  return { ok: true };
}

// ---------------------------------------------------------------------------

export async function createTask(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = taskSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    status: String(formData.get("status") || "todo"),
    priority: String(formData.get("priority") || "medium"),
    milestoneId: String(formData.get("milestoneId") ?? ""),
    assigneeId: String(formData.get("assigneeId") ?? ""),
    dueDate: String(formData.get("dueDate") ?? ""),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const supabase = await createClient();
  const { error } = await supabase.from("tasks").insert({
    project_id: parsed.data.projectId,
    title: parsed.data.title,
    description: orNull(formData.get("description")),
    status: parsed.data.status,
    priority: parsed.data.priority,
    milestone_id: orNull(formData.get("milestoneId")),
    assignee_id: orNull(formData.get("assigneeId")),
    due_date: orNull(formData.get("dueDate")),
  });

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

export async function updateTask(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const taskId = String(formData.get("taskId") ?? "");
  if (!taskId) return { error: "Missing task." };

  const parsed = taskSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    status: String(formData.get("status") || "todo"),
    priority: String(formData.get("priority") || "medium"),
    milestoneId: String(formData.get("milestoneId") ?? ""),
    assigneeId: String(formData.get("assigneeId") ?? ""),
    dueDate: String(formData.get("dueDate") ?? ""),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const supabase = await createClient();
  // project_id is not updatable: moving a task between projects would strand
  // its milestone, which belongs to the old one.
  const { error } = await supabase
    .from("tasks")
    .update({
      title: parsed.data.title,
      description: orNull(formData.get("description")),
      status: parsed.data.status,
      priority: parsed.data.priority,
      milestone_id: orNull(formData.get("milestoneId")),
      assignee_id: orNull(formData.get("assigneeId")),
      due_date: orNull(formData.get("dueDate")),
    })
    .eq("id", taskId);

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

/**
 * An in-place edit of one or more of a task's fields, from the board card or
 * the task panel (QDIT-53). Writes only the keys given, so two pickers saved
 * close together never overwrite each other with stale values the way two
 * whole-form `updateTask` saves would.
 */
export async function updateTaskFields(
  taskId: string,
  fields: TaskFieldsInput,
): Promise<ActionState> {
  if (!z.guid().safeParse(taskId).success) return { error: "Missing task." };

  const parsed = taskFieldsSchema.safeParse(fields);
  if (!parsed.success) return toFieldErrors(parsed.error);

  const patch: {
    assignee_id?: string | null;
    milestone_id?: string | null;
    priority?: TaskFieldsInput["priority"];
    due_date?: string | null;
  } = {};
  if (parsed.data.assigneeId !== undefined) patch.assignee_id = parsed.data.assigneeId;
  if (parsed.data.milestoneId !== undefined) patch.milestone_id = parsed.data.milestoneId;
  if (parsed.data.priority !== undefined) patch.priority = parsed.data.priority;
  if (parsed.data.dueDate !== undefined) patch.due_date = parsed.data.dueDate;

  if (Object.keys(patch).length === 0) return { ok: true };

  const supabase = await createClient();
  const { error } = await supabase.from("tasks").update(patch).eq("id", taskId);

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

export async function updateTaskStatus(taskId: string, status: string): Promise<ActionState> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("tasks")
    .update({ status: status as "todo" | "in_progress" | "done" })
    .eq("id", taskId);

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

/**
 * A drag on the board: the task's new column, plus the order of every card in
 * that column after the drop.
 *
 * Order is sent as the whole column rather than one index because a drop shifts
 * everything below it — writing only the moved row would leave the rest holding
 * stale positions that collide on the next read. `order_index` is what
 * `listBoard` sorts by, so these writes are what make the arrangement stick.
 */
export async function moveTask(
  taskId: string,
  status: string,
  orderedIds: string[],
): Promise<ActionState> {
  const supabase = await createClient();

  const { error } = await supabase
    .from("tasks")
    .update({ status: status as "todo" | "in_progress" | "done" })
    .eq("id", taskId);

  if (error) return { error: friendly(error.message, error.code) };

  // Positions are a nicety: if one fails the card is still in the right column,
  // so a failure here is reported but does not undo the move.
  const results = await Promise.all(
    orderedIds.map((id, index) =>
      supabase.from("tasks").update({ order_index: index }).eq("id", id),
    ),
  );

  const failed = results.find((result) => result.error);

  revalidateAll();

  if (failed?.error) {
    return { error: friendly(failed.error.message, failed.error.code) };
  }

  return { ok: true };
}

export async function deleteTask(taskId: string): Promise<ActionState> {
  return deleteRow("tasks", taskId);
}

export async function createProject(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return createProjectWithId(formData, crypto.randomUUID());
}

/**
 * Insert a project under an id chosen beforehand, and return it.
 *
 * The id is chosen first because a project's id is what goes on chain:
 * `create_project_ref` is signed for it before the row exists (QDIT-36), so
 * the row must be inserted under that same id. `createProject` picks a fresh
 * one; `createRegisteredProject` in `chain/actions.ts` passes the one the
 * owner just signed for.
 *
 * Choosing the id up front also means nothing is read back with `.select()`.
 * That read would go through the SELECT policy, which needs the owner's
 * membership row, and the AFTER INSERT trigger writes that row too late for
 * RETURNING to see.
 *
 * Exported for `chain/actions.ts`, which makes it callable from a browser like
 * any export of a "use server" file. A caller picking its own id gains
 * nothing: the insert policy still pins `owner_id` to the caller, and an id
 * already in use fails on the primary key.
 */
export async function createProjectWithId(formData: FormData, id: string): Promise<ActionState> {
  if (!z.guid().safeParse(id).success) return { error: "Missing project." };

  const parsed = projectSchema.safeParse(projectFormValues(formData));

  if (!parsed.success) return toFieldErrors(parsed.error);

  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  const supabase = await createClient();
  // owner_id must be the caller: the projects INSERT policy checks
  // `owner_id = auth.uid()`, and the on_project_created trigger then grants the
  // owner membership row that every other policy keys off.
  const { error } = await supabase.from("projects").insert({
    id,
    owner_id: user.id,
    name: parsed.data.name,
    slug: parsed.data.slug,
    description: orNull(formData.get("description")),
    status: parsed.data.status,
    repo_url: orNull(formData.get("repoUrl")),
    demo_url: orNull(formData.get("demoUrl")),
    docs_url: orNull(formData.get("docsUrl")),
  });

  if (error) {
    // Slugs are globally unique, and the person can only fix this one in the
    // form, so it belongs on the field. The dialog also reads a field error as
    // "fix this", not as a reason to offer Create without registering (QDIT-36).
    if (error.code === "23505" && error.message.includes("projects_slug_key")) {
      return { fieldErrors: { slug: "That slug is taken. Try a different one." } };
    }
    return { error: friendly(error.message, error.code) };
  }

  revalidateAll();
  return { ok: true, id };
}

export async function updateProject(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const projectId = String(formData.get("projectId") ?? "");
  if (!projectId) return { error: "Missing project." };

  // projectUpdateSchema, not projectSchema: the slug is fixed after creation.
  const parsed = projectUpdateSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    description: String(formData.get("description") ?? ""),
    status: String(formData.get("status") || "active"),
    repoUrl: String(formData.get("repoUrl") ?? ""),
    demoUrl: String(formData.get("demoUrl") ?? ""),
    docsUrl: String(formData.get("docsUrl") ?? ""),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const supabase = await createClient();
  // Neither owner_id nor slug is in this payload. Transferring ownership is a
  // separate operation, and the slug is in every URL for this project.
  const { error } = await supabase
    .from("projects")
    .update({
      name: parsed.data.name,
      description: orNull(formData.get("description")),
      status: parsed.data.status,
      repo_url: orNull(formData.get("repoUrl")),
      demo_url: orNull(formData.get("demoUrl")),
      docs_url: orNull(formData.get("docsUrl")),
    })
    .eq("id", projectId);

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

export async function deleteProject(
  projectId: string,
  onOwnPage = false,
): Promise<ActionState> {
  return deleteRow("projects", projectId, onOwnPage ? "/projects" : undefined);
}

export async function createMilestone(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = milestoneSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    status: String(formData.get("status") || "proposed"),
    dueDate: String(formData.get("dueDate") ?? ""),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const supabase = await createClient();
  // Chosen here so the dialog can open the new milestone.
  const id = crypto.randomUUID();
  const { error } = await supabase.from("milestones").insert({
    id,
    project_id: parsed.data.projectId,
    title: parsed.data.title,
    description: orNull(formData.get("description")),
    status: parsed.data.status,
    due_date: orNull(formData.get("dueDate")),
  });

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true, id };
}

/**
 * Title, description and due date. Status is deliberately absent — it moves
 * through `updateMilestoneStatus`, which enforces the contract's transitions.
 *
 * The title is left out for a milestone linked to a doqtri heading: doqtri
 * owns that title (D-12), the form shows it read-only, and the database's
 * `guard_milestone_update()` refuses a qdit session's change to it anyway.
 * Skipping it here keeps the rest of the edit working rather than failing the
 * whole save on a field the user could not change.
 */
export async function updateMilestone(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const milestoneId = String(formData.get("milestoneId") ?? "");
  if (!milestoneId) return { error: "Missing milestone." };

  const parsed = milestoneSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    status: String(formData.get("status") || "proposed"),
    dueDate: String(formData.get("dueDate") ?? ""),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const supabase = await createClient();
  const { count: linked, error: linkError } = await supabase
    .from("milestone_external_links")
    .select("id", { count: "exact", head: true })
    .eq("milestone_id", milestoneId);

  if (linkError) return { error: friendly(linkError.message, linkError.code) };

  const { error } = await supabase
    .from("milestones")
    .update({
      ...(linked ? {} : { title: parsed.data.title }),
      description: orNull(formData.get("description")),
      due_date: orNull(formData.get("dueDate")),
    })
    .eq("id", milestoneId);

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

/**
 * Moves a milestone through the contract's state machine.
 *
 * Every rule checked here is one `milestone_proof` enforces on-chain: the
 * transition must be legal (MILESTONE_TRANSITIONS), and approve/reject require
 * the caller to be the project owner. Postgres enforces none of it, so this
 * function is the only thing keeping the database in a state the contract can
 * later reproduce. When the Soroban call is wired up it goes here, after these
 * checks pass and before the row is written.
 */
export async function updateMilestoneStatus(
  milestoneId: string,
  next: MilestoneStatus,
  reason?: string,
): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  const note = (reason ?? "").trim();

  // A rejection has to say why. Checked here as well as by the database's
  // `milestone_reviews_rejection_has_reason` constraint — the constraint is the
  // boundary, this is the sentence someone can act on.
  if (next === "rejected" && !note) {
    return { error: "Say why this milestone is being rejected." };
  }

  if (note.length > 2000) {
    return { error: "Keep the reason under 2000 characters." };
  }

  const supabase = await createClient();
  const { data: milestone, error: readError } = await supabase
    .from("milestones")
    .select("status, project_id, projects(owner_id)")
    .eq("id", milestoneId)
    .maybeSingle();

  if (readError) return { error: friendly(readError.message, readError.code) };
  if (!milestone) return { error: "That milestone no longer exists." };

  const current = milestone.status as MilestoneStatus;
  if (current === next) return { ok: true };

  if (!MILESTONE_TRANSITIONS[current].includes(next)) {
    return {
      error:
        current === "approved"
          ? "An approved milestone is final and cannot be changed."
          : `A ${MILESTONE_STATUS[current].label.toLowerCase()} milestone cannot become ${MILESTONE_STATUS[next].label.toLowerCase()}.`,
    };
  }

  // `projects` embeds as an object here (many-to-one), but PostgREST's generated
  // types describe it as an array for some shapes — normalise before reading.
  const project = Array.isArray(milestone.projects)
    ? milestone.projects[0]
    : milestone.projects;

  if (MILESTONE_OWNER_ONLY.includes(next) && project?.owner_id !== user.id) {
    return { error: "Only the project owner can approve or reject a milestone." };
  }

  const { error } = await supabase
    .from("milestones")
    .update({ status: next })
    .eq("id", milestoneId);

  if (error) return { error: friendly(error.message, error.code) };

  // Here, not at the end: the move stands even if the review below fails.
  revalidateAll();

  /*
    Record the decision after the move, not with it.

    Two writes, not a transaction, because PostgREST has no client-side one and
    the failure modes are not symmetric. A status that moved without its review
    row is a milestone missing an explanation — bad, and visible. A review row
    for a move that never happened would be a record of something that did not
    occur, which is worse, and this ordering makes it impossible.

    Only decisions carry a review. `proposed → submitted` is somebody saying
    their work is ready, and a row per submission with an empty reason would
    bury the ones that matter.
  */
  if (MILESTONE_OWNER_ONLY.includes(next) || note) {
    const { error: reviewError } = await supabase.from("milestone_reviews").insert({
      milestone_id: milestoneId,
      project_id: milestone.project_id,
      from_status: current,
      to_status: next,
      reason: note || null,
      reviewer_id: user.id,
    });

    // The move already happened and is the thing the person was asking for.
    // Report the gap rather than pretending the whole action failed.
    if (reviewError) {
      return {
        error:
          "The milestone moved, but the reason could not be saved. Add it as a comment on the next decision.",
      };
    }
  }

  return { ok: true };
}

/** `leaveSlug` is the project's slug when deleting from the milestone's own page. */
export async function deleteMilestone(
  milestoneId: string,
  leaveSlug?: string,
): Promise<ActionState> {
  return deleteRow(
    "milestones",
    milestoneId,
    leaveSlug ? `/projects/${encodeURIComponent(leaveSlug)}/milestones` : undefined,
  );
}

export async function createProof(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = proofSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    milestoneId: String(formData.get("milestoneId") ?? ""),
    contractId: String(formData.get("contractId") ?? ""),
    txHash: String(formData.get("txHash") ?? ""),
    network: String(formData.get("network") || "testnet"),
    walletAddress: String(formData.get("walletAddress") ?? ""),
    proofUrl: String(formData.get("proofUrl") ?? ""),
    notes: String(formData.get("notes") ?? ""),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  const supabase = await createClient();
  const { error } = await supabase.from("stellar_proofs").insert({
    project_id: parsed.data.projectId,
    milestone_id: orNull(formData.get("milestoneId")),
    contract_id: orNull(formData.get("contractId")),
    tx_hash: orNull(formData.get("txHash")),
    network: parsed.data.network,
    wallet_address: orNull(formData.get("walletAddress")),
    proof_url: orNull(formData.get("proofUrl")),
    notes: orNull(formData.get("notes")),
    created_by: user.id,
  });

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

export async function updateProof(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const proofId = String(formData.get("proofId") ?? "");
  if (!proofId) return { error: "Missing proof." };

  const parsed = proofSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    milestoneId: String(formData.get("milestoneId") ?? ""),
    contractId: String(formData.get("contractId") ?? ""),
    txHash: String(formData.get("txHash") ?? ""),
    network: String(formData.get("network") || "testnet"),
    walletAddress: String(formData.get("walletAddress") ?? ""),
    proofUrl: String(formData.get("proofUrl") ?? ""),
    notes: String(formData.get("notes") ?? ""),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const supabase = await createClient();
  // created_by is left alone: it is who recorded the proof, not who last
  // touched it, and the "update own or as admin" policy keys off it.
  const { error } = await supabase
    .from("stellar_proofs")
    .update({
      milestone_id: orNull(formData.get("milestoneId")),
      contract_id: orNull(formData.get("contractId")),
      tx_hash: orNull(formData.get("txHash")),
      network: parsed.data.network,
      wallet_address: orNull(formData.get("walletAddress")),
      proof_url: orNull(formData.get("proofUrl")),
      notes: orNull(formData.get("notes")),
    })
    .eq("id", proofId);

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

export async function deleteProof(proofId: string): Promise<ActionState> {
  return deleteRow("stellar_proofs", proofId);
}

// ---------------------------------------------------------------------------

/**
 * The deployment log is append-only by design: the latest row for a project is
 * its current state, and the rows before it are the history. So this creates,
 * and there is no update — correcting a release means recording the next one.
 */
export async function createDeployment(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = deploymentSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    status: String(formData.get("status") || "not_started"),
    network: String(formData.get("network") ?? ""),
    contractId: String(formData.get("contractId") ?? ""),
    txHash: String(formData.get("txHash") ?? ""),
    releaseNotes: String(formData.get("releaseNotes") ?? ""),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  const supabase = await createClient();
  const { error } = await supabase.from("deployments").insert({
    project_id: parsed.data.projectId,
    status: parsed.data.status,
    network: (orNull(formData.get("network")) as "testnet" | "mainnet" | null) ?? null,
    contract_id: orNull(formData.get("contractId")),
    tx_hash: orNull(formData.get("txHash")),
    release_notes: orNull(formData.get("releaseNotes")),
    deployed_by: user.id,
    deployed_at: new Date().toISOString(),
  });

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

export async function deleteDeployment(deploymentId: string): Promise<ActionState> {
  return deleteRow("deployments", deploymentId);
}

// ---------------------------------------------------------------------------
// Members
//
// `project_members` is what every RLS policy in the app derives from, so these
// three actions are the only writes that can change what anyone else is allowed
// to do. RLS admits an admin to all of them; the extra rules below are the ones
// Postgres does not encode.
// ---------------------------------------------------------------------------

/**
 * Refuses any member write aimed at the project owner.
 *
 * `project_members: update/delete as admin` lets an admin touch *any* row in
 * the project, including the owner's — so without this an admin could demote or
 * remove the one person `projects: delete as owner` and the contract's
 * `approver == owner` check depend on, and nothing could put it back (the
 * bootstrap trigger only fires on project creation).
 *
 * Both records of ownership are consulted, because they are separate columns
 * that can in principle disagree: `projects.owner_id` is what the contract will
 * authenticate, and the `owner` membership row is what `member_role_rank()`
 * orders. Either one is enough to protect the row.
 */
async function ownerBlock(
  supabase: Awaited<ReturnType<typeof createClient>>,
  projectId: string,
  userId: string,
): Promise<string | null> {
  const [{ data: project }, { data: membership }] = await Promise.all([
    supabase.from("projects").select("owner_id").eq("id", projectId).maybeSingle(),
    supabase
      .from("project_members")
      .select("role")
      .eq("project_id", projectId)
      .eq("user_id", userId)
      .maybeSingle(),
  ]);

  if (project?.owner_id === userId || membership?.role === "owner") {
    return "The project owner's role cannot be changed or revoked.";
  }

  return null;
}

/**
 * Adds someone the caller can already see — a teammate from another project.
 *
 * Kept alongside `addProjectMemberByEmail` because picking a known name beats
 * typing an address, and `profiles` carries no email column, so the picker
 * cannot offer one. In a single-project workspace this path finds nobody by
 * construction (`listAddableMembers()` is the visible set minus the current
 * roster, and the visible set *is* the roster), which is exactly the hole the
 * email path fills.
 */
export async function addProjectMember(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = projectMemberSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    userId: String(formData.get("userId") ?? ""),
    role: String(formData.get("role") || "member"),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const supabase = await createClient();
  const { error } = await supabase.from("project_members").insert({
    project_id: parsed.data.projectId,
    user_id: parsed.data.userId,
    role: parsed.data.role,
  });

  // (project_id, user_id) is the primary key, so a duplicate arrives as 23505 —
  // which `friendly()` phrases for names and slugs and would read as nonsense.
  if (error?.code === "23505") {
    return { error: "They are already a member of this project." };
  }
  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

/**
 * Adds someone by username or wallet address — including someone the caller has
 * never shared a project with — or invites them by email address.
 *
 * An email address is always an invite, even when an account uses it. Adding
 * that account at once would tell the admin it exists, and qdit does not answer
 * that about somebody's address (see `lib/invites/send.ts`).
 *
 * The other two resolve inside one of two SECURITY DEFINER functions,
 * because RLS makes a stranger's `profiles` row invisible to every query this
 * client is allowed to make — there is no id to insert. Each of them authorizes
 * the caller as an admin of the target project *before* it looks the identifier
 * up, and performs the insert itself rather than handing back a user id, so
 * none can be turned into a directory. Their headers carry the full argument.
 *
 * ---------------------------------------------------------------------------
 * WHY ONE ACTION AND ONE FIELD RATHER THAN THREE OF EACH
 * ---------------------------------------------------------------------------
 * The three formats are mutually exclusive by construction — see
 * `classifyMemberIdentifier` — so the server can tell what it was given. Asking
 * an admin to pick "by email / by wallet / by username" before they may paste
 * something is asking them to classify it on the app's behalf, and they can
 * already see what they are holding.
 *
 * Which one is *primary* has moved once already and would have moved again:
 * `member_invite_by_wallet` made the wallet address primary on the grounds that
 * it was the only universal identifier, which registration then made false.
 * Dispatching on shape means there is no primary to get wrong.
 *
 * The failures below are the ones a user can act on, so each gets its own
 * sentence rather than a generic "could not add member". They are distinguished
 * by SQLSTATE rather than by message text, which is free to be reworded.
 */
export async function addProjectMemberByIdentifier(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = projectMemberIdentifierSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    identifier: String(formData.get("identifier") ?? ""),
    role: String(formData.get("role") || "member"),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const subject = classifyMemberIdentifier(parsed.data.identifier);

  if (subject.kind === "invalid") {
    return { fieldErrors: { identifier: subject.message } };
  }

  const supabase = await createClient();

  if (subject.kind === "email") {
    const result = await openInvite(supabase, {
      projectId: parsed.data.projectId,
      email: subject.value,
      role: parsed.data.role,
    });
    if (result.ok) revalidateAll();
    return result;
  }

  const { error } =
    subject.kind === "wallet"
      ? await supabase.rpc("add_project_member_by_wallet", {
          p_project_id: parsed.data.projectId,
          p_address: subject.value,
          p_role: parsed.data.role,
        })
      : await supabase.rpc("add_project_member_by_username", {
          p_project_id: parsed.data.projectId,
          p_username: subject.value,
          p_role: parsed.data.role,
        });

  if (error) {
    // 42501 insufficient_privilege — not an admin of this project.
    if (error.code === "42501") {
      return { error: "You need admin rights on this project to add members." };
    }

    // P0002 no_data_found — the identifier resolved to nobody. Named by kind,
    // because "no account matches that" leaves the admin wondering whether the
    // app even understood which of the three they typed.
    if (error.code === "P0002") {
      const missing = {
        wallet: "No qdit account has linked that wallet address. Invite them by email instead.",
        username: "No qdit account uses that username. Invite them by email instead.",
      } as const;

      return { fieldErrors: { identifier: missing[subject.kind] } };
    }

    // 22023 invalid_parameter_value — the function's own shape check. Reachable
    // only if this file and the migrations disagree about what a valid
    // identifier looks like, which is worth surfacing rather than hiding.
    if (error.code === "22023") {
      return { fieldErrors: { identifier: friendly(error.message, error.code) } };
    }

    // 23505 unique_violation — (project_id, user_id) is the primary key.
    if (error.code === "23505") {
      return { error: "They are already a member of this project." };
    }

    return { error: friendly(error.message, error.code) };
  }

  revalidateAll();
  return { ok: true };
}

export async function updateProjectMemberRole(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = projectMemberSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    userId: String(formData.get("userId") ?? ""),
    role: String(formData.get("role") || "member"),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  // Self-demotion is the other way to lock a project's administration out:
  // `admin` is the minimum for this whole surface, so an admin who set
  // themselves to `viewer` could not undo it.
  if (user.id === parsed.data.userId) {
    return { error: "You cannot change your own role. Ask an admin or the owner." };
  }

  const supabase = await createClient();
  const blocked = await ownerBlock(supabase, parsed.data.projectId, parsed.data.userId);
  if (blocked) return { error: blocked };

  const { error } = await supabase
    .from("project_members")
    .update({ role: parsed.data.role })
    .eq("project_id", parsed.data.projectId)
    .eq("user_id", parsed.data.userId);

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

/**
 * Not `deleteRow()`: `project_members` has a composite primary key, so it is
 * matched on both columns rather than on an `id`.
 */
export async function removeProjectMember(
  projectId: string,
  userId: string,
): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  if (user.id === userId) {
    return { error: "You cannot remove yourself from a project you administer." };
  }

  const supabase = await createClient();
  const blocked = await ownerBlock(supabase, projectId, userId);
  if (blocked) return { error: blocked };

  const { error } = await supabase
    .from("project_members")
    .delete()
    .eq("project_id", projectId)
    .eq("user_id", userId);

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

// ---------------------------------------------------------------------------

/**
 * The caller's own profile. `profiles: update own` is the policy, so this needs
 * no role check — RLS cannot be talked into writing anyone else's row.
 *
 * ---------------------------------------------------------------------------
 * THE WALLET ADDRESS IS NOT HERE ANY MORE
 * ---------------------------------------------------------------------------
 * It used to be: `EditProfileDialog` had a free-text `G…` box and this action
 * wrote whatever came out of it. Typing an address claims one; signing a
 * challenge proves one — and every address on every profile is now a proved
 * one, because the only things that write the column are registration and the
 * one-time link in `linkWalletToProfile`.
 *
 * Dropping it from the *action* and not merely from the form is the same
 * defence `projectMemberSchema` applies to the `owner` role: a hand-made POST
 * cannot set what is never read. And below both,
 * `profiles_freeze_wallet_address` refuses the write outright, so this is the
 * polite layer rather than the load-bearing one.
 *
 * `profileSchema.walletAddress` stays. The server still validates the shape of
 * an address elsewhere; nothing feeds it from a form.
 */
export async function updateProfile(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = profileSchema.safeParse({
    displayName: String(formData.get("displayName") ?? ""),
  });

  if (!parsed.success) return toFieldErrors(parsed.error);

  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ display_name: parsed.data.displayName })
    .eq("id", user.id);

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

/*
 * `saveWalletAddress()` was here and is deleted.
 *
 * It took a bare address and wrote it to the caller's profile — no signature,
 * no proof, just whatever the wallet kit had reported. Its own comment argued
 * that a form field would be "the only way it could be wrong", which was true
 * of typos and silent about everything else: the address was a claim either
 * way, and the account it named did not have to belong to the person claiming
 * it.
 *
 * Its replacement is `POST /api/auth/wallet/verify` with `intent: "link"`,
 * which accepts the same address only when it arrives inside a signed
 * challenge, and only once per account.
 */

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

/**
 * Marks notifications read.
 *
 * With no ids, marks everything unread as read — what opening the bell means.
 * With ids, marks just those, for a click that goes straight to a milestone.
 *
 * No ownership check, deliberately. The `notifications: mark own as read`
 * policy matches on `recipient_id = auth.uid()` in both USING and WITH CHECK,
 * so a request naming somebody else's row updates nothing. Restating the rule
 * here would put it in two places to drift apart, and the weaker of the two
 * would be the one people trusted.
 */
export async function markNotificationsRead(ids?: string[]): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  const supabase = await createClient();
  let query = supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .is("read_at", null);

  if (ids && ids.length > 0) query = query.in("id", ids);

  const { error } = await query;
  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

/**
 * Turns public proof pages on or off for one project.
 *
 * Its own action rather than a field on `updateProject`, because it is the one
 * setting on that form whose blast radius is outside the workspace. Flipping it
 * on makes every anchored milestone in the project readable at
 * `/p/[slug]/[milestone]` by anyone holding the link — that is the feature, and
 * it should be a deliberate act rather than something that rides along with a
 * description edit.
 *
 * Who may do it is left to RLS: `projects: update as admin` already restricts
 * writes to owners and admins, and this is a write.
 */
export async function setProjectPublicProofs(
  projectId: string,
  publish: boolean,
): Promise<ActionState> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("projects")
    .update({ public_proofs: publish })
    .eq("id", projectId);

  if (error) return { error: friendly(error.message, error.code) };

  revalidateAll();
  return { ok: true };
}

/**
 * Disconnects an app the user authorized through qdit's OAuth server.
 *
 * Three steps, in this order:
 *
 *   1. Record the revoke (`record_oauth_client_revocation`, D-59). From then
 *      on /api/v1 refuses every token the app holds for this user, including
 *      the access token Auth cannot recall, so the app's next call gets 401,
 *      and so do its writes through PostgREST (D-75). The same call marks
 *      the plan docs this user's connection kept linked as lost, so the doc
 *      cards say so at once. This comes first so that a disconnect reported
 *      as done has always cut that token off; if it fails, nothing has
 *      changed and the user retries.
 *   2. Revoke the grant in Supabase Auth: it marks the consent revoked, ends
 *      that client's sessions for this user and invalidates its refresh
 *      tokens, so the app's refresh after that 401 fails too — which is how
 *      doqtri learns to show "reconnect" (integration contract, section 5).
 *      If Auth refuses, the app's current tokens stay refused but its refresh
 *      still works, so it carries on with a fresh token; the user is told the
 *      disconnect failed and can try again.
 *   3. Mark those plan docs lost again (`mark_doc_link_connections_revoked`),
 *      which also upserts the revoke: either call alone leaves both on
 *      record.
 *
 * Only ever the caller's own grant: both RPCs and revokeGrant() act for the
 * session's user, and the client id is parsed as a UUID before it goes
 * anywhere.
 */
export async function revokeAuthorizedApp(clientId: string): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  const id = parseClientId(clientId);
  if (!id) return { error: "That is not a connected app." };

  const supabase = await createClient();

  const recorded = await supabase.rpc("record_oauth_client_revocation", { p_client_id: id });
  if (recorded.error) {
    console.error("record_oauth_client_revocation failed", recorded.error);
    return { error: "Could not disconnect that app. Try again." };
  }

  const { error } = await supabase.auth.oauth.revokeGrant({ clientId: id });

  if (error) {
    console.error("revokeGrant failed", error);
    return { error: "Could not disconnect that app. Try again." };
  }

  // The grant is gone. Step 1 already marked the plan docs this user's
  // connection kept linked as lost (20261026100100_doc_link_connections_
  // hardening.sql); this marks them again and upserts the revoke, so either
  // call alone leaves both on record. Had Auth refused the revoke,
  // step 1's mark would heal itself: doqtri's refresh still works, and its
  // next write, with a later iat, makes the connection live again. A failure
  // here is worth a log line, not a failed disconnect: the revoke and the
  // mark are already on record from step 1.
  const marked = await supabase.rpc("mark_doc_link_connections_revoked", { p_client_id: id });
  if (marked.error) console.error("mark_doc_link_connections_revoked failed", marked.error);

  // Settings, and every page that shows a doc card.
  revalidateAll();
  return { ok: true };
}
