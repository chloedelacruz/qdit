"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { HashLink } from "@/components/hash-link";
import { DisabledReason, Hint, InfoBubble } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  prepareMilestoneAnchor,
  reconcileMilestoneAnchor,
  submitMilestoneAnchor,
  type AnchorAction,
  type PreparedAnchor,
} from "@/lib/chain/actions";
import {
  clearPendingAnchor,
  hasExpired,
  parsePendingAnchor,
  readPendingAnchor,
  savePendingAnchor,
  signedTxHash,
  subscribePendingAnchor,
  type PendingAnchor,
} from "@/lib/chain/pending-anchor";
import { PROOF_CHANGED, STALE_DECISION, anchorWord, approvalCountLabel } from "@/lib/anchor-state";
import { ICON } from "@/lib/icons";
import type { MilestoneAnchor } from "@/lib/queries";
import {
  NETWORK_LABELS,
  formatXlm,
  fromStroops,
  truncateHash,
  txUrl,
  type StellarNetwork,
} from "@/lib/stellar";
import { cn } from "@/lib/utils";
import { FundTestnetButton } from "@/components/wallet/fund-testnet-button";
import {
  connectWallet,
  currentAddress,
  isRejectedError,
  isUnfundedError,
  messageOf,
  signTransaction,
  walletNetwork,
  wrongNetworkMessage,
} from "@/lib/wallet";

const VERB: Record<AnchorAction, string> = {
  submit: "Anchor proof",
  approve: "Approve on chain",
  reject: "Reject on chain",
};

const SIGN: Record<AnchorAction, string> = {
  submit: "Sign and anchor",
  approve: "Sign approval",
  reject: "Sign rejection",
};

const SUBMIT_EXPLAINER =
  "Writes a hash of this milestone and its proofs to the ledger. The content stays in qdit. Only the hash is published, which lets someone else check it later without being given the data.";

const EXPLAINER: Record<1 | 2, Record<AnchorAction, string>> = {
  1: {
    submit: SUBMIT_EXPLAINER,
    approve:
      "Records your approval on chain. Only the account that registered this project can do it, and an approved milestone is final on the ledger.",
    reject:
      "Records a rejection on chain. Only the account that registered this project can do it. The milestone can be anchored again afterwards, as a new version.",
  },
  2: {
    submit: `${SUBMIT_EXPLAINER} Only a Submitter on the project's chain roster can do it.`,
    approve:
      "Adds your approval to this version. The milestone is approved on chain once enough approvers have signed, and that is final.",
    reject:
      "Records a rejection on chain. Any Approver on the project's chain roster can do it. The milestone can be anchored again as a new version, which starts its approvals from zero.",
  },
};

/** The transaction this browser sent for a milestone that has no recorded result yet. */
export function usePendingAnchor(milestoneId: string, network: StellarNetwork): PendingAnchor | null {
  // Null on the server and while hydrating, so the markup matches.
  const raw = useSyncExternalStore(
    subscribePendingAnchor,
    () => readPendingAnchor(milestoneId),
    () => null,
  );
  return useMemo(() => parsePendingAnchor(raw, milestoneId, network), [raw, milestoneId, network]);
}

/** One toast per transaction, however many places saw it land. */
function toastRecorded({ action, txHash, network }: Pick<PendingAnchor, "action" | "txHash" | "network">) {
  toast.success(`${VERB[action]}: written to the ledger`, {
    id: txHash,
    action: {
      label: "View transaction",
      onClick: () => window.open(txUrl(txHash, network), "_blank", "noopener,noreferrer"),
    },
  });
}

const CHECK_EVERY_MS = 15_000;

/**
 * A transaction that was sent and is not confirmed yet. Framed as progress,
 * never failure: it may still land, and the explorer link lets someone watch.
 *
 * It resubmits nothing. While it is on screen it asks the ledger by itself,
 * and records the anchor the moment it has landed, exactly as the live path
 * would have.
 */
export function PendingAnchorNotice({
  pending,
  onRecorded,
}: {
  pending: PendingAnchor;
  onRecorded?: () => void;
}) {
  const router = useRouter();
  const running = useRef(false);
  const [checking, setChecking] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { milestoneId, action, network, txHash, proofHash } = pending;

  async function check(quiet: boolean) {
    if (running.current) return;
    running.current = true;
    setChecking(true);
    try {
      const result = await reconcileMilestoneAnchor(milestoneId, action, txHash, proofHash);
      if (result.pending) {
        setError(null);
        setGaveUp(hasExpired(pending));
        if (!quiet) toast.message("Still confirming. Check again in a moment.");
        return;
      }
      // An error that carries the hash says nothing about the transaction.
      if (result.error && result.txHash) {
        setError(result.error);
        setGaveUp(hasExpired(pending));
        return;
      }
      clearPendingAnchor(milestoneId, txHash);
      if (result.error) {
        toast.error(result.error, { id: txHash });
      } else {
        toastRecorded(pending);
        onRecorded?.();
      }
      router.refresh();
    } catch {
      if (!quiet) setError("Could not check just now. Try again in a moment.");
    } finally {
      running.current = false;
      setChecking(false);
    }
  }

  const checkQuietly = useEffectEvent(() => {
    if (!document.hidden) void check(true);
  });
  useEffect(() => {
    const first = setTimeout(() => checkQuietly(), 0);
    const timer = setInterval(() => checkQuietly(), CHECK_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [txHash]);

  return (
    <div
      data-slot="pending-anchor"
      className="well space-y-2 rounded-md border border-warning/40 px-3 py-2 text-sm"
    >
      <p className="flex items-center gap-1.5 text-warning">
        <ICON.pending aria-hidden className="size-3.5 shrink-0" />
        Still confirming: {VERB[action]}
        <InfoBubble label="an unconfirmed transaction">
          <p>
            This happens when the network is busy. This browser remembers the
            transaction, and the milestone&apos;s page keeps checking while it is
            open. It is recorded in qdit once {NETWORK_LABELS[network]} confirms it.
          </p>
        </InfoBubble>
      </p>
      {gaveUp ? (
        <p className="text-muted-foreground">
          {error
            ? "qdit still can't record this one. Look it up on the explorer, or stop waiting."
            : `${NETWORK_LABELS[network]} doesn't have it, and it is too old to be accepted now. Look it up on the explorer. If it isn't there, stop waiting and sign again.`}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <HashLink value={txHash} kind="tx" network={network} lead={8} tail={8} />
        <Button variant="outline" size="sm" onClick={() => void check(false)} disabled={checking}>
          {checking ? (
            <ICON.spinner className="animate-spin" aria-hidden />
          ) : (
            <ICON.refresh aria-hidden />
          )}
          Check status
        </Button>
        {gaveUp ? (
          <Button variant="ghost" size="sm" onClick={() => clearPendingAnchor(milestoneId, txHash)}>
            <ICON.close aria-hidden />
            Stop waiting
          </Button>
        ) : null}
      </div>
    </div>
  );
}

type AnchorFlowProps = {
  milestoneId: string;
  milestoneTitle: string;
  action: AnchorAction;
  /** The submitted proof hash this page shows. A v2 approval or rejection signs it, not a fresh one. */
  reviewedHash?: string | null;
  network: StellarNetwork;
  /** Which contract the project is on. It changes what an approval means. */
  chainVersion?: 1 | 2;
  /** False when the project has no `create_project_ref` transaction yet. */
  registered: boolean;
};

/**
 * The anchoring flow, in a dialog.
 *
 * The signature has to happen in the browser, so this cannot be a single server
 * action:
 *
 *   1. `prepareMilestoneAnchor` — the server authorizes, hashes the milestone,
 *      builds and *simulates* the transaction. Simulation is what catches an
 *      already-approved milestone before the user is asked to sign, rather than
 *      after they have paid for a failed one.
 *   2. the fee that simulation computed is shown, and the flow waits. A tester
 *      asked to see what this costs before the wallet opens. With a wallet
 *      already connected the first two steps run as the dialog opens: they
 *      cost nothing and touch no ledger. The wallet itself never opens unasked.
 *   3. the wallet signs the returned XDR string, and sees nothing else.
 *   4. `submitMilestoneAnchor` — the server re-verifies that the signed
 *      transaction is the one it prepared, submits it, waits for the ledger,
 *      then records the row.
 *
 * Anchoring never changes `milestones.status`. It is a separate act from moving
 * the milestone through the approval flow, and the two are allowed to disagree.
 *
 * All of the flow's state lives in `AnchorFlow`, which is mounted only while
 * the dialog is open, so every way of closing it starts the next one clean.
 * Escape, the ✕ and a click outside do nothing from the signing prompt until
 * the network answers. Cancel still works while the wallet is asking, since a
 * prompt that never settles would otherwise trap the person here.
 */
export function MilestoneAnchorDialog({
  open,
  onOpenChange,
  ...flow
}: AnchorFlowProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [locked, setLocked] = useState(false);

  return (
    <Dialog open={open} onOpenChange={(next) => (next || !locked) && onOpenChange(next)}>
      <DialogContent showCloseButton={!locked} className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <AnchorFlow {...flow} onLock={setLocked} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

type Stage = "idle" | "connecting" | "preparing" | "signing" | "submitting";

function AnchorFlow({
  milestoneId,
  milestoneTitle,
  action: requested,
  reviewedHash = null,
  network,
  chainVersion = 1,
  registered,
  onLock,
  onClose,
}: AnchorFlowProps & {
  onLock: (locked: boolean) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const held = usePendingAnchor(milestoneId, network);
  // Set when this dialog is about a transaction already sent, not a new one.
  const [waiting, setWaiting] = useState(Boolean(held));
  const [stage, setStage] = useState<Stage>(registered && !held ? "preparing" : "idle");
  const [unfunded, setUnfunded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The prepared, simulated transaction, held between the quote and the
  // signature so the thing signed is exactly the thing that was quoted.
  const [quote, setQuote] = useState<PreparedAnchor | null>(null);
  const [signer, setSigner] = useState<string | null>(null);
  const walletSlot = useRef<HTMLDivElement>(null);
  // Which attempt is current. Closing the dialog ends it, so an answer from
  // the wallet or the server that arrives later is dropped.
  const attempt = useRef(0);

  // The transaction already sent can be for another action than this dialog's.
  const action = waiting && held ? held.action : requested;

  function handleFailure(caught: unknown, address: string | undefined) {
    const message = messageOf(caught);
    setStage("idle");

    // Closing the wallet prompt is a decision, not a failure.
    if (isRejectedError(message)) return;
    // An account with no ledger entry cannot pay a fee. On testnet that is
    // one click to fix, so say so instead of showing the raw RPC error.
    if (address && isUnfundedError(message)) setUnfunded(address);
    else setError(message);
  }

  /** Authorize, hash, build, simulate, and stop. */
  async function prepare(connect: boolean) {
    const mine = ++attempt.current;
    const current = () => attempt.current === mine;
    let address: string | undefined;
    try {
      address = await currentAddress();
      if (!current()) return;
      if (!address && connect) {
        setStage("connecting");
        // Inside this dialog, which blocks clicks on anything outside it.
        address = await connectWallet(walletSlot.current ?? undefined);
        if (!current()) return;
        setStage("preparing");
      }
      if (!address) {
        setStage("idle");
        return;
      }
      setSigner(address);

      // Ask the wallet what network it is on before building anything for it.
      // Signing on the wrong one produces an RPC error about a missing
      // account, which reads as "this is broken" rather than "switch
      // networks" — and cost a tester most of an evening.
      const walletOn = await walletNetwork();
      if (!current()) return;
      if (walletOn !== undefined && walletOn !== network) {
        setError(wrongNetworkMessage(walletOn));
        setStage("idle");
        return;
      }

      const prepared = await prepareMilestoneAnchor(milestoneId, requested, address, reviewedHash);
      if (!current()) return;
      if (prepared.ok) setQuote(prepared.data);
      // A signer with no account fails here, in the simulation, and comes
      // back as a returned error rather than a throw — so handleFailure
      // never sees it. Offer the fund prompt, not the raw RPC text (QDIT-59).
      else if (isUnfundedError(prepared.error)) setUnfunded(address);
      else setError(prepared.error);
      setStage("idle");
    } catch (caught) {
      if (current()) handleFailure(caught, address);
    }
  }

  const prepareOnOpen = useEffectEvent(() => {
    if (registered && !waiting) void prepare(false);
  });
  useEffect(() => {
    const first = setTimeout(() => prepareOnOpen(), 0);
    return () => {
      clearTimeout(first);
      attempt.current += 1;
    };
  }, []);

  function retry() {
    setError(null);
    setUnfunded(null);
    setQuote(null);
    setStage("preparing");
    void prepare(true);
  }

  /** Sign what was quoted, submit it, record the row. */
  async function confirm() {
    if (!quote || !signer) return;
    const mine = ++attempt.current;
    setError(null);
    setStage("signing");
    onLock(true);

    let signed: string;
    let txHash: string;
    try {
      signed = await signTransaction(quote.xdr);
      txHash = await signedTxHash(signed, network);
    } catch (caught) {
      if (attempt.current !== mine) return;
      onLock(false);
      handleFailure(caught, signer);
      return;
    }
    if (attempt.current !== mine) {
      toast.message("Nothing was sent: the dialog was closed before the wallet signed.");
      return;
    }

    // Another tab may have sent one while the wallet was open. Saving over it
    // would lose its hash.
    if (parsePendingAnchor(readPendingAnchor(milestoneId), milestoneId, network)) {
      setWaiting(true);
      setStage("idle");
      onLock(false);
      return;
    }

    // Kept before it is sent, so a lost answer or a reload can't lose it.
    const sent: PendingAnchor = {
      milestoneId,
      action: requested,
      network,
      txHash,
      proofHash: quote.proofHash,
      signer,
      savedAt: Date.now(),
    };
    savePendingAnchor(sent);
    setStage("submitting");

    try {
      const result = await submitMilestoneAnchor(milestoneId, requested, signed, quote.proofHash);
      // Not confirmed yet, or confirmed and not recorded: both are looked up
      // by hash, never signed again.
      if (result.pending || (result.error && result.txHash)) {
        setWaiting(true);
      } else {
        clearPendingAnchor(milestoneId, txHash);
        if (result.error) {
          setError(result.error);
          // That signature is spent, or no longer valid.
          setQuote(null);
        } else {
          toastRecorded(sent);
          onClose();
          router.refresh();
        }
      }
    } catch {
      // No answer. The transaction may well have been sent.
      setWaiting(true);
    } finally {
      setStage("idle");
      onLock(false);
    }
  }

  const outdated = error === PROOF_CHANGED || error === STALE_DECISION;

  return (
    <>
      <DialogHeader>
        {/* The explainer is one tap away rather than a paragraph in the way
            of the action (QDIT-34). Beside the title rather than inside it, so
            the dialog's name stays "Anchor proof". */}
        <div className="flex items-center gap-1.5">
          <DialogTitle>{VERB[action]}</DialogTitle>
          <InfoBubble label={VERB[action]}>
            <p>{EXPLAINER[chainVersion][action]}</p>
          </InfoBubble>
        </div>
        <DialogDescription>{milestoneTitle}</DialogDescription>
      </DialogHeader>

      <div className="min-w-0 space-y-3 text-sm">
        {waiting ? (
          held ? (
            <PendingAnchorNotice pending={held} onRecorded={onClose} />
          ) : (
            <p className="text-muted-foreground">
              That transaction has been dealt with. Close this to see where the milestone stands.
            </p>
          )
        ) : null}

        {stage === "connecting" || stage === "signing" || stage === "submitting" ? (
          <p role="status" className="flex items-center gap-2 text-muted-foreground">
            <ICON.spinner className="size-4 shrink-0 animate-spin" aria-hidden />
            {stage === "connecting"
              ? "Choose the wallet to sign with."
              : stage === "signing"
                ? "Waiting for your wallet…"
                : "Confirming on the network. This can take up to two minutes."}
          </p>
        ) : null}
        <div ref={walletSlot} data-slot="wallet-chooser" className="empty:hidden" />

        {unfunded ? (
          <div className="space-y-2">
            <p className="text-warning">
              That account does not exist on {NETWORK_LABELS[network]} yet, so it cannot pay a fee.
            </p>
            {network === "testnet" ? (
              // Funding here, in the dialog, rather than in a second tab that
              // returns JSON and leaves the anchor half-finished behind it.
              <FundTestnetButton address={unfunded} onFunded={retry} label="Fund it with Friendbot" />
            ) : (
              <p className="text-muted-foreground">Fund it before signing.</p>
            )}
          </div>
        ) : null}

        {/* Shown before the wallet opens: a tester asked for exactly this, and a
            second one wanted it to project what mainnet anchoring would cost
            over a quarter. */}
        {!waiting && (quote || stage === "preparing") ? (
          <div className="well space-y-1.5 rounded-md border border-border px-3 py-2">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-muted-foreground">Network fee</span>
              {/* One live region for both, so the fee is read out when it arrives. */}
              <span role="status">
                {quote ? (
                  <span data-slot="hash" className="text-sm">
                    {quote.feeStroops
                      ? `${formatXlm(fromStroops(BigInt(quote.feeStroops)))} XLM`
                      : "unavailable"}
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <ICON.spinner className="size-3.5 animate-spin" aria-hidden />
                    Simulating…
                  </span>
                )}
              </span>
            </p>
            {quote ? (
              <p className="text-xs text-muted-foreground">
                Simulated on {NETWORK_LABELS[network]} · nothing sent yet
              </p>
            ) : null}
            {quote?.proofHash ? (
              <p className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-muted-foreground">Proof hash</span>
                <span data-slot="hash" className="text-xs">
                  {truncateHash(quote.proofHash, 8, 8)}
                </span>
              </p>
            ) : null}
            {quote?.notice ? <p className="pt-1 text-sm">{quote.notice}</p> : null}
          </div>
        ) : null}
        {quote && !waiting && requested === "approve" ? (
          <p className="text-muted-foreground">
            {chainVersion === 2
              ? "You can't take back an approval of this version."
              : "This is final: an approved milestone can't be changed on chain."}
          </p>
        ) : null}

        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        {outdated ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              onClose();
              router.refresh();
            }}
          >
            <ICON.refresh aria-hidden />
            Load the new version
          </Button>
        ) : null}
      </div>

      <DialogFooter>
        <Button
          variant="ghost"
          disabled={stage === "submitting"}
          onClick={() => {
            attempt.current += 1;
            onLock(false);
            onClose();
          }}
        >
          {waiting ? "Close" : "Cancel"}
        </Button>
        {/* One button at a time. The quote comes first and stops; signing is a
            separate press, which is what makes the fee mean anything. */}
        {waiting || outdated ? null : !registered ? (
          // The menu already refuses to open this for an unregistered
          // project; this is the same answer if it is reached anyway.
          <DisabledReason reason="Register this project on chain first.">
            <Button disabled>{VERB[action]}</Button>
          </DisabledReason>
        ) : quote || stage === "preparing" ? (
          <Button onClick={() => void confirm()} disabled={stage !== "idle"}>
            {stage === "idle" ? (
              <ICON.anchor aria-hidden />
            ) : (
              <ICON.spinner className="animate-spin" aria-hidden />
            )}
            {SIGN[action]}
          </Button>
        ) : (
          <Button onClick={retry} disabled={stage !== "idle"}>
            {stage !== "idle" ? (
              <ICON.spinner className="animate-spin" aria-hidden />
            ) : signer ? (
              <ICON.refresh aria-hidden />
            ) : (
              <ICON.wallet aria-hidden />
            )}
            {signer ? "Try again" : "Connect wallet"}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

const TONE_TEXT = { success: "text-success", warning: "text-warning", destructive: "text-destructive" };

/**
 * "This is on the ledger", for a milestone.
 *
 * Anchored under a hash that no longer matches the milestone is a real state
 * and worth naming: the proof is still valid evidence of what the milestone
 * *was*, it just is not evidence of what it is now. So is a rejection, which is
 * on the ledger too and is no pass.
 *
 * On a row the glyph carries the state and says it on hover, focus or tap.
 * `detailed`, on the milestone's own page, puts it in words and leaves out the
 * approval count, which the approvals panel there already gives.
 */
export function AnchorBadge({
  anchor,
  stale,
  detailed = false,
}: {
  anchor: MilestoneAnchor;
  stale: boolean;
  detailed?: boolean;
}) {
  const { label, tone } = anchorWord(anchor, stale);
  const Glyph = tone === "destructive" ? ICON.failed : tone === "warning" ? ICON.anchorStale : ICON.anchor;
  const glyph = <Glyph aria-hidden className={cn("size-3.5", TONE_TEXT[tone])} />;
  const count = detailed ? null : approvalCountLabel(anchor);

  return (
    <span className={cn("flex shrink-0 items-center gap-1.5", detailed && "flex-wrap")}>
      {detailed ? (
        <span className="inline-flex items-center gap-1.5">
          {glyph}
          {label}
        </span>
      ) : (
        <Hint label={ROW_HINT[tone]}>
          <button
            type="button"
            aria-label={ROW_NAME[tone]}
            className="focus-ring grid place-items-center rounded-sm"
          >
            {glyph}
          </button>
        </Hint>
      )}
      <HashLink
        value={anchor.txHash}
        kind="tx"
        network={anchor.network}
        lead={4}
        tail={4}
      />
      {/* v2 only: how far the current version is toward the project's threshold. */}
      {count ? (
        <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{count}</span>
      ) : null}
    </span>
  );
}

const ROW_NAME = { success: "Anchored", warning: "Stale anchor", destructive: "Rejected on chain" };
const ROW_HINT = {
  success: "Anchored on the ledger",
  warning: "Stale: the milestone changed after it was anchored",
  destructive: "Rejected on chain",
};
