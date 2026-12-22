import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isStillPending, parsePending, readPending, savePending, type PendingPayment } from "./pending";

const PAYMENT: PendingPayment = {
  signedXdr: "XDR",
  destination: "GDEST",
  amount: "2.5",
  created: false,
  txHash: null,
};

let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("pending payment", () => {
  it("is kept per address and network, and removed when settled", () => {
    savePending("GA", "testnet", PAYMENT);
    expect(parsePending(readPending("GA", "testnet"))).toEqual(PAYMENT);
    expect(readPending("GB", "testnet")).toBeNull();
    expect(readPending("GA", "mainnet")).toBeNull();

    savePending("GA", "testnet", null);
    expect(readPending("GA", "testnet")).toBeNull();
  });

  it("still blocks a second send when the browser refuses storage", () => {
    const refuse = () => {
      throw new Error("denied");
    };
    vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });

    savePending("GA", "testnet", PAYMENT);
    expect(parsePending(readPending("GA", "testnet"))).toEqual(PAYMENT);
    savePending("GA", "testnet", null);
    expect(readPending("GA", "testnet")).toBeNull();
  });

  it("an answer about one payment does not touch the next", () => {
    savePending("GA", "testnet", { ...PAYMENT, signedXdr: "NEXT" });
    expect(isStillPending("GA", "testnet", "XDR")).toBe(false);
    expect(isStillPending("GA", "testnet", "NEXT")).toBe(true);
  });

  it("ignores text that is not a payment", () => {
    for (const raw of [null, "", "{", "null", "[]", '{"amount":"1"}']) {
      expect(parsePending(raw)).toBeNull();
    }
  });
});
