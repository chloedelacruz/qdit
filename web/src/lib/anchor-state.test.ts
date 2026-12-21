import { describe, expect, it } from "vitest";

import { anchorLabel, approvedOnChain, nextAnchorActions } from "./anchor-state";

const v1 = (action: "submit" | "approve" | "reject") => ({ action, approvalsNeeded: null, approvalsCount: null });
const v2 = (action: "submit" | "approve" | "reject", count: number, needed = 2) => ({
  action,
  approvalsNeeded: needed,
  approvalsCount: count,
});

describe("approvedOnChain", () => {
  it("v1: one approval is final", () => {
    expect(approvedOnChain(v1("approve"))).toBe(true);
    expect(approvedOnChain(v1("submit"))).toBe(false);
    expect(approvedOnChain(null)).toBe(false);
  });
  it("v2: only once the threshold is met, or passed after it was lowered", () => {
    expect(approvedOnChain(v2("approve", 1))).toBe(false);
    expect(approvedOnChain(v2("approve", 2))).toBe(true);
    expect(approvedOnChain(v2("approve", 3))).toBe(true);
  });
});

describe("nextAnchorActions", () => {
  it("v1 is unchanged: the owner decides on a submission, an approval ends it", () => {
    expect(nextAnchorActions(null, { v2: false, isOwner: true })).toEqual({ submit: true, decide: false });
    expect(nextAnchorActions(v1("submit"), { v2: false, isOwner: true })).toEqual({ submit: true, decide: true });
    expect(nextAnchorActions(v1("submit"), { v2: false, isOwner: false })).toEqual({ submit: true, decide: false });
    expect(nextAnchorActions(v1("approve"), { v2: false, isOwner: true })).toEqual({ submit: false, decide: false });
    expect(nextAnchorActions(v1("reject"), { v2: false, isOwner: true })).toEqual({ submit: true, decide: false });
  });
  it("v2 stays open for the next approver until the threshold, for anyone", () => {
    expect(nextAnchorActions(v2("submit", 0), { v2: true, isOwner: false })).toEqual({ submit: true, decide: true });
    expect(nextAnchorActions(v2("approve", 1), { v2: true, isOwner: false })).toEqual({ submit: true, decide: true });
    expect(nextAnchorActions(v2("approve", 2), { v2: true, isOwner: false })).toEqual({ submit: false, decide: false });
  });
});

describe("anchorLabel", () => {
  it("names a v2 approval below the threshold as one signature", () => {
    expect(anchorLabel(v2("approve", 1))).toBe("Approval 1 of 2 on chain");
    expect(anchorLabel(v2("approve", 2))).toBe("Approved on chain");
    expect(anchorLabel(v1("approve"))).toBe("Approved on chain");
    expect(anchorLabel(v2("submit", 0))).toBe("Proof anchored");
  });
});
