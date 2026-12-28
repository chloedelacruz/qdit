# Event archive: `milestone_proof_v2`

Every event the v2 contract emits on Stellar Testnet, saved before the public RPC drops
it (after about 7 days). [`milestone_proof_v2.json`](./milestone_proof_v2.json) holds the
events as raw XDR, with the ledger range and time of each capture, the ledgers that could
not be captured, and a checksum.

Contract: [`CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB`](https://stellar.expert/explorer/testnet/contract/CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB)

## Capture

From the repository root, at least every 3 days until the sprint ends:

```sh
node packages/verify/src/cli.ts archive --out docs/evidence/event-archive/milestone_proof_v2.json
```

Add a row below and commit both files. `captured` in the output has the numbers.

| Captured (UTC) | Ledgers | New events |
| --- | --- | --- |
| 2026-12-16 04:37:37 | 6153480 to 6274439 | 0 |
| 2026-12-16 04:37:51 | 6274440 to 6274443 | 0 |
| 2026-12-16 08:03:11 | 6274444 to 6276907 | 24 |
| 2026-12-21 02:49:10 | 6276908 to 6359538 | 8 |
| 2026-12-21 03:29:46 | 6359539 to 6360025 | 71 |
| 2026-12-23 02:33:38 | 6360026 to 6393911 | 44 |
| 2026-12-28 10:17:49 | 6393912 to 6485881 | 0 |
| 2026-12-28 10:44:13 | 6485882 to 6486198 | 70 |
| 2026-12-28 10:59:34 | 6486199 to 6486382 | 55 |

The second run checks that a repeat continues from the next ledger. No v2 event was
emitted in the first two ranges. The third has the 8 projects registered on 2026-12-16: the
two in the [Week 1 walkthrough](../month-2-week-1/README.md), and 6 from earlier test runs.

## What is not here

Ledgers 5728090 (the deploy) to 6153479 had already left the RPC's window at the first
capture, so their events are not claimed. They are listed under `gaps` in the file. The
[November replay snapshot](../replay-snapshot.json) covers ledgers 5751719 to 5872678 of
that period.
