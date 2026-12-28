"use client";

import { useRef, useState } from "react";

import type { VerifiedProof } from "@/app/api/verify-proof/route";
import { HashLink } from "@/components/hash-link";
import { Row } from "@/components/verify-tx";
import { Button } from "@/components/ui/button";
import { MAX_PROOF_FILE_BYTES } from "@/lib/constants";
import { ICON } from "@/lib/icons";
import { cn } from "@/lib/utils";

/**
 * Takes an inclusion proof file, chosen or dropped, and says whether qdit's
 * contract backs it (QDIT-94). The check is `/api/verify-proof`.
 */
export function VerifyProofFile() {
  const input = useRef<HTMLInputElement>(null);
  // The newest file wins: an answer about an earlier one is dropped.
  const latest = useRef(0);
  const [name, setName] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<VerifiedProof | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function check(file: File | undefined) {
    if (!file) return;
    const mine = ++latest.current;
    setName(file.name);
    setResult(null);
    setError(null);
    if (file.size > MAX_PROOF_FILE_BYTES) {
      setPending(false);
      setError("That file is too large to be an inclusion proof.");
      return;
    }

    setPending(true);
    try {
      const response = await fetch("/api/verify-proof", { method: "POST", body: await file.text() });
      const body = await response.json();
      if (latest.current !== mine) return;
      if (response.ok) setResult(body as VerifiedProof);
      else setError(body.error ?? "Could not check this file. Try again in a moment.");
    } catch {
      if (latest.current === mine) setError("Could not check this file. Try again in a moment.");
    } finally {
      if (latest.current === mine) setPending(false);
    }
  }

  return (
    <section
      data-slot="verify-proof"
      aria-labelledby="verify-proof-title"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        void check(event.dataTransfer.files[0]);
      }}
      className={cn("surface mb-4 rounded-xl border border-border p-3", dragging && "border-primary")}
    >
      <h2 id="verify-proof-title" className="text-sm font-medium">
        Check a proof file
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Got an inclusion proof from a qdit milestone? Choose it or drop it here. It is checked against the batch stored
        in qdit&rsquo;s contract on Testnet.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          aria-label="Inclusion proof file"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            void check(event.target.files?.[0]);
            // So choosing the same file again checks it again.
            event.target.value = "";
          }}
        />
        <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
          {pending ? <ICON.spinner className="animate-spin" aria-hidden /> : <ICON.proof aria-hidden />}
          Choose a proof file
        </Button>
        {name ? <span className="min-w-0 text-sm break-all text-muted-foreground">{name}</span> : null}
      </div>

      <div role="status">
        {pending ? <p className="mt-2 text-xs text-muted-foreground">Asking the contract…</p> : null}
        {result ? (
          <>
            <p
              className={cn(
                "mt-3 flex items-center gap-1.5 text-sm font-medium",
                result.ok ? "text-success" : "text-destructive",
              )}
            >
              {result.ok ? (
                <ICON.verified className="size-4 shrink-0" aria-hidden />
              ) : (
                <ICON.failed className="size-4 shrink-0" aria-hidden />
              )}
              {result.ok ? "Verified: this milestone is in the batch" : "Not valid: the chain doesn't back this file"}
            </p>
            {result.reasons.length ? (
              <ul className="mt-1 list-disc pl-6 text-sm break-words">
                {result.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="mt-2 flex items-center gap-1.5 text-sm text-destructive">
          <ICON.failed className="size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}

      {/* Only what the chain backs. A refused file's own claims are not repeated as facts. */}
      {result?.ok && result.batch ? (
        <dl
          data-slot="verify-proof-result"
          className="mt-3 grid gap-x-4 gap-y-1.5 border-t border-border/70 pt-3 text-sm sm:grid-cols-[auto_1fr]"
        >
          <Row label="Project">
            <span className="font-mono text-xs break-all">{result.projectId}</span>
          </Row>
          <Row label="Milestone">
            <span className="font-mono text-xs break-all">{result.milestoneId}</span>
          </Row>
          <Row label="Version">
            {result.version}
            {result.milestoneStatus ? ` (the milestone is ${result.milestoneStatus} on chain)` : null}
          </Row>
          <Row label="Batch">
            <span className="font-mono text-xs break-all">{result.batchId}</span>, {result.batch.leafCount} milestone
            {result.batch.leafCount === 1 ? "" : "s"}
          </Row>
          <Row label="Merkle root">
            <HashLink value={result.batch.root} kind="hash" />
          </Row>
          <Row label="Transaction">
            {result.txHash ? (
              <HashLink value={result.txHash} kind="tx" network="testnet" />
            ) : (
              "The file doesn't name one"
            )}
          </Row>
          <Row label="Ledger">
            <span className="tabular-nums">{result.batch.ledger.toLocaleString("en-US")}</span>
          </Row>
          <Row label="When">
            {new Date(result.batch.timestamp * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC
          </Row>
        </dl>
      ) : null}
    </section>
  );
}
