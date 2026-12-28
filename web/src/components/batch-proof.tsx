import type { InclusionProofFile } from "@qdit/merkle";
import Link from "next/link";

import { HashLink } from "@/components/hash-link";
import { Button } from "@/components/ui/button";
import { ICON } from "@/lib/icons";
import type { StellarNetwork } from "@/lib/stellar";

/** The batch a published milestone was anchored in, and its own inclusion proof to download (QDIT-93). */
export function BatchProof({
  file,
  href,
  network,
}: {
  file: InclusionProofFile;
  /** Where the file downloads from. */
  href: string;
  network: StellarNetwork;
}) {
  return (
    <section data-slot="batch-proof" className="mt-6 rounded-xl border border-border p-4">
      <h2 className="text-sm font-medium">Anchored in a batch</h2>
      <dl className="mt-2 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-muted-foreground">Milestones in it</dt>
        <dd className="tabular-nums">{file.leaf_count}</dd>
        <dt className="text-muted-foreground">Merkle root</dt>
        <dd>
          <HashLink value={file.root} kind="hash" />
        </dd>
        {file.anchor ? (
          <>
            <dt className="text-muted-foreground">Transaction</dt>
            <dd>
              <HashLink value={file.anchor.tx_hash} kind="tx" network={network} />
            </dd>
          </>
        ) : null}
      </dl>
      <Button asChild variant="outline" size="sm" className="mt-3">
        <a href={href} download>
          <ICON.download aria-hidden />
          Download inclusion proof
        </a>
      </Button>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">
        The file proves this milestone is in that batch. Check it at{" "}
        <Link href="/verify" className="underline underline-offset-2 hover:text-foreground">
          /verify
        </Link>
        , or run <code className="font-mono">npx @qdit/verify proof &lt;file&gt;</code>.
      </p>
    </section>
  );
}
