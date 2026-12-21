import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The v2 reads with the RPC's answers stubbed at the two clients that make
 * them: the generated bindings and `@qdit/verify`, which has its own tests
 * against a fake RPC.
 */
const stub = vi.hoisted(() => ({ verify: vi.fn(), members: vi.fn(), project: vi.fn(), status: vi.fn() }));

vi.mock("@qdit/verify", () => ({ verifyMilestone: stub.verify }));
vi.mock("@/lib/chain/bindings-v2", () => ({
  Client: class {
    get_members = stub.members;
    get_project = stub.project;
    get_milestone_status = stub.status;
  },
}));

const { clearRegistryCache, READ_TIMEOUT_MS } = await import("@/lib/chain/doqtri-registry");
const { getV2Members, getV2Project, readV2Approvals, readV2Milestone } = await import("@/lib/chain/v2");

const TARGET = { id: "p1", network: "testnet" as const, contractId: "CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB" };
const HASH = "ab".repeat(32);
const ok = (value: unknown) => ({ result: { unwrap: () => value } });
const refused = () => ({
  result: {
    unwrap: () => {
      throw new Error("ProjectNotFound");
    },
  },
});

beforeEach(() => {
  clearRegistryCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
  stub.members.mockResolvedValue(ok(new Map([["GS", { tag: "Submitter" }], ["GB", { tag: "Approver" }], ["GA", { tag: "Approver" }]])));
  stub.verify.mockResolvedValue({ ok: true, status: "Approved", proofHash: HASH });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const fn of Object.values(stub)) fn.mockReset();
});

it("get_members comes back approvers first, get_project as it is", async () => {
  stub.project.mockResolvedValue(ok({ owner: "GO", threshold: 2 }));
  await expect(getV2Project(TARGET)).resolves.toEqual({ owner: "GO", threshold: 2 });
  await expect(getV2Members(TARGET)).resolves.toEqual([
    { address: "GA", role: "Approver" },
    { address: "GB", role: "Approver" },
    { address: "GS", role: "Submitter" },
  ]);
});

describe("readV2Milestone", () => {
  const contractError = (message: string) => ({
    result: { isErr: () => true, unwrapErr: () => ({ message }), unwrap: () => { throw new Error(message); } },
  });

  it("gives the version, the approvers and the project's threshold", async () => {
    stub.project.mockResolvedValue(ok({ owner: "GO", threshold: 2 }));
    stub.status.mockResolvedValue({
      result: {
        isErr: () => false,
        unwrap: () => ({ version: 3, approvers: ["GA"], proof_hash: Buffer.from(HASH, "hex"), status: { tag: "Submitted" } }),
      },
    });
    await expect(readV2Milestone(TARGET, "m1")).resolves.toEqual({
      version: 3,
      proofHash: HASH,
      approvers: ["GA"],
      threshold: 2,
      approved: false,
    });
    expect(stub.status).toHaveBeenCalledWith({ project_id: "p1", milestone_id: "m1" });
  });

  it("is null before anything was submitted, and throws on any other refusal", async () => {
    stub.project.mockResolvedValue(ok({ owner: "GO", threshold: 2 }));
    // As Testnet answers it: the doc comment of MilestoneNotFound (#3).
    stub.status.mockResolvedValue(contractError("No milestone record exists for this project/milestone pair."));
    await expect(readV2Milestone(TARGET, "m1")).resolves.toBeNull();
    stub.status.mockResolvedValue(contractError("No project is registered under this id."));
    await expect(readV2Milestone(TARGET, "m1")).rejects.toThrow("No project is registered");
  });
});

describe("readV2Approvals", () => {
  it("reads once and then answers from the cache", async () => {
    const first = await readV2Approvals(TARGET, "m1", HASH);
    expect(first).toMatchObject({ ok: true, milestone: { status: "Approved" }, members: { length: 3 } });
    expect(await readV2Approvals(TARGET, "m1", HASH)).toBe(first);
    expect(stub.verify).toHaveBeenCalledTimes(1);
    expect(stub.verify.mock.calls[0][0]).toEqual({ contractId: TARGET.contractId, projectId: "p1", milestoneId: "m1" });
  });

  it("reads again once a newer anchor is recorded, so an approval shows at once", async () => {
    await readV2Approvals(TARGET, "m1", HASH, "tx-1");
    await readV2Approvals(TARGET, "m1", HASH, "tx-1");
    await readV2Approvals(TARGET, "m1", HASH, "tx-2");
    expect(stub.verify).toHaveBeenCalledTimes(2);
  });

  it("reads again, uncached, before it answers with another hash than the page's", async () => {
    stub.verify.mockResolvedValueOnce({ ok: false, status: "Submitted", proofHash: "old" });
    expect(await readV2Approvals(TARGET, "m1", HASH)).toMatchObject({ milestone: { proofHash: HASH } });
    expect(stub.verify).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the RPC fails", () => stub.verify.mockRejectedValue(new Error("RPC down"))],
    ["the roster can't be read", () => stub.members.mockResolvedValue(refused())],
  ])("is not ok when %s", async (_, break_) => {
    break_();
    expect(await readV2Approvals(TARGET, "m1", HASH)).toEqual({ ok: false });
  });

  it("gives up on a read that never answers", async () => {
    vi.useFakeTimers();
    stub.verify.mockReturnValue(new Promise(() => {}));
    const read = readV2Approvals(TARGET, "m1", HASH);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS + 1);
    expect(await read).toEqual({ ok: false });
  });
});
