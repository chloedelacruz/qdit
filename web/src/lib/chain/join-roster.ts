import { prepareAddChainMember, submitAddChainMember } from "@/lib/chain/actions";
import { runRegistration } from "@/lib/chain/register-project";
import type { V2Role } from "@/lib/chain/v2";
import { NETWORK_LABELS, type StellarNetwork } from "@/lib/stellar";

/** The fields `ContractChoice` posts, read back. */
export function readContractChoice(form: FormData): { version: 1 } | { version: 2; role: V2Role } {
  if (form.get("chainVersion") !== "2") return { version: 1 };
  return { version: 2, role: form.get("chainRole") === "Submitter" ? "Submitter" : "Approver" };
}

/**
 * The owner signs to put `member`, or themselves, on a v2 project's roster.
 * Registering doesn't do it: `create_project` starts with an empty roster.
 *
 * Returns null once the contract has it, otherwise what to tell the person.
 * The project is registered either way, so nothing here undoes anything.
 */
export async function joinRoster(
  network: StellarNetwork,
  projectId: string,
  role: V2Role,
  options: { member?: string; chooserContainer?: HTMLElement } = {},
): Promise<string | null> {
  const outcome = await runRegistration(
    network,
    {
      prepare: (signer) => prepareAddChainMember(projectId, signer, options.member ?? signer, role),
      submit: (signedXdr) => submitAddChainMember(projectId, signedXdr),
    },
    { chooserContainer: options.chooserContainer },
  );

  switch (outcome.kind) {
    case "submitted":
      if (outcome.result.pending) {
        return "The roster change is still confirming on chain. Reload the page in a minute to see it.";
      }
      return outcome.result.error ?? null;
    case "declined":
      return "Signing was cancelled, so the roster didn't change.";
    case "unfunded":
      return `That account doesn't exist on ${NETWORK_LABELS[network]} yet, so it can't pay the fee.`;
    case "wrong_network":
    case "error":
      return outcome.message;
  }
}
