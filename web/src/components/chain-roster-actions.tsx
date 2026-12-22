"use client";

import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { RoleChoice } from "@/components/contract-choice";
import { Field, SelectField } from "@/components/form-dialog";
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
import { joinRoster, setThreshold } from "@/lib/chain/join-roster";
import { ICON, type IconComponent } from "@/lib/icons";
import type { StellarNetwork } from "@/lib/stellar";

type Target = { projectId: string; network: StellarNetwork };

/** The owner puts a wallet on a v2 project's roster: their own unless `member` names another. */
export function AddToRosterButton({
  projectId,
  network,
  label,
  title,
  member,
}: Target & { label: string; title: string; member?: string }) {
  return (
    <OwnerSignsDialog
      icon={ICON.add}
      label={label}
      title={title}
      description="Each wallet has one role. You sign this with the owner account."
      submitLabel="Sign and add"
      done="Added to the chain roster"
      sign={(form, chooserContainer) =>
        joinRoster(network, projectId, form.get("chainRole") === "Submitter" ? "Submitter" : "Approver", {
          member,
          chooserContainer,
        })
      }
    >
      <RoleChoice legend="Role on chain" />
    </OwnerSignsDialog>
  );
}

/** The owner sets how many approvals a milestone needs, up to the approvers on the roster. */
export function SetThresholdButton({
  projectId,
  network,
  threshold,
  approvers,
}: Target & { threshold: number; approvers: number }) {
  return (
    <OwnerSignsDialog
      icon={ICON.settings}
      label="Change"
      title="Change approvals needed"
      description="You sign this with the owner account. Milestones already approved stay approved."
      submitLabel="Sign and change"
      done="Approvals needed changed"
      sign={(form, chooserContainer) =>
        setThreshold(network, projectId, Number(form.get("threshold")), chooserContainer)
      }
    >
      <Field id="threshold" label="Approvals needed">
        <SelectField id="threshold" name="threshold" defaultValue={String(Math.min(threshold, approvers))}>
          {Array.from({ length: approvers }, (_, i) => (
            <option key={i + 1} value={String(i + 1)}>
              {`${i + 1} of ${approvers}`}
            </option>
          ))}
        </SelectField>
      </Field>
    </OwnerSignsDialog>
  );
}

function OwnerSignsDialog({
  icon: Icon,
  label,
  title,
  description,
  submitLabel,
  done,
  sign,
  children,
}: {
  icon: IconComponent;
  label: string;
  title: string;
  description: string;
  submitLabel: string;
  done: string;
  /** Resolves to null when the contract has the change, or to what went wrong. */
  sign: (form: FormData, chooserContainer?: HTMLElement) => Promise<string | null>;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const walletSlot = useRef<HTMLDivElement>(null);

  return (
    // Not closable while the wallet is asking: see CreateProjectDialog.
    <Dialog open={open} onOpenChange={(next) => (next || !pending) && setOpen(next)}>
      <DialogTrigger asChild>
        {/* The title, because a row of buttons all called "Change" says little read aloud. */}
        <Button variant="outline" size="sm" aria-label={title}>
          <Icon aria-hidden />
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            startTransition(async () => {
              const problem = await sign(form, walletSlot.current ?? undefined);
              if (problem) toast.error(problem);
              else {
                toast.success(done);
                setOpen(false);
              }
            });
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          <div ref={walletSlot} data-slot="wallet-chooser" />
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? <ICON.spinner className="animate-spin" aria-hidden /> : <ICON.anchor aria-hidden />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
