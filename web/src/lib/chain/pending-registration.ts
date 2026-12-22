import type { ChainVersion } from "@/lib/chain/client";
import { isTxHash } from "@/lib/stellar";

/**
 * A registration that was sent but not confirmed in time, kept in this browser
 * so its owner can check it later. The hash is only a pointer:
 * `reconcileProjectRegistration` reads the transaction itself from the ledger.
 *
 * shortcut: localStorage is lost on another device, move it to a projects
 * column when a migration is allowed.
 */
export type PendingRegistration = { txHash: string; version: ChainVersion; savedAt: number };

/** What the server says when the contract has a project qdit holds no transaction for. */
export const ALREADY_ON_CHAIN =
  "This project is already registered on chain, but qdit didn't record that transaction. Registering again can't fix it. If you registered from another browser, open this page there and press Check status.";

/** A signed registration expires 5 minutes after it is built, so past this it can't land any more. */
const GIVE_UP_MS = 10 * 60_000;

const CHANGE_EVENT = "qdit:pending-registration";
const keyFor = (projectId: string) => `qdit:pending-registration:${projectId}`;
/** Stands in where the browser refuses storage, for as long as the page lives. */
const memory = new Map<string, string>();

export function savePendingRegistration(projectId: string, txHash: string, version: ChainVersion): void {
  const key = keyFor(projectId);
  const raw = JSON.stringify({ txHash, version, savedAt: Date.now() });
  memory.set(key, raw);
  try {
    window.localStorage.setItem(key, raw);
  } catch {
    // Storage refused: `memory` has it.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function clearPendingRegistration(projectId: string): void {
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
export function readPendingRegistration(projectId: string): string | null {
  const key = keyFor(projectId);
  try {
    return window.localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

export function parsePendingRegistration(raw: string | null): PendingRegistration | null {
  if (!raw) return null;
  try {
    const { txHash, version, savedAt } = JSON.parse(raw) as Record<string, unknown>;
    if (typeof txHash !== "string" || !isTxHash(txHash)) return null;
    return { txHash, version: version === 2 ? 2 : 1, savedAt: Number(savedAt) || 0 };
  } catch {
    return null;
  }
}

/** Too old to still land. Ask only after the ledger said it doesn't have it. */
export function hasExpired(pending: PendingRegistration): boolean {
  return Date.now() - pending.savedAt > GIVE_UP_MS;
}

export function subscribePendingRegistration(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}
