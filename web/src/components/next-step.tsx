"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { MilestoneAnchorDialog, PendingAnchorNotice, usePendingAnchor } from "@/components/milestone-anchor";
import { useMilestoneMove } from "@/components/milestone-status-menu";
import { Button } from "@/components/ui/button";
import { FundTestnetButton } from "@/components/wallet/fund-testnet-button";
import { nextStep, signsOnChain, type StepAction, type StepFacts } from "@/lib/anchor-state";
import type { AnchorAction } from "@/lib/chain/actions";
import { ICON, type IconComponent } from "@/lib/icons";
import { fadeIn } from "@/lib/motion";
import type { MilestoneRow } from "@/lib/queries";
import { accountExists } from "@/lib/wallet";

/** What the anchor dialog needs to know about the milestone. */
export type AnchorTarget = Pick<
  MilestoneRow,
  "id" | "title" | "submittedHash" | "network" | "chainVersion" | "chainContractId"
>;

/**
 * The anchor dialog for a button on the page. The dialog hangs on whoever calls
 * this, not on the button, so it survives the button going away when the page
 * refreshes to the next step.
 */
function useAnchorDialog(milestone: AnchorTarget) {
  const [action, setAction] = useState<AnchorAction | null>(null);
  const [open, setOpen] = useState(false);

  return {
    openAnchor(next: AnchorAction) {
      setAction(next);
      setOpen(true);
    },
    anchorDialog: action ? (
      <MilestoneAnchorDialog
        milestoneId={milestone.id}
        milestoneTitle={milestone.title}
        action={action}
        reviewedHash={milestone.submittedHash}
        network={milestone.network}
        chainVersion={milestone.chainVersion}
        registered={Boolean(milestone.chainContractId)}
        open={open}
        onOpenChange={setOpen}
      />
    ) : null,
  };
}

const BUTTON: Record<Exclude<StepAction, "fund" | "register">, { label: string; icon: IconComponent }> = {
  submit: { label: "Submit for approval", icon: ICON.send },
  resubmit: { label: "Re-submit", icon: ICON.send },
  approve: { label: "Approve", icon: ICON.selected },
  reject: { label: "Reject", icon: ICON.close },
  anchor: { label: "Anchor proof", icon: ICON.anchor },
  anchor_new: { label: "Anchor new version", icon: ICON.anchor },
  approve_chain: { label: "Approve on chain", icon: ICON.anchor },
  reject_chain: { label: "Reject on chain", icon: ICON.close },
};

/**
 * What happens next on this milestone, and the button for it. `nextStep` picks
 * both. This adds what only the browser knows: a transaction still on its way,
 * and a wallet that can't pay a fee.
 */
export function NextStepStrip({
  facts,
  milestone,
  projectSlug,
  viewerWallet,
}: {
  facts: StepFacts;
  milestone: AnchorTarget;
  projectSlug: string;
  /** The signed-in person's linked wallet, if they can sign from here. */
  viewerWallet: string | null;
}) {
  const { status, pending: moving, move, dialog: moveDialog } = useMilestoneMove(milestone.id, facts.status);
  const { openAnchor, anchorDialog } = useAnchorDialog(milestone);
  const held = usePendingAnchor(milestone.id, milestone.network);
  const [unfunded, setUnfunded] = useState<string | null>(null);

  const current = { ...facts, status };
  const next = nextStep(current, {
    pending: held !== null,
    unfunded: unfunded !== null && unfunded === viewerWallet,
  });

  // The step moved on while the page was open: let the new one arrive. Not keyed,
  // so the button just pressed keeps its focus.
  const row = useRef<HTMLDivElement>(null);
  const shown = useRef(next.sentence);
  useLayoutEffect(() => {
    if (shown.current === next.sentence) return;
    shown.current = next.sentence;
    fadeIn(row.current, "translateY(4px)");
  }, [next.sentence]);

  // Friendbot can only fix this on Testnet; elsewhere the dialog explains it.
  const payer = milestone.network === "testnet" && signsOnChain(nextStep(current)) ? viewerWallet : null;
  useEffect(() => {
    if (!payer) return;
    let live = true;
    void accountExists(payer, "testnet").then((exists) => {
      if (live) setUnfunded(exists === false ? payer : null);
    });
    return () => {
      live = false;
    };
  }, [payer]);

  const run: Record<keyof typeof BUTTON, () => void> = {
    submit: () => move("submitted"),
    resubmit: () => move("submitted"),
    approve: () => move("approved"),
    reject: () => move("rejected"),
    anchor: () => openAnchor("submit"),
    anchor_new: () => openAnchor("submit"),
    approve_chain: () => openAnchor("approve"),
    reject_chain: () => openAnchor("reject"),
  };

  function button(action: StepAction, variant: "default" | "outline") {
    if (action === "register") {
      return (
        <Button asChild variant={variant}>
          <Link href={`/projects/${projectSlug}#chain`}>
            <ICON.anchor aria-hidden />
            Register project
          </Link>
        </Button>
      );
    }
    if (action === "fund") {
      return viewerWallet ? (
        <FundTestnetButton
          address={viewerWallet}
          variant={variant}
          size="default"
          label="Add free test XLM"
          onFunded={() => setUnfunded(null)}
        />
      ) : null;
    }
    const { label, icon: Icon } = BUTTON[action];
    return (
      <Button type="button" variant={variant} disabled={moving} onClick={run[action]}>
        {moving && variant === "default" ? (
          <ICON.spinner className="animate-spin" aria-hidden />
        ) : (
          <Icon aria-hidden />
        )}
        {label}
      </Button>
    );
  }

  return (
    <section
      aria-label="Next step"
      data-slot="next-step"
      className="surface mb-5 space-y-3 rounded-xl border border-border px-3 py-2.5"
    >
      <div ref={row} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p aria-live="polite" className="min-w-0 text-sm text-pretty">
          {next.sentence}
        </p>
        {next.primary || next.secondary ? (
          // The main action is on the right, and on top where they stack.
          <div className="flex shrink-0 flex-col-reverse gap-2 sm:flex-row">
            {next.secondary ? button(next.secondary, "outline") : null}
            {next.primary ? button(next.primary, "default") : null}
          </div>
        ) : null}
      </div>
      {held ? <PendingAnchorNotice key={held.txHash} pending={held} /> : null}
      {moveDialog}
      {anchorDialog}
    </section>
  );
}

/** Approve or reject on chain, for the approvals panel when the strip is offering something else. */
export function ChainDecisionButtons({ milestone }: { milestone: AnchorTarget }) {
  const { openAnchor, anchorDialog } = useAnchorDialog(milestone);

  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => openAnchor("reject")}>
        <ICON.close aria-hidden />
        Reject on chain
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={() => openAnchor("approve")}>
        <ICON.anchor aria-hidden />
        Approve on chain
      </Button>
      {anchorDialog}
    </div>
  );
}
