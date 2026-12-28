import { MerkleTree, fromHex, toHex, verifyInclusion } from "@qdit/merkle";
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Anchoring a batch (QDIT-92). The RPC half of `./client`, the contract reads
 * in `./v2` and the database are mocked; the Merkle tree and proofs are real.
 */

const signedInvocation = vi.fn();
const submitSigned = vi.fn();
const buildUnsigned = vi.fn();
const reconcileHash = vi.fn();
vi.mock("@/lib/chain/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chain/client")>()),
  signedInvocation: (...args: unknown[]) => signedInvocation(...args),
  submitSigned: (...args: unknown[]) => submitSigned(...args),
  buildUnsigned: (...args: unknown[]) => buildUnsigned(...args),
  reconcileHash: (...args: unknown[]) => reconcileHash(...args),
}));

const getV2Members = vi.fn();
const readV2Record = vi.fn();
const readV2Batch = vi.fn();
vi.mock("@/lib/chain/v2", () => ({
  ACTION_READ_TIMEOUT_MS: 1,
  getV2Members: () => getV2Members(),
  readV2Record: (_: unknown, id: string) => readV2Record(id),
  readV2Batch: (_: unknown, id: string) => readV2Batch(id),
}));

const getProjectRole = vi.fn();
vi.mock("@/lib/queries", () => ({
  getProjectRole: () => getProjectRole(),
  canContribute: (role: string | null) => role !== null && role !== "viewer",
}));

let project: Record<string, unknown> | null;
const rpc = vi.fn();
const from = () => {
  const b = { select: () => b, eq: () => b, maybeSingle: async () => ({ data: project, error: null }) };
  return b;
};
const getUser = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from, rpc }), getUser: () => getUser() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const actions = await import("./batch-actions");

const V2 = "CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB";
const PROJECT = "11111111-1111-4111-8111-111111111111";
const SIGNER = Keypair.random().publicKey();
const OTHER = Keypair.random().publicKey();
const TX = "ab".repeat(32);

const idOf = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
const ids = (n: number) => Array.from({ length: n }, (_, i) => idOf(i));
/** The contract's records: every milestone approved at version 2 under its own hash. */
const record = (id: string) => ({
  version: 2,
  proofHash: id.replaceAll("-", "").repeat(2),
  approvers: [OTHER],
  approved: true,
});
const leavesOf = (n: number) => ids(n).map((id) => ({ milestoneId: id, version: 2, proofHash: record(id).proofHash }));
const treeOf = (n: number) =>
  MerkleTree.build(PROJECT, leavesOf(n).map((leaf) => ({ ...leaf, proofHash: fromHex(leaf.proofHash) })));

/** The signed envelope and the contract's record both describe the batch of `n`. */
function anchored(n: number) {
  const tree = treeOf(n);
  signedInvocation.mockReturnValue({ source: SIGNER, args: [PROJECT, "batch-1", SIGNER, Buffer.from(tree.root), n] });
  readV2Batch.mockResolvedValue({ root: tree.root, leafCount: n, ledger: 7, timestamp: 1_790_000_000 });
  return tree;
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK", "testnet");
  vi.stubEnv("NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID", V2);
  project = { chain_version: 2, chain_contract_id: V2 };
  getUser.mockResolvedValue({ id: "user" });
  getProjectRole.mockResolvedValue("member");
  getV2Members.mockResolvedValue([
    { address: OTHER, role: "Approver" },
    { address: SIGNER, role: "Submitter" },
  ]);
  readV2Record.mockImplementation(async (id: string) => record(id));
  buildUnsigned.mockResolvedValue({ xdr: "UNSIGNED", feeStroops: "1" });
  submitSigned.mockResolvedValue({ status: "confirmed", txHash: TX, ledger: 7, signer: SIGNER, attempts: 1 });
  reconcileHash.mockResolvedValue({ status: "confirmed", ledger: 7, signer: SIGNER, envelopeXdr: "LANDED" });
  rpc.mockResolvedValue({ data: "row", error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("preparing a batch", () => {
  it.each([1, 12])("builds anchor_batch over %i from the contract's records", async (n) => {
    const prepared = await actions.prepareMilestoneBatch(PROJECT, SIGNER, ids(n));
    expect(prepared).toEqual({ ok: true, data: { xdr: "UNSIGNED", leaves: leavesOf(n) } });
    const call = buildUnsigned.mock.calls[0][0];
    expect(call).toMatchObject({
      signer: SIGNER,
      method: "anchor_batch",
      args: { project_id: PROJECT, submitter: SIGNER, leaf_count: n },
    });
    expect(call.args.root.toString("hex")).toBe(toHex(treeOf(n).root));
    expect(Buffer.byteLength(call.args.batch_id)).toBeLessThanOrEqual(64);
  });

  it.each<[string, () => void, string]>([
    ["an Approver", () => getV2Members.mockResolvedValue([{ address: SIGNER, role: "Approver" }]), "can't anchor a batch"],
    ["someone off the roster", () => getV2Members.mockResolvedValue([]), "isn't on this project's chain roster"],
    ["a viewer in qdit", () => getProjectRole.mockResolvedValue("viewer"), "members who can edit"],
    ["a signed-out caller", () => getUser.mockResolvedValue(null), "session expired"],
    ["a v1 project", () => (project = { chain_version: 1, chain_contract_id: "C" }), "team approvals"],
    ["a deployment with v2 off", () => vi.stubEnv("NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID", ""), "not configured"],
  ])("refuses %s", async (_, arrange, message) => {
    arrange();
    const prepared = await actions.prepareMilestoneBatch(PROJECT, SIGNER, ids(2));
    expect(!prepared.ok && prepared.error).toContain(message);
    expect(buildUnsigned).not.toHaveBeenCalled();
  });

  it("refuses an empty batch", async () => {
    const prepared = await actions.prepareMilestoneBatch(PROJECT, SIGNER, []);
    expect(!prepared.ok && prepared.error).toContain("No approved milestones");
  });

  it.each([
    ["submitted but not approved", { ...record(idOf(1)), approved: false }],
    ["never submitted", null],
  ])("refuses a batch holding a milestone %s on chain", async (_, state) => {
    readV2Record.mockImplementation(async (id: string) => (id === idOf(1) ? state : record(id)));
    const prepared = await actions.prepareMilestoneBatch(PROJECT, SIGNER, ids(3));
    expect(!prepared.ok && prepared.error).toContain("isn't approved on chain");
    expect(buildUnsigned).not.toHaveBeenCalled();
  });

  it("says what BatchExists means", async () => {
    buildUnsigned.mockRejectedValue(new Error("BatchExists"));
    const prepared = await actions.prepareMilestoneBatch(PROJECT, SIGNER, ids(1));
    expect(!prepared.ok && prepared.error).toContain("already anchored");
  });
});

describe("submitting a batch", () => {
  it.each([1, 12])("stores the root get_batch returned and %i proofs that verify against it", async (n) => {
    const tree = anchored(n);
    await expect(actions.submitMilestoneBatch(PROJECT, "SIGNED", leavesOf(n))).resolves.toEqual({ ok: true, txHash: TX });
    const [name, row] = rpc.mock.calls[0];
    expect(name).toBe("record_milestone_batch");
    expect(row).toMatchObject({
      p_project_id: PROJECT,
      p_batch_id: "batch-1",
      p_root: toHex(tree.root),
      p_tx_hash: TX,
      p_ledger: 7,
      p_signer_address: SIGNER,
    });
    expect(row.p_proofs).toHaveLength(n);
    for (const file of row.p_proofs) {
      expect(file.anchor).toEqual({ tx_hash: TX, ledger: 7, timestamp: 1_790_000_000 });
      expect(
        verifyInclusion(tree.root, n, {
          projectId: PROJECT,
          milestoneId: file.milestone_id,
          version: file.version,
          proofHash: fromHex(file.proof_hash),
          index: file.index,
          path: file.path.map((hash: string) => fromHex(hash)),
        }),
      ).toBe(true);
    }
  });

  it.each<[string, () => void]>([
    ["other milestones", () => anchored(3)],
    ["another project", () => signedInvocation.mockReturnValue({ source: SIGNER, args: ["other", "b", SIGNER, treeOf(2).root, 2] })],
    ["another submitter", () => signedInvocation.mockReturnValue({ source: SIGNER, args: [PROJECT, "b", OTHER, treeOf(2).root, 2] })],
  ])("refuses a signature for %s, before sending it", async (_, arrange) => {
    arrange();
    expect((await actions.submitMilestoneBatch(PROJECT, "SIGNED", leavesOf(2))).error).toContain("different batch");
    expect(submitSigned).not.toHaveBeenCalled();
  });

  it.each([
    ["isn't approved", { ...record(idOf(0)), approved: false }],
    ["is at another version", { ...record(idOf(0)), version: 3 }],
  ])("refuses leaves the contract contradicts: one %s", async (_, state) => {
    anchored(2);
    readV2Record.mockImplementation(async (id: string) => (id === idOf(0) ? state : record(id)));
    expect((await actions.submitMilestoneBatch(PROJECT, "SIGNED", leavesOf(2))).error).toContain("on chain");
    expect(submitSigned).not.toHaveBeenCalled();
  });

  it("stores nothing when the contract holds another root, and keeps the transaction", async () => {
    anchored(2);
    readV2Batch.mockResolvedValue({ root: treeOf(3).root, leafCount: 2, ledger: 7, timestamp: 1 });
    const result = await actions.submitMilestoneBatch(PROJECT, "SIGNED", leavesOf(2));
    expect(result).toMatchObject({ error: expect.stringContaining("doesn't match its proofs"), txHash: TX });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("hands back the hash of one that isn't confirmed yet", async () => {
    anchored(2);
    submitSigned.mockResolvedValue({ status: "pending", txHash: TX, ledger: null, signer: SIGNER, attempts: 4 });
    await expect(actions.submitMilestoneBatch(PROJECT, "SIGNED", leavesOf(2))).resolves.toEqual({ pending: true, txHash: TX });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("recovering a batch that landed", () => {
  it("finishes a failed save from the hash and leaves, with no second transaction", async () => {
    anchored(12);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "timeout" } });
    const failed = await actions.submitMilestoneBatch(PROJECT, "SIGNED", leavesOf(12));
    expect(failed).toEqual({ error: "timeout", txHash: TX });

    await expect(actions.reconcileMilestoneBatch(PROJECT, TX, leavesOf(12))).resolves.toEqual({ ok: true, txHash: TX });
    expect(submitSigned).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  });

  it("counts one that is already recorded as done", async () => {
    anchored(2);
    rpc.mockResolvedValue({ data: null, error: { code: "23505", message: "duplicate" } });
    expect((await actions.reconcileMilestoneBatch(PROJECT, TX, leavesOf(2))).ok).toBe(true);
  });

  it("keeps waiting, or gives up without a hash when it failed or holds other milestones", async () => {
    reconcileHash.mockResolvedValueOnce({ status: "pending" });
    expect(await actions.reconcileMilestoneBatch(PROJECT, TX, leavesOf(2))).toEqual({ pending: true, txHash: TX });
    reconcileHash.mockResolvedValueOnce({ status: "failed" });
    expect((await actions.reconcileMilestoneBatch(PROJECT, TX, leavesOf(2))).txHash).toBeUndefined();
    anchored(3);
    const other = await actions.reconcileMilestoneBatch(PROJECT, TX, leavesOf(2));
    expect(other).toEqual({ error: "That signature is for a different batch." });
    expect(rpc).not.toHaveBeenCalled();
  });
});
