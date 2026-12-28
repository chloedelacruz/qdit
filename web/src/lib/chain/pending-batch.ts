import type { BatchLeaf } from "@/lib/chain/batch-actions";
import { isTxHash } from "@/lib/stellar";

/**
 * A batch that was sent and isn't recorded yet, kept in this browser with the
 * leaves its proofs are rebuilt from. `reconcileMilestoneBatch` checks both
 * against the ledger.
 *
 * shortcut: localStorage is lost on another device, where the same milestones
 * can be anchored again as a new batch. Move it to a table if that happens.
 */
export type PendingBatch = { txHash: string; leaves: BatchLeaf[]; savedAt: number };

/** A signed batch expires 5 minutes after it is built, so past this it can't land any more. */
const GIVE_UP_MS = 10 * 60_000;

const CHANGE_EVENT = "qdit:pending-batch";
const keyFor = (projectId: string) => `qdit:pending-batch:${projectId}`;
/** Stands in where the browser refuses storage, for as long as the page lives. */
const memory = new Map<string, string>();

export function savePendingBatch(projectId: string, txHash: string, leaves: BatchLeaf[]): void {
  const key = keyFor(projectId);
  const raw = JSON.stringify({ txHash, leaves, savedAt: Date.now() });
  try {
    window.localStorage.setItem(key, raw);
  } catch {
    memory.set(key, raw);
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Forgets `txHash`, and only that one: another tab may have sent a newer batch. */
export function clearPendingBatch(projectId: string, txHash: string): void {
  if (!readPendingBatch(projectId)?.includes(txHash)) return;
  const key = keyFor(projectId);
  memory.delete(key);
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage refused: nothing was stored there.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The stored text, unparsed, so `useSyncExternalStore` gets a stable snapshot. */
export function readPendingBatch(projectId: string): string | null {
  const key = keyFor(projectId);
  try {
    return window.localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

export function parsePendingBatch(raw: string | null): PendingBatch | null {
  if (!raw) return null;
  try {
    const { txHash, leaves, savedAt } = JSON.parse(raw) as PendingBatch;
    if (typeof txHash !== "string" || !isTxHash(txHash) || !Array.isArray(leaves)) return null;
    return { txHash, leaves, savedAt: Number(savedAt) || 0 };
  } catch {
    return null;
  }
}

/** Too old to still land. Ask only after the ledger said it doesn't have it. */
export function hasExpired(pending: PendingBatch): boolean {
  return Date.now() - pending.savedAt > GIVE_UP_MS;
}

export function subscribePendingBatch(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}
