import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChainMethod } from "@/lib/chain/client";

/**
 * The anchor flow's server half (prepare → wallet signs → submit/reconcile).
 *
 * Stood in for: the RPC-facing half of `./client` (build, submit, reconcile;
 * tested in `client.test.ts` / `client.submit.test.ts`), the database (a fake
 * PostgREST builder) and the bindings' `get_milestone_status` read. Real: the
 * digest, the owner rules, and — for the call-shape tests — the generated
 * bindings' contract spec and the contract's Rust source, so a change to a
 * contract function's arguments fails here instead of on a live signing
 * prompt.
 */

const buildUnsigned = vi.fn();
const submitSigned = vi.fn();
const reconcileHash = vi.fn();
// Real unless a test decodes a signed envelope it never built.
let signedInvocationStub: ((...args: unknown[]) => unknown) | null = null;
vi.mock("@/lib/chain/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/chain/client")>();
  return {
  ...real,
  signedInvocation: (...args: Parameters<typeof real.signedInvocation>) =>
    signedInvocationStub ? signedInvocationStub(...args) : real.signedInvocation(...args),
  buildUnsigned: (...args: unknown[]) => buildUnsigned(...args),
  submitSigned: (...args: unknown[]) => submitSigned(...args),
  reconcileHash: (...args: unknown[]) => reconcileHash(...args),
  };
});

const getMilestoneStatus = vi.fn();
const clientOptions: unknown[] = [];
vi.mock("@/lib/chain/bindings", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/chain/bindings")>();
  class Client {
    constructor(options: unknown) {
      clientOptions.push(options);
    }
    get_milestone_status = (args: unknown) => getMilestoneStatus(args);
  }
  return { ...real, RealClient: real.Client, Client };
});

const getV2Members = vi.fn();
const readV2Milestone = vi.fn();
vi.mock("@/lib/chain/v2", () => ({
  ACTION_READ_TIMEOUT_MS: 20_000,
  getV2Members: (...args: unknown[]) => getV2Members(...args),
  readV2Milestone: (...args: unknown[]) => readV2Milestone(...args),
}));

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));

/* A PostgREST stand-in: every call is recorded and answered by `respond`. */
type Call = { table: string; op: "select" | "update" | "insert"; filters: [string, unknown][]; payload?: unknown };
type Answer = { data: unknown; error: unknown };
let respond: (call: Call) => Answer;
const calls: Call[] = [];
function from(table: string) {
  const call: Call = { table, op: "select", filters: [] };
  const finish = () => {
    calls.push(call);
    return Promise.resolve(respond(call));
  };
  const b = {
    select: () => b,
    update(payload: unknown) {
      call.op = "update";
      call.payload = payload;
      return b;
    },
    insert(payload: unknown) {
      call.op = "insert";
      call.payload = payload;
      return finish();
    },
    eq(column: string, value: unknown) {
      call.filters.push([column, value]);
      return b;
    },
    maybeSingle: finish,
    then: (resolve: (a: Answer) => unknown, reject?: (e: unknown) => unknown) => finish().then(resolve, reject),
  };
  return b;
}

let memberRole = "member";
const getUser = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from }),
  getUser: () => getUser(),
}));

const actions = await import("./actions");
const bindings = (await import("@/lib/chain/bindings")) as unknown as {
  RealClient: new (options: object) => {
    spec: {
      getFunc(name: string): { inputs(): { name(): { toString(): string } }[] };
      funcArgsToScVals(name: string, args: object): unknown[];
    };
  };
};
const { ALREADY_ON_CHAIN } = await import("@/lib/chain/pending-registration");
const { milestoneProofHash } = await import("@/lib/milestone-hash");
const { PROOF_CHANGED, STALE_DECISION } = await import("@/lib/anchor-state");
const { NETWORK_PASSPHRASE } = await import("@/lib/chain/client");

const CONTRACT = "CBP3NKXCRUSOJLLUXDF5AIRNPAC6IL7TFJ2KCNL5A2GTKC2MB7M4OHVG";
const OWNER = { id: "owner-user" };
const OWNER_WALLET = Keypair.random().publicKey();
const MEMBER_WALLET = Keypair.random().publicKey();
const PROJECT = "11111111-1111-4111-8111-111111111111";
const MILESTONE = "22222222-2222-4222-8222-222222222222";

const MILESTONE_ROW = {
  id: MILESTONE,
  project_id: PROJECT,
  title: "Ship v1",
  description: "Everything",
  due_date: "2026-12-01",
};
const PROOF_ROW = {
  id: "p-1",
  contract_id: CONTRACT,
  tx_hash: "a".repeat(64),
  network: "testnet",
  wallet_address: MEMBER_WALLET,
  proof_url: null,
};

/** A database holding one registered project with one milestone and one proof. */
function world(project: Record<string, unknown> = {}) {
  const projects = {
    owner_id: OWNER.id,
    chain_contract_id: CONTRACT,
    chain_owner_address: OWNER_WALLET,
    ...project,
  };
  respond = (call) => {
    if (call.table === "milestones" && call.op === "select") {
      return { data: { ...MILESTONE_ROW, projects }, error: null };
    }
    if (call.table === "stellar_proofs") return { data: [PROOF_ROW], error: null };
    if (call.table === "project_members") return { data: { role: memberRole }, error: null };
    if (call.table === "projects" && call.op === "select") {
      return { data: { id: PROJECT, ...projects, chain_contract_id: project.chain_contract_id ?? null }, error: null };
    }
    return { data: null, error: null };
  };
}

const EXPECTED_HASH = () =>
  milestoneProofHash({
    id: MILESTONE,
    projectId: PROJECT,
    title: "Ship v1",
    description: "Everything",
    dueDate: "2026-12-01",
    proofs: [
      {
        id: "p-1",
        contractId: CONTRACT,
        txHash: "a".repeat(64),
        network: "testnet",
        walletAddress: MEMBER_WALLET,
        proofUrl: null,
      },
    ],
  });

beforeEach(() => {
  process.env.NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID = CONTRACT;
  process.env.NEXT_PUBLIC_STELLAR_NETWORK = "testnet";
  calls.length = 0;
  clientOptions.length = 0;
  getUser.mockResolvedValue(OWNER);
  buildUnsigned.mockResolvedValue({ xdr: "UNSIGNED", feeStroops: "12345" });
  getMilestoneStatus.mockResolvedValue({ result: { isOk: () => true, unwrap: () => ({ version: 3 }) } });
  world();
});

afterEach(() => {
  vi.clearAllMocks();
  delete process.env.NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID;
});

/* -------------------------------------------------------------------------- */
/* Call shape against the contract                                            */
/* -------------------------------------------------------------------------- */

/** Parameter names of a contract function, from the Rust source, `env` dropped. */
function rustParams(method: ChainMethod): string[] {
  const source = readFileSync(
    fileURLToPath(new URL("../../../../contracts/milestone_proof/src/lib.rs", import.meta.url)),
    "utf8",
  );
  const match = new RegExp(`pub fn ${method}\\s*\\(([^)]*)\\)`, "s").exec(source);
  if (!match) throw new Error(`contract has no function ${method}`);
  return match[1]
    .split(",")
    .map((part) => part.trim().split(":")[0]?.trim())
    .filter((name): name is string => Boolean(name) && name !== "env");
}

const spec = () =>
  new bindings.RealClient({
    contractId: CONTRACT,
    networkPassphrase: NETWORK_PASSPHRASE.testnet,
    rpcUrl: "https://soroban-testnet.stellar.org",
  }).spec;

/** What each prepare action handed to `buildUnsigned`, by method. */
async function preparedCalls(): Promise<Record<ChainMethod, Record<string, unknown>>> {
  const out = {} as Record<ChainMethod, Record<string, unknown>>;

  world({ chain_contract_id: null });
  await actions.prepareProjectRegistration(PROJECT, OWNER_WALLET);
  world();
  await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
  await actions.prepareMilestoneAnchor(MILESTONE, "approve", OWNER_WALLET);
  await actions.prepareMilestoneAnchor(MILESTONE, "reject", OWNER_WALLET);

  for (const [request] of buildUnsigned.mock.calls as [{ method: ChainMethod; args: Record<string, unknown> }][]) {
    out[request.method] = request.args;
  }
  return out;
}

describe("the prepared invocations match milestone_proof", () => {
  const METHODS: ChainMethod[] = ["create_project_ref", "submit_milestone_proof", "approve_milestone", "reject_milestone"];

  it("prepares each of the four write methods exactly once", async () => {
    const prepared = await preparedCalls();
    expect(Object.keys(prepared).sort()).toEqual([...METHODS].sort());
  });

  it.each(METHODS)("%s: argument names and order equal the contract source and the bindings' spec", async (method) => {
    const args = (await preparedCalls())[method];
    const fromSpec = spec()
      .getFunc(method)
      .inputs()
      .map((input) => input.name().toString());

    expect(fromSpec).toEqual(rustParams(method));
    expect(Object.keys(args)).toEqual(fromSpec);
  });

  it.each(METHODS)("%s: every argument encodes to the contract's ScVal types", async (method) => {
    const args = (await preparedCalls())[method];
    const scVals = spec().funcArgsToScVals(method, args);
    expect(scVals).toHaveLength(Object.keys(args).length);
  });

  it("submit carries the milestone digest as 32 bytes, signed for by the submitter", async () => {
    const args = (await preparedCalls()).submit_milestone_proof;
    expect(args).toMatchObject({ project_id: PROJECT, milestone_id: MILESTONE, submitter: MEMBER_WALLET });
    expect(Buffer.isBuffer(args.proof_hash)).toBe(true);
    expect((args.proof_hash as Buffer).toString("hex")).toBe(EXPECTED_HASH());
    expect((args.proof_hash as Buffer).length).toBe(32);
  });

  it("registration names the signer as owner; approve and reject name it as approver", async () => {
    const prepared = await preparedCalls();
    expect(prepared.create_project_ref).toEqual({ project_id: PROJECT, owner: OWNER_WALLET });
    expect(prepared.approve_milestone).toEqual({ project_id: PROJECT, milestone_id: MILESTONE, approver: OWNER_WALLET });
    expect(prepared.reject_milestone).toEqual({ project_id: PROJECT, milestone_id: MILESTONE, approver: OWNER_WALLET });
  });
});

/* -------------------------------------------------------------------------- */
/* prepareProjectRegistration / submitProjectRegistration                      */
/* -------------------------------------------------------------------------- */

describe("prepareProjectRegistration", () => {
  beforeEach(() => world({ chain_contract_id: null }));

  it("returns the XDR, contract, network and simulated fee for the wallet prompt", async () => {
    await expect(actions.prepareProjectRegistration(PROJECT, OWNER_WALLET)).resolves.toEqual({
      ok: true,
      data: { xdr: "UNSIGNED", contractId: CONTRACT, network: "testnet", proofHash: null, feeStroops: "12345" },
    });
    expect(buildUnsigned.mock.calls[0][0]).toMatchObject({
      config: { contractId: CONTRACT, network: "testnet" },
      signer: OWNER_WALLET,
      method: "create_project_ref",
    });
  });

  it("refuses when anchoring is not configured", async () => {
    delete process.env.NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID;
    const result = await actions.prepareProjectRegistration(PROJECT, OWNER_WALLET);
    expect(result).toEqual({ ok: false, error: "On-chain anchoring is not configured for this deployment." });
  });

  it("refuses a signer that is not an account address", async () => {
    const result = await actions.prepareProjectRegistration(PROJECT, CONTRACT);
    expect(result).toMatchObject({ ok: false, error: "That is not a Stellar account address." });
  });

  it("refuses an expired session", async () => {
    getUser.mockResolvedValueOnce(null);
    expect((await actions.prepareProjectRegistration(PROJECT, OWNER_WALLET)).ok).toBe(false);
    expect(buildUnsigned).not.toHaveBeenCalled();
  });

  it("only the owner may register: the registering address is the only approver afterwards", async () => {
    getUser.mockResolvedValueOnce({ id: "someone-else" });
    const result = await actions.prepareProjectRegistration(PROJECT, OWNER_WALLET);
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.error).toContain("Only the project owner");
    expect(buildUnsigned).not.toHaveBeenCalled();
  });

  it("refuses a project already registered, or gone", async () => {
    world({ chain_contract_id: CONTRACT });
    expect(await actions.prepareProjectRegistration(PROJECT, OWNER_WALLET)).toEqual({
      ok: false,
      error: "This project is already registered on chain.",
    });

    respond = () => ({ data: null, error: null });
    expect(await actions.prepareProjectRegistration(PROJECT, OWNER_WALLET)).toEqual({
      ok: false,
      error: "That project no longer exists.",
    });
  });

  it("translates contract errors from simulation", async () => {
    buildUnsigned.mockRejectedValueOnce(new Error("HostError: Error(Contract, #1) ProjectExists"));
    expect(await actions.prepareProjectRegistration(PROJECT, OWNER_WALLET)).toEqual({
      ok: false,
      error: ALREADY_ON_CHAIN,
    });
  });

  it("keeps v1's meaning for the names v2 shares (QDIT-89)", async () => {
    world({ chain_contract_id: CONTRACT });
    buildUnsigned.mockRejectedValueOnce(new Error("NotAuthorized"));
    const notAuthorized = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
    expect(!notAuthorized.ok && notAuthorized.error).toBe("That address is not the one this project was registered with.");
    buildUnsigned.mockRejectedValueOnce(new Error("InvalidStatus"));
    const invalid = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
    expect(!invalid.ok && invalid.error).toBe("The chain will not accept that transition — an approved milestone is final.");
  });
});

describe("submitProjectRegistration", () => {
  beforeEach(() => {
    signedInvocationStub = () => ({ source: OWNER_WALLET, args: [PROJECT, OWNER_WALLET] });
  });
  afterEach(() => {
    signedInvocationStub = null;
  });

  it("refuses a signature for another project, before sending it", async () => {
    signedInvocationStub = () => ({ source: OWNER_WALLET, args: ["other", OWNER_WALLET] });
    expect((await actions.submitProjectRegistration(PROJECT, "SIGNED")).error).toContain("different registration");
    expect(submitSigned).not.toHaveBeenCalled();
  });

  it("records the registration from the confirmed transaction's signer", async () => {
    submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "tx-reg", signer: OWNER_WALLET, ledger: 7 });

    await expect(actions.submitProjectRegistration(PROJECT, "SIGNED")).resolves.toEqual({ ok: true });
    expect(submitSigned).toHaveBeenCalledWith("SIGNED", { contractId: CONTRACT, network: "testnet" }, "create_project_ref");

    const update = calls.find((c) => c.op === "update");
    expect(update?.table).toBe("projects");
    expect(update?.filters).toEqual([["id", PROJECT]]);
    expect(update?.payload).toMatchObject({
      chain_contract_id: CONTRACT,
      chain_network: "testnet",
      chain_owner_address: OWNER_WALLET,
      chain_registered_tx: "tx-reg",
    });
    expect(revalidatePath).toHaveBeenCalled();
  });

  it("pending: hands back the hash and writes nothing", async () => {
    submitSigned.mockResolvedValueOnce({ status: "pending", txHash: "tx-wait" });
    await expect(actions.submitProjectRegistration(PROJECT, "SIGNED")).resolves.toEqual({ pending: true, txHash: "tx-wait" });
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });

  it("a refused envelope or a failed write is reported", async () => {
    submitSigned.mockRejectedValueOnce(new Error("The signed transaction calls a different contract."));
    expect(await actions.submitProjectRegistration(PROJECT, "SIGNED")).toEqual({
      error: "The signed transaction calls a different contract.",
    });

    submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "t", signer: OWNER_WALLET, ledger: 1 });
    respond = () => ({ data: null, error: { message: "check constraint" } });
    expect(await actions.submitProjectRegistration(PROJECT, "SIGNED")).toEqual({ error: "check constraint", txHash: "t" });
  });

  it("refuses an expired session before submitting", async () => {
    getUser.mockResolvedValueOnce(null);
    expect(await actions.submitProjectRegistration(PROJECT, "SIGNED")).toEqual({
      error: "Your session expired. Sign in again.",
    });
    expect(submitSigned).not.toHaveBeenCalled();
  });
});

/* -------------------------------------------------------------------------- */
/* prepareMilestoneAnchor                                                     */
/* -------------------------------------------------------------------------- */

describe("prepareMilestoneAnchor", () => {
  it("submit: any member may sign, and the digest is returned for the anchor row", async () => {
    getUser.mockResolvedValueOnce({ id: "member-user" });
    const result = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);

    expect(result).toEqual({
      ok: true,
      data: { xdr: "UNSIGNED", contractId: CONTRACT, network: "testnet", proofHash: EXPECTED_HASH(), feeStroops: "12345" },
    });
  });

  it("approve and reject carry no proof hash", async () => {
    for (const action of ["approve", "reject"] as const) {
      const result = await actions.prepareMilestoneAnchor(MILESTONE, action, OWNER_WALLET);
      expect(result.ok && result.data.proofHash).toBeNull();
    }
  });

  it("approve and reject are owner-only in the app", async () => {
    getUser.mockResolvedValue({ id: "member-user" });
    for (const action of ["approve", "reject"] as const) {
      expect(await actions.prepareMilestoneAnchor(MILESTONE, action, OWNER_WALLET)).toEqual({
        ok: false,
        error: "Only the project owner can approve or reject a milestone.",
      });
    }
    expect(buildUnsigned).not.toHaveBeenCalled();
  });

  it("approve and reject must be signed by the registering address, named in the refusal", async () => {
    const result = await actions.prepareMilestoneAnchor(MILESTONE, "approve", MEMBER_WALLET);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain(OWNER_WALLET);
    expect(buildUnsigned).not.toHaveBeenCalled();
  });

  it("refuses an unregistered project", async () => {
    world({ chain_contract_id: null });
    const result = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
    expect(!result.ok && result.error).toContain("Register this project on chain first");
  });

  it("refuses a project registered on another contract: it would split its history", async () => {
    world({ chain_contract_id: "CDIFFERENTCONTRACTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
    const result = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
    expect(!result.ok && result.error).toContain("different contract");
  });

  it("reads the project embed whether PostgREST answers an object or an array", async () => {
    respond = (call) => {
      if (call.table === "milestones") {
        return {
          data: {
            ...MILESTONE_ROW,
            projects: [{ owner_id: OWNER.id, chain_contract_id: CONTRACT, chain_owner_address: OWNER_WALLET }],
          },
          error: null,
        };
      }
      if (call.table === "stellar_proofs") return { data: [PROOF_ROW], error: null };
      return { data: null, error: null };
    };
    expect((await actions.prepareMilestoneAnchor(MILESTONE, "approve", OWNER_WALLET)).ok).toBe(true);
  });

  it("refuses a milestone that no longer exists", async () => {
    respond = () => ({ data: null, error: null });
    expect(await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET)).toEqual({
      ok: false,
      error: "That milestone no longer exists.",
    });
  });

  it.each([
    ["ProjectNotFound", "not registered on chain yet"],
    ["MilestoneNotFound", "submit one before approving it"],
    ["NotAuthorized", "not the one this project was registered with"],
    ["InvalidStatus", "an approved milestone is final"],
    ["IdTooLong", "too long for the contract"],
  ])("translates the contract's %s", async (code, sentence) => {
    buildUnsigned.mockRejectedValueOnce(new Error(`simulation failed: Error(Contract) ${code}`));
    const result = await actions.prepareMilestoneAnchor(MILESTONE, "approve", OWNER_WALLET);
    expect(!result.ok && result.error).toContain(sentence);
  });
});

/* -------------------------------------------------------------------------- */
/* A project on milestone_proof_v2 (QDIT-80)                                  */
/* -------------------------------------------------------------------------- */

describe("a v2 project", () => {
  const V2 = "CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB";
  const V2_CONFIG = { contractId: V2, network: "testnet", version: 2 };
  const TARGET = { id: PROJECT, network: "testnet", contractId: V2 };
  const APPROVER_WALLET = Keypair.random().publicKey();
  const ROSTER = [
    { address: APPROVER_WALLET, role: "Approver" },
    { address: MEMBER_WALLET, role: "Submitter" },
  ];
  /** The record as the contract holds it after a call: version 1, nobody approved yet, hash `F`. */
  const F = "f".repeat(64);
  const record = (over: Record<string, unknown> = {}) => ({
    version: 1,
    proofHash: F,
    approvers: [],
    threshold: 2,
    approved: false,
    ...over,
  });
  /** A signed envelope's decoded call, as signedInvocation would give it. */
  const signedFor = (signer: string, hash = F) => {
    signedInvocationStub = () => ({ source: signer, args: [PROJECT, MILESTONE, signer, Buffer.from(hash, "hex")] });
  };
  beforeEach(() => {
    process.env.NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID = V2;
    world({ chain_version: 2, chain_contract_id: V2 });
    memberRole = "member";
    getV2Members.mockResolvedValue(ROSTER);
    readV2Milestone.mockResolvedValue(null);
  });
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID;
    signedInvocationStub = null;
  });

  it("refuses someone who can only view the qdit project, before anything is built", async () => {
    memberRole = "viewer";
    const refused = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
    expect(!refused.ok && refused.error).toContain("Only project members who can edit");
    expect(getV2Members).not.toHaveBeenCalled();
    expect(buildUnsigned).not.toHaveBeenCalled();
  });

  it("a first submission is built on the v2 contract, with no warning", async () => {
    const prepared = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
    expect(prepared.ok && prepared.data).toMatchObject({ contractId: V2, proofHash: EXPECTED_HASH() });
    expect(prepared.ok && prepared.data.notice).toBeUndefined();
    expect(buildUnsigned).toHaveBeenCalledWith(
      expect.objectContaining({ config: V2_CONFIG, method: "submit_milestone_proof", signer: MEMBER_WALLET }),
    );
    expect(getV2Members).toHaveBeenCalledWith(TARGET, 20_000);
  });

  it("a resubmission says which version it replaces and that its approvals are cleared", async () => {
    readV2Milestone.mockResolvedValue(record({ approvers: [APPROVER_WALLET] }));
    const prepared = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
    expect(prepared.ok && prepared.data.notice).toBe(
      "This replaces version 1 on chain as version 2 and clears its 1 approval. Approvers sign the new version from the start.",
    );
  });

  it("a resubmission after a rejection, with no approvals left, still names the version", async () => {
    readV2Milestone.mockResolvedValue(record({ version: 2 }));
    const prepared = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
    expect(prepared.ok && prepared.data.notice).toBe(
      "This replaces version 2 on chain as version 3. Approvers sign the new version from the start.",
    );
  });

  it.each([
    ["a signer not on the roster", Keypair.random().publicKey(), "isn't on this project's chain roster"],
    ["an Approver", APPROVER_WALLET, "is an Approver on this project's chain roster"],
  ])("refuses %s before the wallet opens, and names who can submit", async (_, signer, why) => {
    const refused = await actions.prepareMilestoneAnchor(MILESTONE, "submit", signer);
    expect(!refused.ok && refused.error).toContain(why);
    expect(!refused.ok && refused.error).toContain(`${MEMBER_WALLET.slice(0, 4)}…${MEMBER_WALLET.slice(-4)}`);
    expect(buildUnsigned).not.toHaveBeenCalled();
  });

  it("says so when the roster has no Submitter", async () => {
    getV2Members.mockResolvedValue([ROSTER[0]]);
    const refused = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
    expect(!refused.ok && refused.error).toContain("no Submitter yet");
  });

  it("refuses when the roster can't be read, rather than guessing", async () => {
    getV2Members.mockRejectedValue(new Error("timeout"));
    const refused = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
    expect(!refused.ok && refused.error).toContain("could not be read");
    expect(buildUnsigned).not.toHaveBeenCalled();
  });

  it("records the version and approval counts read back from v2, with the hash", async () => {
    signedFor(MEMBER_WALLET);
    submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "tx-v2", signer: MEMBER_WALLET, ledger: 9 });
    readV2Milestone.mockResolvedValue(record({ version: 2 }));

    await expect(actions.submitMilestoneAnchor(MILESTONE, "submit", "SIGNED", "f".repeat(64))).resolves.toEqual({ ok: true });
    expect(submitSigned).toHaveBeenCalledWith("SIGNED", V2_CONFIG, "submit_milestone_proof");
    expect(readV2Milestone).toHaveBeenCalledWith(TARGET, MILESTONE);
    expect(getMilestoneStatus).not.toHaveBeenCalled();
    expect(calls.find((c) => c.op === "insert")?.payload).toMatchObject({
      action: "submit",
      proof_hash: "f".repeat(64),
      version: 2,
      approvals_needed: 2,
      approvals_count: 0,
      approved_on_chain: false,
      contract_id: V2,
      signer_address: MEMBER_WALLET,
    });
  });

  it("refuses a submission whose signature names another hash than the one it would be recorded under", async () => {
    signedFor(MEMBER_WALLET, "e".repeat(64));
    const result = await actions.submitMilestoneAnchor(MILESTONE, "submit", "SIGNED", F);
    expect(result.error).toContain("different milestone or proof");
    expect(submitSigned).not.toHaveBeenCalled();
  });

  it("records nothing when the chain moved to another version before the read-back", async () => {
    signedFor(MEMBER_WALLET);
    submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "tx-v2", signer: MEMBER_WALLET, ledger: 9 });
    readV2Milestone.mockResolvedValue(record({ version: 2, proofHash: "e".repeat(64) }));
    const result = await actions.submitMilestoneAnchor(MILESTONE, "submit", "SIGNED", F);
    expect(result.error).toContain("resubmitted since, so qdit didn't record it");
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("reconcile recovers a v2 submission whose database write failed", async () => {
    signedFor(MEMBER_WALLET);
    submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "tx-v2", signer: MEMBER_WALLET, ledger: 9 });
    readV2Milestone.mockResolvedValue(record());
    respond = ((inner) => (call: Call) =>
      call.op === "insert" ? { data: null, error: { code: "08006", message: "connection lost" } } : inner(call))(respond);
    expect((await actions.submitMilestoneAnchor(MILESTONE, "submit", "SIGNED", "f".repeat(64))).error).toBe(
      "connection lost",
    );

    world({ chain_version: 2, chain_contract_id: V2 });
    calls.length = 0;
    reconcileHash.mockResolvedValueOnce({ status: "confirmed", signer: MEMBER_WALLET, ledger: 9, envelopeXdr: "ON-CHAIN" });
    await expect(
      actions.reconcileMilestoneAnchor(MILESTONE, "submit", "a".repeat(64), "f".repeat(64)),
    ).resolves.toEqual({ ok: true });
    expect(reconcileHash).toHaveBeenCalledWith("a".repeat(64), V2_CONFIG);
    expect(calls.find((c) => c.op === "insert")?.payload).toMatchObject({
      tx_hash: "a".repeat(64),
      version: 1,
      approvals_needed: 2,
      approvals_count: 0,
    });
  });

  it("reconcile records only what the confirmed transaction signed, not what the caller says", async () => {
    reconcileHash.mockResolvedValue({ status: "confirmed", signer: APPROVER_WALLET, ledger: 9, envelopeXdr: "ON-CHAIN" });
    signedFor(APPROVER_WALLET);
    // Claimed as an approval of another hash.
    const wrongHash = await actions.reconcileMilestoneAnchor(MILESTONE, "approve", "a".repeat(64), "e".repeat(64));
    expect(wrongHash.error).toContain("different milestone or proof");
    // Claimed as an approval when the transaction called submit.
    signedInvocationStub = () => {
      throw new Error("The signed transaction calls submit_milestone_proof, not approve_milestone.");
    };
    const wrongCall = await actions.reconcileMilestoneAnchor(MILESTONE, "approve", "a".repeat(64), F);
    expect(wrongCall.error).toContain("not approve_milestone");
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  describe("approve and reject (QDIT-87)", () => {
    const SEEN = "c".repeat(64);
    const inserted = () => calls.find((c) => c.op === "insert")?.payload;
    beforeEach(() => {
      readV2Milestone.mockResolvedValue(record({ proofHash: SEEN }));
    });

    it("builds the approval with the hash the approver saw, not one rebuilt from current content", async () => {
      const prepared = await actions.prepareMilestoneAnchor(MILESTONE, "approve", APPROVER_WALLET, SEEN);
      expect(prepared.ok && prepared.data.proofHash).toBe(SEEN);
      expect(buildUnsigned).toHaveBeenCalledWith({
        config: V2_CONFIG,
        signer: APPROVER_WALLET,
        method: "approve_milestone",
        args: { project_id: PROJECT, milestone_id: MILESTONE, approver: APPROVER_WALLET, proof_hash: Buffer.from(SEEN, "hex") },
      });
      expect(calls.some((c) => c.table === "stellar_proofs")).toBe(false);
    });

    it("any Approver may sign: the qdit project owner isn't required", async () => {
      getUser.mockResolvedValue({ id: "someone-else" });
      expect((await actions.prepareMilestoneAnchor(MILESTONE, "approve", APPROVER_WALLET, SEEN)).ok).toBe(true);
    });

    it("refuses a Submitter, and names the Approvers", async () => {
      const refused = await actions.prepareMilestoneAnchor(MILESTONE, "approve", MEMBER_WALLET, SEEN);
      expect(!refused.ok && refused.error).toContain("is a Submitter on this project's chain roster and can't approve or reject");
      expect(!refused.ok && refused.error).toContain(`${APPROVER_WALLET.slice(0, 4)}…${APPROVER_WALLET.slice(-4)}`);
      expect(buildUnsigned).not.toHaveBeenCalled();
    });

    it("refuses without a well-formed reviewed hash", async () => {
      for (const hash of [null, "C".repeat(64), "c".repeat(63)]) {
        const refused = await actions.prepareMilestoneAnchor(MILESTONE, "approve", APPROVER_WALLET, hash);
        expect(!refused.ok && refused.error).toContain("couldn't be identified");
      }
      expect(buildUnsigned).not.toHaveBeenCalled();
    });

    it("the first of two approvals is recorded as 1 of 2, under the hash it signed", async () => {
      signedFor(APPROVER_WALLET, SEEN);
      submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "tx-a1", signer: APPROVER_WALLET, ledger: 10 });
      readV2Milestone.mockResolvedValue(record({ proofHash: SEEN, approvers: [APPROVER_WALLET] }));
      await expect(actions.submitMilestoneAnchor(MILESTONE, "approve", "SIGNED", SEEN)).resolves.toEqual({ ok: true });
      expect(submitSigned).toHaveBeenCalledWith("SIGNED", V2_CONFIG, "approve_milestone");
      expect(inserted()).toMatchObject({
        action: "approve",
        proof_hash: SEEN,
        version: 1,
        approvals_needed: 2,
        approvals_count: 1,
        approved_on_chain: false,
        signer_address: APPROVER_WALLET,
      });
    });

    it("the approval that meets the threshold is recorded as 2 of 2", async () => {
      const second = Keypair.random().publicKey();
      signedFor(second, SEEN);
      submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "tx-a2", signer: second, ledger: 11 });
      readV2Milestone.mockResolvedValue(record({ proofHash: SEEN, approvers: [APPROVER_WALLET, second], approved: true }));
      await expect(actions.submitMilestoneAnchor(MILESTONE, "approve", "SIGNED", SEEN)).resolves.toEqual({ ok: true });
      expect(inserted()).toMatchObject({ approvals_needed: 2, approvals_count: 2, approved_on_chain: true });
    });

    it("a second approval by the same person is refused before anything is built", async () => {
      readV2Milestone.mockResolvedValue(record({ proofHash: SEEN, approvers: [APPROVER_WALLET] }));
      const refused = await actions.prepareMilestoneAnchor(MILESTONE, "approve", APPROVER_WALLET, SEEN);
      expect(!refused.ok && refused.error).toContain("already approved this version");
      expect(buildUnsigned).not.toHaveBeenCalled();
      expect(calls.some((c) => c.op === "insert")).toBe(false);
    });

    it("a rejection is recorded under the hash it signed", async () => {
      signedFor(APPROVER_WALLET, SEEN);
      submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "tx-r", signer: APPROVER_WALLET, ledger: 12 });
      expect((await actions.prepareMilestoneAnchor(MILESTONE, "reject", APPROVER_WALLET, SEEN)).ok).toBe(true);
      expect(buildUnsigned).toHaveBeenCalledWith(expect.objectContaining({ method: "reject_milestone" }));
      await expect(actions.submitMilestoneAnchor(MILESTONE, "reject", "SIGNED", SEEN)).resolves.toEqual({ ok: true });
      expect(inserted()).toMatchObject({ action: "reject", proof_hash: SEEN, approvals_needed: 2, approvals_count: 0 });
    });

    it("a resubmission between viewing and signing is refused with ProofMismatch, and nothing is recorded", async () => {
      expect((await actions.prepareMilestoneAnchor(MILESTONE, "approve", APPROVER_WALLET, SEEN)).ok).toBe(true);
      // The resubmission lands; the signature over the old hash is sent anyway.
      signedFor(APPROVER_WALLET, SEEN);
      // It fails on the ledger, where no contract code comes back.
      submitSigned.mockRejectedValueOnce(new Error("The transaction failed on chain."));
      const result = await actions.submitMilestoneAnchor(MILESTONE, "approve", "SIGNED", SEEN);
      expect(result.error).toBe(STALE_DECISION);
      expect(result.ok).toBeUndefined();
      expect(calls.some((c) => c.op === "insert")).toBe(false);
    });

    it("an approval prepared after the resubmission is refused with ProofMismatch before signing", async () => {
      buildUnsigned.mockRejectedValueOnce(new Error("ProofMismatch"));
      const refused = await actions.prepareMilestoneAnchor(MILESTONE, "approve", APPROVER_WALLET, SEEN);
      expect(!refused.ok && refused.error).toBe(PROOF_CHANGED);
    });

    it("refuses a signature over another hash than the one it is recorded under, before sending", async () => {
      signedFor(APPROVER_WALLET, "d".repeat(64));
      const result = await actions.submitMilestoneAnchor(MILESTONE, "approve", "SIGNED", SEEN);
      expect(result.error).toContain("different milestone or proof");
      expect(submitSigned).not.toHaveBeenCalled();
    });

    it("refuses an envelope whose source isn't the approver it names", async () => {
      signedInvocationStub = () => ({
        source: MEMBER_WALLET,
        args: [PROJECT, MILESTONE, APPROVER_WALLET, Buffer.from(SEEN, "hex")],
      });
      const result = await actions.submitMilestoneAnchor(MILESTONE, "approve", "SIGNED", SEEN);
      expect(result.error).toContain("different milestone or proof");
      expect(submitSigned).not.toHaveBeenCalled();
    });
  });

  describe("every v2 contract refusal has a message (QDIT-89)", () => {
    const source = readFileSync(
      fileURLToPath(new URL("../../../../contracts/milestone_proof_v2/src/errors.rs", import.meta.url)),
      "utf8",
    );
    const codes = [...source.matchAll(/^\s*(\w+) = (\d+),$/gm)].map(([, name]) => name);
    const MESSAGES: Record<string, string> = {
      ProjectExists: "already registered on chain",
      ProjectNotFound: "not registered on chain yet",
      MilestoneNotFound: "no proof on chain yet",
      NotAuthorized: "role on the chain roster doesn't allow this",
      InvalidStatus: "only a submitted one can be approved or rejected",
      IdTooLong: "too long for the contract",
      NotMember: "isn't on this project's chain roster",
      AlreadyApproved: "already approved this version",
      InvalidThreshold: "Approvals needed must be at least 1",
      MemberLimit: "roster is full",
      BatchExists: "batch with this id is already anchored",
      ProofMismatch: "The proof changed since you opened this milestone",
      BatchNotFound: "No batch is anchored under that id",
      InvalidBatch: "at least one milestone",
    };

    it("covers every code in errors.rs", () => {
      expect(codes).toHaveLength(14);
      expect(Object.keys(MESSAGES).sort()).toEqual([...codes].sort());
    });

    it.each(Object.entries(MESSAGES))("%s", async (code, message) => {
      buildUnsigned.mockRejectedValueOnce(new Error(code));
      const refused = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
      expect(!refused.ok && refused.error).toContain(message);
      expect(!refused.ok && refused.error).not.toContain(code);
    });
  });

  it("with v2 off, is not configured, though v1 is", async () => {
    delete process.env.NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID;
    const result = await actions.prepareMilestoneAnchor(MILESTONE, "submit", MEMBER_WALLET);
    expect(!result.ok && result.error).toContain("not configured");
  });
});

/* -------------------------------------------------------------------------- */
/* submitMilestoneAnchor / reconcileMilestoneAnchor                           */
/* -------------------------------------------------------------------------- */

describe("submitMilestoneAnchor", () => {
  /** A v1 call as signed: approve and reject carry no hash. */
  beforeEach(() => {
    signedInvocationStub = (_envelope, _config, method) => ({
      source: MEMBER_WALLET,
      args: [PROJECT, MILESTONE, MEMBER_WALLET, ...(method === "submit_milestone_proof" ? [Buffer.from("f".repeat(64), "hex")] : [])],
    });
  });
  afterEach(() => {
    signedInvocationStub = null;
  });

  it.each([
    ["another project", ["other", MILESTONE, MEMBER_WALLET, Buffer.from("f".repeat(64), "hex")]],
    ["another milestone", [PROJECT, "other", MEMBER_WALLET, Buffer.from("f".repeat(64), "hex")]],
    ["another signer", [PROJECT, MILESTONE, OWNER_WALLET, Buffer.from("f".repeat(64), "hex")]],
    ["another proof", [PROJECT, MILESTONE, MEMBER_WALLET, Buffer.from("a".repeat(64), "hex")]],
  ])("v1 refuses a signature for %s, before sending it or recording it", async (_what, args) => {
    signedInvocationStub = () => ({ source: MEMBER_WALLET, args });
    reconcileHash.mockResolvedValueOnce({ status: "confirmed", ledger: 1, signer: MEMBER_WALLET, envelopeXdr: "E" });

    const refused = { error: "That signature is for a different milestone or proof." };
    expect(await actions.submitMilestoneAnchor(MILESTONE, "submit", "S", "f".repeat(64))).toEqual(refused);
    expect(await actions.reconcileMilestoneAnchor(MILESTONE, "submit", "t", "f".repeat(64))).toEqual(refused);
    expect(submitSigned).not.toHaveBeenCalled();
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("records the anchor with the version read back from the contract and the verified signer", async () => {
    submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "tx-1", signer: MEMBER_WALLET, ledger: 55 });

    await expect(actions.submitMilestoneAnchor(MILESTONE, "submit", "SIGNED", "f".repeat(64))).resolves.toEqual({ ok: true });

    expect(submitSigned).toHaveBeenCalledWith("SIGNED", { contractId: CONTRACT, network: "testnet" }, "submit_milestone_proof");
    expect(getMilestoneStatus).toHaveBeenCalledWith({ project_id: PROJECT, milestone_id: MILESTONE });
    expect(clientOptions[0]).toMatchObject({ contractId: CONTRACT, networkPassphrase: NETWORK_PASSPHRASE.testnet, allowHttp: false });

    const insert = calls.find((c) => c.op === "insert");
    expect(insert?.table).toBe("milestone_anchors");
    expect(insert?.payload).toEqual({
      milestone_id: MILESTONE,
      project_id: PROJECT,
      action: "submit",
      proof_hash: "f".repeat(64),
      version: 3,
      contract_id: CONTRACT,
      network: "testnet",
      tx_hash: "tx-1",
      signer_address: MEMBER_WALLET,
      ledger: 55,
      created_by: OWNER.id,
    });
    expect(revalidatePath).toHaveBeenCalled();
  });

  it("uses each action's own contract method", async () => {
    submitSigned.mockResolvedValue({ status: "confirmed", txHash: "t", signer: OWNER_WALLET, ledger: 1 });
    await actions.submitMilestoneAnchor(MILESTONE, "approve", "S", null);
    await actions.submitMilestoneAnchor(MILESTONE, "reject", "S", null);
    expect(submitSigned.mock.calls.map((c) => c[2])).toEqual(["approve_milestone", "reject_milestone"]);
  });

  it("approve and reject never store a proof hash, whatever the caller sends", async () => {
    submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "t", signer: OWNER_WALLET, ledger: 1 });
    await actions.submitMilestoneAnchor(MILESTONE, "approve", "S", "f".repeat(64));
    expect((calls.find((c) => c.op === "insert")?.payload as { proof_hash: unknown }).proof_hash).toBeNull();
  });

  it("never writes milestones.status: anchoring is additive", async () => {
    submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "t", signer: OWNER_WALLET, ledger: 1 });
    await actions.submitMilestoneAnchor(MILESTONE, "approve", "S", null);
    expect(calls.filter((c) => c.table === "milestones" && c.op !== "select")).toEqual([]);
  });

  it("pending: returns the hash and records nothing", async () => {
    submitSigned.mockResolvedValueOnce({ status: "pending", txHash: "tx-wait" });
    await expect(actions.submitMilestoneAnchor(MILESTONE, "submit", "S", "f".repeat(64))).resolves.toEqual({
      pending: true,
      txHash: "tx-wait",
    });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("a record that cannot be read back is an error, not a guessed version", async () => {
    submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "t", signer: OWNER_WALLET, ledger: 1 });
    getMilestoneStatus.mockResolvedValueOnce({ result: { isOk: () => false } });

    expect(await actions.submitMilestoneAnchor(MILESTONE, "submit", "S", "f".repeat(64))).toEqual({
      error: "The transaction succeeded but the record could not be read back.",
      txHash: "t",
    });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("a duplicate tx_hash means it is already recorded: success", async () => {
    submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "t", signer: OWNER_WALLET, ledger: 1 });
    respond = (call) =>
      call.op === "insert"
        ? { data: null, error: { code: "23505", message: "duplicate" } }
        : { data: { id: MILESTONE, project_id: PROJECT }, error: null };

    expect(await actions.submitMilestoneAnchor(MILESTONE, "submit", "S", "f".repeat(64))).toEqual({ ok: true });
  });

  it("another insert failure is reported", async () => {
    submitSigned.mockResolvedValueOnce({ status: "confirmed", txHash: "t", signer: OWNER_WALLET, ledger: 1 });
    respond = (call) =>
      call.op === "insert"
        ? { data: null, error: { code: "42501", message: "denied" } }
        : { data: { id: MILESTONE, project_id: PROJECT }, error: null };

    // The hash comes back with it: the transaction landed, so this can be retried.
    expect(await actions.submitMilestoneAnchor(MILESTONE, "submit", "S", "f".repeat(64))).toEqual({
      error: "denied",
      txHash: "t",
    });
  });

  it("refuses when unconfigured, signed out, or the milestone is gone", async () => {
    delete process.env.NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID;
    expect((await actions.submitMilestoneAnchor(MILESTONE, "submit", "S", null)).error).toContain("not configured");
    process.env.NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID = CONTRACT;

    getUser.mockResolvedValueOnce(null);
    expect((await actions.submitMilestoneAnchor(MILESTONE, "submit", "S", null)).error).toContain("session expired");

    respond = () => ({ data: null, error: null });
    expect(await actions.submitMilestoneAnchor(MILESTONE, "submit", "S", null)).toEqual({
      error: "That milestone no longer exists.",
    });
    expect(submitSigned).not.toHaveBeenCalled();
  });
});

describe("reconcileMilestoneAnchor", () => {
  /** A v1 call as signed: approve and reject carry no hash. */
  beforeEach(() => {
    signedInvocationStub = (_envelope, _config, method) => ({
      source: MEMBER_WALLET,
      args: [PROJECT, MILESTONE, MEMBER_WALLET, ...(method === "submit_milestone_proof" ? [Buffer.from("f".repeat(64), "hex")] : [])],
    });
  });
  afterEach(() => {
    signedInvocationStub = null;
  });

  it("records a transaction that has since confirmed, exactly as the live path would", async () => {
    reconcileHash.mockResolvedValueOnce({ status: "confirmed", ledger: 70, signer: MEMBER_WALLET });

    await expect(actions.reconcileMilestoneAnchor(MILESTONE, "submit", "tx-late", "f".repeat(64))).resolves.toEqual({ ok: true });
    expect(reconcileHash).toHaveBeenCalledWith("tx-late", { contractId: CONTRACT, network: "testnet" });
    expect(submitSigned).not.toHaveBeenCalled();
    expect(calls.find((c) => c.op === "insert")?.payload).toMatchObject({
      tx_hash: "tx-late",
      signer_address: MEMBER_WALLET,
      ledger: 70,
      version: 3,
    });
  });

  it("still pending: keeps waiting, not an error", async () => {
    reconcileHash.mockResolvedValueOnce({ status: "pending" });
    expect(await actions.reconcileMilestoneAnchor(MILESTONE, "submit", "tx-late", null)).toEqual({
      pending: true,
      txHash: "tx-late",
    });
  });

  it("failed on chain: says so and records nothing", async () => {
    reconcileHash.mockResolvedValueOnce({ status: "failed" });
    expect(await actions.reconcileMilestoneAnchor(MILESTONE, "submit", "tx-late", null)).toEqual({
      error: "That transaction failed on chain. Nothing was recorded.",
    });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("an RPC error is reported", async () => {
    reconcileHash.mockRejectedValueOnce(new Error("fetch failed"));
    expect(await actions.reconcileMilestoneAnchor(MILESTONE, "submit", "tx-late", null)).toEqual({
      error: "fetch failed",
      txHash: "tx-late",
    });
  });

  it("keeps the hash when the session has expired: that says nothing about the transaction", async () => {
    getUser.mockResolvedValueOnce(null);
    expect(await actions.reconcileMilestoneAnchor(MILESTONE, "submit", "tx-late", null)).toMatchObject({ txHash: "tx-late" });
  });
});
