import { describe, expect, it } from "vitest";

import { anchorLabel, approvalCountLabel, approvalProgress, approvedOnChain, nextAnchorActions } from "./anchor-state";

const v1 = (action: "submit" | "approve" | "reject") => ({
  action,
  approvalsNeeded: null,
  approvalsCount: null,
  approvedOnChain: null,
});
/** As the contract reports it when the threshold hasn't changed since: Approved at the threshold. */
const v2 = (action: "submit" | "approve" | "reject", count: number, needed = 2, approved = action === "approve" && count >= needed) => ({
  action,
  approvalsNeeded: needed,
  approvalsCount: count,
  approvedOnChain: approved,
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
  it("v2: the contract's status decides when a threshold change makes the counts disagree", () => {
    // Lowered to 1 after one approval: the record is still Submitted.
    expect(approvedOnChain(v2("approve", 1, 1, false))).toBe(false);
    expect(nextAnchorActions(v2("approve", 1, 1, false), { v2: true, isOwner: false })).toEqual({ submit: true, decide: true });
    // Raised to 3 after it was approved: it stays Approved.
    expect(approvedOnChain(v2("approve", 2, 3, true))).toBe(true);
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

describe("approvalCountLabel", () => {
  it("counts against the threshold on v2: 0, 1 and 2 of 2", () => {
    expect(approvalCountLabel(v2("submit", 0))).toBe("0 of 2 approvals");
    expect(approvalCountLabel(v2("approve", 1))).toBe("1 of 2 approvals");
    expect(approvalCountLabel(v2("approve", 2))).toBe("2 of 2 approvals");
    expect(approvalCountLabel(v2("approve", 1, 1))).toBe("1 of 1 approval");
  });
  it("returns to 0 after a resubmission, which is the newest anchor", () => {
    expect(approvalCountLabel(v2("submit", 0))).toBe("0 of 2 approvals");
  });
  it("shows nothing on v1, before an anchor, or after a rejection", () => {
    expect(approvalCountLabel(v1("approve"))).toBeNull();
    expect(approvalCountLabel(null)).toBeNull();
    expect(approvalCountLabel(v2("reject", 1))).toBeNull();
  });
});

describe("approvalProgress", () => {
  const ALICE = "GALICE";
  const BOB = "GBOB";
  const NOBODY = "GNOLINK";
  const roster = [
    { address: ALICE, role: "Approver" as const },
    { address: BOB, role: "Approver" as const },
    { address: NOBODY, role: "Approver" as const },
    { address: "GSUB", role: "Submitter" as const },
  ];
  const names = new Map([
    [ALICE, "Alice"],
    [BOB, "Bob"],
  ]);
  const base = { approved: false, roster, names, viewer: BOB, open: true };

  it("0 of 2: every Approver is waited on, and it is the viewer's turn", () => {
    const progress = approvalProgress({ ...base, approvers: [] });
    expect(progress.signed).toEqual([]);
    expect(progress.waitingOn.map((m) => m.address)).toEqual([ALICE, BOB, NOBODY]);
    expect(progress.yourTurn).toBe(true);
  });

  it("1 of 2: the signer leaves the list, the rest stay", () => {
    const progress = approvalProgress({ ...base, approvers: [ALICE] });
    expect(progress.signed).toEqual([{ address: ALICE, name: "Alice", removed: false }]);
    expect(progress.waitingOn.map((m) => m.address)).toEqual([BOB, NOBODY]);
    expect(progress.approved).toBe(false);
  });

  it("2 of 2: approved, nobody is waited on, and it is nobody's turn", () => {
    const progress = approvalProgress({ ...base, approvers: [ALICE, NOBODY], approved: true });
    expect(progress).toMatchObject({ approved: true, waitingOn: [], yourTurn: false });
  });

  it("an approver removed since still counts, marked as removed", () => {
    const progress = approvalProgress({ ...base, approvers: ["GGONE"] });
    expect(progress.signed).toEqual([{ address: "GGONE", name: null, removed: true }]);
  });

  it("an approver with no linked member is listed by address alone", () => {
    const progress = approvalProgress({ ...base, approvers: [ALICE, BOB] });
    expect(progress.waitingOn).toEqual([{ address: NOBODY, name: null }]);
    expect(progress.yourTurn).toBe(false);
  });

  it("waits on nobody when the proof isn't open for decision, or the viewer has no wallet", () => {
    expect(approvalProgress({ ...base, approvers: [], open: false }).waitingOn).toEqual([]);
    expect(approvalProgress({ ...base, approvers: [], viewer: null }).yourTurn).toBe(false);
  });
});
