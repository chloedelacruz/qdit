import { VerifyError, verifyInclusion, type InclusionVerification } from "@qdit/verify";
import { rpc } from "@stellar/stellar-sdk";
import { NextResponse } from "next/server";

import { clientKey, rateLimit } from "@/lib/auth/rate-limit";
import { chainConfig, signedInvocation } from "@/lib/chain/client";
import { MAX_PROOF_FILE_BYTES } from "@/lib/constants";
import { HORIZON_URL, SOROBAN_RPC_URL, isTxHash } from "@/lib/stellar";
import { getUser } from "@/lib/supabase/server";

/**
 * Checks a `qdit-inclusion-proof/v2` file against the chain (QDIT-94), for
 * anyone. Same limits per caller as `/api/verify-tx`, counted on their own.
 *
 * The file is untrusted. `verifyInclusion` parses it strictly, refuses any
 * contract but qdit's own v2 deployment, and takes the root from that contract
 * and never from the file (D-126). It doesn't check the transaction the file
 * names, so that is done here before the page links to it.
 *
 * A check that ran answers 200 with `ok`. A check that could not be made is an
 * error, so an outage never reads as a bad proof.
 */

/** Each check is several RPC reads, so fewer than `/api/verify-tx` allows. */
export const SIGNED_IN_LIMIT = { limit: 30, windowMs: 60_000 };
export const ANONYMOUS_LIMIT = { limit: 10, windowMs: 60_000 };

const TIMEOUT_MS = 10_000;

export type VerifiedProof = {
  ok: boolean;
  /** Why `ok` is false. */
  reasons: string[];
  projectId: string;
  milestoneId: string;
  version: number;
  batchId: string;
  contractId: string;
  /** From the contract. Null when it holds no such batch. */
  batch: { root: string; leafCount: number; ledger: number; timestamp: number } | null;
  /** The milestone's own status on chain, when it has a record. */
  milestoneStatus: string | null;
  /** The transaction that anchored the batch, only once it is confirmed to be that. */
  txHash: string | null;
};

const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });
const COULD_NOT_CHECK = "Could not check this file: Stellar did not answer. That says nothing about the proof. Try again in a moment.";

export async function POST(request: Request) {
  // v2 is off on this deployment, and so is everything that reads it.
  if (!chainConfig(2)) return refuse(404, "Proof files can't be checked here.");

  const user = await getUser();
  const allowed = user
    ? rateLimit(`verify-proof:user:${user.id}`, SIGNED_IN_LIMIT)
    : rateLimit(clientKey(request, "verify-proof"), ANONYMOUS_LIMIT);
  if (!allowed) return refuse(429, "Too many checks. Wait a minute and try again.");

  const tooLarge = "That file is too large to be an inclusion proof.";
  if (Number(request.headers.get("content-length")) > MAX_PROOF_FILE_BYTES) return refuse(413, tooLarge);
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_PROOF_FILE_BYTES) return refuse(413, tooLarge);

  let result: InclusionVerification;
  try {
    const server = new rpc.Server(SOROBAN_RPC_URL.testnet, { timeout: TIMEOUT_MS });
    result = await verifyInclusion(text, { onChain: true, server });
  } catch (error) {
    if (error instanceof VerifyError) {
      if (error.code === "BAD_INPUT") return refuse(400, "That file is not a qdit inclusion proof.");
      if (error.code === "WRONG_NETWORK") return refuse(422, "That proof is for another network. Only Testnet proofs can be checked.");
      if (error.code === "WRONG_CONTRACT") {
        return refuse(422, "That proof names a contract that isn't qdit's, so nothing in it can be trusted.");
      }
    }
    console.error("verify-proof: could not check:", error);
    return refuse(502, COULD_NOT_CHECK);
  }

  let txHash: string | null = null;
  const reasons = [...result.reasons];
  if (result.ok) {
    const named = (JSON.parse(text) as { anchor?: { tx_hash: string } }).anchor?.tx_hash;
    if (named !== undefined) {
      const anchors = await anchorsBatch(named, result);
      if (anchors === null) return refuse(502, COULD_NOT_CHECK);
      if (anchors) txHash = named;
      else reasons.push("the transaction the file names did not anchor this batch");
    }
  }

  const { batch, submission } = result;
  const verified: VerifiedProof = {
    ok: reasons.length === 0,
    reasons,
    projectId: result.projectId,
    milestoneId: result.milestoneId,
    version: result.version,
    batchId: result.batchId,
    contractId: result.contractId,
    batch: batch
      ? { root: batch.root, leafCount: batch.leafCount, ledger: batch.ledger, timestamp: batch.timestamp }
      : null,
    milestoneStatus: submission?.recorded ? submission.status : null,
    txHash,
  };
  return NextResponse.json(verified);
}

/** Whether `txHash` is the successful `anchor_batch` call behind this batch. Null when Horizon can't say. */
async function anchorsBatch(txHash: string, proof: InclusionVerification): Promise<boolean | null> {
  if (!isTxHash(txHash)) return false;
  let tx: { successful: boolean; ledger: number; envelope_xdr: string };
  try {
    const response = await fetch(`${HORIZON_URL.testnet}/transactions/${txHash}`, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404) return false;
    if (!response.ok) return null;
    tx = await response.json();
  } catch {
    return null;
  }
  if (!tx.successful || tx.ledger !== proof.batch?.ledger) return false;
  try {
    const { args } = signedInvocation(
      tx.envelope_xdr,
      { contractId: proof.contractId, network: "testnet", version: 2 },
      "anchor_batch",
    );
    return args[0] === proof.projectId && args[1] === proof.batchId;
  } catch {
    return false; // Some other transaction.
  }
}
