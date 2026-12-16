import { beforeEach, describe, expect, it, vi } from "vitest";

const runRegistration = vi.fn();
const prepare = vi.fn();
const submit = vi.fn();
const prepareThreshold = vi.fn();
const submitThreshold = vi.fn();
vi.mock("@/lib/chain/register-project", () => ({
  runRegistration: (...args: unknown[]) => runRegistration(...args),
}));
vi.mock("@/lib/chain/actions", () => ({
  prepareAddChainMember: (...args: unknown[]) => prepare(...args),
  submitAddChainMember: (...args: unknown[]) => submit(...args),
  prepareSetThreshold: (...args: unknown[]) => prepareThreshold(...args),
  submitSetThreshold: (...args: unknown[]) => submitThreshold(...args),
}));

const { joinRoster, readContractChoice, setThreshold } = await import("./join-roster");

beforeEach(() => vi.resetAllMocks());

describe("joinRoster", () => {
  const join = (options = {}) => joinRoster("testnet", "p1", "Approver", options);

  it("adds the signer, or the member it is given", async () => {
    runRegistration.mockImplementation(async (_network, steps) => {
      await steps.prepare("GSIGNER");
      return { kind: "submitted", result: await steps.submit("SIGNED") };
    });
    submit.mockResolvedValue({ ok: true });

    expect(await join()).toBeNull();
    expect(prepare).toHaveBeenLastCalledWith("p1", "GSIGNER", "GSIGNER", "Approver");
    expect(submit).toHaveBeenCalledWith("p1", "SIGNED");

    await join({ member: "GMEMBER" });
    expect(prepare).toHaveBeenLastCalledWith("p1", "GSIGNER", "GMEMBER", "Approver");
  });

  it.each([
    ["declined", { kind: "declined" }, "cancelled"],
    ["unfunded", { kind: "unfunded", address: "G" }, "doesn't exist on Testnet"],
    ["refused", { kind: "error", message: "The roster is full." }, "The roster is full."],
    ["pending", { kind: "submitted", result: { pending: true, txHash: "t" } }, "still confirming"],
    ["failed", { kind: "submitted", result: { error: "It failed." } }, "It failed."],
  ])("%s: says so instead of claiming success", async (_, outcome, message) => {
    runRegistration.mockResolvedValue(outcome);
    expect(await join()).toContain(message);
  });
});

it("setThreshold signs set_threshold with the number it is given", async () => {
  runRegistration.mockImplementation(async (_network, steps) => {
    await steps.prepare("GOWNER");
    return { kind: "submitted", result: await steps.submit("SIGNED") };
  });
  submitThreshold.mockResolvedValue({ ok: true });
  expect(await setThreshold("testnet", "p1", 2)).toBeNull();
  expect(prepareThreshold).toHaveBeenCalledWith("p1", "GOWNER", 2);
  expect(submitThreshold).toHaveBeenCalledWith("p1", "SIGNED");
});

it("reads the choice, and takes anything but version 2 as v1", () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
  };
  expect(readContractChoice(form({}))).toEqual({ version: 1 });
  expect(readContractChoice(form({ chainVersion: "1", chainRole: "Approver" }))).toEqual({ version: 1 });
  expect(readContractChoice(form({ chainVersion: "2", chainRole: "Submitter" }))).toEqual({ version: 2, role: "Submitter" });
  expect(readContractChoice(form({ chainVersion: "2" }))).toEqual({ version: 2, role: "Approver" });
});
