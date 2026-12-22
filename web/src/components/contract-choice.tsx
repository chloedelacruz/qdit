"use client";

import { useId, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * Who approves this project's milestones on chain (QDIT-82). It picks the
 * contract: `milestone_proof` has one approver for good, `milestone_proof_v2`
 * has a roster. Posts `chainVersion` ("1" or "2") and, for v2, `chainRole`.
 *
 * On v2 an address holds one role, so a single wallet can't both submit and
 * approve. The v2 option says so before anything is signed.
 */
export function ContractChoice({ teamBlocked }: { teamBlocked?: string }) {
  const [team, setTeam] = useState(false);

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">Who approves milestones on chain?</legend>
        <Option name="chainVersion" value="1" label="Just me" checked={!team} onSelect={() => setTeam(false)}>
          Only the account you sign with can approve or reject.
        </Option>
        <Option
          name="chainVersion"
          value="2"
          label="Team approvals"
          checked={team}
          disabled={Boolean(teamBlocked)}
          onSelect={() => setTeam(true)}
        >
          {teamBlocked ??
            "You choose who may approve and how many approvals it takes. One wallet can't both submit and approve, so nothing can be approved until a second wallet joins."}
        </Option>
      </fieldset>

      {team ? (
        <>
          <RoleChoice legend="Your role on chain" />
          <p className="text-xs text-muted-foreground">
            You sign twice: once to register the project, once to add yourself to it.
          </p>
        </>
      ) : null}
    </div>
  );
}

/** The two roles on a v2 roster. Posts `chainRole`. */
export function RoleChoice({ legend }: { legend: string }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <Option name="chainRole" value="Approver" label="Approver" defaultChecked>
        Approves or rejects submitted milestones.
      </Option>
      <Option name="chainRole" value="Submitter" label="Submitter">
        Submits milestones for approval.
      </Option>
    </fieldset>
  );
}

function Option({
  label,
  children,
  onSelect,
  ...input
}: {
  name: string;
  value: string;
  label: string;
  children: React.ReactNode;
  checked?: boolean;
  defaultChecked?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
}) {
  const id = useId();
  return (
    <div className="transition-qdit relative flex items-start gap-2.5 rounded-lg border border-border-strong p-3 has-checked:border-primary has-checked:bg-primary/5 has-enabled:hover:border-primary has-disabled:bg-muted/50">
      <input
        type="radio"
        id={id}
        aria-describedby={`${id}-detail`}
        className="focus-ring relative z-10 mt-0.5 size-4 shrink-0 accent-primary disabled:opacity-50"
        onChange={onSelect}
        {...input}
      />
      <div className="min-w-0">
        {/* The label covers the card, so all of it is the radio's target. */}
        <label
          htmlFor={id}
          className={cn(
            "text-sm font-medium after:absolute after:inset-0 after:rounded-lg",
            input.disabled ? "text-muted-foreground" : "after:cursor-pointer",
          )}
        >
          {label}
        </label>
        <p id={`${id}-detail`} className="text-xs leading-5 text-muted-foreground">
          {children}
        </p>
      </div>
    </div>
  );
}
