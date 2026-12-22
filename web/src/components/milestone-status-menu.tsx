"use client";

import { useOptimistic, useState, useTransition } from "react";
import { toast } from "sonner";

import { DisabledReason, Hint, InfoBubble } from "@/components/hint";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  MILESTONE_OWNER_ONLY,
  MILESTONE_STATUS,
  MILESTONE_TRANSITIONS,
  milestoneActionLabel,
  type MilestoneStatus,
} from "@/lib/constants";
import { updateMilestoneStatus } from "@/lib/actions";
import { cn } from "@/lib/utils";
import { ICON, type IconComponent } from "@/lib/icons";

/**
 * Moves a milestone through the approval flow.
 *
 * Not a status picker. `milestone_status` is the `milestone_proof` contract's
 * state machine, so this offers only the transitions the contract would accept
 * from the current state: Proposed submits, Submitted is approved or rejected
 * by the project owner, Rejected re-submits, Approved is final. A milestone
 * that reached an illegal state here would be a milestone the contract refuses
 * to reproduce once the on-chain call is wired up.
 *
 * `updateMilestoneStatus` re-checks every rule. This only decides what to show.
 *
 * ---------------------------------------------------------------------------
 * TWO CHANGES THE TESTERS ASKED FOR
 * ---------------------------------------------------------------------------
 * **A rejection goes through a dialog.** It used to be a menu item: one click,
 * status flips, done, and the person on the other end got a red chip and no
 * explanation. Four testers raised it. The dialog exists to make the reason
 * unavoidable, and the server and the database both refuse a rejection without
 * one, so this is a prompt rather than the enforcement.
 *
 * **Re-submit is a button, not a menu item.** A tester sat on a rejected
 * milestone believing it was a dead end, because the only way forward was
 * hidden inside a dropdown hanging off a status badge. The way out of the one
 * state people get stuck in should not be something you have to discover.
 *
 * This is the control for list rows, where the chevron says the badge opens.
 * The milestone's own page shows a flat badge and puts the same moves in
 * `NextStepStrip`; both go through `useMilestoneMove`.
 */
export function MilestoneStatusMenu({
  milestoneId,
  status,
  isOwner,
  canEdit,
  className,
}: {
  milestoneId: string;
  status: MilestoneStatus;
  /** Approve and reject are the project owner's, matching the contract. */
  isOwner: boolean;
  canEdit: boolean;
  className?: string;
}) {
  const { dialog, ...control } = useMilestoneMove(milestoneId, status);

  return (
    <>
      <StatusControl {...control} isOwner={isOwner} canEdit={canEdit} className={className} />
      {dialog}
    </>
  );
}

function StatusControl({
  status: shown,
  pending,
  move,
  isOwner,
  canEdit,
  className,
}: Omit<ReturnType<typeof useMilestoneMove>, "dialog"> & {
  isOwner: boolean;
  canEdit: boolean;
  className?: string;
}) {
  const available = MILESTONE_TRANSITIONS[shown].filter(
    (next) => isOwner || !MILESTONE_OWNER_ONLY.includes(next),
  );

  const badge = <StatusBadge state={MILESTONE_STATUS[shown]} dot={false} />;

  // A non-owner looking at a Submitted milestone has nothing to do, but a bare
  // badge left them wondering whether anything was happening. Say who it is
  // waiting on: the one case where "no control" needs a reason (QDIT-34).
  if (shown === "submitted" && !isOwner) {
    return (
      <Hint label="Waiting for the project owner to approve or reject it.">
        <button type="button" className={cn("focus-ring inline-flex rounded-md", className)}>
          {badge}
          <span className="sr-only">, waiting for the project owner to decide</span>
        </button>
      </Hint>
    );
  }

  // Approved is terminal, and someone who cannot edit has nothing to do here.
  // Render the badge alone rather than a dead control.
  if (!canEdit || available.length === 0) return badge;

  // Rejected is the one state with a single way out and a reason to hurry: the
  // badge stays, and the way forward sits beside it in the open.
  if (shown === "rejected") {
    return (
      <span className={cn("flex items-center gap-2", className)}>
        {badge}
        <Button type="button" variant="outline" size="xs" disabled={pending} onClick={() => move("submitted")}>
          {pending ? <ICON.spinner className="animate-spin" aria-hidden /> : <ICON.send aria-hidden />}
          Re-submit
        </Button>
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Status: ${MILESTONE_STATUS[shown].label}. Change status.`}
        className={cn(
          "focus-ring transition-qdit inline-flex items-center gap-0.5 rounded-md",
          "hover:brightness-95 dark:hover:brightness-110",
          pending && "opacity-60",
          className,
        )}
      >
        {badge}
        <ICON.chevronDown aria-hidden className="size-3 text-muted-foreground" />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="min-w-48">
        <DropdownMenuLabel>{shown === "submitted" ? "Decision" : "Move to"}</DropdownMenuLabel>
        <DropdownMenuSeparator />

        {available.map((next) => {
          const Icon = MOVE_ICON[next];
          return (
            <DropdownMenuItem
              key={next}
              variant={next === "rejected" ? "destructive" : "default"}
              onSelect={() => move(next)}
            >
              {Icon ? <Icon aria-hidden /> : null}
              {milestoneActionLabel(shown, next)}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const MOVE_ICON: Partial<Record<MilestoneStatus, IconComponent>> = {
  submitted: ICON.send,
  approved: ICON.selected,
  rejected: ICON.close,
};

const MOVED: Partial<Record<MilestoneStatus, string>> = {
  submitted: "Milestone submitted for approval",
  approved: "Milestone approved",
  rejected: "Milestone rejected",
};

/** `updateMilestoneStatus` says this when the status changed and only the reason was lost. */
const MOVED_WITHOUT_REASON = /^The milestone moved/;

/**
 * Moving a milestone in qdit, for whichever control asks. Render `dialog` in
 * the same place whatever the status: the page can refresh to the new status
 * while the dialog still holds a reason that could not be saved.
 */
export function useMilestoneMove(milestoneId: string, status: MilestoneStatus) {
  const [pending, startTransition] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic(status);
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const [open, setOpen] = useState(false);

  // A decision says something about someone's work, so it gets a dialog. A
  // submission is someone speaking for themselves, and does not.
  function move(next: MilestoneStatus) {
    if (next === "approved" || next === "rejected") {
      setDeciding(next);
      setOpen(true);
      return;
    }
    startTransition(async () => {
      setOptimistic(next);
      try {
        const result = await updateMilestoneStatus(milestoneId, next);
        if (result.error) toast.error(result.error);
        else toast.success(MOVED[next]);
      } catch {
        toast.error(UNREACHABLE);
      }
    });
  }

  return {
    status: optimistic,
    pending,
    move,
    dialog: deciding ? (
      <DecisionDialog milestoneId={milestoneId} decision={deciding} open={open} onOpenChange={setOpen} />
    ) : null,
  };
}

type Decision = "approved" | "rejected";

const UNREACHABLE = "qdit could not be reached. Check your connection and try again.";

/**
 * Approve or reject, with the reason attached.
 *
 * Required to reject, optional to approve: an approval that says nothing is
 * still unambiguous, and a rejection that says nothing is the complaint this
 * whole feature answers. The note about where the reason lives is on screen
 * rather than in the docs: someone about to write one deserves to know it is
 * stored in qdit and not on the ledger. That fact stays visible; why it is
 * split that way sits behind the ⓘ (QDIT-34).
 *
 * The dialog closes and forgets the text only once the decision is saved. A
 * draft is kept per decision, so closing by accident loses nothing and a
 * reason to reject never turns up as the note on an approval.
 */
function DecisionDialog({
  milestoneId,
  decision,
  open,
  onOpenChange,
}: {
  milestoneId: string;
  decision: Decision;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [drafts, setDrafts] = useState({ approved: "", rejected: "" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The status changed but the reason was not saved: nothing left to confirm,
  // only text to copy.
  const [moved, setMoved] = useState(false);

  const reason = drafts[decision];
  const rejecting = decision === "rejected";
  const empty = reason.trim().length === 0;
  const label = milestoneActionLabel("submitted", decision);

  function close() {
    if (pending) return;
    setError(null);
    if (moved) {
      setMoved(false);
      setDrafts({ approved: "", rejected: "" });
    }
    onOpenChange(false);
  }

  async function save() {
    setPending(true);
    setError(null);
    try {
      const result = await updateMilestoneStatus(milestoneId, decision, reason.trim());
      if (result.error) {
        setError(result.error);
        setMoved(MOVED_WITHOUT_REASON.test(result.error));
      } else {
        toast.success(MOVED[decision]);
        setDrafts({ approved: "", rejected: "" });
        onOpenChange(false);
      }
    } catch {
      setError(UNREACHABLE);
    } finally {
      setPending(false);
    }
  }

  const confirm = (
    <Button
      type="button"
      variant={rejecting ? "destructive" : "default"}
      disabled={pending || (rejecting && empty)}
      onClick={() => void save()}
    >
      {pending ? (
        <ICON.spinner className="animate-spin" aria-hidden />
      ) : rejecting ? (
        <ICON.close aria-hidden />
      ) : (
        <ICON.selected aria-hidden />
      )}
      {label}
    </Button>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>
            {rejecting ? "Say what is wrong. The submitter sees this." : "A note is optional."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor="milestone-decision-reason">{rejecting ? "Reason" : "Note"}</Label>
          <Textarea
            id="milestone-decision-reason"
            value={reason}
            onChange={(event) => setDrafts({ ...drafts, [decision]: event.target.value })}
            readOnly={pending || moved}
            rows={4}
            maxLength={2000}
            required={rejecting}
            placeholder={
              rejecting
                ? "The deployment link points at the wrong branch."
                : "Anything worth remembering about this decision."
            }
          />
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <p>Kept in qdit, not on the ledger.</p>
            <InfoBubble label="where the reason is kept">
              <p>
                Anchoring records that the decision happened and which wallet signed
                it; this is the half that says why.
              </p>
            </InfoBubble>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={close} disabled={pending}>
            {moved ? "Close" : "Cancel"}
          </Button>
          {/* Reject without a reason is refused by the server and the
              database; the button says so rather than just greying out. */}
          {moved ? null : rejecting && empty && !pending ? (
            <DisabledReason
              reason="Add a reason first."
              // The footer stacks full width on a phone; keep the button the
              // same width whether or not it is wrapped.
              className="max-sm:[&_button]:w-full max-sm:[&>span]:w-full"
            >
              {confirm}
            </DisabledReason>
          ) : (
            confirm
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
