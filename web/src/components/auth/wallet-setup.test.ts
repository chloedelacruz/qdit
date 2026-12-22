import { describe, expect, it } from "vitest";

import { APP_NETWORK } from "@/lib/wallet";
import { networkStep } from "./wallet-setup";

/** The kit's own network setting used to tick this step with no wallet at all. */
describe("networkStep", () => {
  it("is not ticked when no wallet is connected", () => {
    expect(networkStep(undefined, null)).toBe("unknown");
    expect(networkStep(undefined, { address: "GA", network: APP_NETWORK })).toBe("unknown");
  });

  it("ignores an answer about another address", () => {
    expect(networkStep("GB", { address: "GA", network: APP_NETWORK })).toBe("unknown");
  });

  it("reports what the connected wallet said", () => {
    expect(networkStep("GA", { address: "GA", network: APP_NETWORK })).toBe("done");
    expect(networkStep("GA", { address: "GA", network: "mainnet" })).toBe("pending");
    expect(networkStep("GA", { address: "GA", network: null })).toBe("pending");
    expect(networkStep("GA", { address: "GA", network: undefined })).toBe("unknown");
  });
});
