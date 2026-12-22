import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { StepFacts } from "@/lib/anchor-state";

/** The strip as the server renders it: which buttons, and never more than one filled. What picks them is anchor-state.test.ts's. */
vi.mock("@/lib/actions", () => ({ updateMilestoneStatus: vi.fn() }));
vi.mock("@/lib/chain/actions", () => ({}));

const { NextStepStrip } = await import("@/components/next-step");

const render = (facts: Partial<StepFacts>) =>
  renderToStaticMarkup(
    createElement(NextStepStrip, {
      facts: {
        anchoring: true,
        registered: true,
        canEdit: true,
        isOwner: true,
        ownerName: "Ana",
        status: "submitted",
        anchor: null,
        stale: false,
        v2: null,
        ...facts,
      },
      milestone: { id: "m", title: "M", submittedHash: null, network: "testnet", chainVersion: 1, chainContractId: "C" },
      projectSlug: "demo",
      viewerWallet: null,
    }),
  );
const filled = (html: string) => html.match(/data-variant="default"/g)?.length ?? 0;

describe("NextStepStrip", () => {
  it("gives the owner of a submitted milestone Approve, filled, beside an outlined Reject", () => {
    const html = render({});
    expect(html).toMatch(/data-variant="outline"[^]*Reject<\/button>[^]*data-variant="default"[^]*Approve<\/button>/);
    expect(filled(html)).toBe(1);
  });

  it("links an owner to registration, and gives a viewer no button", () => {
    const register = render({ status: "approved", registered: false });
    expect(register).toContain('href="/projects/demo#chain"');
    expect(filled(register)).toBe(1);
    expect(render({ canEdit: false, isOwner: false })).not.toContain("<button");
  });
});
