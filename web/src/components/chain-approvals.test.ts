import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ChainApprovals } from "@/components/chain-approvals";
import type { V2Approvals } from "@/lib/chain/v2";

/** What the milestone page adds to the public page's panel: names, "You" and the buttons for a turn. */
const HASH = "ab".repeat(32);
const [BEN, CY] = ["GBEN", "GCY"].map((name) => name.padEnd(56, "A"));
const approvals = {
  ok: true,
  members: [BEN, CY].map((address) => ({ address, role: "Approver" })),
  milestone: { ok: false, status: "Submitted", version: 1, proofHash: HASH, approvers: [BEN], threshold: 2 },
} as unknown as V2Approvals;

const render = (viewer: string | null, stale = false) =>
  renderToStaticMarkup(
    createElement(ChainApprovals, {
      approvals,
      submittedHash: HASH,
      stale,
      network: "testnet",
      names: new Map([
        [BEN, "Ben"],
        [CY, "Cy"],
      ]),
      viewer,
      actions: createElement("button", null, "Approve on chain"),
    }),
  );

describe("ChainApprovals for a signed-in approver", () => {
  it("puts them first as You, with the buttons beside the notice", () => {
    const html = render(CY);
    expect(html).toContain("Your turn");
    expect(html).toContain("Approve on chain");
    expect(html.indexOf(">You<")).toBeGreaterThan(-1);
    expect(html.indexOf(">You<")).toBeLessThan(html.indexOf(">Ben<"));
  });

  it("offers nothing to someone who has signed, or has no wallet", () => {
    for (const viewer of [BEN, null]) {
      expect(render(viewer)).not.toContain("Your turn");
      expect(render(viewer)).not.toContain("Approve on chain");
    }
  });

  it("asks nobody to sign a version that has changed since", () => {
    expect(render(CY, true)).not.toContain("Your turn");
    expect(render(CY, true)).not.toContain("Approve on chain");
  });
});
