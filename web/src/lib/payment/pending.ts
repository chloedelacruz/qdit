import type { StellarNetwork } from "@/lib/stellar";

/**
 * A signed payment whose outcome is not known yet, kept in this browser.
 *
 * Written before the payment is submitted and removed only when the ledger has
 * answered, so a reload, a closed tab or a lost connection cannot forget a
 * payment that may already be on its way. The signed envelope is what is kept:
 * it names its own hash and expiry, and resubmitting it could never pay twice.
 */
export type PendingPayment = {
  signedXdr: string;
  destination: string;
  amount: string;
  created: boolean;
  /** Null until the server has answered at least once. */
  txHash: string | null;
};

const listeners = new Set<() => void>();
/** Used only where the browser refuses localStorage: survives no reload, but blocks a second send. */
const memory = new Map<string, string>();

function keyFor(address: string, network: StellarNetwork): string {
  return `qdit:pending-payment:v1:${network}:${address}`;
}

/** The stored text. A string, so `useSyncExternalStore` can compare snapshots. */
export function readPending(address: string, network: StellarNetwork): string | null {
  const key = keyFor(address, network);
  try {
    return memory.get(key) ?? localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

export function parsePending(raw: string | null): PendingPayment | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingPayment> | null;
    if (
      typeof value?.signedXdr !== "string" ||
      typeof value.destination !== "string" ||
      typeof value.amount !== "string"
    ) {
      return null;
    }
    return {
      signedXdr: value.signedXdr,
      destination: value.destination,
      amount: value.amount,
      created: value.created === true,
      txHash: typeof value.txHash === "string" ? value.txHash : null,
    };
  } catch {
    return null;
  }
}

export function savePending(
  address: string,
  network: StellarNetwork,
  payment: PendingPayment | null,
): void {
  const key = keyFor(address, network);
  memory.delete(key);
  try {
    if (payment) localStorage.setItem(key, JSON.stringify(payment));
    else localStorage.removeItem(key);
  } catch {
    if (payment) memory.set(key, JSON.stringify(payment));
  }
  for (const listener of listeners) listener();
}

/** True while `signedXdr` is still the payment being waited for: another tab may have settled it. */
export function isStillPending(
  address: string,
  network: StellarNetwork,
  signedXdr: string,
): boolean {
  return parsePending(readPending(address, network))?.signedXdr === signedXdr;
}

/** Also hears other tabs, through the `storage` event. */
export function subscribePending(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
