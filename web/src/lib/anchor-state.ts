import type { MilestoneAnchor } from "@/lib/queries";

/**
 * The ProofMismatch refusal: a resubmission landed after the approver opened
 * the milestone. The anchor dialog recognises it and offers the new version.
 */
export const PROOF_CHANGED =
  "The proof changed since you opened this milestone: it was resubmitted. Load the new version and review it before deciding.";

/**
 * A v2 approval or rejection that failed on the ledger. The failure carries no
 * code here, and the likely cause is a resubmission or decision since the
 * approver opened the milestone.
 */
export const STALE_DECISION =
  "The transaction failed on chain. The milestone may have been resubmitted or decided since you opened it. Load the new version and check it before trying again.";

type Counts = Pick<MilestoneAnchor, "action" | "approvalsNeeded" | "approvalsCount" | "approvedOnChain">;

/**
 * The milestone is approved on chain. On v1 one approval is final; on v2 it is
 * the status the contract reported after the approval, which only reaches
 * Approved at the threshold. Not worked out from the counts: set_threshold
 * changes no milestone by itself, so the two can disagree after a change.
 */
export function approvedOnChain(anchor: Counts | null): boolean {
  if (anchor?.action !== "approve") return false;
  return anchor.approvedOnChain ?? true;
}

/** Which anchor actions the contract would accept next, from the newest anchor. */
export function nextAnchorActions(
  anchor: Counts | null,
  { v2, isOwner }: { v2: boolean; isOwner: boolean },
): { submit: boolean; decide: boolean } {
  if (approvedOnChain(anchor)) return { submit: false, decide: false };
  const awaiting = anchor?.action === "submit" || anchor?.action === "approve";
  // v1 decisions are the registering owner's; on v2 any Approver on the chain
  // roster decides, checked when the dialog prepares.
  return { submit: true, decide: awaiting && (v2 || isOwner) };
}

/** How the history names an anchor: a v2 approval below the threshold is one signature. */
export function anchorLabel(anchor: Counts): string {
  if (anchor.action === "approve" && !approvedOnChain(anchor)) {
    return `Approval ${anchor.approvalsCount} of ${anchor.approvalsNeeded} on chain`;
  }
  return { submit: "Proof anchored", approve: "Approved on chain", reject: "Rejected on chain" }[anchor.action];
}

/**
 * "1 of 2 approvals" for a v2 milestone row, from the newest anchor. Null on
 * v1, before anything is anchored, and after a rejection, where a count of
 * approvals would read as progress. A resubmission's row carries 0.
 */
export function approvalCountLabel(anchor: Counts | null): string | null {
  if (!anchor || anchor.action === "reject") return null;
  const { approvalsNeeded: needed, approvalsCount: count } = anchor;
  if (needed === null || count === null) return null;
  return `${count} of ${needed} approval${needed === 1 ? "" : "s"}`;
}

export type ApprovalSigner = { address: string; name: string | null };

/**
 * Who has signed the current version, who on the roster still can, and
 * whether that includes the person reading. An approval from someone since
 * removed from the roster still counts (D-105), so it stays among the signers.
 */
export function approvalProgress({
  approvers,
  approved,
  roster,
  names,
  viewer,
  open,
}: {
  /** Addresses that approved this version, from the contract. */
  approvers: string[];
  /** The contract's status is Approved. */
  approved: boolean;
  roster: { address: string; role: "Submitter" | "Approver" }[];
  /** Member names by linked wallet address. */
  names: ReadonlyMap<string, string>;
  /** The signed-in person's linked wallet, if any. */
  viewer: string | null;
  /** The contract holds this page's proof, submitted and not yet decided. */
  open: boolean;
}): {
  signed: (ApprovalSigner & { removed: boolean })[];
  waitingOn: ApprovalSigner[];
  approved: boolean;
  yourTurn: boolean;
} {
  const named = (address: string) => ({ address, name: names.get(address) ?? null });
  const onRoster = new Set(roster.map((member) => member.address));
  const waitingOn =
    open && !approved
      ? roster.filter((m) => m.role === "Approver" && !approvers.includes(m.address)).map((m) => named(m.address))
      : [];
  return {
    signed: approvers.map((address) => ({ ...named(address), removed: !onRoster.has(address) })),
    waitingOn,
    approved,
    yourTurn: viewer !== null && waitingOn.some((m) => m.address === viewer),
  };
}
