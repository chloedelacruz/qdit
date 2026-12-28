import "server-only";

import { verifyMilestone, type MilestoneVerification } from "@qdit/verify";
import { rpc } from "@stellar/stellar-sdk";

import { Client } from "@/lib/chain/bindings-v2";
import { NETWORK_PASSPHRASE } from "@/lib/chain/client";
import { cached, READ_TIMEOUT_MS, withTimeout } from "@/lib/chain/doqtri-registry";
import { SOROBAN_RPC_URL, type StellarNetwork } from "@/lib/stellar";

/**
 * Read-only calls to `milestone_proof_v2` (QDIT-81). Each is a simulation:
 * nothing is signed and nothing is sent.
 *
 * `get_milestone_status` has no wrapper here. `verifyMilestone` makes that call
 * for the proof page, and `readMilestone` in doqtri-registry.ts reads the
 * record of either contract.
 */

/** A project as it is registered on v2. */
export type V2Target = { id: string; network: StellarNetwork; contractId: string };
export type V2Role = "Submitter" | "Approver";
export type V2Member = { address: string; role: V2Role };

function client(target: V2Target): Client {
  return new Client({
    contractId: target.contractId,
    networkPassphrase: NETWORK_PASSPHRASE[target.network],
    rpcUrl: SOROBAN_RPC_URL[target.network],
  });
}

/** `get_project`: the owner and the approvals a milestone needs. Throws when it can't be read. */
export async function getV2Project(
  target: V2Target,
  timeoutMs = READ_TIMEOUT_MS,
): Promise<{ owner: string; threshold: number }> {
  const { result } = await withTimeout(client(target).get_project({ project_id: target.id }), timeoutMs);
  return result.unwrap();
}

/**
 * How long a read made before signing may take. Longer than a page's read
 * budget: someone is waiting on this answer, and Testnet simulation can be slow.
 */
export const ACTION_READ_TIMEOUT_MS = 20_000;

/** `get_members`: the roster, approvers first. Throws when it can't be read. */
export async function getV2Members(target: V2Target, timeoutMs = READ_TIMEOUT_MS): Promise<V2Member[]> {
  const { result } = await withTimeout(client(target).get_members({ project_id: target.id }), timeoutMs);
  return [...result.unwrap()]
    .map(([address, role]) => ({ address, role: role.tag }))
    .sort((a, b) => a.role.localeCompare(b.role) || a.address.localeCompare(b.address));
}

const MILESTONE_NOT_FOUND = "No milestone record exists for this project/milestone pair.";

/** A milestone's record and the project's threshold, as the contract holds them now. */
export type V2MilestoneState = {
  version: number;
  /** Hex. */
  proofHash: string;
  approvers: string[];
  threshold: number;
  /** The contract's own verdict: set_threshold changes no milestone, so counts alone can't say. */
  approved: boolean;
};

/**
 * `get_milestone_status` and `get_project`, uncached: what an anchor row records
 * and what a submitter is warned about. Null when nothing has been submitted;
 * throws when the contract can't be read.
 */
export async function readV2Milestone(target: V2Target, milestoneId: string): Promise<V2MilestoneState | null> {
  const [record, project] = await Promise.all([
    readV2Record(target, milestoneId),
    getV2Project(target, ACTION_READ_TIMEOUT_MS),
  ]);
  return record && { ...record, threshold: project.threshold };
}

/** `get_milestone_status` alone, uncached. Null when nothing has been submitted; throws when it can't be read. */
export async function readV2Record(
  target: V2Target,
  milestoneId: string,
): Promise<Omit<V2MilestoneState, "threshold"> | null> {
  const { result } = await withTimeout(
    client(target).get_milestone_status({ project_id: target.id, milestone_id: milestoneId }),
    ACTION_READ_TIMEOUT_MS,
  );
  // The SDK names a contract error by its doc comment in errors.rs, not by its
  // variant (checked against Testnet, 2026-12-21).
  if (result.isErr() && result.unwrapErr().message === MILESTONE_NOT_FOUND) return null;
  const record = result.unwrap();
  return {
    version: record.version,
    proofHash: Buffer.from(record.proof_hash).toString("hex"),
    approvers: [...record.approvers],
    approved: record.status.tag === "Approved",
  };
}

/** `get_batch`: what the contract stored for a batch. Throws when it can't be read. */
export async function readV2Batch(
  target: V2Target,
  batchId: string,
): Promise<{ root: Uint8Array; leafCount: number; ledger: number; timestamp: number }> {
  const { result } = await withTimeout(
    client(target).get_batch({ project_id: target.id, batch_id: batchId }),
    ACTION_READ_TIMEOUT_MS,
  );
  const batch = result.unwrap();
  return {
    root: new Uint8Array(batch.root),
    leafCount: batch.leaf_count,
    ledger: batch.ledger,
    timestamp: Number(batch.timestamp),
  };
}

/** A milestone's approvals, as the public proof page shows them. */
export type V2Approvals =
  | { ok: true; milestone: MilestoneVerification; members: V2Member[] }
  /** The contract could not be read. Never to be shown as a pass. */
  | { ok: false };

/**
 * A milestone's approvals, the project's threshold and its roster. Never throws.
 *
 * `submittedHash` is the proof hash the page shows. When the contract holds
 * another, the read may only be older than qdit's record, so it is made once
 * more, uncached, before the page says they differ (as D-97 does).
 */
export async function readV2Approvals(
  target: V2Target,
  milestoneId: string,
  submittedHash: string | null,
  /** The newest anchor's transaction, if the caller knows it: a new one starts a new read. */
  latestTx: string | null = null,
): Promise<V2Approvals> {
  const read = (fresh: boolean) =>
    cached(
      ["v2-approvals", target.network, target.contractId, target.id, milestoneId, latestTx ?? ""].join("|"),
      Date.now(),
      () => readApprovals(target, milestoneId),
      fresh,
    );
  const first = await read(false);
  return first.ok && first.milestone.proofHash !== submittedHash ? read(true) : first;
}

async function readApprovals(target: V2Target, milestoneId: string): Promise<V2Approvals> {
  try {
    // verifyMilestone also checks that the RPC serves testnet and that the
    // contract is the known v2 deployment, so a look-alike can't vouch here.
    const server = new rpc.Server(SOROBAN_RPC_URL[target.network], { timeout: READ_TIMEOUT_MS });
    const [milestone, members] = await Promise.all([
      withTimeout(
        verifyMilestone({ contractId: target.contractId, projectId: target.id, milestoneId }, { server }),
        READ_TIMEOUT_MS,
      ),
      getV2Members(target),
    ]);
    return { ok: true, milestone, members };
  } catch (error) {
    console.error(`milestone_proof_v2: could not read milestone ${milestoneId} on ${target.network}:`, error);
    return { ok: false };
  }
}
