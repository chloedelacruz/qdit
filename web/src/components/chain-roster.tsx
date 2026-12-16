import { AddToRosterButton, SetThresholdButton } from "@/components/chain-roster-actions";
import { HashLink } from "@/components/hash-link";
import { getV2Members, getV2Project, type V2Target } from "@/lib/chain/v2";
import { MEMBER_ROLE } from "@/lib/constants";
import type { ProjectMember } from "@/lib/queries";

/**
 * A v2 project's roster as the contract has it now, next to who is on the
 * project in qdit (QDIT-82, QDIT-83). The two are separate lists that can
 * disagree, so every member shows both roles; on chain, only the chain's
 * counts.
 *
 * The owner can be registered and not on the roster, because joining it is a
 * second signature. This is where that shows, and where it is finished.
 */
export async function ChainRoster({
  target,
  ownerId,
  members,
  userId,
}: {
  target: V2Target;
  /** The project's owner in qdit. */
  ownerId: string;
  members: ProjectMember[];
  userId: string | null;
}) {
  const chain = await readRoster(target);
  if (!chain) {
    return (
      <p className="text-sm text-muted-foreground">Could not read the roster on chain just now. Reload to try again.</p>
    );
  }

  const { owner, threshold, roster } = chain;
  const isOwner = userId === ownerId;
  const approvers = roster.filter((entry) => entry.role === "Approver").length;
  // The owner is on chain under the address they registered with, which need
  // not be the wallet on their profile.
  const addressOf = (member: ProjectMember) => (member.id === ownerId ? owner : member.walletAddress);
  const onChain = new Map(roster.map((entry) => [entry.address, entry.role]));
  const known = new Set(members.map(addressOf));
  const strangers = roster.filter((entry) => !known.has(entry.address));
  const action = { projectId: target.id, network: target.network };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="text-sm">
          Approvals needed: {threshold}
          <span className="text-muted-foreground">
            {" "}
            · {count(approvers, "approver")}, {count(roster.length - approvers, "submitter")}
          </span>
        </p>
        {isOwner && approvers > 1 ? (
          <SetThresholdButton {...action} threshold={threshold} approvers={approvers} />
        ) : null}
      </div>

      {onChain.has(owner) ? null : (
        <p className="text-sm text-warning">The owner is not on the chain roster yet.</p>
      )}

      <ul aria-label="Chain roster" className="space-y-2">
        {members.map((member) => {
          const address = addressOf(member);
          const role = address ? onChain.get(address) : undefined;
          return (
            <li key={member.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="min-w-0 truncate font-medium">{member.name}</span>
              <span className="text-muted-foreground">
                {MEMBER_ROLE[member.role].label} in qdit · {role ? `${role} on chain` : "not on chain"}
              </span>
              {role ? null : !address ? (
                <span className="text-xs text-muted-foreground">
                  {member.id === userId
                    ? "Link a wallet in Settings to be added."
                    : "Needs to link a wallet in their Settings first."}
                </span>
              ) : isOwner ? (
                member.id === ownerId ? (
                  <AddToRosterButton {...action} label="Add yourself" title="Add yourself to the chain roster" />
                ) : (
                  <AddToRosterButton
                    {...action}
                    label="Add to chain roster"
                    title={`Add to chain roster: ${member.name}`}
                    member={address}
                  />
                )
              ) : null}
            </li>
          );
        })}
        {strangers.map((entry) => (
          <li key={entry.address} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <HashLink value={entry.address} kind="account" network={target.network} />
            <span className="text-muted-foreground">Not a member in qdit · {entry.role} on chain</span>
          </li>
        ))}
      </ul>

      <p className="text-xs text-muted-foreground">
        Submitting and approving on chain follow the chain role, not the qdit role.
      </p>
    </div>
  );
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

async function readRoster(target: V2Target) {
  try {
    const [project, roster] = await Promise.all([getV2Project(target), getV2Members(target)]);
    return { ...project, roster };
  } catch (error) {
    console.error(`milestone_proof_v2: could not read the roster of ${target.id}:`, error);
    return null;
  }
}
