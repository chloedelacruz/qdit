import { Account, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearPendingAnchor,
  hasExpired,
  parsePendingAnchor,
  readPendingAnchor,
  savePendingAnchor,
  signedTxHash,
  type PendingAnchor,
} from "./pending-anchor";

const PENDING: PendingAnchor = {
  milestoneId: "m1",
  action: "approve",
  network: "testnet",
  txHash: "ab".repeat(32),
  proofHash: null,
  signer: "GSIGNER",
  savedAt: 1_000,
};
const read = (id = "m1") => parsePendingAnchor(readPendingAnchor(id), id, "testnet");

let stored: Map<string, string>;
let refuse = false;
beforeEach(() => {
  stored = new Map();
  refuse = false;
  const guard = <T,>(value: () => T): T => {
    if (refuse) throw new Error("storage refused");
    return value();
  };
  vi.stubGlobal("window", {
    dispatchEvent: vi.fn(),
    localStorage: {
      getItem: (key: string) => guard(() => stored.get(key) ?? null),
      setItem: (key: string, value: string) => guard(() => stored.set(key, value)),
      removeItem: (key: string) => guard(() => stored.delete(key)),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("a pending anchor", () => {
  it("comes back as it was saved, for its own milestone only", () => {
    savePendingAnchor(PENDING);
    expect(read()).toEqual(PENDING);
    expect(read("m2")).toBeNull();
  });

  it("is ignored on another network, or when it can't be read", () => {
    expect(parsePendingAnchor(JSON.stringify(PENDING), "m1", "mainnet")).toBeNull();
    expect(parsePendingAnchor("{", "m1", "testnet")).toBeNull();
    expect(parsePendingAnchor(JSON.stringify({ ...PENDING, txHash: "x" }), "m1", "testnet")).toBeNull();
    expect(parsePendingAnchor(JSON.stringify({ ...PENDING, action: "delete" }), "m1", "testnet")).toBeNull();
  });

  it("is cleared by its own hash, not by an older transaction settling", () => {
    savePendingAnchor(PENDING);
    clearPendingAnchor("m1", "cd".repeat(32));
    expect(read()).toEqual(PENDING);
    clearPendingAnchor("m1", PENDING.txHash);
    expect(read()).toBeNull();
  });

  it("lives for the page when the browser refuses storage", () => {
    refuse = true;
    savePendingAnchor(PENDING);
    expect(read()).toEqual(PENDING);
    clearPendingAnchor("m1", PENDING.txHash);
    expect(read()).toBeNull();
  });

  it("expires once the signature can't be used any more", () => {
    expect(hasExpired({ ...PENDING, savedAt: Date.now() })).toBe(false);
    expect(hasExpired({ ...PENDING, savedAt: Date.now() - 11 * 60_000 })).toBe(true);
  });
});

it("signedTxHash is the hash the network uses", async () => {
  const signer = Keypair.random();
  const tx = new TransactionBuilder(new Account(signer.publicKey(), "1"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.bumpSequence({ bumpTo: "2" }))
    .setTimeout(300)
    .build();
  tx.sign(signer);
  expect(await signedTxHash(tx.toXDR(), "testnet")).toBe(Buffer.from(tx.hash()).toString("hex"));
});
