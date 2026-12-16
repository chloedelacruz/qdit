// archive: save milestone_proof_v2 events to a file before the RPC drops them.
//
// Soroban RPC keeps events for about 7 days on testnet. Each run continues from
// the last saved ledger, so running it more often than that keeps a whole
// history. Events are saved as the raw XDR the RPC served. Ledgers that were
// already gone are recorded as a gap, never skipped silently.

import { createHash } from "node:crypto";
import { rpc } from "@stellar/stellar-sdk";
import { NETWORK, VerifyError } from "./chain.ts";
import { KNOWN_V2_DEPLOY_LEDGERS, openEvents, readEvents, type ReplayOptions } from "./replay.ts";

export const ARCHIVE_FORMAT = "qdit-event-archive/v1";

/** One contract event as the RPC served it; topics and value are base64 XDR. */
export interface ArchivedEvent {
  /** RPC event id; sorts in chain order. */
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  topic: string[];
  value: string;
}

export interface LedgerRange {
  fromLedger: number;
  /** Inclusive. */
  toLedger: number;
}

export interface EventArchive {
  format: typeof ARCHIVE_FORMAT;
  network: typeof NETWORK;
  contractId: string;
  /** One entry per run that read new ledgers, oldest first. */
  captures: (LedgerRange & { capturedAt: string; eventCount: number })[];
  /** Ledgers no capture covers: the RPC had already dropped them. */
  gaps: LedgerRange[];
  events: ArchivedEvent[];
  /**
   * SHA-256, in hex, of this object as compact JSON without this field. It
   * catches a damaged or hand-edited file. It is not a signature: whoever
   * changes the file can recompute it.
   */
  checksum: string;
}

export interface ArchiveOptions extends Omit<ReplayOptions, "endLedger"> {
  /** The archive to continue. Omit it for a first capture. */
  previous?: EventArchive;
}

function checksum(archive: Omit<EventArchive, "checksum">): string {
  const body: Partial<EventArchive> = { ...archive };
  delete body.checksum;
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

/** Parse an archive file. Throws {@link VerifyError} when it isn't one, or its checksum doesn't match. */
export function parseArchive(text: string): EventArchive {
  let a: EventArchive;
  try {
    a = JSON.parse(text) as EventArchive;
  } catch (cause) {
    throw new VerifyError("BAD_INPUT", "the archive is not JSON", { cause });
  }
  if (a?.format !== ARCHIVE_FORMAT) throw new VerifyError("BAD_INPUT", `not a ${ARCHIVE_FORMAT} file`);
  if (a.checksum !== checksum(a)) {
    throw new VerifyError("BAD_INPUT", "the archive's checksum doesn't match its contents: it was damaged or edited");
  }
  return a;
}

/**
 * Read every event since `previous`, or since the deploy ledger on a first
 * capture, and return the extended archive. `previous` is not changed, and is
 * returned as it is when no ledger has closed since.
 */
export async function archiveEvents(options: ArchiveOptions): Promise<EventArchive> {
  const { contractId, previous } = options;
  if (previous && previous.contractId !== contractId) {
    throw new VerifyError("WRONG_CONTRACT", `the archive is for contract ${previous.contractId}, not ${contractId}`);
  }
  if (previous && options.startLedger !== undefined) {
    throw new VerifyError("BAD_INPUT", "startLedger is only for a first capture; this archive continues from its last ledger");
  }
  const { server, oldest, latest } = await openEvents(options);
  const last = previous?.captures.at(-1)?.toLedger;
  const wanted = last !== undefined ? last + 1 : (options.startLedger ?? KNOWN_V2_DEPLOY_LEDGERS[contractId]);
  if (wanted === undefined || !Number.isSafeInteger(wanted) || wanted < 1) {
    throw new VerifyError("BAD_INPUT", `startLedger is required for ${contractId}, which has no known deploy ledger`);
  }
  if (wanted > latest) {
    if (previous) return previous;
    throw new VerifyError("BAD_INPUT", `startLedger ${wanted} is after the latest ledger ${latest}`);
  }
  const range = { fromLedger: Math.max(wanted, oldest), toLedger: latest };
  const events = (await readEvents(server, contractId, range.fromLedger, range.toLedger, options.pageLimit)).map(encode);

  const body = {
    format: ARCHIVE_FORMAT,
    network: NETWORK,
    contractId,
    captures: [...(previous?.captures ?? []), { ...range, capturedAt: new Date().toISOString(), eventCount: events.length }],
    gaps: [...(previous?.gaps ?? []), ...(wanted < oldest ? [{ fromLedger: wanted, toLedger: oldest - 1 }] : [])],
    events: [...(previous?.events ?? []), ...events],
  } satisfies Omit<EventArchive, "checksum">;
  return { ...body, checksum: checksum(body) };
}

function encode(e: rpc.Api.EventResponse): ArchivedEvent {
  return {
    id: e.id,
    ledger: e.ledger,
    ledgerClosedAt: e.ledgerClosedAt,
    txHash: e.txHash,
    topic: e.topic.map((t) => t.toXDR("base64")),
    value: e.value.toXDR("base64"),
  };
}
