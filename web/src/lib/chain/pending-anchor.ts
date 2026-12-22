import type { AnchorAction } from "@/lib/chain/actions";
import { NETWORK_PASSPHRASE, isTxHash, type StellarNetwork } from "@/lib/stellar";

/**
 * An anchor that was sent and has no recorded result yet, kept in this browser
 * so the milestone's page can look it up after a reload. It is saved before
 * the send, so a lost answer doesn't lose the transaction. The hash is only a
 * pointer: `reconcileMilestoneAnchor` reads the transaction from the ledger.
 *
 * shortcut: localStorage is lost on another device, move it to a table when a
 * migration is allowed.
 */
export type PendingAnchor = {
  milestoneId: string;
  action: AnchorAction;
  network: StellarNetwork;
  txHash: string;
  proofHash: string | null;
  signer: string;
  savedAt: number;
};

/** A signed anchor expires 5 minutes after it is built, so past this it can't land any more. */
const GIVE_UP_MS = 10 * 60_000;

const CHANGE_EVENT = "qdit:pending-anchor";
const keyFor = (milestoneId: string) => `qdit:pending-anchor:${milestoneId}`;
/** Stands in where the browser refuses storage, for as long as the page lives. */
const memory = new Map<string, string>();

export function savePendingAnchor(pending: PendingAnchor): void {
  const key = keyFor(pending.milestoneId);
  const raw = JSON.stringify(pending);
  try {
    window.localStorage.setItem(key, raw);
  } catch {
    memory.set(key, raw);
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Forgets `txHash`, and only that one: another tab may have sent a newer transaction. */
export function clearPendingAnchor(milestoneId: string, txHash: string): void {
  const raw = readPendingAnchor(milestoneId);
  if (!raw?.includes(txHash)) return;
  const key = keyFor(milestoneId);
  memory.delete(key);
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage refused: nothing was stored there.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The stored text, unparsed, so `useSyncExternalStore` gets a stable snapshot. */
export function readPendingAnchor(milestoneId: string): string | null {
  const key = keyFor(milestoneId);
  try {
    return window.localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

/** Null for anything that isn't an anchor of this milestone on this network. */
export function parsePendingAnchor(
  raw: string | null,
  milestoneId: string,
  network: StellarNetwork,
): PendingAnchor | null {
  if (!raw) return null;
  try {
    const held = JSON.parse(raw) as PendingAnchor;
    const usable =
      held.milestoneId === milestoneId &&
      held.network === network &&
      ["submit", "approve", "reject"].includes(held.action) &&
      typeof held.txHash === "string" &&
      isTxHash(held.txHash) &&
      typeof held.signer === "string";
    return usable
      ? { ...held, proofHash: held.proofHash ?? null, savedAt: Number(held.savedAt) || 0 }
      : null;
  } catch {
    return null;
  }
}

/** Too old to still land. Ask only after the ledger said it doesn't have it. */
export function hasExpired(pending: PendingAnchor): boolean {
  return Date.now() - pending.savedAt > GIVE_UP_MS;
}

export function subscribePendingAnchor(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

/** The hash the network will know a signed transaction by, worked out before it is sent. */
export async function signedTxHash(signedXdr: string, network: StellarNetwork): Promise<string> {
  // Imported here so a page that only lists milestones doesn't load the SDK.
  const { TransactionBuilder } = await import("@stellar/stellar-sdk");
  const hash: Uint8Array = TransactionBuilder.fromXDR(signedXdr, NETWORK_PASSPHRASE[network]).hash();
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
