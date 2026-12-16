import { HashLink } from "@/components/hash-link";
import type { V2Approvals } from "@/lib/chain/v2";
import { ICON } from "@/lib/icons";
import { NETWORK_LABELS, type StellarNetwork } from "@/lib/stellar";
import { cn } from "@/lib/utils";

/**
 * Who may approve a v2 project's milestones, how many of them it takes, and
 * who has (QDIT-81). Everything here is read from `milestone_proof_v2` when
 * the page loads, none of it from qdit's database. A read that failed says so
 * and shows no roster, so it can't be taken for a pass.
 */
export function ChainApprovals({
  approvals,
  submittedHash,
  network,
}: {
  approvals: V2Approvals;
  /** The proof hash this page shows, or null when none was anchored. */
  submittedHash: string | null;
  network: StellarNetwork;
}) {
  const verdict = verdictOf(approvals, submittedHash, NETWORK_LABELS[network]);
  const VerdictIcon = verdict.icon;
  // An approval stays on the record when its signer later leaves the roster.
  const roster = approvals.ok
    ? [
        ...approvals.members,
        ...approvals.milestone.approvers
          .filter((address) => !approvals.members.some((member) => member.address === address))
          .map((address) => ({ address, role: "No longer on the roster" })),
      ]
    : [];

  return (
    <section data-slot="chain-approvals" data-state={verdict.state} className="mt-6 rounded-xl border border-border p-4">
      <h2 className="text-sm font-medium">Approvals on chain</h2>

      <p role="status" className={cn("mt-2 flex items-start gap-1.5 text-sm font-medium", verdict.className)}>
        <VerdictIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        {verdict.label}
      </p>
      <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{verdict.detail}</p>

      {approvals.ok ? (
        <>
          <p className="mt-3 text-sm">
            Approvals needed: {approvals.milestone.threshold}
            <span className="text-muted-foreground"> of {count(approvers(approvals).length, "approver")}</span>
          </p>
          {roster.length > 0 ? (
            <ul aria-label="Roster" className="mt-3 space-y-2">
              {roster.map((member) => (
                <li key={member.address} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <HashLink value={member.address} kind="account" network={network} />
                  <span className="text-muted-foreground">{member.role}</span>
                  {approvals.milestone.approvers.includes(member.address) ? (
                    <span className="text-xs">Approved version {approvals.milestone.version}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">Nobody is on the roster yet.</p>
          )}
        </>
      ) : null}
    </section>
  );
}

const approvers = (approvals: V2Approvals & { ok: true }) => approvals.members.filter((m) => m.role === "Approver");
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

const TONE = {
  success: { className: "text-success", icon: ICON.verified },
  warning: { className: "text-warning", icon: ICON.mismatch },
  muted: { className: "text-muted-foreground", icon: ICON.unchecked },
};

function verdictOf(approvals: V2Approvals, submittedHash: string | null, network: string) {
  if (!approvals.ok) {
    return {
      ...TONE.muted,
      state: "unchecked",
      label: "Could not check",
      detail: `The contract on ${network} could not be read just now. This is not a pass: reload the page to try again.`,
    };
  }
  const { ok, status, version, proofHash, approvers: signed, threshold } = approvals.milestone;
  if (status === null) {
    return {
      ...TONE.muted,
      state: "none",
      label: "No proof on the contract yet",
      detail: `The contract on ${network} has no record of this milestone.`,
    };
  }
  if (proofHash !== submittedHash) {
    return {
      ...TONE.warning,
      state: "mismatch",
      label: "Does not match this page",
      detail: `The contract on ${network} holds a proof hash for this milestone that this page does not show, so its approvals are for something else.`,
    };
  }
  if (ok) {
    return {
      ...TONE.success,
      state: "approved",
      label: `Approved on chain by ${count(signed.length, "approver")}`,
      detail: `Each signed this proof hash, at version ${version}, on ${network}.`,
    };
  }
  if (status === "Rejected") {
    return {
      ...TONE.warning,
      state: "rejected",
      label: "Rejected on chain",
      detail: `An approver rejected version ${version} on ${network}. It can be submitted again.`,
    };
  }
  return {
    ...TONE.muted,
    state: "waiting",
    label: `${signed.length} of ${threshold} approvals`,
    detail: `Version ${version} is on ${network} and waiting for more approvals.`,
  };
}
