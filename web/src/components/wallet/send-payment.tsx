"use client";

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import { toast } from "sonner";

import type { AccountBalance } from "@/app/api/balance/route";
import { Field } from "@/components/form-dialog";
import { HashLink } from "@/components/hash-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  checkPaymentStatus,
  preparePayment,
  sendPayment,
  type PreparedPayment,
  type Sent,
} from "@/lib/payment/actions";
import {
  isStillPending,
  parsePending,
  readPending,
  savePending,
  subscribePending,
  type PendingPayment,
} from "@/lib/payment/pending";
import { paymentSchema } from "@/lib/schemas";
import { formatXlm, toStroops, truncateHash, type StellarNetwork } from "@/lib/stellar";
import {
  isRejectedError,
  messageOf,
  signTransaction,
} from "@/lib/wallet";
import { ICON } from "@/lib/icons";

/**
 * Send XLM from the connected wallet.
 *
 *   1. `preparePayment`: the server loads the account, decides between a
 *      `payment` and a `createAccount`, and returns unsigned XDR;
 *   2. one line says the amount, the address and the fee, and the person
 *      confirms it;
 *   3. the wallet signs it, and shows the amount and destination itself, the
 *      only checkpoint this app does not control;
 *   4. `sendPayment`: the server re-verifies the signed envelope and submits;
 *   5. the hash comes back and stays on screen.
 *
 * Step 5 is the point. A payment that succeeded and left nothing behind is
 * indistinguishable to the user from one that vanished, so the hash is shown
 * with a copy button and an explorer link.
 *
 * Between 4 and 5 the answer can get lost. The signed payment is therefore
 * stored before it is submitted, and while it is stored nothing else can be
 * sent from this address: sending again on a guess is how money goes out twice.
 */

type Stage = "idle" | "preparing" | "signing" | "submitting";

type Receipt = {
  txHash: string;
  ledger: number;
  destination: string;
  amount: string;
  /** True when the payment brought the destination account into existence. */
  created: boolean;
};

/** How often an unsettled payment is looked up while the page is open. */
const CHECK_EVERY_MS = 10_000;

const EMPTY = { destination: "", amount: "", memo: "" };

export function SendPayment({
  address,
  balance,
  network,
  onSent,
}: {
  address: string;
  balance: AccountBalance | null;
  network: StellarNetwork;
  /** Called after a confirmed payment, so the balance can be refetched. */
  onSent: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [stage, setStage] = useState<Stage>("idle");
  const [form, setForm] = useState(EMPTY);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  // Tagged with the address it was built for: switching account in the
  // extension must not leave another account's payment ready to confirm.
  const [prepared, setPrepared] = useState<(PreparedPayment & { source: string }) | null>(null);
  const review = prepared?.source === address ? prepared : null;
  const reviewRef = useRef<HTMLParagraphElement>(null);

  const stored = useSyncExternalStore(
    subscribePending,
    () => readPending(address, network),
    () => null,
  );
  const unsettled = useMemo(() => parsePending(stored), [stored]);
  const [checking, setChecking] = useState(false);

  const busy = pending || stage !== "idle";
  const locked = busy || Boolean(review) || Boolean(unsettled);

  // The button that was pressed is gone, so focus moves to what replaced it.
  useEffect(() => {
    if (review) reviewRef.current?.focus();
  }, [review]);

  /** Applies an answer about a stored payment. Only a definite one lets go of it. */
  async function settle(source: string, record: PendingPayment, ask: () => Promise<Sent>) {
    let sent: Sent;
    try {
      sent = await ask();
    } catch {
      // The request was lost, which says nothing about the payment.
      return;
    }

    // False when another tab got its answer first, and may have moved on to a
    // new payment: that one is not ours to change.
    const ours = isStillPending(source, network, record.signedXdr);

    if (!sent.ok && sent.pending) {
      if (!ours) return;
      if (sent.txHash) savePending(source, network, { ...record, txHash: sent.txHash });
      setError(sent.error ?? null);
      return;
    }

    if (ours) savePending(source, network, null);

    if (!sent.ok) {
      setError(sent.error);
      return;
    }

    setError(null);
    setReceipt({
      txHash: sent.data.txHash,
      ledger: sent.data.ledger,
      destination: record.destination,
      amount: record.amount,
      created: record.created,
    });
    setForm(EMPTY);
    toast.success(`Sent ${formatXlm(record.amount)} XLM`);
    onSent();
  }

  async function check() {
    if (!unsettled || checking) return;
    setChecking(true);
    await settle(address, unsettled, () => checkPaymentStatus(unsettled.signedXdr));
    setChecking(false);
  }

  const poll = useEffectEvent(() => void check());
  const waiting = Boolean(unsettled) && stage === "idle";
  useEffect(() => {
    if (!waiting) return;
    const first = setTimeout(poll, 0);
    const timer = setInterval(poll, CHECK_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [waiting, address, network]);

  // Advisory, not a gate: the balance may be stale by the time this submits,
  // and the network is the only thing that can actually refuse a payment.
  const overspending =
    balance !== null &&
    balance.funded &&
    toStroops(form.amount) > toStroops(balance.spendable);

  function set(field: keyof typeof EMPTY, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function run() {
    setError(null);
    setReceipt(null);

    // The same schema the action re-runs. This copy is for the red text under
    // the field; that one is the boundary.
    const parsed = paymentSchema.safeParse(form);
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "");
        if (key && !errors[key]) errors[key] = issue.message;
      }
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});

    startTransition(async () => {
      try {
        setStage("preparing");
        const built = await preparePayment(address, form);

        if (built.ok) {
          setPrepared({ ...built.data, source: address });
        } else {
          if (built.fieldErrors) setFieldErrors(built.fieldErrors);
          if (built.error) setError(built.error);
        }
      } catch (caught) {
        setError(messageOf(caught));
      } finally {
        setStage("idle");
      }
    });
  }

  function confirm(payment: PreparedPayment & { source: string }) {
    setError(null);

    startTransition(async () => {
      try {
        setStage("signing");
        const signedXdr = await signTransaction(payment.xdr);

        // Another tab may have sent one while the wallet was open.
        if (parsePending(readPending(payment.source, network))) {
          setPrepared(null);
          return;
        }

        const record: PendingPayment = {
          signedXdr,
          destination: payment.destination,
          amount: payment.amount,
          created: payment.kind === "createAccount",
          txHash: null,
        };
        savePending(payment.source, network, record);

        setStage("submitting");
        await settle(payment.source, record, () =>
          sendPayment(signedXdr, {
            source: payment.source,
            destination: payment.destination,
            amount: payment.amount,
          }),
        );
        setPrepared(null);
      } catch (caught) {
        const message = messageOf(caught);

        // Declining in the wallet is a decision, not a failure.
        if (!isRejectedError(message)) setError(message);
      } finally {
        setStage("idle");
      }
    });
  }

  return (
    <section aria-label="Send XLM" className="space-y-3">
      <h3 className="text-sm font-medium">Send XLM</h3>

      <div className="space-y-3">
        <Field
          id="payment-destination"
          label="Destination"
          error={fieldErrors.destination}
          hint="A Stellar address."
        >
          <Input
            id="payment-destination"
            value={form.destination}
            onChange={(event) => set("destination", event.target.value)}
            placeholder="G…"
            spellCheck={false}
            autoComplete="off"
            disabled={locked}
            aria-invalid={Boolean(fieldErrors.destination)}
            className="font-mono text-xs"
          />
        </Field>

        <Field
          id="payment-amount"
          label="Amount (XLM)"
          error={fieldErrors.amount}
          hint={
            balance?.funded
              ? `${formatXlm(balance.spendable)} XLM spendable.`
              : "Up to 7 decimal places."
          }
        >
          <Input
            id="payment-amount"
            value={form.amount}
            onChange={(event) => set("amount", event.target.value)}
            placeholder="0.0000000"
            inputMode="decimal"
            autoComplete="off"
            disabled={locked}
            aria-invalid={Boolean(fieldErrors.amount)}
            className="tabular-nums"
          />
        </Field>

        <Field
          id="payment-memo"
          label="Memo"
          optional
          error={fieldErrors.memo}
          hint="Public on the ledger. Max 28 bytes."
        >
          <Input
            id="payment-memo"
            value={form.memo}
            onChange={(event) => set("memo", event.target.value)}
            disabled={locked}
            aria-invalid={Boolean(fieldErrors.memo)}
          />
        </Field>
      </div>

      {overspending ? (
        <p className="text-sm text-warning">
          More than this account can send — {balance ? formatXlm(balance.reserve) : "its"} XLM
          stays in reserve.
        </p>
      ) : null}

      {stage !== "idle" ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <ICON.spinner className="size-4 animate-spin" aria-hidden />
          {stage === "preparing"
            ? "Building the transaction…"
            : stage === "signing"
              ? "Waiting for your wallet…"
              : "Submitted. Waiting for the ledger to close…"}
        </p>
      ) : null}

      {unsettled && stage === "idle" ? (
        <div
          role="status"
          data-slot="payment-pending"
          className="surface space-y-2 rounded-xl border border-warning/30 p-3 text-sm"
        >
          <p className="flex items-start gap-1.5">
            <ICON.pending className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            We are checking whether this went through. Do not send it again yet.
          </p>
          <p className="text-muted-foreground">
            {formatXlm(unsettled.amount)} XLM to{" "}
            <span className="font-mono text-xs" title={unsettled.destination}>
              {truncateHash(unsettled.destination)}
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {unsettled.txHash ? (
              <HashLink value={unsettled.txHash} kind="tx" network={network} />
            ) : null}
            {/* Not disabled while checking: it checks by itself too, and a
                button that keeps switching off drops the keyboard's focus. */}
            <Button variant="outline" size="sm" aria-busy={checking} onClick={() => void check()}>
              {checking ? (
                <ICON.spinner className="animate-spin" data-icon="inline-start" />
              ) : (
                <ICON.refresh data-icon="inline-start" aria-hidden />
              )}
              Check status
            </Button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {receipt ? (
        <div
          data-slot="payment-receipt"
          className="surface space-y-2 rounded-xl border border-success/30 p-3"
        >
          <p className="flex items-center gap-1.5 text-sm text-success">
            <ICON.verified className="size-4 shrink-0" aria-hidden />
            Sent {formatXlm(receipt.amount)} XLM
            {receipt.created ? ", creating the destination account" : ""}.
          </p>

          <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">Transaction</dt>
            <dd className="min-w-0">
              <HashLink value={receipt.txHash} kind="tx" network={network} />
            </dd>

            <dt className="text-muted-foreground">To</dt>
            <dd className="min-w-0">
              <HashLink value={receipt.destination} kind="account" network={network} />
            </dd>

            <dt className="text-muted-foreground">Ledger</dt>
            <dd className="tabular-nums">{receipt.ledger.toLocaleString()}</dd>
          </dl>
        </div>
      ) : null}

      {review && !unsettled ? (
        <div className="space-y-3">
          <p ref={reviewRef} tabIndex={-1} className="text-sm outline-none">
            {formatXlm(review.amount)} XLM to{" "}
            <span className="font-mono text-xs" title={review.destination}>
              {truncateHash(review.destination)}
            </span>
            , network fee up to {formatXlm(review.fee)} XLM.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => confirm(review)} disabled={busy}>
              {busy ? (
                <ICON.spinner className="animate-spin" data-icon="inline-start" />
              ) : (
                <ICON.send data-icon="inline-start" aria-hidden />
              )}
              {busy ? "Sending…" : `Send ${formatXlm(review.amount)} XLM`}
            </Button>
            <Button variant="outline" onClick={() => setPrepared(null)} disabled={busy}>
              Change
            </Button>
          </div>
        </div>
      ) : (
        <Button onClick={run} disabled={locked}>
          {busy ? (
            <ICON.spinner className="animate-spin" data-icon="inline-start" />
          ) : (
            <ICON.send data-icon="inline-start" aria-hidden />
          )}
          Send XLM
        </Button>
      )}
    </section>
  );
}
