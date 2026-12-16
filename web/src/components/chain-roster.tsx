import { JoinRosterButton } from "@/components/join-roster-button";
import { getV2Members, getV2Project, type V2Target } from "@/lib/chain/v2";

/**
 * A v2 project's roster as the contract has it now (QDIT-82). Registering and
 * joining the roster are two signatures, so the owner can be registered and
 * not yet on it. This is where that shows, and where it is finished.
 */
export async function ChainRoster({ target, isOwner }: { target: V2Target; isOwner: boolean }) {
  const chain = await readRoster(target);
  if (!chain) {
    return (
      <p className="text-sm text-muted-foreground">Could not read the roster on chain just now. Reload to try again.</p>
    );
  }

  const { owner, threshold, members } = chain;
  const approvers = members.filter((member) => member.role === "Approver").length;
  const ownerJoined = members.some((member) => member.address === owner);

  return (
    <div className="space-y-2">
      <p className="text-sm">
        Approvals needed: {threshold}
        <span className="text-muted-foreground">
          {" "}
          · {approvers} {approvers === 1 ? "approver" : "approvers"}, {members.length - approvers}{" "}
          {members.length - approvers === 1 ? "submitter" : "submitters"}
        </span>
      </p>
      {ownerJoined ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-warning">The owner is not on the chain roster yet.</p>
          {isOwner ? (
            <JoinRosterButton
              projectId={target.id}
              network={target.network}
              label="Add yourself"
              title="Add yourself to the chain roster"
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

async function readRoster(target: V2Target) {
  try {
    const [project, members] = await Promise.all([getV2Project(target), getV2Members(target)]);
    return { ...project, members };
  } catch (error) {
    console.error(`milestone_proof_v2: could not read the roster of ${target.id}:`, error);
    return null;
  }
}
