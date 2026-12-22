import { Account, Address, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Finishing a registration from a hash the browser chose. The ledger's answer
 * is stood in for, but the envelopes are real and really decoded: what this
 * accepts becomes the project's on-chain owner.
 */

const reconcileHash = vi.fn();
vi.mock("@/lib/chain/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chain/client")>()),
  reconcileHash: (...args: unknown[]) => reconcileHash(...args),
}));
vi.mock("@/lib/actions", () => ({ createProjectWithId: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let project: Record<string, unknown> | null;
let writeError: { message: string } | null;
const updates: unknown[] = [];
function from() {
  let write = false;
  const b = {
    select: () => b,
    update(payload: unknown) {
      write = true;
      updates.push(payload);
      return b;
    },
    eq: () => (write ? Promise.resolve({ error: writeError }) : b),
    maybeSingle: async () => ({ data: project, error: null }),
  };
  return b;
}
const getUser = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from }), getUser: () => getUser() }));

const { reconcileProjectRegistration } = await import("./actions");

const V1 = "CBP3NKXCRUSOJLLUXDF5AIRNPAC6IL7TFJ2KCNL5A2GTKC2MB7M4OHVG";
const V2 = "CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB";
const OWNER = Keypair.random().publicKey();
const OTHER = Keypair.random().publicKey();
const PROJECT = "11111111-1111-4111-8111-111111111111";
const TX = "ab".repeat(32);

type Call = { contract: string; fn: string; projectId: string; owner: string; threshold?: number };
const v1: Call = { contract: V1, fn: "create_project_ref", projectId: PROJECT, owner: OWNER };
const v2: Call = { contract: V2, fn: "create_project", projectId: PROJECT, owner: OWNER, threshold: 1 };

/** The ledger has this call, sent by OWNER. */
function landed({ contract, fn, projectId, owner, threshold }: Call) {
  const envelopeXdr = new TransactionBuilder(new Account(OWNER, "1"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract,
        function: fn,
        args: [
          nativeToScVal(projectId, { type: "string" }),
          new Address(owner).toScVal(),
          ...(threshold === undefined ? [] : [nativeToScVal(threshold, { type: "u32" })]),
        ],
      }),
    )
    .setTimeout(300)
    .build()
    .toXDR();
  reconcileHash.mockResolvedValue({ status: "confirmed", ledger: 7, signer: OWNER, envelopeXdr });
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK", "testnet");
  vi.stubEnv("NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID", V1);
  vi.stubEnv("NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID", V2);
  project = { owner_id: "owner-user", chain_contract_id: null };
  writeError = null;
  updates.length = 0;
  getUser.mockResolvedValue({ id: "owner-user" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("reconcileProjectRegistration", () => {
  it.each([
    [1 as const, v1, V1],
    [2 as const, v2, V2],
  ])("records a landed v%s registration as the live path would", async (version, call, contractId) => {
    landed(call);
    await expect(reconcileProjectRegistration(PROJECT, TX, version)).resolves.toEqual({ ok: true });
    // Looked up on this deployment's network, which is also the one recorded.
    expect(reconcileHash).toHaveBeenCalledWith(TX, expect.objectContaining({ contractId, network: "testnet" }));
    expect(updates).toEqual([
      {
        chain_version: version,
        chain_contract_id: contractId,
        chain_network: "testnet",
        chain_owner_address: OWNER,
        chain_registered_tx: TX,
        chain_registered_at: expect.any(String),
      },
    ]);
  });

  it.each<[string, 1 | 2, Call, string]>([
    ["another project", 1, { ...v1, projectId: "other" }, "different registration"],
    ["another project on v2", 2, { ...v2, projectId: "other" }, "different registration"],
    ["an owner who isn't the signer", 1, { ...v1, owner: OTHER }, "different registration"],
    ["an owner who isn't the signer on v2", 2, { ...v2, owner: OTHER }, "different registration"],
    ["another threshold", 2, { ...v2, threshold: 3 }, "different registration"],
    ["another contract", 1, { ...v1, contract: V2 }, "different contract"],
    ["another function", 1, { ...v1, fn: "approve_milestone" }, "calls approve_milestone"],
    ["the other version", 2, v1, "different contract"],
  ])("refuses a transaction for %s", async (_, version, call, message) => {
    landed(call);
    const result = await reconcileProjectRegistration(PROJECT, TX, version);
    expect(result).toMatchObject({ error: expect.stringContaining(message), dead: true });
    expect(updates).toEqual([]);
  });

  it.each<[string, () => void, string]>([
    ["a signed-out caller", () => getUser.mockResolvedValue(null), "session expired"],
    ["anyone but the project's owner", () => getUser.mockResolvedValue({ id: "admin" }), "Only the project owner"],
    ["a project that is gone", () => (project = null), "no longer exists"],
  ])("refuses %s without asking the ledger", async (_, arrange, message) => {
    landed(v1);
    arrange();
    const result = await reconcileProjectRegistration(PROJECT, TX);
    expect(result.error).toContain(message);
    // The hash may still be good for the right caller.
    expect(result.dead).toBeUndefined();
    expect(reconcileHash).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("refuses something that is not a hash", async () => {
    expect(await reconcileProjectRegistration(PROJECT, "nope")).toMatchObject({ dead: true });
    expect(reconcileHash).not.toHaveBeenCalled();
  });

  it("never replaces a registration already recorded", async () => {
    project = { owner_id: "owner-user", chain_contract_id: V2 };
    landed(v1);
    await expect(reconcileProjectRegistration(PROJECT, TX)).resolves.toEqual({ ok: true });
    expect(updates).toEqual([]);
  });

  it("keeps waiting while the ledger has no answer, and lets go of one that failed", async () => {
    reconcileHash.mockResolvedValueOnce({ status: "pending" });
    await expect(reconcileProjectRegistration(PROJECT, TX)).resolves.toEqual({ pending: true, txHash: TX });
    reconcileHash.mockResolvedValueOnce({ status: "failed" });
    expect(await reconcileProjectRegistration(PROJECT, TX)).toMatchObject({
      error: expect.stringContaining("failed on chain"),
      dead: true,
    });
    expect(updates).toEqual([]);
  });

  it("keeps the hash when the row can't be written", async () => {
    landed(v1);
    writeError = { message: "check constraint" };
    await expect(reconcileProjectRegistration(PROJECT, TX)).resolves.toEqual({ error: "check constraint" });
  });
});
