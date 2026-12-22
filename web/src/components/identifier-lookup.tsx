"use client";

import { useState } from "react";

import type { VerifiedTx } from "@/app/api/verify-tx/route";
import { SelectField } from "@/components/form-dialog";
import { HashLink } from "@/components/hash-link";
import { Button } from "@/components/ui/button";
import { formatDay } from "@/lib/dates";
import { ICON } from "@/lib/icons";
import { NETWORK_LABELS, type StellarNetwork } from "@/lib/stellar";
import { cn } from "@/lib/utils";

/**
 * Looks a pasted identifier up outside this workspace: its explorer page, and
 * for a transaction what the ledger says about it. An identifier does not carry
 * its network, so the reader picks one.
 */
export function IdentifierLookup({
  value,
  kind,
  defaultNetwork,
}: {
  value: string;
  kind: "contract" | "tx";
  defaultNetwork: StellarNetwork;
}) {
  const [network, setNetwork] = useState(defaultNetwork);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<VerifiedTx | null>(null);
  const [error, setError] = useState<string | null>(null);

  function pick(next: string) {
    setNetwork(next as StellarNetwork);
    // An answer about one network must not sit under the name of the other.
    setResult(null);
    setError(null);
  }

  async function check() {
    setPending(true);
    setResult(null);
    setError(null);

    try {
      const response = await fetch(
        `/api/verify-tx?hash=${encodeURIComponent(value)}&network=${network}`,
      );
      const body = await response.json();

      if (response.ok) setResult(body as VerifiedTx);
      else setError(body.error ?? "Could not verify that transaction.");
    } catch {
      setError("Could not reach the network. Try again in a moment.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      {/* Locked while a check runs, so its answer matches the network shown. */}
      <fieldset disabled={pending} className="flex flex-wrap items-center gap-2">
        <SelectField value={network} onValueChange={pick} aria-label="Network" className="w-32">
          {Object.entries(NETWORK_LABELS).map(([option, label]) => (
            <option key={option} value={option}>
              {label}
            </option>
          ))}
        </SelectField>

        <HashLink value={value} kind={kind} network={network} lead={10} tail={10} />

        {kind === "tx" ? (
          <Button type="button" variant="outline" onClick={check}>
            {pending ? (
              <ICON.spinner className="animate-spin" data-icon="inline-start" />
            ) : (
              <ICON.search data-icon="inline-start" />
            )}
            Check on the network
          </Button>
        ) : null}
      </fieldset>

      {error ? (
        <p role="alert" className="mt-2 flex items-center gap-1.5 text-xs text-destructive">
          <ICON.failed className="size-3.5 shrink-0" />
          {error}
        </p>
      ) : null}

      {result ? (
        <div role="status" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 font-medium",
              // A transaction can be on the ledger and still have failed.
              result.successful ? "text-success" : "text-destructive",
            )}
          >
            {result.successful ? (
              <ICON.verified className="size-3.5" />
            ) : (
              <ICON.failed className="size-3.5" />
            )}
            {result.successful ? "Succeeded" : "Failed"} on {NETWORK_LABELS[result.network]}
          </span>
          <span className="text-muted-foreground tabular-nums">
            Ledger {result.ledger.toLocaleString()} · {formatDay(result.createdAt)} ·{" "}
            {result.operationCount} {result.operationCount === 1 ? "operation" : "operations"}
            {result.memo ? ` · Memo: ${result.memo}` : null}
          </span>
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            Source
            <HashLink value={result.sourceAccount} kind="account" network={result.network} />
          </span>
        </div>
      ) : null}
    </div>
  );
}
