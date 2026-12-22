"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { IconAction } from "@/components/hint";
import { InviteLinkDialog, type OpenedInvite } from "@/components/invite-link-dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ICON } from "@/lib/icons";
import { cancelInvite, resendInvite } from "@/lib/invites/actions";
import { cn } from "@/lib/utils";

/**
 * Send again, or cancel.
 *
 * Two buttons in view rather than the menu the other rows have: an
 * invite is in this list because it is waiting on one of these two.
 */
export function InviteRowActions({ id, email }: { id: string; email: string }) {
  const [opened, setOpened] = useState<OpenedInvite | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();

  function resend() {
    if (pending) return;
    startTransition(async () => {
      const result = await resendInvite(id);
      if (result.error) toast.error(result.error);
      else if (result.invite) setOpened(result.invite);
    });
  }

  function cancel() {
    startTransition(async () => {
      const result = await cancelInvite(id);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      setConfirming(false);
      toast.success("Invite cancelled");
    });
  }

  return (
    <span className={cn("flex shrink-0 items-center gap-1", pending && "opacity-60")} aria-busy={pending}>
      <IconAction label={`Send the invite to ${email} again`} icon={ICON.send} onClick={resend} />
      <IconAction
        label={`Cancel the invite to ${email}`}
        icon={ICON.close}
        onClick={() => setConfirming(true)}
      />

      <InviteLinkDialog invite={opened} onClose={() => setOpened(null)} />

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this invite?</AlertDialogTitle>
            <AlertDialogDescription>
              The link sent to {email} stops working now. You can invite them again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              // Stays open until the action reports back, as RowActions does.
              onClick={(event) => {
                event.preventDefault();
                cancel();
              }}
            >
              {pending ? (
                <ICON.spinner className="animate-spin" data-icon="inline-start" />
              ) : (
                <ICON.close data-icon="inline-start" />
              )}
              Cancel invite
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </span>
  );
}
