"use client";

import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { RoleChoice } from "@/components/contract-choice";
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
import { joinRoster, readContractChoice } from "@/lib/chain/join-roster";
import { ICON } from "@/lib/icons";
import type { StellarNetwork } from "@/lib/stellar";

/** The owner puts a wallet on a v2 project's roster: their own unless `member` names another. */
export function JoinRosterButton({
  projectId,
  network,
  label,
  title,
  member,
}: {
  projectId: string;
  network: StellarNetwork;
  label: string;
  title: string;
  member?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const walletSlot = useRef<HTMLDivElement>(null);

  function add(form: FormData) {
    form.set("chainVersion", "2");
    const choice = readContractChoice(form);
    if (choice.version !== 2) return;
    startTransition(async () => {
      const problem = await joinRoster(network, projectId, choice.role, {
        member,
        chooserContainer: walletSlot.current ?? undefined,
      });
      if (problem) toast.error(problem);
      else {
        toast.success("Added to the chain roster");
        setOpen(false);
      }
    });
  }

  return (
    // Not closable while the wallet is asking: see CreateProjectDialog.
    <Dialog open={open} onOpenChange={(next) => (next || !pending) && setOpen(next)}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            add(new FormData(event.currentTarget));
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>Each wallet has one role. You sign this with the owner account.</DialogDescription>
          </DialogHeader>
          <RoleChoice legend="Role on chain" />
          <div ref={walletSlot} data-slot="wallet-chooser" />
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? <ICON.spinner className="animate-spin" aria-hidden /> : null}
              Sign and add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
