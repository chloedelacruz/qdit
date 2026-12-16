import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * `buildUnsigned` is the only thing in `client.ts` that can be tested without a
 * network: the rest either talks to an RPC server or decodes real XDR.
 *
 * What is worth pinning down is its failure path. The bindings' `simulate()`
 * does not throw when the contract rejects a call — it simply skips assembling
 * and leaves the raw transaction in place — so a prepare step that only calls
 * `toXDR()` returns an unusable transaction instead of an error. The user then
 * gets a signing prompt for something the network is certain to refuse, and the
 * contract's actual objection ("this milestone is already approved") is lost.
 *
 * The bindings are mocked because the shape of an `AssembledTransaction` is all
 * that matters here; a real one would need a deployed contract behind it.
 */

const stub = vi.hoisted(() => ({ assembled: {} as unknown }));

vi.mock("@/lib/chain/bindings", () => ({
  Client: class {
    approve_milestone = async () => stub.assembled;
    reject_milestone = async () => stub.assembled;
    submit_milestone_proof = async () => stub.assembled;
    create_project_ref = async () => stub.assembled;
  },
}));

const v2 = vi.hoisted(() => ({ add_member: vi.fn() }));
vi.mock("@/lib/chain/bindings-v2", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chain/bindings-v2")>()),
  Client: class {
    add_member = v2.add_member;
  },
}));

const { buildUnsigned, chainConfig } = await import("@/lib/chain/client");

const CONFIG = {
  contractId: "CBP3NKXCRUSOJLLUXDF5AIRNPAC6IL7TFJ2KCNL5A2GTKC2MB7M4OHVG",
  network: "testnet" as const,
};
const SIGNER = "GA6HCMBLTZS5VYYBCATRBRZ3BZJMAFUDKYYF6AH6MVCMGWMRDNSWJPIH";

function prepare(method: "approve_milestone" | "submit_milestone_proof") {
  return buildUnsigned({ config: CONFIG, signer: SIGNER, method, args: {} });
}

describe("buildUnsigned", () => {
  it("returns the assembled XDR and its fee when the simulation succeeds", async () => {
    // No `error` key — `rpc.Api.isSimulationError` keys off exactly that.
    stub.assembled = {
      simulation: { minResourceFee: "100" },
      result: { isErr: () => false },
      built: { fee: "100123" },
      toXDR: () => "AAAAAgAAAA-assembled",
    };

    await expect(prepare("approve_milestone")).resolves.toEqual({
      xdr: "AAAAAgAAAA-assembled",
      feeStroops: "100123",
    });
  });

  it("reports a null fee rather than failing when the assembly carries none", async () => {
    // The fee is a courtesy shown before the wallet opens. Losing it must never
    // cost somebody the anchor — the dialog says "unavailable" and carries on.
    stub.assembled = {
      simulation: { minResourceFee: "100" },
      result: { isErr: () => false },
      toXDR: () => "AAAAAgAAAA-assembled",
    };

    await expect(prepare("approve_milestone")).resolves.toEqual({
      xdr: "AAAAAgAAAA-assembled",
      feeStroops: null,
    });
  });

  it("throws the contract's own error name when the simulation fails", async () => {
    const toXDR = vi.fn(() => "AAAAAgAAAA-unassembled");
    stub.assembled = {
      simulation: { error: "HostError: Error(Contract, #5)" },
      // What the SDK decodes `#5` into: the error's doc comment from the spec.
      result: {
        isErr: () => true,
        unwrapErr: () => ({ message: "The milestone is not in a status that permits this transition." }),
      },
      toXDR,
    };

    // `describe()` in actions.ts matches on this name to explain that an
    // approved milestone is final.
    await expect(prepare("approve_milestone")).rejects.toThrow("InvalidStatus");
    // The un-assembled transaction must never reach a wallet.
    expect(toXDR).not.toHaveBeenCalled();
  });

  it("falls back to the raw simulation text when there is no contract error", async () => {
    stub.assembled = {
      simulation: { error: "host invocation failed: insufficient balance" },
      // A non-contract failure — `result` rethrows rather than decoding.
      get result(): never {
        throw new Error('Transaction simulation failed: "host invocation failed"');
      },
      toXDR: () => "AAAAAgAAAA-unassembled",
    };

    await expect(prepare("submit_milestone_proof")).rejects.toThrow(
      "host invocation failed: insufficient balance",
    );
  });
});

describe("buildUnsigned on milestone_proof_v2", () => {
  const request = {
    config: { contractId: "CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB", network: "testnet" as const, version: 2 as const },
    signer: SIGNER,
    method: "add_member" as const,
    args: {},
  };
  const failed = (error: string) => ({ simulation: { error }, toXDR: () => "AAAA" });

  it("calls the v2 client", async () => {
    v2.add_member.mockResolvedValue({ simulation: {}, built: { fee: "7" }, toXDR: () => "V2-XDR" });
    await expect(buildUnsigned(request)).resolves.toEqual({ xdr: "V2-XDR", feeStroops: "7" });
  });

  it.each([
    [10, "MemberLimit"],
    [9, "InvalidThreshold"],
    [1, "ProjectExists"],
  ])("names the contract's error #%i", async (code, name) => {
    v2.add_member.mockResolvedValue(failed(`HostError: Error(Contract, #${code})\n\nEvent log: …`));
    await expect(buildUnsigned(request)).rejects.toThrow(name);
  });

  it("passes on a failure that is not the contract's", async () => {
    v2.add_member.mockResolvedValue(failed("HostError: Error(Storage, MissingValue)"));
    await expect(buildUnsigned(request)).rejects.toThrow("MissingValue");
  });
});

describe("chainConfig", () => {
  const V1 = "CBP3NKXCRUSOJLLUXDF5AIRNPAC6IL7TFJ2KCNL5A2GTKC2MB7M4OHVG";
  const V2 = "CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB";
  const set = (v1: string, v2: string) => {
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK", "testnet");
    vi.stubEnv("NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID", v1);
    vi.stubEnv("NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID", v2);
  };
  afterEach(() => vi.unstubAllEnvs());

  it("resolves a v1 project to the v1 contract and a v2 project to the v2 contract", () => {
    set(V1, V2);
    expect(chainConfig(1)).toEqual({ contractId: V1, network: "testnet" });
    expect(chainConfig(2)).toEqual({ contractId: V2, network: "testnet", version: 2 });
    expect(chainConfig()).toEqual(chainConfig(1));
  });

  it("has no v2 on Mainnet", () => {
    set(V1, V2);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK", "mainnet");
    expect(chainConfig(2)).toBeNull();
    expect(chainConfig(1)).toEqual({ contractId: V1, network: "mainnet" });
  });

  it("never falls back from one contract to the other", () => {
    set(V1, "");
    expect(chainConfig(2)).toBeNull();
    expect(chainConfig(1)?.contractId).toBe(V1);
    set("", V2);
    expect(chainConfig(1)).toBeNull();
    expect(chainConfig(2)?.contractId).toBe(V2);
  });
});

it("bindings-v2.ts is the generated v2 client, unchanged", () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
  expect(read("./bindings-v2.ts")).toBe(read("../../../../packages/milestone-proof-v2-bindings/src/index.ts"));
});
