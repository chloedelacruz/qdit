"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/lib/actions";
import { ICON } from "@/lib/icons";

export type OpenedInvite = NonNullable<ActionState["invite"]>;

const TITLE: Record<OpenedInvite["delivery"], string> = {
  sent: "Invite sent",
  off: "Invite ready to share",
  failed: "The email didn't go out",
};

function explain({ email, delivery }: OpenedInvite): string {
  switch (delivery) {
    case "sent":
      return `We emailed ${email}. You can also send them this link yourself.`;
    case "off":
      return `Send this link to ${email} yourself. qdit doesn't email invites here.`;
    case "failed":
      return `The invite for ${email} is open and its link works. Send it to them yourself.`;
  }
}

/**
 * The link of an invite that was just opened or sent again.
 *
 * Shown whichever way the email went, because this is the only time it can be:
 * qdit keeps a hash of it and not the link. Passing it on in a chat is also how
 * many teams would rather do it.
 */
export function InviteLinkDialog({
  invite,
  onClose,
}: {
  /** Null while there is nothing to show. */
  invite: OpenedInvite | null;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  // Keeps the words in place while the dialog fades out.
  const [last, setLast] = useState(invite);
  if (invite && invite !== last) {
    setLast(invite);
    setCopied(false);
  }

  async function copy() {
    if (!last) return;
    try {
      await navigator.clipboard.writeText(last.link);
      setCopied(true);
    } catch {
      // Refused or unavailable: select it, so it is one keystroke away.
      input.current?.select();
    }
  }

  return (
    <Dialog open={invite !== null} onOpenChange={(open) => (open ? null : onClose())}>
      {last ? (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{TITLE[last.delivery]}</DialogTitle>
            <DialogDescription>{explain(last)}</DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="invite-link">Invite link</Label>
            <div className="flex gap-2">
              <Input
                id="invite-link"
                ref={input}
                readOnly
                value={last.link}
                className="font-mono text-xs"
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button type="button" variant="outline" onClick={() => void copy()}>
                {copied ? <ICON.copied data-icon="inline-start" /> : <ICON.copy data-icon="inline-start" />}
                <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Anyone with this link can join, once, within 14 days. Send it only to them, and copy it now:
              it isn&apos;t shown again.
            </p>
          </div>

          <DialogFooter>
            <Button type="button" onClick={onClose}>
              <ICON.selected data-icon="inline-start" />
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
