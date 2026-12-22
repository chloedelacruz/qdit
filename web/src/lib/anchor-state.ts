import type { V2Approvals } from "@/lib/chain/v2";
import type { MilestoneStatus } from "@/lib/constants";
import type { MilestoneAnchor } from "@/lib/queries";
import { truncateHash } from "@/lib/stellar";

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

/** What the v2 contract says about the proof a page shows. */
export type ApprovalsState = "unchecked" | "none" | "mismatch" | "approved" | "rejected" | "waiting";

export function approvalsState(approvals: V2Approvals, submittedHash: string | null): ApprovalsState {
  if (!approvals.ok) return "unchecked";
  const { ok, status, proofHash } = approvals.milestone;
  if (status === null) return "none";
  if (proofHash !== submittedHash) return "mismatch";
  if (ok) return "approved";
  return status === "Rejected" ? "rejected" : "waiting";
}

/** The anchor's state in words, for the one place that has room for them. */
export function anchorWord(anchor: Counts, stale: boolean): { label: string; tone: "success" | "warning" | "destructive" } {
  if (anchor.action === "reject") return { label: "Rejected on chain", tone: "destructive" };
  if (stale) return { label: "Changed since anchoring", tone: "warning" };
  return { label: approvedOnChain(anchor) ? "Approved on chain" : "Anchored", tone: "success" };
}

/* -------------------------------------------------------------------------- */
/* The next step on a milestone's page                                        */
/* -------------------------------------------------------------------------- */

export type StepAction =
  | "submit"
  | "resubmit"
  | "approve"
  | "reject"
  | "register"
  | "anchor"
  | "anchor_new"
  | "approve_chain"
  | "reject_chain"
  | "fund";

export type NextStep = { sentence: string; primary: StepAction | null; secondary: StepAction | null };

export type StepFacts = {
  /** This deployment has a contract to anchor to. */
  anchoring: boolean;
  /** The project is registered on chain. */
  registered: boolean;
  canEdit: boolean;
  isOwner: boolean;
  ownerName: string;
  /** qdit's status. The chain's is worked out from `anchor` on v1, and is in `v2` on v2. */
  status: MilestoneStatus;
  anchor: Counts | null;
  stale: boolean;
  /** Null on v1. */
  v2: V2Facts | null;
};

export type V2Facts = {
  state: ApprovalsState;
  yourTurn: boolean;
  /** The viewer's role on the chain roster. */
  role: "Submitter" | "Approver" | null;
  submitters: string[];
  waitingOn: string[];
  /** Approvals still missing. */
  missing: number;
};

export function v2Facts(
  approvals: V2Approvals,
  submittedHash: string | null,
  names: ReadonlyMap<string, string>,
  viewer: string | null,
): V2Facts {
  const state = approvalsState(approvals, submittedHash);
  if (!approvals.ok) return { state, yourTurn: false, role: null, submitters: [], waitingOn: [], missing: 0 };

  const { milestone, members } = approvals;
  const { waitingOn, yourTurn } = approvalProgress({
    approvers: milestone.approvers,
    approved: state === "approved",
    roster: members,
    names,
    viewer,
    open: state === "waiting",
  });
  const label = (address: string) => names.get(address) ?? truncateHash(address, 4, 4);
  return {
    state,
    yourTurn,
    role: members.find((member) => member.address === viewer)?.role ?? null,
    submitters: members.filter((member) => member.role === "Submitter").map((member) => label(member.address)),
    waitingOn: waitingOn.map((member) => label(member.address)),
    missing: missingApprovals(milestone.approvers.length, milestone.threshold),
  };
}

/** At least one while the contract still waits: lowering the threshold approves nothing by itself. */
export function missingApprovals(signed: number, threshold: number | null): number {
  return Math.max(1, (threshold ?? 0) - signed);
}

const CHAIN_ACTIONS: ReadonlySet<StepAction | null> = new Set<StepAction>([
  "anchor",
  "anchor_new",
  "approve_chain",
  "reject_chain",
]);

/** The step's main button asks for a signature, so it needs a wallet that can pay the fee. */
export function signsOnChain(next: NextStep): boolean {
  return CHAIN_ACTIONS.has(next.primary);
}

/**
 * The one thing to do next, for the person reading. Permissions are the
 * server's; this only never offers what it would refuse.
 *
 * A move in qdit comes before a signature on chain: this page has no other
 * control for it, while the chain actions stay in the milestone's menu and the
 * approvals panel. `pending` and `unfunded` are known only in the browser.
 */
export function nextStep(
  facts: StepFacts,
  { pending = false, unfunded = false }: { pending?: boolean; unfunded?: boolean } = {},
): NextStep {
  const next = stepFor(facts);
  if (pending) {
    // The transaction on its way decides what comes next on chain, so nothing
    // more is signed until it settles.
    if (CHAIN_ACTIONS.has(next.primary)) return step("Your last transaction has to settle before the next step.");
    return CHAIN_ACTIONS.has(next.secondary) ? { ...next, secondary: null } : next;
  }
  if (unfunded && CHAIN_ACTIONS.has(next.primary)) {
    return step("Your wallet has no XLM on Testnet, so it can't pay the network fee. Add free test XLM first.", "fund");
  }
  return next;
}

function step(sentence: string, primary: StepAction | null = null, secondary: StepAction | null = null): NextStep {
  return { sentence, primary, secondary };
}

type ChainState = ApprovalsState | "unregistered";

function chainState(facts: StepFacts): ChainState {
  if (!facts.registered) return "unregistered";
  if (facts.v2) return facts.v2.state;
  if (!facts.anchor) return "none";
  if (facts.anchor.action === "reject") return "rejected";
  return approvedOnChain(facts.anchor) ? "approved" : "waiting";
}

function stepFor(facts: StepFacts): NextStep {
  const { status, canEdit, isOwner, ownerName, anchoring } = facts;
  const chain = chainState(facts);
  const outdated = facts.stale && chain === "waiting" && (status === "submitted" || status === "approved");
  const where =
    (anchoring ? standing(status, chain) : PLAIN[status]) +
    (anchoring && outdated ? " It changed since its proof was anchored." : "");

  if (status === "proposed") {
    return canEdit
      ? step(`${where} Submit it when the work is ready for review.`, "submit")
      : step(`${where} Waiting for the team to submit it.`);
  }

  if (status === "rejected") {
    if (!canEdit) return step(`${where} Waiting for the team to submit it again.`);
    // On v2 the approvals panel offers this to every Approver.
    const recordable = anchoring && !facts.v2 && isOwner && chain === "waiting";
    return step(
      `${where} Read the reason in History, then submit it again.`,
      "resubmit",
      recordable ? "reject_chain" : null,
    );
  }

  if (status === "submitted") {
    if (isOwner) return step(`${where} Approve it, or reject it with a reason.`, "approve", "reject");
    if (anchoring && chain !== "approved") {
      const onChain = chainStep(facts, chain);
      if (onChain.primary || (facts.v2?.yourTurn && !canEdit)) return { ...onChain, sentence: `${where} ${onChain.sentence}` };
    }
    return step(`${where} Waiting for ${ownerName} to approve or reject it.`);
  }

  if (!anchoring) return step(`${where} Nothing left to do.`);
  if (chain === "approved") {
    return step(
      facts.stale
        ? `${where} It changed after that, and an approval on chain is final, so the ledger keeps the earlier version.`
        : `${where} Nothing left to do.`,
    );
  }
  const onChain = chainStep(facts, chain);
  return { ...onChain, sentence: `${where} ${onChain.sentence}` };
}

/** What the chain needs next, for a milestone it has not approved. */
function chainStep(facts: StepFacts, chain: ChainState): NextStep {
  const { v2, canEdit, isOwner, ownerName } = facts;

  if (chain === "unregistered") {
    return isOwner
      ? step("Register the project so its proof can go on chain.", "register")
      : step(`Waiting for ${ownerName} to register the project on chain.`);
  }
  if (chain === "unchecked") return step("The contract could not be read just now. Reload the page to see what is next.");
  if (chain === "mismatch") {
    return step("The contract holds a different proof than this page shows. Reload the page before you sign anything.");
  }

  if (chain === "none" || chain === "rejected" || facts.stale) {
    const first = chain === "none";
    // On v2 only a Submitter on the chain roster can anchor.
    if (canEdit && (!v2 || v2.role === "Submitter")) {
      return first ? step("Anchor its proof.", "anchor") : step("Anchor the new version.", "anchor_new");
    }
    const what = first ? "its proof" : "the new version";
    if (v2 && v2.submitters.length === 0) {
      return step(`The chain roster has no Submitter yet, so nobody can anchor ${what}. ${ownerName} can add one.`);
    }
    return step(`Waiting for ${v2 ? either(v2.submitters) : "the team"} to anchor ${what}.`);
  }

  if (v2) {
    if (v2.yourTurn && !canEdit) return step(approverButViewer(ownerName));
    if (v2.yourTurn) return step("It needs your approval on chain.", "approve_chain", "reject_chain");
    const missing = `${v2.missing} more approval${v2.missing === 1 ? "" : "s"} on chain`;
    return step(`Waiting for ${missing}${v2.waitingOn.length ? `, from ${either(v2.waitingOn)}` : ""}.`);
  }
  return isOwner
    ? step("Record your approval on chain.", "approve_chain")
    : step(`Waiting for ${ownerName} to approve it on chain.`);
}

/** The chain roster and qdit roles are separate, and qdit records nothing for a Viewer. */
function approverButViewer(ownerName: string): string {
  return `You are an approver on chain, but your role in qdit is Viewer. Ask ${ownerName} to make you a Member so you can sign.`;
}

/** "Ana", "Ana or Ben", "Ana, Ben or 2 others". */
function either(names: string[]): string {
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} others`] : names;
  return shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} or ${shown.at(-1)}`;
}

const PLAIN: Record<MilestoneStatus, string> = {
  proposed: "Not submitted yet.",
  submitted: "Submitted.",
  approved: "Approved.",
  rejected: "Rejected.",
};

/** Where the milestone stands in qdit and on chain, saying so when the two differ. */
function standing(status: MilestoneStatus, chain: ChainState): string {
  // Nothing to compare: the contract could not be read, or holds something else.
  if (chain === "unchecked" || chain === "mismatch") return PLAIN[status];
  const absent = chain === "none" || chain === "unregistered";
  switch (status) {
    case "proposed":
      if (absent) return PLAIN.proposed;
      if (chain === "waiting") return "Anchored on chain, not yet submitted in qdit.";
      return `${chain === "approved" ? "Approved" : "Rejected"} on chain, not yet submitted in qdit.`;
    case "submitted":
      if (absent) return "Submitted in qdit, not yet on chain.";
      if (chain === "waiting") return "Submitted in qdit and on chain.";
      return `Submitted in qdit, already ${chain} on chain.`;
    case "approved":
      if (chain === "approved") return "Approved in qdit and on chain.";
      return chain === "rejected" ? "Approved in qdit, but rejected on chain." : "Approved in qdit, not yet on chain.";
    case "rejected":
      if (absent) return PLAIN.rejected;
      if (chain === "rejected") return "Rejected in qdit and on chain.";
      return chain === "approved" ? "Rejected in qdit, but approved on chain." : "Rejected in qdit, not yet on chain.";
  }
}
