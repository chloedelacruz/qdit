"use server";

import { revalidatePath } from "next/cache";
import { MerkleTree, equal, fromHex, proofFiles, toHex, verifyInclusion } from "@qdit/merkle";
import { z } from "zod";

import type { ActionState } from "@/lib/actions";
import { buildUnsigned, chainConfig, reconcileHash, signedInvocation, submitSigned, type ChainConfig } from "@/lib/chain/client";
import { describe, notConfigured, roleProblem } from "@/lib/chain/messages";
import { ACTION_READ_TIMEOUT_MS, getV2Members, readV2Batch, readV2Record, type V2Target } from "@/lib/chain/v2";
import { BATCH_LIMIT } from "@/lib/constants";
import { canContribute, getProjectRole } from "@/lib/queries";
import { isTxHash, isWalletAddress } from "@/lib/stellar";
import { createClient, getUser } from "@/lib/supabase/server";

/**
 * Anchoring a v2 project's approved milestones as one batch (QDIT-92).
 *
 * The same prepare, sign, submit split as `actions.ts`. The Merkle leaves are
 * built from the contract's own records, never from qdit's rows or the
 * milestones' current content. Between the steps the browser holds them, so
 * they come back untrusted: they count only if they rebuild the root that was
 * signed, and if the contract still says each one is approved.
 *
 * That also makes a batch recoverable. If it landed and saving it failed, the
 * transaction hash and the leaves are enough to rebuild every proof, with no
 * second transaction.
 */

/** One milestone as the contract had it when the batch was built. Order matters: it is the leaf order. */
export type BatchLeaf = { milestoneId: string; version: number; proofHash: string };

const LEAVES = z
  .array(z.object({ milestoneId: z.guid(), version: z.int().min(1), proofHash: z.string().regex(/^[0-9a-f]{64}$/) }))
  .min(1)
  .max(BATCH_LIMIT);

type BatchProject = { ok: true; config: ChainConfig; target: V2Target } | { ok: false; error: string };

/** A v2 project the caller may record a batch for. The chain roster decides who may sign one. */
async function batchProject(projectId: string): Promise<BatchProject> {
  const config = chainConfig(2);
  if (!config) return { ok: false, error: notConfigured() };
  if (!(await getUser())) return { ok: false, error: "Your session expired. Sign in again." };

  const supabase = await createClient();
  const { data: project } = await supabase
    .from("projects")
    .select("chain_version, chain_contract_id")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return { ok: false, error: "That project no longer exists." };
  if (project.chain_version !== 2 || project.chain_contract_id !== config.contractId) {
    return { ok: false, error: "This project isn't registered for team approvals on chain." };
  }
  // Refused before signing, so the chain never holds a batch qdit can't record.
  if (!canContribute(await getProjectRole(projectId))) {
    return { ok: false, error: "Only project members who can edit can sign for this project from qdit." };
  }
  return { ok: true, config, target: { id: projectId, network: config.network, contractId: config.contractId } };
}

const READS_AT_ONCE = 10;

/** The contract's record of each milestone, as a leaf. Throws when one isn't approved on chain. */
async function readLeaves(target: V2Target, milestoneIds: string[]): Promise<BatchLeaf[]> {
  const leaves: BatchLeaf[] = [];
  for (let i = 0; i < milestoneIds.length; i += READS_AT_ONCE) {
    const read = milestoneIds.slice(i, i + READS_AT_ONCE).map(async (milestoneId) => {
      const record = await readV2Record(target, milestoneId);
      if (!record?.approved) {
        throw new Error("A milestone in this batch isn't approved on chain. Reload the page and try again.");
      }
      return { milestoneId, version: record.version, proofHash: record.proofHash };
    });
    leaves.push(...(await Promise.all(read)));
  }
  return leaves;
}

function treeOf(projectId: string, leaves: BatchLeaf[]): MerkleTree {
  return MerkleTree.build(
    projectId,
    leaves.map((leaf) => ({ ...leaf, proofHash: fromHex(leaf.proofHash, 32) })),
  );
}

export async function prepareMilestoneBatch(
  projectId: string,
  signer: string,
  milestoneIds: string[],
): Promise<{ ok: true; data: { xdr: string; leaves: BatchLeaf[] } } | { ok: false; error: string }> {
  if (!isWalletAddress(signer)) return { ok: false, error: "That is not a Stellar account address." };
  const ids = z.array(z.guid()).max(BATCH_LIMIT).safeParse(milestoneIds);
  if (!ids.success) return { ok: false, error: `A batch holds up to ${BATCH_LIMIT} milestones here.` };
  if (ids.data.length === 0) return { ok: false, error: "No approved milestones are waiting for a batch." };

  const project = await batchProject(projectId);
  if (!project.ok) return project;
  const { config, target } = project;

  try {
    const problem = roleProblem(await getV2Members(target, ACTION_READ_TIMEOUT_MS), signer, "Submitter", "anchor a batch");
    if (problem) return { ok: false, error: problem };

    const leaves = await readLeaves(target, ids.data);
    const tree = treeOf(projectId, leaves);
    const { xdr } = await buildUnsigned({
      config,
      signer,
      method: "anchor_batch",
      args: {
        project_id: projectId,
        batch_id: `batch-${crypto.randomUUID()}`,
        submitter: signer,
        root: Buffer.from(tree.root),
        leaf_count: tree.leafCount,
      },
    });
    return { ok: true, data: { xdr, leaves } };
  } catch (error) {
    return { ok: false, error: describe(error, config) };
  }
}

/** The batch an envelope anchors, when it is this project's and holds exactly `leaves`. Throws otherwise. */
function signedBatch(envelopeXdr: string, config: ChainConfig, projectId: string, leaves: BatchLeaf[]) {
  const { source, args } = signedInvocation(envelopeXdr, config, "anchor_batch");
  const [project, batchId, submitter, root, leafCount] = args as [string, string, string, Uint8Array, number];
  const tree = treeOf(projectId, leaves);
  if (project !== projectId || submitter !== source || leafCount !== tree.leafCount || !equal(new Uint8Array(root), tree.root)) {
    throw new Error("That signature is for a different batch.");
  }
  return { batchId, tree };
}

export async function submitMilestoneBatch(
  projectId: string,
  signedXdr: string,
  milestones: BatchLeaf[],
): Promise<ActionState> {
  const parsed = LEAVES.safeParse(milestones);
  if (!parsed.success) return { error: "The batch was incomplete. Nothing was sent." };
  const leaves = parsed.data;
  const project = await batchProject(projectId);
  if (!project.ok) return { error: project.error };
  const { config, target } = project;

  let txHash: string | undefined;
  try {
    const batch = signedBatch(signedXdr, config, projectId, leaves);
    await assertApproved(target, leaves);
    const result = await submitSigned(signedXdr, config, "anchor_batch");
    if (result.status === "pending") return { pending: true, txHash: result.txHash };
    txHash = result.txHash;
    return await recordBatch(target, batch, txHash, result.signer);
  } catch (error) {
    return { error: describe(error, config), txHash };
  }
}

/**
 * Finish a batch that was sent and not recorded, from the hash and leaves the
 * browser kept. Nothing is resubmitted. As in `reconcileMilestoneAnchor`, an
 * error that carries `txHash` is one to retry, and one without it is final.
 */
export async function reconcileMilestoneBatch(
  projectId: string,
  txHash: string,
  milestones: BatchLeaf[],
): Promise<ActionState> {
  const parsed = LEAVES.safeParse(milestones);
  if (!parsed.success || !isTxHash(txHash)) return { error: "This browser's copy of the batch can't be read." };
  const leaves = parsed.data;
  const project = await batchProject(projectId);
  if (!project.ok) return { error: project.error, txHash };
  const { config, target } = project;

  const outcome = await reconcileHash(txHash, config);
  if (outcome.status === "pending") return { pending: true, txHash };
  if (outcome.status === "failed") return { error: "That batch failed on chain, so nothing was recorded." };

  let batch: ReturnType<typeof signedBatch>;
  try {
    batch = signedBatch(outcome.envelopeXdr, config, projectId, leaves);
  } catch (error) {
    return { error: describe(error, config) };
  }
  try {
    await assertApproved(target, leaves);
    return await recordBatch(target, batch, txHash, outcome.signer);
  } catch (error) {
    return { error: describe(error, config), txHash };
  }
}

/** The leaves came from the browser: the contract must hold each one, approved, at that version and hash. */
async function assertApproved(target: V2Target, leaves: BatchLeaf[]): Promise<void> {
  const held = await readLeaves(target, leaves.map((leaf) => leaf.milestoneId));
  const same = held.every((leaf, i) => leaf.version === leaves[i].version && leaf.proofHash === leaves[i].proofHash);
  if (!same) throw new Error("A milestone in this batch doesn't match its record on chain.");
}

/** Check every proof against the root the contract stored, then save the batch and its proofs together. */
async function recordBatch(
  target: V2Target,
  { batchId, tree }: ReturnType<typeof signedBatch>,
  txHash: string,
  signer: string,
): Promise<ActionState> {
  const stored = await readV2Batch(target, batchId);
  const files = proofFiles(tree, {
    network: target.network,
    contractId: target.contractId,
    batchId,
    anchor: { tx_hash: txHash, ledger: stored.ledger, timestamp: stored.timestamp },
  });
  const proven = files.every((file) =>
    verifyInclusion(stored.root, stored.leafCount, {
      projectId: file.project_id,
      milestoneId: file.milestone_id,
      version: file.version,
      proofHash: fromHex(file.proof_hash, 32),
      index: file.index,
      path: file.path.map((hash) => fromHex(hash, 32)),
    }),
  );
  if (!proven) throw new Error("The batch on chain doesn't match its proofs, so qdit didn't record it.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_milestone_batch", {
    p_project_id: target.id,
    p_batch_id: batchId,
    p_root: toHex(stored.root),
    p_contract_id: target.contractId,
    p_network: target.network,
    p_tx_hash: txHash,
    p_ledger: stored.ledger,
    p_signer_address: signer,
    p_proofs: files.map((file) => ({ ...file, anchor: { ...file.anchor } })),
  });
  // 23505: already recorded, by another tab or the live path.
  if (error && error.code !== "23505") return { error: error.message, txHash };

  revalidatePath("/", "layout");
  return { ok: true, txHash };
}
