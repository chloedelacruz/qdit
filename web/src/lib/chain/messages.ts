import { PROOF_CHANGED } from "@/lib/anchor-state";
import type { ChainConfig } from "@/lib/chain/client";
import { ALREADY_ON_CHAIN } from "@/lib/chain/pending-registration";
import type { V2Member, V2Role } from "@/lib/chain/v2";

/** What the chain actions tell a person. Apart from them because a "use server" file exports only actions. */

export function notConfigured(): string {
  return "On-chain anchoring is not configured for this deployment.";
}

export const INVALID_THRESHOLD = "Approvals needed must be at least 1 and no more than the approvers on the chain roster.";

function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** Why `signer` can't act as `needed` on a v2 project, and who can. Null when they can. */
export function roleProblem(members: V2Member[], signer: string, needed: V2Role, act?: string): string | null {
  const role = members.find((member) => member.address === signer)?.role;
  if (role === needed) return null;

  const holders = members.filter((member) => member.role === needed).map((m) => shortAddress(m.address));
  const verb = act ?? (needed === "Submitter" ? "submit" : "approve or reject");
  const who = holders.length
    ? `Sign from ${needed === "Submitter" ? "a Submitter" : "an Approver"} on the roster: ${holders.join(", ")}.`
    : `The roster has no ${needed} yet. The project owner can add one.`;
  const why = role
    ? `${shortAddress(signer)} is ${role === "Approver" ? "an Approver" : "a Submitter"} on this project's chain roster and can't ${verb}.`
    : `${shortAddress(signer)} isn't on this project's chain roster.`;
  return `${why} ${who}`;
}

/** Contract errors arrive as thrown objects; surface the useful part. */
export function describe(error: unknown, config?: ChainConfig): string {
  const message = error instanceof Error ? error.message : String(error);
  const v2 = config?.version === 2;

  // Codes 1 to 6 share their names with v1, and mostly their meaning.
  if (message.includes("ProjectExists")) return ALREADY_ON_CHAIN;
  if (message.includes("ProjectNotFound")) {
    return "This project is not registered on chain yet.";
  }
  if (message.includes("MilestoneNotFound")) {
    return "This milestone has no proof on chain yet — submit one before approving it.";
  }
  if (message.includes("NotAuthorized")) {
    // On v2 the address is on the roster with the wrong role (NotMember is the other case).
    return v2
      ? "That address's role on the chain roster doesn't allow this. Submitting needs a Submitter, approving or rejecting needs an Approver, and roster changes need the project's registering address."
      : "That address is not the one this project was registered with.";
  }
  if (message.includes("InvalidStatus")) {
    return v2
      ? "The chain will not accept that now. An approved milestone is final, and only a submitted one can be approved or rejected."
      : "The chain will not accept that transition — an approved milestone is final.";
  }
  if (message.includes("IdTooLong")) return "That identifier is too long for the contract.";

  // v2 only.
  if (message.includes("NotMember")) {
    return "That address isn't on this project's chain roster. The project owner can add it.";
  }
  if (message.includes("AlreadyApproved")) {
    return "This address has already approved this version. The next approval has to come from another approver.";
  }
  if (message.includes("InvalidThreshold")) return INVALID_THRESHOLD;
  if (message.includes("MemberLimit")) return "The chain roster is full: it holds 20 members.";
  if (message.includes("BatchExists")) return "A batch with this id is already anchored for this project.";
  if (message.includes("ProofMismatch")) return PROOF_CHANGED;
  if (message.includes("BatchNotFound")) return "No batch is anchored under that id for this project.";
  if (message.includes("InvalidBatch")) return "A batch must hold at least one milestone and no more than 65,536.";

  return message;
}
