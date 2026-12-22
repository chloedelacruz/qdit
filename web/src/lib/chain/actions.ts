"use server";

import { revalidatePath } from "next/cache";

import {
  buildUnsigned,
  chainConfig,
  reconcileHash,
  signedInvocation,
  submitSigned,
  type ChainConfig,
  type ChainMethod,
  type ChainVersion,
} from "@/lib/chain/client";
import {
  milestoneProofHash,
  proofHashBytes,
  type MilestoneDigestInput,
} from "@/lib/milestone-hash";
import { ACTION_READ_TIMEOUT_MS, getV2Members, readV2Milestone, type V2Role, type V2Target } from "@/lib/chain/v2";
import { DOQTRI_NEEDS_V1, MILESTONE_OWNER_ONLY, type MilestoneStatus } from "@/lib/constants";
import { ALREADY_ON_CHAIN } from "@/lib/chain/pending-registration";
import { isTxHash, isWalletAddress } from "@/lib/stellar";
import { createClient, getUser } from "@/lib/supabase/server";
import { createProjectWithId, type ActionState } from "@/lib/actions";
import { canContribute, getProjectRole } from "@/lib/queries";
import { PROOF_CHANGED, STALE_DECISION } from "@/lib/anchor-state";

/**
 * Anchoring a milestone on chain.
 *
 * Kept out of `actions.ts` because the shape is different from everything
 * there. A normal action is one call that validates and writes. These come in
 * pairs, because the signature has to happen in the browser:
 *
 *     prepare*  → server: authorize, hash, build + simulate, return XDR
 *     (wallet)  → browser: sign the XDR string, nothing else
 *     submit*   → server: verify the signature's transaction, submit, record
 *
 * Anchoring is deliberately **additive**. It never writes `milestones.status`.
 * Moving a milestone through the approval flow (`updateMilestoneStatus` in
 * `actions.ts`) and proving it on chain are separate acts, and the two are
 * allowed to disagree — a milestone can be approved in the app and not yet
 * anchored, or anchored against an older proof hash. The UI shows both rather
 * than pretending one implies the other.
 */

/** What the browser needs in order to raise a signing prompt. */
export type PreparedAnchor = {
  xdr: string;
  contractId: string;
  network: "testnet" | "mainnet";
  /** Null for project registration, which anchors no content. */
  proofHash: string | null;
  /**
   * Set only by `prepareNewProjectRegistration`: the id the project will be
   * created under, which is the id this transaction registers.
   */
  projectId?: string;
  /**
   * The simulated fee in stroops, for showing what this costs *before* the
   * wallet prompt. A tester asked for it in those words; another wanted to
   * project what a quarter of mainnet anchoring would come to and had no number
   * to multiply.
   */
  feeStroops: string | null;
  /** Something the signer must know before the wallet opens, such as a v2 resubmission clearing approvals. */
  notice?: string;
};

type Prepared = { ok: true; data: PreparedAnchor } | { ok: false; error: string };

function revalidateAll(): void {
  revalidatePath("/", "layout");
}

function notConfigured(): string {
  return "On-chain anchoring is not configured for this deployment.";
}

/**
 * Loads everything the digest covers.
 *
 * Both the milestone and its linked proofs, because a proof attached to a
 * milestone is part of what the anchor attests to — adding one changes the
 * hash, and the milestone reads as stale until it is re-anchored.
 */
async function digestInput(milestoneId: string): Promise<MilestoneDigestInput | null> {
  const supabase = await createClient();

  const { data: milestone } = await supabase
    .from("milestones")
    .select("id, project_id, title, description, due_date")
    .eq("id", milestoneId)
    .maybeSingle();

  if (!milestone) return null;

  const { data: proofs } = await supabase
    .from("stellar_proofs")
    .select("id, contract_id, tx_hash, network, wallet_address, proof_url")
    .eq("milestone_id", milestoneId);

  return {
    id: milestone.id,
    projectId: milestone.project_id,
    title: milestone.title,
    description: milestone.description,
    dueDate: milestone.due_date,
    proofs: (proofs ?? []).map((proof) => ({
      id: proof.id,
      contractId: proof.contract_id,
      txHash: proof.tx_hash,
      network: proof.network,
      walletAddress: proof.wallet_address,
      proofUrl: proof.proof_url,
    })),
  };
}

/* -------------------------------------------------------------------------- */
/* Project registration                                                       */
/* -------------------------------------------------------------------------- */

/** The threshold a v2 project starts with. Raising it needs approvers on the roster first. */
const FIRST_THRESHOLD = 1;

/** The call that registers `projectId` on each contract. The signer becomes the owner. */
function registrationCall(
  version: ChainVersion,
  projectId: string,
  signer: string,
): { method: ChainMethod; args: Record<string, unknown> } {
  return version === 2
    ? { method: "create_project", args: { project_id: projectId, owner: signer, threshold: FIRST_THRESHOLD } }
    : { method: "create_project_ref", args: { project_id: projectId, owner: signer } };
}

const DIFFERENT_REGISTRATION = "That signature is for a different registration.";

/**
 * The account that registers `projectId` in this envelope, or null when it
 * registers something else. The envelope came from a browser, or was found by a
 * hash that did, so nothing is recorded until it passes: the registration method
 * on our contract (`signedInvocation` throws otherwise), this project, owned by
 * the account that signed, and on v2 the starting threshold.
 */
function registrationSigner(envelopeXdr: string, config: ChainConfig, projectId: string): string | null {
  const version = config.version ?? 1;
  const { source, args } = signedInvocation(envelopeXdr, config, registrationCall(version, projectId, "").method);
  const matches =
    args[0] === projectId && args[1] === source && (version === 1 || args[2] === FIRST_THRESHOLD);
  return matches ? source : null;
}

/** What a confirmed registration leaves on the project's row. */
function registrationRow(config: ChainConfig, signer: string, txHash: string) {
  return {
    chain_version: config.version ?? (1 as const),
    chain_contract_id: config.contractId,
    chain_network: config.network,
    chain_owner_address: signer,
    chain_registered_tx: txHash,
    chain_registered_at: new Date().toISOString(),
  };
}

/**
 * Build the `create_project_ref` transaction, or `create_project` on v2.
 *
 * A project must exist on chain before any of its milestones can be anchored;
 * `submit_milestone_proof` returns `ProjectNotFound` otherwise. This is a
 * once-per-project act, and only the project owner should do it, because the
 * address that registers is the only one the contract will accept an approval
 * or rejection from afterwards — whatever `project_members` says.
 */
export async function prepareProjectRegistration(
  projectId: string,
  signer: string,
  version: ChainVersion = 1,
): Promise<Prepared> {
  const config = chainConfig(version);
  if (!config) return { ok: false, error: notConfigured() };
  if (!isWalletAddress(signer)) {
    return { ok: false, error: "That is not a Stellar account address." };
  }

  const user = await getUser();
  if (!user) return { ok: false, error: "Your session expired. Sign in again." };

  const supabase = await createClient();
  const { data: project } = await supabase
    .from("projects")
    .select("id, owner_id, chain_contract_id")
    .eq("id", projectId)
    .maybeSingle();

  if (!project) return { ok: false, error: "That project no longer exists." };
  if (project.owner_id !== user.id) {
    return {
      ok: false,
      error: "Only the project owner can register it on chain.",
    };
  }
  if (project.chain_contract_id) {
    return { ok: false, error: "This project is already registered on chain." };
  }
  if (version === 2) {
    const { count, error } = await supabase
      .from("project_doc_links")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId);
    if (error) return { ok: false, error: error.message };
    if (count) return { ok: false, error: DOQTRI_NEEDS_V1 };
  }

  try {
    const built = await buildUnsigned({ config, signer, ...registrationCall(version, projectId, signer) });
    return {
      ok: true,
      data: {
        xdr: built.xdr,
        contractId: config.contractId,
        network: config.network,
        proofHash: null,
        feeStroops: built.feeStroops,
      },
    };
  } catch (error) {
    return { ok: false, error: describe(error, config) };
  }
}

export async function submitProjectRegistration(
  projectId: string,
  signedXdr: string,
  version: ChainVersion = 1,
): Promise<ActionState> {
  const config = chainConfig(version);
  if (!config) return { error: notConfigured() };

  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  // Set once it is on the ledger: an error with a hash is one to look up, not sign again.
  let txHash: string | undefined;
  try {
    if (!registrationSigner(signedXdr, config, projectId)) return { error: DIFFERENT_REGISTRATION };
    const result = await submitSigned(signedXdr, config, registrationCall(version, projectId, "").method);

    if (result.status === "pending") {
      // Submitted but not yet confirmed. Registration is all-or-nothing on the
      // project row (the chain_registration_complete constraint), so nothing is
      // written until the ledger confirms. The browser keeps the hash and
      // finishes with `reconcileProjectRegistration`.
      return { pending: true, txHash: result.txHash };
    }
    txHash = result.txHash;

    const supabase = await createClient();
    const { error } = await supabase
      .from("projects")
      .update(registrationRow(config, result.signer, result.txHash))
      .eq("id", projectId);

    if (error) return { error: error.message, txHash };

    revalidateAll();
    return { ok: true };
  } catch (error) {
    return { error: describe(error, config), txHash };
  }
}

/**
 * Finish a registration that came back `pending`, from the hash the browser kept.
 *
 * The caller chooses the hash, so the transaction behind it is checked as the
 * live path checks a signature, and nothing is resubmitted. `dead` means this
 * hash can never register the project, so the browser may forget it.
 */
export async function reconcileProjectRegistration(
  projectId: string,
  txHash: string,
  version: ChainVersion = 1,
): Promise<ActionState & { dead?: true }> {
  const config = chainConfig(version);
  if (!config) return { error: notConfigured() };
  if (!isTxHash(txHash)) return { error: "That is not a transaction hash.", dead: true };

  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  const supabase = await createClient();
  const { data: project } = await supabase
    .from("projects")
    .select("owner_id, chain_contract_id")
    .eq("id", projectId)
    .maybeSingle();

  if (!project) return { error: "That project no longer exists." };
  if (project.owner_id !== user.id) return { error: "Only the project owner can register it on chain." };
  if (project.chain_contract_id) {
    // Recorded already, by another tab or the live path. Refresh the page that asked.
    revalidateAll();
    return { ok: true };
  }

  const outcome = await reconcileHash(txHash, config);
  if (outcome.status === "pending") return { pending: true, txHash };
  if (outcome.status === "failed") {
    return { error: "That registration failed on chain, so nothing was recorded. You can register again.", dead: true };
  }

  let signer: string | null;
  try {
    signer = registrationSigner(outcome.envelopeXdr, config, projectId);
  } catch (error) {
    return { error: describe(error, config), dead: true };
  }
  if (!signer) return { error: DIFFERENT_REGISTRATION, dead: true };

  const { error } = await supabase
    .from("projects")
    .update(registrationRow(config, signer, txHash))
    .eq("id", projectId);
  if (error) return { error: error.message };

  revalidateAll();
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Creating a project already registered                                      */
/* -------------------------------------------------------------------------- */

/**
 * Build `create_project_ref` for a project that doesn't exist yet.
 *
 * The create dialog asks for the signature *before* the project is created
 * (QDIT-36). The owner sees the wallet prompt, confirms, and only then does
 * the project exist. So the id is chosen here, signed for, and handed back for
 * `createRegisteredProject` to insert under.
 *
 * No owner check: the caller is about to create the project, so the caller is
 * its owner by construction. The insert policy enforces that when the row is
 * written.
 */
export async function prepareNewProjectRegistration(
  signer: string,
  version: ChainVersion = 1,
): Promise<Prepared> {
  const config = chainConfig(version);
  if (!config) return { ok: false, error: notConfigured() };
  if (!isWalletAddress(signer)) {
    return { ok: false, error: "That is not a Stellar account address." };
  }

  const user = await getUser();
  if (!user) return { ok: false, error: "Your session expired. Sign in again." };

  const projectId = crypto.randomUUID();

  try {
    const built = await buildUnsigned({ config, signer, ...registrationCall(version, projectId, signer) });
    return {
      ok: true,
      data: {
        xdr: built.xdr,
        contractId: config.contractId,
        network: config.network,
        proofHash: null,
        feeStroops: built.feeStroops,
        projectId,
      },
    };
  } catch (error) {
    return { ok: false, error: describe(error, config) };
  }
}

/**
 * Create the project and register it on chain, as one act.
 *
 * The form carries the project's fields plus `chainProjectId` and `signedXdr`,
 * the id and signature from `prepareNewProjectRegistration`, and `chainVersion`
 * when they are for v2. The order is what
 * keeps the two sides in step:
 *
 *   1. Check the signed transaction registers *this* id for its own signer.
 *      Nothing is written yet.
 *   2. Insert the row. If the form bounces (a slug already taken), stop: the
 *      transaction is never sent, so nothing reaches the chain.
 *   3. Submit. If it fails, delete the row again. Either both exist or
 *      neither does, and the person is told nothing was created.
 *
 * The one in-between state is a submission that reached the network but
 * didn't confirm in time. The project stays, because the registration may
 * still land. It is reported as pending, as on the project page.
 */
export async function createRegisteredProject(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const version: ChainVersion = formData.get("chainVersion") === "2" ? 2 : 1;
  const config = chainConfig(version);
  if (!config) return { error: notConfigured() };

  const projectId = String(formData.get("chainProjectId") ?? "");
  const signedXdr = String(formData.get("signedXdr") ?? "");
  if (!projectId || !signedXdr) {
    return { error: "The registration was incomplete. Nothing was created." };
  }

  // Step 1. That signer is what gets recorded as the owner.
  const { method } = registrationCall(version, projectId, "");
  let signer: string;
  try {
    const source = registrationSigner(signedXdr, config, projectId);
    if (!source) return { error: `${DIFFERENT_REGISTRATION} Nothing was created.` };
    signer = source;
  } catch (error) {
    return { error: describe(error, config) };
  }

  // Step 2.
  const created = await createProjectWithId(formData, projectId);
  if (!created.ok) return created;

  const supabase = await createClient();

  // Step 3.
  let result: Awaited<ReturnType<typeof submitSigned>>;
  try {
    result = await submitSigned(signedXdr, config, method);
  } catch (error) {
    const { error: deleteError } = await supabase.from("projects").delete().eq("id", projectId);
    revalidateAll();
    if (deleteError) {
      // The row outlived its registration, so "nothing was created" would be
      // false, and keeping the dialog open would only bounce a retry off its
      // own slug. Same shape as the warning below: the project exists.
      return {
        ok: true,
        id: projectId,
        error: `${describe(error, config)} The project was created but isn't registered, and it couldn't be removed. Use Register on chain on its page, or delete it.`,
      };
    }
    return { error: `${describe(error, config)} Nothing was created.` };
  }

  if (result.status === "pending") {
    return { ok: true, id: projectId, pending: true, txHash: result.txHash };
  }

  const { error } = await supabase
    .from("projects")
    .update(registrationRow(config, signer, result.txHash))
    .eq("id", projectId);

  revalidateAll();
  if (error) {
    // On chain, but the row didn't take it. The project exists either way, so
    // this is a success with a warning, not a failure that keeps the dialog
    // open over a project that was made.
    return {
      ok: true,
      id: projectId,
      txHash: result.txHash,
      error: `Registered on chain, but qdit could not record it: ${error.message}`,
    };
  }
  return { ok: true, id: projectId };
}

/* -------------------------------------------------------------------------- */
/* The v2 roster                                                              */
/* -------------------------------------------------------------------------- */

const INVALID_THRESHOLD = "Approvals needed must be at least 1 and no more than the approvers on the chain roster.";

type RosterProject = { ok: true; config: ChainConfig; ownerAddress: string } | { ok: false; error: string };

/** A v2 project whose roster the caller may change: they own it, in qdit. */
async function rosterProject(projectId: string): Promise<RosterProject> {
  const config = chainConfig(2);
  if (!config) return { ok: false, error: notConfigured() };

  const user = await getUser();
  if (!user) return { ok: false, error: "Your session expired. Sign in again." };

  const supabase = await createClient();
  const { data: project } = await supabase
    .from("projects")
    .select("owner_id, chain_version, chain_contract_id, chain_owner_address")
    .eq("id", projectId)
    .maybeSingle();

  if (!project) return { ok: false, error: "That project no longer exists." };
  if (project.owner_id !== user.id) {
    return { ok: false, error: "Only the project owner can change the chain roster." };
  }
  if (project.chain_version !== 2 || project.chain_contract_id !== config.contractId || !project.chain_owner_address) {
    return { ok: false, error: "This project isn't registered for team approvals on chain." };
  }
  return { ok: true, config, ownerAddress: project.chain_owner_address };
}

/** Build a call only the registering address may sign, on the project's own contract. */
async function prepareOwnerCall(
  projectId: string,
  signer: string,
  method: "add_member" | "set_threshold",
  args: Record<string, unknown>,
): Promise<Prepared> {
  if (!isWalletAddress(signer)) return { ok: false, error: "That is not a Stellar account address." };

  const project = await rosterProject(projectId);
  if (!project.ok) return project;
  if (project.ownerAddress !== signer) {
    return {
      ok: false,
      error: `Roster changes must be signed by the address that registered this project (${project.ownerAddress}).`,
    };
  }

  try {
    const built = await buildUnsigned({
      config: project.config,
      signer,
      method,
      args: { project_id: projectId, owner: signer, ...args },
    });
    return {
      ok: true,
      data: {
        xdr: built.xdr,
        contractId: project.config.contractId,
        network: project.config.network,
        proofHash: null,
        feeStroops: built.feeStroops,
      },
    };
  } catch (error) {
    return { ok: false, error: describe(error, project.config) };
  }
}

/** Send what `prepareOwnerCall` built. Nothing is stored: the roster is read from the contract. */
async function submitOwnerCall(
  projectId: string,
  signedXdr: string,
  method: "add_member" | "set_threshold",
): Promise<ActionState> {
  const project = await rosterProject(projectId);
  if (!project.ok) return { error: project.error };

  try {
    const { args } = signedInvocation(signedXdr, project.config, method);
    if (args[0] !== projectId) return { error: "That signature is for a different project." };

    const result = await submitSigned(signedXdr, project.config, method);
    if (result.status === "pending") return { pending: true, txHash: result.txHash };

    revalidateAll();
    return { ok: true };
  } catch (error) {
    return { error: describe(error, project.config) };
  }
}

/** `add_member`: put `member` on the project's chain roster. */
export async function prepareAddChainMember(
  projectId: string,
  signer: string,
  member: string,
  role: V2Role,
): Promise<Prepared> {
  if (!isWalletAddress(member)) return { ok: false, error: "That is not a Stellar account address." };
  if (role !== "Submitter" && role !== "Approver") return { ok: false, error: "Pick a role." };
  return prepareOwnerCall(projectId, signer, "add_member", { member, role: { tag: role, values: undefined } });
}

export async function submitAddChainMember(projectId: string, signedXdr: string): Promise<ActionState> {
  return submitOwnerCall(projectId, signedXdr, "add_member");
}

/** `set_threshold`: how many approvals a milestone needs. The contract holds it to the approver count. */
export async function prepareSetThreshold(
  projectId: string,
  signer: string,
  threshold: number,
): Promise<Prepared> {
  if (!Number.isInteger(threshold) || threshold < 1) return { ok: false, error: INVALID_THRESHOLD };
  return prepareOwnerCall(projectId, signer, "set_threshold", { threshold });
}

export async function submitSetThreshold(projectId: string, signedXdr: string): Promise<ActionState> {
  return submitOwnerCall(projectId, signedXdr, "set_threshold");
}

/* -------------------------------------------------------------------------- */
/* Milestone anchoring                                                        */
/* -------------------------------------------------------------------------- */

export type AnchorAction = "submit" | "approve" | "reject";

const METHOD: Record<AnchorAction, ChainMethod> = {
  submit: "submit_milestone_proof",
  approve: "approve_milestone",
  reject: "reject_milestone",
};

/** Which app status an on-chain action corresponds to, for the owner check. */
const IMPLIED_STATUS: Record<AnchorAction, MilestoneStatus> = {
  submit: "submitted",
  approve: "approved",
  reject: "rejected",
};

/** PostgREST describes a many-to-one embed as an array for some shapes. */
function embedded<T>(project: T | T[] | null | undefined): T | null {
  return (Array.isArray(project) ? project[0] : project) ?? null;
}

/** The contract a project's milestones are anchored on, from its own `chain_version`. */
function anchorConfig(
  project: { chain_version?: ChainVersion } | null,
): { ok: true; config: ChainConfig } | { ok: false; error: string } {
  const config = chainConfig(project?.chain_version);
  if (!config) return { ok: false, error: notConfigured() };
  return { ok: true, config };
}

const PROOF_HASH = /^[0-9a-f]{64}$/;

/**
 * `reviewedHash` is used only for approve and reject on v2: the proof hash the
 * approver's page showed, sent from the browser. It is never rebuilt here from
 * current content, which would approve a version the approver never saw
 * (D-108). If a resubmission landed since, the contract refuses with
 * ProofMismatch.
 */
export async function prepareMilestoneAnchor(
  milestoneId: string,
  action: AnchorAction,
  signer: string,
  reviewedHash: string | null = null,
): Promise<Prepared> {
  if (!isWalletAddress(signer)) {
    return { ok: false, error: "That is not a Stellar account address." };
  }

  const user = await getUser();
  if (!user) return { ok: false, error: "Your session expired. Sign in again." };

  const supabase = await createClient();
  const { data: milestone } = await supabase
    .from("milestones")
    .select("id, project_id, projects(owner_id, chain_contract_id, chain_owner_address, chain_version)")
    .eq("id", milestoneId)
    .maybeSingle();

  if (!milestone) return { ok: false, error: "That milestone no longer exists." };

  const project = embedded(milestone.projects);
  const target = anchorConfig(project);
  if (!target.ok) return target;
  const { config } = target;

  if (!project?.chain_contract_id) {
    return {
      ok: false,
      error: "Register this project on chain first — its milestones cannot be anchored until then.",
    };
  }
  if (project.chain_contract_id !== config.contractId) {
    return {
      ok: false,
      error:
        "This project is registered against a different contract than this deployment uses. Anchoring it here would split its history.",
    };
  }

  if (config.version === 2) {
    return prepareV2Anchor(config, milestone.project_id, milestoneId, action, signer, reviewedHash);
  }

  // The same rule updateMilestoneStatus enforces, and the same one the contract
  // enforces — checked here so the user is told why before a signing prompt
  // appears rather than after the simulation fails. v1 only: on v2 any
  // Approver on the chain roster decides.
  if (MILESTONE_OWNER_ONLY.includes(IMPLIED_STATUS[action]) && project.owner_id !== user.id) {
    return { ok: false, error: "Only the project owner can approve or reject a milestone." };
  }
  if (action !== "submit" && project.chain_owner_address !== signer) {
    return {
      ok: false,
      error: `Approve and reject must be signed by the address that registered this project (${project.chain_owner_address}).`,
    };
  }

  const input = await digestInput(milestoneId);
  if (!input) return { ok: false, error: "That milestone no longer exists." };

  const proofHash = milestoneProofHash(input);
  const args =
    action === "submit"
      ? {
          project_id: milestone.project_id,
          milestone_id: milestoneId,
          submitter: signer,
          proof_hash: proofHashBytes(proofHash),
        }
      : {
          project_id: milestone.project_id,
          milestone_id: milestoneId,
          approver: signer,
        };

  try {
    const built = await buildUnsigned({ config, signer, method: METHOD[action], args });
    return {
      ok: true,
      data: {
        xdr: built.xdr,
        contractId: config.contractId,
        network: config.network,
        // Only a submission anchors content. Approve and reject attest to a
        // hash already on chain, which is why the column is null for them.
        proofHash: action === "submit" ? proofHash : null,
        feeStroops: built.feeStroops,
      },
    };
  } catch (error) {
    return { ok: false, error: describe(error, config) };
  }
}

/** prepareMilestoneAnchor on v2: the caller's role on the chain roster decides, not qdit ownership. */
async function prepareV2Anchor(
  config: ChainConfig,
  projectId: string,
  milestoneId: string,
  action: AnchorAction,
  signer: string,
  reviewedHash: string | null,
): Promise<Prepared> {
  // The anchor row can only be written by a contributor (milestone_anchors RLS).
  // Refused before signing, so the chain never holds a decision qdit can't record.
  if (!canContribute(await getProjectRole(projectId))) {
    return { ok: false, error: "Only project members who can edit can sign for this project from qdit." };
  }

  const target = v2Target(config, projectId);
  let proofHash: string;
  let notice: string | undefined;
  let args: Record<string, unknown>;

  if (action === "submit") {
    const checked = await checkV2Role(target, milestoneId, signer, "Submitter");
    if (!checked.ok) return checked;
    notice = checked.notice;
    const input = await digestInput(milestoneId);
    if (!input) return { ok: false, error: "That milestone no longer exists." };
    proofHash = milestoneProofHash(input);
    args = { project_id: projectId, milestone_id: milestoneId, submitter: signer, proof_hash: proofHashBytes(proofHash) };
  } else {
    if (!reviewedHash || !PROOF_HASH.test(reviewedHash)) {
      return { ok: false, error: "Reload the milestone: the proof you reviewed couldn't be identified." };
    }
    const checked = await checkV2Role(target, milestoneId, signer, "Approver");
    if (!checked.ok) return checked;
    proofHash = reviewedHash;
    args = { project_id: projectId, milestone_id: milestoneId, approver: signer, proof_hash: proofHashBytes(proofHash) };
  }

  try {
    const built = await buildUnsigned({ config, signer, method: METHOD[action], args });
    return {
      ok: true,
      data: {
        xdr: built.xdr,
        contractId: config.contractId,
        network: config.network,
        proofHash,
        feeStroops: built.feeStroops,
        notice,
      },
    };
  } catch (error) {
    return { ok: false, error: describe(error, config) };
  }
}

export async function submitMilestoneAnchor(
  milestoneId: string,
  action: AnchorAction,
  signedXdr: string,
  proofHash: string | null,
): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again." };

  const supabase = await createClient();
  const { data: milestone } = await supabase
    .from("milestones")
    .select("id, project_id, projects(chain_version)")
    .eq("id", milestoneId)
    .maybeSingle();

  if (!milestone) return { error: "That milestone no longer exists." };

  const target = anchorConfig(embedded(milestone.projects));
  if (!target.ok) return { error: target.error };
  const { config } = target;

  try {
    // The row is recorded under what the signature names, so the two must agree
    // before anything is sent.
    const problem = signatureProblem(signedXdr, config, action, milestone.project_id, milestoneId, proofHash);
    if (problem) return { error: problem };

    const result = await submitSigned(signedXdr, config, METHOD[action]);

    if (result.status === "pending") {
      // Submitted, but the ledger had not confirmed it within the budget. No
      // anchor row is written — the version cannot be read back until it lands,
      // and a row here would assert a confirmation we do not have — but the hash
      // goes back to the caller so it can be watched and reconciled rather than
      // lost. This is the round-1 "nothing to show for it" (FEEDBACK-PLAN §P0).
      return { pending: true, txHash: result.txHash };
    }

    return await recordAnchor(config, {
      milestoneId,
      projectId: milestone.project_id,
      action,
      proofHash,
      txHash: result.txHash,
      signer: result.signer,
      ledger: result.ledger,
      userId: user.id,
    });
  } catch (error) {
    const failedOnChain = error instanceof Error && error.message === "The transaction failed on chain.";
    if (failedOnChain && config.version === 2 && action !== "submit") return { error: STALE_DECISION };
    return { error: describe(error, config) };
  }
}

/**
 * Reconcile a submission that came back `pending`.
 *
 * The transaction was sent and the caller kept the hash; this asks the ledger
 * whether it has since landed, and if it has, records the anchor exactly as the
 * live path would have. Nothing is resubmitted — a pending transaction is
 * already on the network, and sending it again would only race itself.
 *
 * Idempotent by the `tx_hash` unique constraint: reconciling twice, or
 * reconciling one the live poll also caught, records the row once and reports
 * success both times.
 *
 * An error that carries `txHash` says nothing about the transaction, so the
 * caller keeps the hash and asks again. Without it, this hash will never be
 * recorded.
 */
export async function reconcileMilestoneAnchor(
  milestoneId: string,
  action: AnchorAction,
  txHash: string,
  proofHash: string | null,
): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Your session expired. Sign in again.", txHash };

  const supabase = await createClient();
  const { data: milestone } = await supabase
    .from("milestones")
    .select("id, project_id, projects(chain_version)")
    .eq("id", milestoneId)
    .maybeSingle();

  if (!milestone) return { error: "That milestone no longer exists.", txHash };

  const target = anchorConfig(embedded(milestone.projects));
  if (!target.ok) return { error: target.error, txHash };
  const { config } = target;

  try {
    const outcome = await reconcileHash(txHash, config);
    if (outcome.status === "pending") {
      // Still not on the ledger. Not an error — keep the hash, keep waiting.
      return { pending: true, txHash };
    }
    if (outcome.status === "failed") {
      return { error: "That transaction failed on chain. Nothing was recorded." };
    }
    // The client names the milestone, action and hash it reconciles; they must
    // be what the confirmed transaction actually signed.
    const problem = signatureProblem(outcome.envelopeXdr, config, action, milestone.project_id, milestoneId, proofHash);
    if (problem) return { error: problem };

    return await recordAnchor(config, {
      milestoneId,
      projectId: milestone.project_id,
      action,
      proofHash,
      txHash,
      signer: outcome.signer,
      ledger: outcome.ledger,
      userId: user.id,
    });
  } catch (error) {
    return { error: describe(error, config), txHash };
  }
}

/**
 * Why an envelope can't be recorded as `action` on this milestone under
 * `proofHash`, or null when it can. The arguments are (project, milestone,
 * signer, proof hash), and the signer named must be the account that signed.
 * On v1, approve and reject carry no hash.
 */
function signatureProblem(
  envelopeXdr: string,
  config: ChainConfig,
  action: AnchorAction,
  projectId: string,
  milestoneId: string,
  proofHash: string | null,
): string | null {
  try {
    const { source, args } = signedInvocation(envelopeXdr, config, METHOD[action]);
    const signedHash = args[3] ? Buffer.from(args[3] as Uint8Array).toString("hex") : null;
    const expectedHash = config.version === 2 || action === "submit" ? proofHash : null;
    if (args[0] !== projectId || args[1] !== milestoneId || args[2] !== source || signedHash !== expectedHash) {
      return "That signature is for a different milestone or proof.";
    }
    return null;
  } catch (error) {
    return describe(error, config);
  }
}

function v2Target(config: ChainConfig, projectId: string): V2Target {
  return { id: projectId, network: config.network, contractId: config.contractId };
}

function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/**
 * On v2, submitting needs the Submitter role on the chain roster and deciding
 * needs the Approver role. Checked before the wallet opens so the signer learns
 * who can act instead of meeting a failed simulation. For a submission, also
 * says what a resubmission undoes on chain.
 */
async function checkV2Role(
  target: V2Target,
  milestoneId: string,
  signer: string,
  needed: V2Role,
): Promise<{ ok: true; notice?: string } | { ok: false; error: string }> {
  let members, current;
  try {
    [members, current] = await Promise.all([
      getV2Members(target, ACTION_READ_TIMEOUT_MS),
      readV2Milestone(target, milestoneId),
    ]);
  } catch (error) {
    console.error(`milestone_proof_v2: could not read the roster of ${target.id} before signing:`, error);
    return { ok: false, error: "The chain roster could not be read. Try again in a moment." };
  }

  const role = members.find((member) => member.address === signer)?.role;
  if (role !== needed) {
    const holders = members.filter((member) => member.role === needed).map((m) => shortAddress(m.address));
    const verb = needed === "Submitter" ? "submit" : "approve or reject";
    const who = holders.length
      ? `Sign from ${needed === "Submitter" ? "a Submitter" : "an Approver"} on the roster: ${holders.join(", ")}.`
      : `The roster has no ${needed} yet. The project owner can add one.`;
    const why = role
      ? `${shortAddress(signer)} is ${role === "Approver" ? "an Approver" : "a Submitter"} on this project's chain roster and can't ${verb}.`
      : `${shortAddress(signer)} isn't on this project's chain roster.`;
    return { ok: false, error: `${why} ${who}` };
  }

  if (needed === "Approver") {
    if (current?.approvers.includes(signer)) {
      return { ok: false, error: "This address has already approved this version. The next approval has to come from another approver." };
    }
    return { ok: true };
  }
  if (!current) return { ok: true };
  const approvals = current.approvers.length;
  return {
    ok: true,
    notice:
      `This replaces version ${current.version} on chain as version ${current.version + 1}` +
      (approvals ? ` and clears its ${approvals} approval${approvals === 1 ? "" : "s"}` : "") +
      `. Approvers sign the new version from the start.`,
  };
}

/**
 * Read the version back from the contract, then write the anchor row.
 *
 * Shared by the live submit path and the after-the-fact reconcile so a
 * reconciled anchor is byte-for-byte what an inline one would have been. The
 * version is read from the contract, not guessed: the record is the authority
 * on what was written, and a concurrent submission would make a local counter
 * wrong.
 *
 * The transaction has landed by now, so an error that carries `txHash` is one
 * to retry with `reconcileMilestoneAnchor`. An error without it is final.
 */
async function recordAnchor(config: ChainConfig, params: AnchorRecord): Promise<ActionState> {
  try {
    return await writeAnchor(config, params);
  } catch (error) {
    return { error: describe(error, config), txHash: params.txHash };
  }
}

type AnchorRecord = {
  milestoneId: string;
  projectId: string;
  action: AnchorAction;
  proofHash: string | null;
  txHash: string;
  signer: string;
  ledger: number | null;
  userId: string;
};

async function writeAnchor(config: ChainConfig, params: AnchorRecord): Promise<ActionState> {
  // v2 rows also carry the threshold and approvals after the call; their
  // presence is what marks a v2 row (see the anchor_approval_counts migration).
  let version: number;
  let approvals: { approvals_needed: number; approvals_count: number; approved_on_chain: boolean } | null = null;
  if (config.version === 2) {
    const state = await readV2Milestone(v2Target(config, params.projectId), params.milestoneId);
    if (!state) throw new Error("The transaction succeeded but the record could not be read back.");
    // A resubmission landed after this call: the record now describes another
    // version, and a row built from it would contradict its own hash.
    if (state.proofHash !== params.proofHash) {
      return {
        error: `The transaction succeeded on chain (${params.txHash}), but the milestone was resubmitted since, so qdit didn't record it. Reload to see the current version.`,
      };
    }
    version = state.version;
    approvals = {
      approvals_needed: state.threshold,
      approvals_count: state.approvers.length,
      approved_on_chain: state.approved,
    };
  } else {
    version = await readVersion(config, params.projectId, params.milestoneId);
  }

  const supabase = await createClient();
  const { error } = await supabase.from("milestone_anchors").insert({
    milestone_id: params.milestoneId,
    project_id: params.projectId,
    action: params.action,
    // On v1 only a submission carries a hash; approve and reject attest to one
    // already on chain. On v2 every action names the hash it signed (D-108).
    proof_hash: params.action === "submit" || approvals ? params.proofHash : null,
    version,
    ...approvals,
    contract_id: config.contractId,
    network: config.network,
    tx_hash: params.txHash,
    // From the verified transaction, never from profiles.wallet_address: the
    // signature is the proof, the profile is a convenience field.
    signer_address: params.signer,
    ledger: params.ledger,
    created_by: params.userId,
  });

  if (error) {
    // The tx_hash unique constraint firing means this anchor is already
    // recorded — a reconcile catching what the live poll also caught. The row
    // exists, which is all anyone wanted.
    if (error.code === "23505") return { ok: true };
    return { error: error.message, txHash: params.txHash };
  }

  revalidateAll();
  return { ok: true };
}

/** `get_milestone_status().version`, read through simulation — free, no signature. */
async function readVersion(
  config: ReturnType<typeof chainConfig> & object,
  projectId: string,
  milestoneId: string,
): Promise<number> {
  const { Client } = await import("@/lib/chain/bindings");
  const { SOROBAN_RPC_URL } = await import("@/lib/stellar");
  const { NETWORK_PASSPHRASE } = await import("@/lib/chain/client");

  const client = new Client({
    contractId: config.contractId,
    networkPassphrase: NETWORK_PASSPHRASE[config.network],
    rpcUrl: SOROBAN_RPC_URL[config.network],
    allowHttp: false,
  });

  const assembled = await client.get_milestone_status({
    project_id: projectId,
    milestone_id: milestoneId,
  });
  const result = assembled.result;

  if (result.isOk()) return result.unwrap().version;
  throw new Error("The transaction succeeded but the record could not be read back.");
}

/** Contract errors arrive as thrown objects; surface the useful part. */
function describe(error: unknown, config?: ChainConfig): string {
  const message = error instanceof Error ? error.message : String(error);
  const v2 = config?.version === 2;

  // Codes 1 to 6 share their names with v1, and mostly their meaning.
  if (message.includes("ProjectExists")) return ALREADY_ON_CHAIN;
  if (message.includes("ProjectNotFound")) {
    return "This project is not registered on chain yet.";
  }
  if (message.includes("MilestoneNotFound")) {
    return "This milestone has no proof on chain yet — submit one before approving it.";
  }
  if (message.includes("NotAuthorized")) {
    // On v2 the address is on the roster with the wrong role (NotMember is the other case).
    return v2
      ? "That address's role on the chain roster doesn't allow this. Submitting needs a Submitter, approving or rejecting needs an Approver, and roster changes need the project's registering address."
      : "That address is not the one this project was registered with.";
  }
  if (message.includes("InvalidStatus")) {
    return v2
      ? "The chain will not accept that now. An approved milestone is final, and only a submitted one can be approved or rejected."
      : "The chain will not accept that transition — an approved milestone is final.";
  }
  if (message.includes("IdTooLong")) return "That identifier is too long for the contract.";

  // v2 only.
  if (message.includes("NotMember")) {
    return "That address isn't on this project's chain roster. The project owner can add it.";
  }
  if (message.includes("AlreadyApproved")) {
    return "This address has already approved this version. The next approval has to come from another approver.";
  }
  if (message.includes("InvalidThreshold")) return INVALID_THRESHOLD;
  if (message.includes("MemberLimit")) return "The chain roster is full: it holds 20 members.";
  if (message.includes("BatchExists")) return "A batch with this id is already anchored for this project.";
  if (message.includes("ProofMismatch")) return PROOF_CHANGED;
  if (message.includes("BatchNotFound")) return "No batch is anchored under that id for this project.";
  if (message.includes("InvalidBatch")) return "A batch must hold at least one milestone and no more than 65,536.";

  return message;
}
