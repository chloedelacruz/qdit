import assert from "node:assert/strict";
import { test } from "node:test";
import { archiveEvents, parseArchive, type EventArchive, type EventRpcLike } from "../src/index.ts";
import { CLONE_ID, CONTRACT_ID, FakeChain, addr } from "./fake-rpc.ts";

const server = (c: FakeChain) => c.rpc() as EventRpcLike;
const ids = (a: EventArchive) => a.events.map((e) => e.id);

function chain(): FakeChain {
  const c = new FakeChain(); // ledger 1000, one ledger per event
  c.create("p1", addr(1), 1);
  c.addMember("p1", addr(2), "Submitter");
  c.addMember("p1", addr(3), "Approver");
  return c;
}

const first = (c: FakeChain) => archiveEvents({ contractId: CONTRACT_ID, server: server(c), startLedger: 1001, pageLimit: 2 });

test("first capture: every event as raw XDR, with its range, and it survives a round trip", async () => {
  const c = chain();
  const a = await first(c);
  assert.deepEqual(ids(a), c.events.map((e) => e.id));
  assert.equal(a.events[0]!.value, c.events[0]!.value.toXDR("base64"));
  assert.deepEqual(a.events[0]!.topic, c.events[0]!.topic.map((t) => t.toXDR("base64")));
  assert.deepEqual(a.gaps, []);
  const { capturedAt, ...capture } = a.captures[0]!;
  assert.deepEqual(capture, { fromLedger: 1001, toLedger: 1003, eventCount: 3 });
  assert.ok(!Number.isNaN(Date.parse(capturedAt)));
  assert.deepEqual(parseArchive(JSON.stringify(a, null, 2)), a);
});

test("first capture of a known deployment records what the RPC had already dropped", async () => {
  const c = chain();
  c.ledger = 6_000_000;
  c.oldestLedger = 5_999_990;
  const a = await archiveEvents({ contractId: CONTRACT_ID, server: server(c) });
  assert.deepEqual(a.gaps, [{ fromLedger: 5_728_090, toLedger: 5_999_989 }]);
  assert.equal(a.captures[0]!.fromLedger, 5_999_990);
});

test("continued capture: starts at the next ledger and adds only new events", async () => {
  const c = chain();
  const a = await first(c);
  c.setThreshold("p1", 1);
  const b = await archiveEvents({ contractId: CONTRACT_ID, server: server(c), previous: a });
  assert.deepEqual(ids(b), c.events.map((e) => e.id));
  assert.equal(b.captures.length, 2);
  assert.equal(b.captures[1]!.fromLedger, 1004);
  assert.deepEqual(b.gaps, []);
  assert.equal(a.events.length, 3, "the previous archive is not changed");
});

test("running twice in a row adds nothing", async () => {
  const c = chain();
  const a = await first(c);
  assert.equal(await archiveEvents({ contractId: CONTRACT_ID, server: server(c), previous: a }), a);
  // Ledgers closed, but with no events in them: a new range, no duplicates.
  c.ledger += 5;
  const b = await archiveEvents({ contractId: CONTRACT_ID, server: server(c), previous: a });
  assert.deepEqual(ids(b), ids(a));
  assert.equal(b.captures[1]!.eventCount, 0);
});

test("a gap: ledgers lost between two captures are recorded", async () => {
  const c = chain();
  const a = await first(c);
  c.setThreshold("p1", 1); // ledger 1004, lost
  c.ledger = 1020;
  c.oldestLedger = 1010;
  c.transfer("p1", addr(6)); // ledger 1021, kept
  const b = await archiveEvents({ contractId: CONTRACT_ID, server: server(c), previous: a });
  assert.deepEqual(b.gaps, [{ fromLedger: 1004, toLedger: 1009 }]);
  assert.deepEqual(b.events.map((e) => e.ledger), [1001, 1002, 1003, 1021]);
});

test("a changed file, another format and another contract are refused", async () => {
  const c = chain();
  const a = await first(c);
  const edited = structuredClone(a);
  edited.events.pop();
  assert.throws(() => parseArchive(JSON.stringify(edited)), /checksum/);
  assert.throws(() => parseArchive("{}"), /not a qdit-event-archive/);
  assert.throws(() => parseArchive("null"), /not a qdit-event-archive/);
  assert.throws(() => parseArchive("{"), /not JSON/);
  await assert.rejects(
    archiveEvents({ contractId: CLONE_ID, trustedContracts: [CLONE_ID], server: server(c), previous: a }),
    { code: "WRONG_CONTRACT" },
  );
  await assert.rejects(archiveEvents({ contractId: CONTRACT_ID, server: server(c), previous: a, startLedger: 1001 }), {
    code: "BAD_INPUT",
  });
});
