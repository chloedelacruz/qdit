import { HashLink } from "@/components/hash-link";
import { approvalProgress, approvalsState, missingApprovals, type ApprovalsState } from "@/lib/anchor-state";
import type { V2Approvals } from "@/lib/chain/v2";
import { ICON } from "@/lib/icons";
import { NETWORK_LABELS, type StellarNetwork } from "@/lib/stellar";
import { cn } from "@/lib/utils";

/**
 * Who may approve a v2 project's milestones, how many of them it takes, and
 * who has (QDIT-81). Everything here is read from `milestone_proof_v2` when
 * the page loads, none of it from qdit's database. A read that failed says so
 * and shows no roster, so it can't be taken for a pass.
 *
 * One row per person, with what they have done on the right. An approval stays
 * on the record when its signer later leaves the roster (D-105).
 */
export function ChainApprovals({
  approvals,
  submittedHash,
  stale = false,
  network,
  names = new Map(),
  viewer = null,
  actions = null,
}: {
  approvals: V2Approvals;
  /** The proof hash this page shows, or null when none was anchored. */
  submittedHash: string | null;
  /** The milestone changed since: nobody is asked to sign the outdated version. */
  stale?: boolean;
  network: StellarNetwork;
  /** Member names by linked wallet. The public page passes none and shows addresses. */
  names?: ReadonlyMap<string, string>;
  /** The signed-in person's linked wallet, to say when it is their turn. Only for someone who can sign from qdit. */
  viewer?: string | null;
  /** The buttons for their turn, when the page doesn't already offer them elsewhere. */
  actions?: React.ReactNode;
}) {
  const state = approvalsState(approvals, submittedHash);
  const verdict = verdictOf(approvals, state, NETWORK_LABELS[network]);
  const { yourTurn } = approvals.ok
    ? approvalProgress({
        approvers: approvals.milestone.approvers,
        approved: state === "approved",
        roster: approvals.members,
        names,
        viewer,
        open: state === "waiting" && !stale,
      })
    : { yourTurn: false };
  const VerdictIcon = verdict.icon;

  return (
    <section data-slot="chain-approvals" data-state={state} className="mt-6 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-medium">Approvals on chain</h2>
        {approvals.ok ? (
          <p className="text-sm text-muted-foreground tabular-nums">{tally(approvals, state)}</p>
        ) : null}
      </div>

      <p role="status" className={cn("mt-2 flex items-start gap-1.5 text-sm font-medium", verdict.className)}>
        <VerdictIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        {verdict.label}
      </p>
      <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{verdict.detail}</p>

      {yourTurn ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2">
          <p className="text-sm font-medium">Your turn: you haven&rsquo;t signed this version.</p>
          {actions}
        </div>
      ) : null}

      {approvals.ok ? <Roster approvals={approvals} state={state} network={network} names={names} viewer={viewer} /> : null}
    </section>
  );
}

type Read = V2Approvals & { ok: true };

function Roster({
  approvals,
  state,
  network,
  names,
  viewer,
}: {
  approvals: Read;
  state: ApprovalsState;
  network: StellarNetwork;
  names: ReadonlyMap<string, string>;
  viewer: string | null;
}) {
  const { members, milestone } = approvals;
  const people: { address: string; role: string }[] = [
    ...members,
    ...milestone.approvers
      .filter((address) => !members.some((member) => member.address === address))
      .map((address) => ({ address, role: "No longer on the roster" })),
  ].sort((a, b) => Number(b.address === viewer) - Number(a.address === viewer));

  if (people.length === 0) return <p className="mt-3 text-sm text-muted-foreground">Nobody is on the roster yet.</p>;

  return (
    <ul aria-label="Roster" className="mt-3 space-y-2">
      {people.map(({ address, role }) => {
        const name = address === viewer ? "You" : names.get(address);
        const signed = milestone.approvers.includes(address);
        const waiting = !signed && state === "waiting" && role === "Approver";
        return (
          <li key={address} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            {name ? <span>{name}</span> : null}
            <HashLink value={address} kind="account" network={network} />
            <span className="text-muted-foreground">{role}</span>
            {signed || waiting ? (
              <span className={cn("ml-auto inline-flex items-center gap-1.5", waiting && "text-muted-foreground")}>
                {signed ? (
                  <ICON.selected aria-hidden className="size-3.5" />
                ) : (
                  <ICON.unregistered aria-hidden className="size-3.5" />
                )}
                {signed ? "Approved" : "Waiting"}
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Progress toward the threshold, or just the threshold when nothing is being counted. */
function tally({ milestone }: Read, state: ApprovalsState): string {
  return state === "waiting" || state === "approved"
    ? `${milestone.approvers.length} of ${count(milestone.threshold ?? 0, "approval")}`
    : `${count(milestone.threshold ?? 0, "approval")} needed`;
}

const MUTED = "text-muted-foreground";

function verdictOf(approvals: V2Approvals, state: ApprovalsState, network: string) {
  if (!approvals.ok || state === "unchecked") {
    return {
      className: MUTED,
      icon: ICON.unchecked,
      label: "Could not check",
      detail: `The contract on ${network} could not be read just now. This is not a pass: reload the page to try again.`,
    };
  }
  const { version, approvers, threshold } = approvals.milestone;
  const missing = missingApprovals(approvers.length, threshold);
  switch (state) {
    case "none":
      return {
        className: MUTED,
        icon: ICON.unchecked,
        label: "No proof on the contract yet",
        detail: `The contract on ${network} has no record of this milestone.`,
      };
    case "mismatch":
      return {
        className: "text-warning",
        icon: ICON.mismatch,
        label: "Does not match this page",
        detail: `The contract on ${network} holds a proof hash for this milestone that this page does not show, so its approvals are for something else.`,
      };
    case "approved":
      return {
        className: "text-success",
        icon: ICON.verified,
        label: `Approved on chain by ${count(approvers.length, "approver")}`,
        detail: `Each signed this proof hash, at version ${version}, on ${network}.`,
      };
    case "rejected":
      return {
        className: "text-warning",
        icon: ICON.mismatch,
        label: "Rejected on chain",
        detail: `An approver rejected version ${version} on ${network}. It can be submitted again.`,
      };
    case "waiting":
      return {
        className: MUTED,
        icon: ICON.awaiting,
        label: `Waiting for ${count(missing, approvers.length ? "more approval" : "approval")}`,
        detail: `Version ${version} is on ${network}.`,
      };
  }
}
