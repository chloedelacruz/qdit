"use client";

import { useCallback, useEffect, useState } from "react";

import { InfoBubble } from "@/components/hint";
import { FundTestnetButton } from "@/components/wallet/fund-testnet-button";
import { ICON } from "@/lib/icons";
import { NETWORK_LABELS, type StellarNetwork } from "@/lib/stellar";
import {
  APP_NETWORK,
  accountExists,
  currentAddress,
  hasWalletInstalled,
  onWalletState,
  walletNetwork,
} from "@/lib/wallet";
import { cn } from "@/lib/utils";

/**
 * What you need before "Connect wallet" can work.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------------
 * The sign-in page used to be a single button, and the tester round was blunt
 * about what that assumed. Three of twenty said some version of the same thing:
 * nothing on the page says you need a wallet extension, that it has to be on
 * Testnet, or that a fresh account holds nothing until Friendbot funds it. One
 * spent close to an hour on it and rated the product 1. Another got through in
 * ten minutes, said so, and then watched someone without Stellar experience sit
 * on the connect screen for fifteen minutes believing the site was broken.
 *
 * None of that was a bug. It was a page that only made sense to people who
 * already knew the answer.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT CAN AND CANNOT KNOW
 * ---------------------------------------------------------------------------
 * Step 1 is answerable immediately — the kit can see which wallets announce
 * themselves to the page. Steps 2 and 3 need a wallet to talk to, so before a
 * connection they render as instructions rather than as failures. That
 * distinction is the whole design: an unchecked step here means "not yet
 * confirmed", never "you got this wrong". Nothing turns red because someone has
 * not done something yet.
 *
 * Detection is best-effort by nature — a wallet may decline to answer, Horizon
 * may be unreachable — so every check has an "unknown" state and unknown reads
 * as neutral. The instruction is still on screen either way, which is the part
 * that was actually missing.
 *
 * QDIT-34 kept that rule and cut the words around it: each step shows one
 * short line — what is true, or what to do — and the reason behind the step
 * (why a wallet, why Testnet, why funding) sits in the ⓘ beside its title.
 */

type StepState = "unknown" | "pending" | "done";

type NetworkAnswer = { address: string; network: StellarNetwork | null | undefined };

/** Step 2's state. No connected wallet, or an answer about another one, is unknown. */
export function networkStep(address: string | undefined, answer: NetworkAnswer | null): StepState {
  if (!address || answer?.address !== address || answer.network === undefined) return "unknown";
  return answer.network === APP_NETWORK ? "done" : "pending";
}

export function WalletSetup({ className }: { className?: string }) {
  const [installed, setInstalled] = useState<StepState>("unknown");
  const [address, setAddress] = useState<string | undefined>();
  const [network, setNetwork] = useState<NetworkAnswer | null>(null);
  const [funded, setFunded] = useState<{ address: string; exists: boolean } | null>(
    null,
  );

  // Everything here lives in the browser: the kit reads localStorage, Horizon
  // is a fetch, and none of it is knowable during SSR.
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void hasWalletInstalled().then((present) => {
      if (active) setInstalled(present ? "done" : "pending");
    });

    void currentAddress().then((found) => {
      if (active) setAddress(found);
    });

    void onWalletState((nextAddress) => {
      if (!active) return;
      setAddress(nextAddress);
      // A connected wallet is, self-evidently, an installed one — and it may
      // be one the pre-connect scan could not see.
      if (nextAddress) setInstalled("done");
    }).then((off) => {
      if (active) unsubscribe = off;
      else off();
    });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  // Both answers are stored with the address they were about. Someone switching
  // account in their wallet must not keep the previous account's tick: the
  // pair goes stale together, and a mismatch reads as "not confirmed yet".
  useEffect(() => {
    if (!address) return;

    let active = true;
    void accountExists(address).then((exists) => {
      if (active && exists !== undefined) setFunded({ address, exists });
    });
    void walletNetwork().then((found) => {
      if (active) setNetwork({ address, network: found });
    });

    return () => {
      active = false;
    };
  }, [address]);

  const recheckFunding = useCallback(() => {
    if (!address) return;

    void accountExists(address).then((exists) => {
      if (exists !== undefined) setFunded({ address, exists });
    });
  }, [address]);

  const networkState = networkStep(address, network);

  const fundedState: StepState =
    address && funded?.address === address
      ? funded.exists
        ? "done"
        : "pending"
      : "unknown";

  return (
    <div className={cn("space-y-3", className)}>
      <h2 className="text-sm font-medium">Before you connect</h2>

      <ol className="space-y-2.5">
        <Step
          index={1}
          state={installed}
          title="Install a Stellar wallet"
          info={
            <p>
              qdit signs you in with a Stellar wallet extension, and the same wallet
              signs your proofs. Varial (formerly Freighter) is the usual choice.
            </p>
          }
        >
          {installed === "done" ? (
            "Found in this browser."
          ) : (
            <>
              Install{" "}
              <a
                className="underline underline-offset-2"
                href="https://varialwallet.com/"
                target="_blank"
                rel="noreferrer noopener"
              >
                Varial
              </a>{" "}
              (formerly Freighter), then reload this page.
            </>
          )}
        </Step>

        <Step
          index={2}
          state={networkState}
          title={`Switch it to ${NETWORK_LABELS[APP_NETWORK]}`}
          info={
            <p>
              qdit runs on {NETWORK_LABELS[APP_NETWORK]}. Wallets ship set to Mainnet,
              where this app&apos;s contract does not exist.
            </p>
          }
        >
          {networkState === "pending"
            ? `Your wallet is on ${network?.network ? NETWORK_LABELS[network.network] : "another network"}. Nothing works until it is on ${NETWORK_LABELS[APP_NETWORK]}.`
            : networkState === "done"
              ? `Your wallet is on ${NETWORK_LABELS[APP_NETWORK]}.`
              : "Wallets start on Mainnet."}
        </Step>

        <Step
          index={3}
          state={fundedState}
          title="Fund your account"
          info={
            <p>
              A brand-new account holds nothing until it is funded, and anchoring a
              milestone costs a fee.
              {APP_NETWORK === "testnet" ? " Friendbot hands out test XLM for free." : null}
            </p>
          }
        >
          {fundedState === "done" ? (
            "Your account can pay fees."
          ) : address ? (
            APP_NETWORK === "testnet" ? (
              <FundTestnetButton address={address} onFunded={recheckFunding} />
            ) : (
              "Send it some XLM before anchoring."
            )
          ) : (
            "We help you fund it after you sign in."
          )}
        </Step>
      </ol>
    </div>
  );
}

/**
 * One step. The marker carries the state so the text never has to — a done step
 * says what is true, a pending one says what to do, and neither shouts.
 */
function Step({
  index,
  state,
  title,
  info,
  children,
}: {
  index: number;
  state: StepState;
  title: string;
  /** Why the step exists, behind an ⓘ beside the title. */
  info?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <li data-state={state} className="flex gap-3">
      <span
        aria-hidden
        className={cn(
          "transition-qdit mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium",
          state === "done"
            ? "border-success/40 bg-success/15 text-success"
            : "border-border-strong text-muted-foreground",
        )}
      >
        {state === "done" ? <ICON.ready className="size-3" /> : index}
      </span>

      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-1 text-sm leading-5">
          <p>
            {title}
            {state === "done" ? <span className="sr-only"> — done</span> : null}
          </p>
          {info ? <InfoBubble label={title}>{info}</InfoBubble> : null}
        </div>
        <div className="text-xs leading-5 text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}
