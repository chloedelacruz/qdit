import type { MilestoneAnchor } from "@/lib/queries";

type Counts = Pick<MilestoneAnchor, "action" | "approvalsNeeded" | "approvalsCount">;

/**
 * The milestone is approved on chain. On v1 one approval is final; on v2 an
 * approval counts only once the project's threshold is met, so one below it
 * leaves the milestone open for the next approver.
 */
export function approvedOnChain(anchor: Counts | null): boolean {
  if (anchor?.action !== "approve") return false;
  const { approvalsNeeded: needed, approvalsCount: count } = anchor;
  return needed === null || count === null || count >= needed;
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
