"use client";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { toast } from "sonner";

import { HashLink } from "@/components/hash-link";
import { InfoBubble } from "@/components/hint";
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
  prepareMilestoneBatch,
  reconcileMilestoneBatch,
  submitMilestoneBatch,
  type BatchLeaf,
} from "@/lib/chain/batch-actions";
import { signedTxHash } from "@/lib/chain/pending-anchor";
import {
  clearPendingBatch,
  hasExpired,
  parsePendingBatch,
  readPendingBatch,
  savePendingBatch,
  subscribePendingBatch,
} from "@/lib/chain/pending-batch";
import { runRegistration } from "@/lib/chain/register-project";
import { BATCH_LIMIT } from "@/lib/constants";
import { ICON } from "@/lib/icons";
import { NETWORK_LABELS, txUrl, type StellarNetwork } from "@/lib/stellar";

const count = (n: number) => `${n} approved milestone${n === 1 ? "" : "s"}`;

/**
 * Anchors a v2 project's approved milestones together (QDIT-92): one
 * transaction, and an inclusion proof for each milestone.
 *
 * The batch is kept in this browser before it is sent, so a lost answer or a
 * failed save is finished from here instead of signed again.
 */
export function MilestoneBatch({
  projectId,
  network,
  milestones,
}: {
  projectId: string;
  network: StellarNetwork;
  /** Approved on chain and in no batch yet. */
  milestones: { id: string; title: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [checking, startChecking] = useTransition();
  const [gaveUp, setGaveUp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const walletSlot = useRef<HTMLDivElement>(null);

  const stored = useSyncExternalStore(
    subscribePendingBatch,
    () => readPendingBatch(projectId),
    () => null,
  );
  // Not while this tab is still sending it: the dialog has to stay.
  const sent = pending ? null : parsePendingBatch(stored);
  const batch = milestones.slice(0, BATCH_LIMIT);

  function toastRecorded(txHash: string) {
    toast.success("Batch written to the ledger", {
      id: txHash,
      description: "Each milestone now has its own inclusion proof.",
      action: {
        label: "View transaction",
        onClick: () => window.open(txUrl(txHash, network), "_blank", "noopener,noreferrer"),
      },
    });
  }

  function check(quiet: boolean) {
    const held = parsePendingBatch(readPendingBatch(projectId));
    if (!held) return;
    startChecking(async () => {
      try {
        const result = await reconcileMilestoneBatch(projectId, held.txHash, held.leaves);
        if (result.ok) {
          clearPendingBatch(projectId, held.txHash);
          toastRecorded(held.txHash);
        } else if (result.pending || result.txHash) {
          // Not on the ledger yet, or there and not saved: keep it and ask again.
          setError(result.error ?? null);
          setGaveUp(hasExpired(held));
          if (result.pending && !quiet) toast.message("Still confirming. Check again in a moment.");
        } else {
          clearPendingBatch(projectId, held.txHash);
          toast.error(result.error);
        }
      } catch {
        if (!quiet) toast.error("Could not check just now. Try again in a moment.");
      }
    });
  }

  // Once by itself when the notice appears, so it never just sits there.
  const sentHash = sent?.txHash;
  const checkQuietly = useEffectEvent(() => check(true));
  useEffect(() => {
    if (sentHash) checkQuietly();
  }, [sentHash]);

  function anchor() {
    startTransition(async () => {
      let leaves: BatchLeaf[] = [];
      let txHash: string | null = null;
      const outcome = await runRegistration(
        network,
        {
          prepare: async (signer) => {
            const prepared = await prepareMilestoneBatch(projectId, signer, batch.map((milestone) => milestone.id));
            if (prepared.ok) leaves = prepared.data.leaves;
            return prepared;
          },
          submit: async (signedXdr) => {
            // Kept before it is sent, so a lost answer or a reload can't lose it.
            txHash = await signedTxHash(signedXdr, network);
            savePendingBatch(projectId, txHash, leaves);
            setGaveUp(false);
            setError(null);
            const result = await submitMilestoneBatch(projectId, signedXdr, leaves);
            if (result.ok || (result.error && !result.txHash)) clearPendingBatch(projectId, txHash);
            return result;
          },
        },
        { chooserContainer: walletSlot.current ?? undefined },
      );

      switch (outcome.kind) {
        case "submitted":
          if (outcome.result.ok && txHash) toastRecorded(txHash);
          // With a hash it may be on the ledger: the notice takes over.
          else if (outcome.result.error && !outcome.result.txHash) {
            toast.error(outcome.result.error);
            return;
          }
          setOpen(false);
          return;
        case "declined":
          return;
        case "unfunded":
          toast.error(`That account doesn't exist on ${NETWORK_LABELS[network]} yet, so it can't pay the fee.`);
          return;
        case "wrong_network":
          toast.error(outcome.message);
          return;
        case "error":
          // No answer after it was sent: the page is already looking it up.
          if (txHash) setOpen(false);
          else toast.error(outcome.message);
      }
    });
  }

  if (!sent && milestones.length === 0 && !open) return null;

  return (
    <div data-slot="milestone-batch" className="mt-2 space-y-2 border-t border-border pt-2 text-sm">
      {sent ? (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p role="status">
              {gaveUp && !error
                ? "The ledger still doesn't have this batch, so it most likely didn't go through."
                : "A batch was sent and isn't recorded yet. Don't sign it again."}
            </p>
            <HashLink value={sent.txHash} kind="tx" network={network} />
            <div className="flex items-center gap-2 sm:ml-auto">
              <Button variant="outline" size="sm" onClick={() => check(false)} disabled={checking}>
                {checking ? <ICON.spinner className="animate-spin" aria-hidden /> : <ICON.refresh aria-hidden />}
                Check status
              </Button>
              {gaveUp ? (
                <Button variant="ghost" size="sm" onClick={() => clearPendingBatch(projectId, sent.txHash)}>
                  <ICON.close aria-hidden />
                  Stop waiting
                </Button>
              ) : null}
            </div>
          </div>
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex items-center gap-1.5">
            <p>{count(milestones.length)} not in a batch yet.</p>
            <InfoBubble label="batches">
              <p>
                A batch puts one fingerprint of many approved milestones on the ledger, in one transaction. Each
                milestone gets a proof file that anyone can check without an account.
              </p>
            </InfoBubble>
          </div>
          {/* Not closable while the wallet is asking: see CreateProjectDialog. */}
          <Dialog open={open} onOpenChange={(next) => (next || !pending) && setOpen(next)}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" className="sm:ml-auto">
                <ICON.anchor aria-hidden />
                Anchor as a batch
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Anchor {count(batch.length)}</DialogTitle>
                <DialogDescription>
                  One transaction for all of them. Any Submitter on the chain roster can sign it.
                </DialogDescription>
              </DialogHeader>
              <ul
                aria-label="Milestones in this batch"
                tabIndex={0}
                className="well focus-ring max-h-60 space-y-1 overflow-y-auto rounded-md border border-border px-3 py-2 text-sm"
              >
                {batch.map((milestone) => (
                  <li key={milestone.id} className="break-words">
                    {milestone.title}
                  </li>
                ))}
              </ul>
              {milestones.length > batch.length ? (
                <p className="text-sm text-muted-foreground">
                  A batch holds up to {BATCH_LIMIT} here. The other {milestones.length - batch.length} can go in the next
                  one.
                </p>
              ) : null}
              {pending ? (
                <p role="status" className="text-sm text-muted-foreground">
                  Checking each milestone on chain, then waiting for your wallet and the network. This can take up to
                  two minutes.
                </p>
              ) : null}
              <div ref={walletSlot} data-slot="wallet-chooser" />
              <DialogFooter>
                <Button onClick={anchor} disabled={pending || batch.length === 0}>
                  {pending ? <ICON.spinner className="animate-spin" aria-hidden /> : <ICON.anchor aria-hidden />}
                  Sign and anchor
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      )}
    </div>
  );
}
