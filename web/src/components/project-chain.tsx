"use client";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { toast } from "sonner";

import { ContractChoice } from "@/components/contract-choice";
import { HashLink } from "@/components/hash-link";
import { Hint, InfoBubble } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  prepareProjectRegistration,
  reconcileProjectRegistration,
  submitProjectRegistration,
} from "@/lib/chain/actions";
import { signedTxHash } from "@/lib/chain/pending-anchor";
import { joinRoster, readContractChoice } from "@/lib/chain/join-roster";
import {
  ALREADY_ON_CHAIN,
  clearPendingRegistration,
  hasExpired,
  parsePendingRegistration,
  readPendingRegistration,
  savePendingRegistration,
  subscribePendingRegistration,
} from "@/lib/chain/pending-registration";
import { runRegistration } from "@/lib/chain/register-project";
import { ICON } from "@/lib/icons";
import type { StellarNetwork } from "@/lib/stellar";
import { FundTestnetButton } from "@/components/wallet/fund-testnet-button";

/**
 * Registers a project on chain, once.
 *
 * The project has to be registered before any of its milestones can be
 * anchored. The control is the project owner's alone, and not for the usual
 * permissions reason: the address that signs is the contract's owner of the
 * project for good, whatever `project_members` says later. On v1 it is also
 * the only one that can approve or reject. Registering with the wrong wallet
 * is not something a role change can fix.
 *
 * With `milestone_proof_v2` configured the owner first picks the contract
 * (QDIT-82). On v2 they sign twice, and the registration stands on its own: if
 * the second signature doesn't happen, `ChainRoster` offers it again.
 *
 * A registration that didn't confirm in time stays in this browser, and
 * replaces the Register button until the ledger answers.
 */
export function ProjectChainRegistration({
  projectId,
  network,
  registration,
  isOwner,
  ownerName,
  teamApprovals = false,
  teamBlocked,
}: {
  projectId: string;
  network: StellarNetwork;
  registration: {
    version: 1 | 2;
    contractId: string;
    ownerAddress: string;
    txHash: string;
  } | null;
  isOwner: boolean;
  /** Who everyone else is waiting for. */
  ownerName?: string;
  /** Whether this deployment has a `milestone_proof_v2` contract to offer. */
  teamApprovals?: boolean;
  /** Why this project can't use it, when it can't. */
  teamBlocked?: string;
}) {
  const [pending, startTransition] = useTransition();
  const [unfunded, setUnfunded] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  // The ledger still didn't have it, long after it could have landed.
  const [gaveUp, setGaveUp] = useState(false);
  const [checking, startChecking] = useTransition();
  const walletSlot = useRef<HTMLDivElement>(null);

  const stored = useSyncExternalStore(
    subscribePendingRegistration,
    () => readPendingRegistration(projectId),
    () => null,
  );
  // Not while this tab is still sending it: the dialog has to stay.
  const sent = isOwner && !registration && !pending ? parsePendingRegistration(stored) : null;
  const registered = registration !== null;

  useEffect(() => {
    if (registered && stored) clearPendingRegistration(projectId);
  }, [registered, stored, projectId]);

  function check(onPending: () => void) {
    const held = parsePendingRegistration(readPendingRegistration(projectId));
    if (!held) return;

    startChecking(async () => {
      try {
        const result = await reconcileProjectRegistration(projectId, held.txHash, held.version);
        if (result.dead) clearPendingRegistration(projectId);

        if (result.pending) {
          setGaveUp(hasExpired(held));
          onPending();
        } else if (result.error) {
          toast.error(result.error);
        } else {
          toast.success("Project registered on chain", {
            description:
              held.version === 2 ? "Use Add yourself on this page to join its roster." : undefined,
          });
        }
      } catch {
        toast.error("Could not check just now. Try again in a moment.");
      }
    });
  }

  // Once by itself when the notice appears, so it never just sits there.
  const sentHash = sent?.txHash;
  const checkQuietly = useEffectEvent(() => check(() => {}));
  useEffect(() => {
    if (sentHash) checkQuietly();
  }, [sentHash]);

  function register(choice: ReturnType<typeof readContractChoice>) {
    setUnfunded(null);

    startTransition(async () => {
      // Set only inside the dialog, which blocks clicks on anything outside it.
      const chooserContainer = walletSlot.current ?? undefined;
      let sentHash: string | null = null;
      const outcome = await runRegistration(
        network,
        {
          prepare: (signer) => prepareProjectRegistration(projectId, signer, choice.version),
          submit: async (signedXdr) => {
            // Kept before it is sent, so a lost answer or a reload can't lose it.
            sentHash = await signedTxHash(signedXdr, network);
            savePendingRegistration(projectId, sentHash, choice.version);
            setGaveUp(false);
            const result = await submitProjectRegistration(projectId, signedXdr, choice.version);
            if (!result.pending && !result.txHash) clearPendingRegistration(projectId);
            return result;
          },
        },
        { chooserContainer },
      );
      if (outcome.kind === "unfunded") setChoosing(false);

      switch (outcome.kind) {
        case "submitted": {
          const { result } = outcome;
          if (result.pending || (result.error && result.txHash)) {
            // Not confirmed yet, or confirmed and not recorded. The page looks
            // it up by the hash it kept instead of asking to sign again.
            setChoosing(false);
          } else if (result.error) {
            toast.error(result.error);
          } else if (choice.version === 2) {
            const problem = await joinRoster(network, projectId, choice.role, { chooserContainer });
            if (problem) {
              toast.warning("Project registered, but you are not on its roster yet", {
                description: `${problem} Use Add yourself on this page to finish.`,
                duration: 10_000,
              });
            } else {
              toast.success("Project registered on chain");
            }
          } else {
            toast.success("Project registered on chain");
          }
          return;
        }
        case "unfunded":
          setUnfunded(outcome.address);
          return;
        case "wrong_network":
          toast.error(outcome.message);
          return;
        case "error":
          // No answer after it was sent: the page is already looking it up.
          if (sentHash) {
            setChoosing(false);
            return;
          }
          // The transaction this browser gave up on may be the one that landed.
          if (outcome.message === ALREADY_ON_CHAIN && sent) {
            setChoosing(false);
            check(() => toast.error(ALREADY_ON_CHAIN));
          } else {
            toast.error(outcome.message);
          }
          return;
        case "declined":
          // The button is still here; closing the prompt needs no message.
          return;
      }
    });
  }

  if (registration) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <ICON.anchor className="size-3.5 text-success" aria-hidden />
          On chain
        </span>
        <HashLink value={registration.contractId} kind="contract" network={network} />
        <Hint
          label={
            registration.version === 2
              ? "Owner account: the only one that can change the roster and the approvals needed"
              : "Owner account: the only one that can approve or reject on chain"
          }
        >
          <button
            type="button"
            aria-label="Owner account"
            className="focus-ring flex items-center gap-1 rounded-sm"
          >
            <ICON.assignedToMe className="size-3.5 text-muted-foreground" />
          </button>
        </Hint>
        <HashLink value={registration.ownerAddress} kind="account" network={network} />
      </div>
    );
  }

  const explainer = (
    <InfoBubble label="on-chain registration">
      <p>
        No milestone can be anchored until the project is registered. It is done
        once, and the wallet that signs owns the project on chain for good.
      </p>
      {teamApprovals ? (
        <p>
          With Just me, only that wallet can approve or reject. With Team
          approvals, it decides which wallets can.
        </p>
      ) : (
        <p>Only that wallet can approve or reject milestones on chain.</p>
      )}
    </InfoBubble>
  );

  const notOnChain = (
    <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
      <ICON.unregistered className="size-3.5 text-warning" aria-hidden />
      Not on chain
    </span>
  );

  if (!isOwner) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {notOnChain}
        <p>Waiting for {ownerName ?? "the project owner"} to register this project.</p>
        {explainer}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        {notOnChain}
        {sent ? (
          <>
            <p role="status">
              {gaveUp
                ? "The ledger still doesn't have this registration, so it most likely didn't go through. You can register again."
                : "Checking whether this went through. Don't register again yet."}
            </p>
            <HashLink value={sent.txHash} kind="tx" network={network} />
          </>
        ) : (
          <div className="flex items-center gap-1.5">
            <p>Register this project before you can anchor proof.</p>
            {explainer}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {sent ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => check(() => toast.message("Not confirmed on chain yet"))}
              disabled={checking || pending}
            >
              {checking ? <ICON.spinner className="animate-spin" aria-hidden /> : <ICON.refresh aria-hidden />}
              Check status
            </Button>
          ) : null}
          {!sent || gaveUp ? (
            // Not closable while the wallet is asking: see CreateProjectDialog.
            <Dialog open={choosing} onOpenChange={(next) => (next || !pending) && setChoosing(next)}>
              <DialogTrigger asChild>
                <Button size="sm" disabled={checking}>
                  <ICON.anchor aria-hidden />
                  Register on chain
                </Button>
              </DialogTrigger>
              <DialogContent>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    register(readContractChoice(new FormData(event.currentTarget)));
                  }}
                  className="space-y-4"
                >
                  <DialogHeader>
                    <DialogTitle>Register on chain</DialogTitle>
                    <DialogDescription>
                      {teamApprovals
                        ? "Choose once. A registered project keeps its contract."
                        : "Only the account you sign with can approve or reject milestones on chain."}
                    </DialogDescription>
                  </DialogHeader>
                  {teamApprovals ? <ContractChoice teamBlocked={teamBlocked} /> : null}
                  <p className="text-sm font-medium">The wallet you sign with cannot be changed later.</p>
                  <div ref={walletSlot} data-slot="wallet-chooser" />
                  <DialogFooter>
                    <Button type="submit" disabled={pending}>
                      {pending ? <ICON.spinner className="animate-spin" aria-hidden /> : <ICON.anchor aria-hidden />}
                      Sign and register
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          ) : null}
        </div>
      </div>
      {unfunded ? (
        <div className="space-y-2">
          <p className="text-sm text-warning">
            That account does not exist on {network} yet, so it cannot pay a fee.
          </p>
          {network === "testnet" ? (
            <FundTestnetButton
              address={unfunded}
              onFunded={() => setUnfunded(null)}
              label="Fund it with Friendbot"
            />
          ) : (
            <p className="text-sm text-muted-foreground">Fund it before signing.</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
