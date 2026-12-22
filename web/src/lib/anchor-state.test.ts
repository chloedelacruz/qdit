import { describe, expect, it } from "vitest";

import type { V2Approvals } from "@/lib/chain/v2";

import {
  anchorLabel,
  anchorWord,
  approvalCountLabel,
  approvalProgress,
  approvedOnChain,
  nextAnchorActions,
  nextStep,
  signsOnChain,
  v2Facts,
  type StepFacts,
  type V2Facts,
} from "./anchor-state";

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

describe("anchorWord", () => {
  it("is green only for an anchor that holds and is current", () => {
    expect(anchorWord(v1("submit"), false)).toEqual({ label: "Anchored", tone: "success" });
    expect(anchorWord(v1("approve"), false)).toEqual({ label: "Approved on chain", tone: "success" });
    expect(anchorWord(v2("approve", 1), false).label).toBe("Anchored");
    expect(anchorWord(v1("approve"), true)).toEqual({ label: "Changed since anchoring", tone: "warning" });
    expect(anchorWord(v1("reject"), false)).toEqual({ label: "Rejected on chain", tone: "destructive" });
    expect(anchorWord(v1("reject"), true).tone).toBe("destructive");
  });
});

describe("nextStep", () => {
  const owner: StepFacts = {
    anchoring: true,
    registered: true,
    canEdit: true,
    isOwner: true,
    ownerName: "Ana",
    status: "proposed",
    anchor: null,
    stale: false,
    v2: null,
  };
  const member = { ...owner, isOwner: false };
  const viewer = { ...member, canEdit: false };
  const chain: V2Facts = {
    state: "waiting",
    yourTurn: false,
    role: null,
    submitters: ["Sam"],
    waitingOn: ["Ben", "Cy"],
    missing: 1,
  };

  it.each<[string, StepFacts, string | null, string | null, string]>([
    // v1, in the order the loop runs.
    ["owner, proposed", owner, "submit", null, "Submit it when"],
    ["viewer, proposed", viewer, null, null, "Waiting for the team to submit it."],
    ["member, submitted, nothing anchored", { ...member, status: "submitted" }, "anchor", null, "not yet on chain"],
    ["owner, submitted", { ...owner, status: "submitted", anchor: v1("submit") }, "approve", "reject", "Approve it, or reject it"],
    ["member, submitted and anchored", { ...member, status: "submitted", anchor: v1("submit") }, null, null, "Waiting for Ana to approve or reject it."],
    ["member, submitted, changed since", { ...member, status: "submitted", anchor: v1("submit"), stale: true }, "anchor_new", null, "It changed since its proof was anchored."],
    ["viewer, submitted", { ...viewer, status: "submitted" }, null, null, "Waiting for Ana"],
    ["owner, approved in qdit only", { ...owner, status: "approved", anchor: v1("submit") }, "approve_chain", null, "Approved in qdit, not yet on chain."],
    ["member, approved in qdit only", { ...member, status: "approved", anchor: v1("submit") }, null, null, "Waiting for Ana to approve it on chain."],
    ["owner, approved but never anchored", { ...owner, status: "approved" }, "anchor", null, "Approved in qdit, not yet on chain."],
    ["owner, approved, changed since", { ...owner, status: "approved", anchor: v1("submit"), stale: true }, "anchor_new", null, "It changed since its proof was anchored."],
    ["owner, approved but rejected on chain", { ...owner, status: "approved", anchor: v1("reject") }, "anchor_new", null, "Approved in qdit, but rejected on chain."],
    ["owner, done", { ...owner, status: "approved", anchor: v1("approve") }, null, null, "Approved in qdit and on chain. Nothing left to do."],
    ["owner, done, changed since", { ...owner, status: "approved", anchor: v1("approve"), stale: true }, null, null, "an approval on chain is final"],
    ["member, rejected", { ...member, status: "rejected", anchor: v1("submit") }, "resubmit", null, "Rejected in qdit, not yet on chain."],
    ["owner, rejected in qdit only", { ...owner, status: "rejected", anchor: v1("submit") }, "resubmit", "reject_chain", "Read the reason in History"],
    ["viewer, rejected", { ...viewer, status: "rejected" }, null, null, "Waiting for the team"],
    // The chain is ahead of qdit.
    ["owner, approved on chain first", { ...owner, status: "submitted", anchor: v1("approve") }, "approve", "reject", "already approved on chain"],
    ["owner, anchored before submitting", { ...owner, anchor: v1("submit") }, "submit", null, "Anchored on chain, not yet submitted in qdit."],
    // Not registered, or no contract at all.
    ["owner, approved, unregistered", { ...owner, registered: false, status: "approved" }, "register", null, "Register the project"],
    ["member, approved, unregistered", { ...member, registered: false, status: "approved" }, null, null, "Waiting for Ana to register"],
    ["member, submitted, unregistered", { ...member, registered: false, status: "submitted" }, null, null, "Waiting for Ana to approve"],
    ["owner, approved, no contract", { ...owner, anchoring: false, registered: false, status: "approved" }, null, null, "Approved. Nothing left to do."],
    // v2.
    ["Approver, their turn", { ...member, status: "submitted", v2: { ...chain, yourTurn: true, role: "Approver" } }, "approve_chain", "reject_chain", "It needs your approval on chain."],
    ["Approver on chain, Viewer in qdit", { ...viewer, status: "submitted", v2: { ...chain, yourTurn: true, role: "Approver" } }, null, null, "Ask Ana to make you a Member"],
    ["Approver, but it changed since", { ...member, status: "approved", stale: true, v2: { ...chain, yourTurn: true, role: "Approver" } }, null, null, "Waiting for Sam to anchor the new version."],
    ["Submitter, nothing anchored", { ...member, status: "submitted", v2: { ...chain, state: "none", role: "Submitter" } }, "anchor", null, "Anchor its proof."],
    ["member who is no Submitter", { ...member, status: "approved", v2: { ...chain, state: "none" } }, null, null, "Waiting for Sam to anchor its proof."],
    ["a roster without a Submitter", { ...owner, status: "approved", v2: { ...chain, state: "none", submitters: [] } }, null, null, "Ana can add one."],
    ["waiting for the other Approvers", { ...member, status: "approved", v2: chain }, null, null, "Waiting for 1 more approval on chain, from Ben or Cy."],
    ["owner decides in qdit before signing", { ...owner, status: "submitted", v2: { ...chain, yourTurn: true } }, "approve", "reject", "Submitted in qdit and on chain."],
    ["an unreadable contract", { ...owner, status: "approved", v2: { ...chain, state: "unchecked" } }, null, null, "could not be read"],
    ["a proof this page doesn't show", { ...owner, status: "approved", v2: { ...chain, state: "mismatch" } }, null, null, "different proof"],
    ["approved by enough", { ...member, status: "approved", v2: { ...chain, state: "approved" } }, null, null, "Nothing left to do."],
  ])("%s", (_, facts, primary, secondary, sentence) => {
    const next = nextStep(facts);
    expect([next.primary, next.secondary]).toEqual([primary, secondary]);
    expect(next.sentence).toContain(sentence);
  });

  it("asks for no second signature while a transaction is on its way, but still moves in qdit", () => {
    const anchoring: StepFacts = { ...member, status: "submitted" };
    expect(nextStep(anchoring, { pending: true })).toMatchObject({ primary: null, secondary: null });
    expect(nextStep({ ...anchoring, isOwner: true }, { pending: true }).primary).toBe("approve");
    expect(nextStep({ ...owner, status: "rejected", anchor: v1("submit") }, { pending: true })).toMatchObject({
      primary: "resubmit",
      secondary: null,
    });
  });

  it("an unfunded wallet is funded before it signs, and doesn't hold up a move in qdit", () => {
    expect(nextStep({ ...member, status: "submitted" }, { unfunded: true })).toMatchObject({ primary: "fund", secondary: null });
    expect(nextStep(owner, { unfunded: true }).primary).toBe("submit");
    expect(signsOnChain(nextStep({ ...member, status: "submitted" }))).toBe(true);
    expect(signsOnChain(nextStep(owner))).toBe(false);
  });
});

describe("v2Facts", () => {
  const approvals = (milestone: object): V2Approvals =>
    ({
      ok: true,
      members: [
        { address: "GAPPROVER", role: "Approver" },
        { address: "GOTHERAPPROVER", role: "Approver" },
        { address: "GSUBMITTER", role: "Submitter" },
      ],
      milestone: { ok: false, status: "Submitted", proofHash: "h", approvers: [], threshold: 2, ...milestone },
    }) as unknown as V2Approvals;
  const names = new Map([["GAPPROVER", "Ben"]]);

  it("names who is waited on, the viewer's role, and how many approvals are missing", () => {
    expect(v2Facts(approvals({ approvers: ["GOTHERAPPROVER"] }), "h", names, "GAPPROVER")).toEqual({
      state: "waiting",
      yourTurn: true,
      role: "Approver",
      submitters: ["GSUB…TTER"],
      waitingOn: ["Ben"],
      missing: 1,
    });
  });

  it("is nobody's turn on a proof the page doesn't show, or an unread contract", () => {
    expect(v2Facts(approvals({}), "other", names, "GAPPROVER")).toMatchObject({ state: "mismatch", yourTurn: false });
    expect(v2Facts({ ok: false }, "h", names, "GAPPROVER")).toMatchObject({ state: "unchecked", yourTurn: false });
  });
});
