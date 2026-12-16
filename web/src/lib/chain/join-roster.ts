import {
  prepareAddChainMember,
  prepareSetThreshold,
  submitAddChainMember,
  submitSetThreshold,
} from "@/lib/chain/actions";
import { runRegistration, type RegistrationSteps } from "@/lib/chain/register-project";
import type { V2Role } from "@/lib/chain/v2";
import { NETWORK_LABELS, type StellarNetwork } from "@/lib/stellar";

/** The fields `ContractChoice` posts, read back. */
export function readContractChoice(form: FormData): { version: 1 } | { version: 2; role: V2Role } {
  if (form.get("chainVersion") !== "2") return { version: 1 };
  return { version: 2, role: form.get("chainRole") === "Submitter" ? "Submitter" : "Approver" };
}

/**
 * The owner signs one change to a v2 project's roster or threshold. Returns
 * null once the contract has it, otherwise what to tell the person.
 */
async function signOwnerChange(
  network: StellarNetwork,
  steps: RegistrationSteps,
  chooserContainer?: HTMLElement,
): Promise<string | null> {
  const outcome = await runRegistration(network, steps, { chooserContainer });

  switch (outcome.kind) {
    case "submitted":
      if (outcome.result.pending) {
        return "The change is still confirming on chain. Reload the page in a minute to see it.";
      }
      return outcome.result.error ?? null;
    case "declined":
      return "Signing was cancelled, so nothing changed on chain.";
    case "unfunded":
      return `That account doesn't exist on ${NETWORK_LABELS[network]} yet, so it can't pay the fee.`;
    case "wrong_network":
    case "error":
      return outcome.message;
  }
}

/**
 * Put `member`, or the owner themselves, on the roster. Registering doesn't do
 * it: `create_project` starts with an empty one.
 */
export function joinRoster(
  network: StellarNetwork,
  projectId: string,
  role: V2Role,
  options: { member?: string; chooserContainer?: HTMLElement } = {},
): Promise<string | null> {
  return signOwnerChange(
    network,
    {
      prepare: (signer) => prepareAddChainMember(projectId, signer, options.member ?? signer, role),
      submit: (signedXdr) => submitAddChainMember(projectId, signedXdr),
    },
    options.chooserContainer,
  );
}

/** Change how many approvals a milestone needs. */
export function setThreshold(
  network: StellarNetwork,
  projectId: string,
  threshold: number,
  chooserContainer?: HTMLElement,
): Promise<string | null> {
  return signOwnerChange(
    network,
    {
      prepare: (signer) => prepareSetThreshold(projectId, signer, threshold),
      submit: (signedXdr) => submitSetThreshold(projectId, signedXdr),
    },
    chooserContainer,
  );
}
