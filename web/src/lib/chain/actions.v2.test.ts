import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Registering on `milestone_proof_v2` and changing its roster (QDIT-82). The
 * RPC half of `./client` and the database are mocked, as in
 * `actions.create-registered.test.ts`.
 */

const signedInvocation = vi.fn();
const submitSigned = vi.fn();
const buildUnsigned = vi.fn();
vi.mock("@/lib/chain/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chain/client")>()),
  signedInvocation: (...args: unknown[]) => signedInvocation(...args),
  submitSigned: (...args: unknown[]) => submitSigned(...args),
  buildUnsigned: (...args: unknown[]) => buildUnsigned(...args),
}));

const createProjectWithId = vi.fn();
vi.mock("@/lib/actions", () => ({
  createProjectWithId: (...args: unknown[]) => createProjectWithId(...args),
}));

let project: Record<string, unknown> | null;
let linkedDocs = 0;
const updates: unknown[] = [];
function from(table: string) {
  let write = false;
  const b = {
    select: () => b,
    update(payload: unknown) {
      write = true;
      updates.push(payload);
      return b;
    },
    eq: () => (write || table === "project_doc_links" ? Promise.resolve({ error: null, count: linkedDocs }) : b),
    maybeSingle: async () => ({ data: project, error: null }),
  };
  return b;
}
const getUser = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from }), getUser: () => getUser() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const actions = await import("./actions");

const V1 = "CBP3NKXCRUSOJLLUXDF5AIRNPAC6IL7TFJ2KCNL5A2GTKC2MB7M4OHVG";
const V2 = "CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB";
const CONFIG = { contractId: V2, network: "testnet", version: 2 };
const OWNER = Keypair.random().publicKey();
const OTHER = Keypair.random().publicKey();
const PROJECT = "11111111-1111-4111-8111-111111111111";
const TX = "ab".repeat(32);
const ROW = expect.objectContaining({
  chain_version: 2,
  chain_contract_id: V2,
  chain_network: "testnet",
  chain_owner_address: OWNER,
  chain_registered_tx: TX,
});

const unregistered = { id: PROJECT, owner_id: "owner-user", chain_contract_id: null };
const registered = { owner_id: "owner-user", chain_version: 2, chain_contract_id: V2, chain_owner_address: OWNER };

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK", "testnet");
  vi.stubEnv("NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID", V1);
  vi.stubEnv("NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID", V2);
  project = unregistered;
  linkedDocs = 0;
  updates.length = 0;
  getUser.mockResolvedValue({ id: "owner-user" });
  buildUnsigned.mockResolvedValue({ xdr: "UNSIGNED", feeStroops: "1" });
  signedInvocation.mockReturnValue({ source: OWNER, args: [PROJECT, OWNER, 1] });
  submitSigned.mockResolvedValue({ status: "confirmed", txHash: TX, ledger: 7, signer: OWNER, attempts: 1 });
  createProjectWithId.mockResolvedValue({ ok: true, id: PROJECT });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("registering an existing project on v2", () => {
  it("builds create_project with threshold 1 on the v2 contract", async () => {
    expect((await actions.prepareProjectRegistration(PROJECT, OWNER, 2)).ok).toBe(true);
    expect(buildUnsigned).toHaveBeenCalledWith({
      config: CONFIG,
      signer: OWNER,
      method: "create_project",
      args: { project_id: PROJECT, owner: OWNER, threshold: 1 },
    });
  });

  it("records version 2, the v2 contract and the transaction", async () => {
    await expect(actions.submitProjectRegistration(PROJECT, "SIGNED", 2)).resolves.toEqual({ ok: true });
    expect(submitSigned).toHaveBeenCalledWith("SIGNED", CONFIG, "create_project");
    expect(updates).toEqual([ROW]);
  });

  it.each([
    ["another project", ["other", OWNER, 1]],
    ["another owner", [PROJECT, OTHER, 1]],
    ["another threshold", [PROJECT, OWNER, 3]],
  ])("refuses a signature for %s, before sending it", async (_, args) => {
    signedInvocation.mockReturnValue({ source: OWNER, args });
    expect((await actions.submitProjectRegistration(PROJECT, "SIGNED", 2)).error).toContain("different registration");
    expect(submitSigned).not.toHaveBeenCalled();
  });

  it("refuses a project linked to a doqtri plan, which v1 still accepts", async () => {
    linkedDocs = 1;
    const refused = await actions.prepareProjectRegistration(PROJECT, OWNER, 2);
    expect(!refused.ok && refused.error).toContain("doqtri");
    expect(buildUnsigned).not.toHaveBeenCalled();
    expect((await actions.prepareProjectRegistration(PROJECT, OWNER)).ok).toBe(true);
  });

  it("says a project the contract already has is registered", async () => {
    buildUnsigned.mockRejectedValue(new Error("ProjectExists"));
    const refused = await actions.prepareProjectRegistration(PROJECT, OWNER, 2);
    expect(!refused.ok && refused.error).toContain("already registered on chain, but qdit didn't record");
  });

  it("is refused with v2 off, while v1 works and records version 1", async () => {
    vi.stubEnv("NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID", "");
    const refused = await actions.prepareProjectRegistration(PROJECT, OWNER, 2);
    expect(!refused.ok && refused.error).toContain("not configured");
    await expect(actions.submitProjectRegistration(PROJECT, "SIGNED")).resolves.toEqual({ ok: true });
    expect(updates).toEqual([expect.objectContaining({ chain_version: 1, chain_contract_id: V1 })]);
  });
});

describe("creating a project registered on v2", () => {
  const form = () => {
    const data = new FormData();
    for (const [key, value] of Object.entries({ chainProjectId: PROJECT, signedXdr: "SIGNED", chainVersion: "2" })) {
      data.set(key, value);
    }
    return data;
  };

  it("prepares create_project for a fresh id and records version 2", async () => {
    const prepared = await actions.prepareNewProjectRegistration(OWNER, 2);
    expect(prepared.ok && prepared.data.projectId).toMatch(/^[0-9a-f-]{36}$/);
    expect(buildUnsigned.mock.calls[0][0]).toMatchObject({ config: CONFIG, method: "create_project" });

    await expect(actions.createRegisteredProject({}, form())).resolves.toEqual({ ok: true, id: PROJECT });
    expect(submitSigned).toHaveBeenCalledWith("SIGNED", CONFIG, "create_project");
    expect(updates).toEqual([ROW]);
  });

  it("refuses a signature for another threshold before creating anything", async () => {
    signedInvocation.mockReturnValue({ source: OWNER, args: [PROJECT, OWNER, 2] });
    expect((await actions.createRegisteredProject({}, form())).error).toContain("different registration");
    expect(createProjectWithId).not.toHaveBeenCalled();
  });
});

describe("the roster", () => {
  beforeEach(() => {
    project = registered;
  });

  it.each(["Approver", "Submitter"] as const)("builds add_member for an %s", async (role) => {
    expect((await actions.prepareAddChainMember(PROJECT, OWNER, OTHER, role)).ok).toBe(true);
    expect(buildUnsigned).toHaveBeenCalledWith({
      config: CONFIG,
      signer: OWNER,
      method: "add_member",
      args: { project_id: PROJECT, owner: OWNER, member: OTHER, role: { tag: role, values: undefined } },
    });
  });

  it.each<[string, () => void, string]>([
    ["someone who is not the owner", () => getUser.mockResolvedValue({ id: "member" }), "Only the project owner"],
    ["a signed-out caller", () => getUser.mockResolvedValue(null), "session expired"],
    ["a v1 project", () => (project = { ...registered, chain_version: 1, chain_contract_id: V1 }), "team approvals"],
    ["an unregistered project", () => (project = unregistered), "team approvals"],
    ["a project that is gone", () => (project = null), "no longer exists"],
  ])("refuses %s, to prepare and to submit", async (_, arrange, message) => {
    arrange();
    const prepared = await actions.prepareAddChainMember(PROJECT, OWNER, OTHER, "Approver");
    expect(!prepared.ok && prepared.error).toContain(message);
    expect((await actions.submitAddChainMember(PROJECT, "SIGNED")).error).toContain(message);
    expect(buildUnsigned).not.toHaveBeenCalled();
    expect(submitSigned).not.toHaveBeenCalled();
  });

  it("refuses a signer other than the registering address, and names it", async () => {
    const prepared = await actions.prepareAddChainMember(PROJECT, OTHER, OTHER, "Approver");
    expect(!prepared.ok && prepared.error).toContain(OWNER);
  });

  it("builds set_threshold, and refuses anything below 1 itself", async () => {
    expect((await actions.prepareSetThreshold(PROJECT, OWNER, 2)).ok).toBe(true);
    expect(buildUnsigned).toHaveBeenCalledWith({
      config: CONFIG,
      signer: OWNER,
      method: "set_threshold",
      args: { project_id: PROJECT, owner: OWNER, threshold: 2 },
    });
    for (const bad of [0, 1.5, NaN]) {
      expect((await actions.prepareSetThreshold(PROJECT, OWNER, bad)).ok).toBe(false);
    }
    expect(buildUnsigned).toHaveBeenCalledTimes(1);

    await expect(actions.submitSetThreshold(PROJECT, "SIGNED")).resolves.toEqual({ ok: true });
    expect(submitSigned).toHaveBeenCalledWith("SIGNED", CONFIG, "set_threshold");
  });

  it("only the owner sets the threshold", async () => {
    getUser.mockResolvedValue({ id: "member" });
    const prepared = await actions.prepareSetThreshold(PROJECT, OWNER, 2);
    expect(!prepared.ok && prepared.error).toContain("Only the project owner");
    expect((await actions.submitSetThreshold(PROJECT, "SIGNED")).error).toContain("Only the project owner");
  });

  it.each([
    ["MemberLimit", "holds 20 members"],
    ["InvalidThreshold", "no more than the approvers"],
  ])("says what the contract's %s means", async (name, message) => {
    buildUnsigned.mockRejectedValue(new Error(name));
    const added = await actions.prepareAddChainMember(PROJECT, OWNER, OTHER, "Approver");
    const set = await actions.prepareSetThreshold(PROJECT, OWNER, 9);
    expect(!added.ok && added.error).toContain(message);
    expect(!set.ok && set.error).toContain(message);
  });

  it("sends a signature for this project only, and stores nothing", async () => {
    await expect(actions.submitAddChainMember(PROJECT, "SIGNED")).resolves.toEqual({ ok: true });
    expect(submitSigned).toHaveBeenCalledWith("SIGNED", CONFIG, "add_member");
    expect(updates).toEqual([]);

    signedInvocation.mockReturnValue({ source: OWNER, args: ["other", OWNER, OTHER] });
    expect((await actions.submitAddChainMember(PROJECT, "SIGNED")).error).toContain("different project");
    expect(submitSigned).toHaveBeenCalledTimes(1);
  });
});
