# Month 2, Week 3: batch anchoring from the app

QDIT-95 (WP-4.10, epic QDIT-77). Run on 2026-12-28, 10:27 to 10:31 UTC, on branch
`wp-4.10-week-3` at `3714885`.

**Every step of the batch walkthrough passed.** Ten approved milestones were anchored from the
app in one transaction, and all ten inclusion proofs were verified against the root the contract
stores.

## How it was run

- **Scripted wallets signed everything.** `scripts/self-run.sh batch` drove a real browser with a
  stand-in for the Hana wallet, holding a throwaway Testnet key per person. No person clicked
  through it, and no real wallet extension was used.
- **The app ran locally, not on qdit.app.** It was a production build with a local database. v2
  is still off on qdit.app.
- **The transactions are real**, on Stellar Testnet.

## The batch

| | |
| --- | --- |
| Transaction | [`98ff2304081aba53f56f9970c8640154cc191fe16a438993517c9e54401ac616`](https://stellar.expert/explorer/testnet/tx/98ff2304081aba53f56f9970c8640154cc191fe16a438993517c9e54401ac616), ledger 6486035 |
| Contract | [`CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB`](https://stellar.expert/explorer/testnet/contract/CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB) |
| Batch id | `batch-d74b66cd-0212-4ec5-9fcf-e98f9b93f393` |
| Milestones | 10 |
| Merkle root | `0a06f55bbefe02310e60f1589526e2a8d51bcb4c3dd0388cb212678e15516f92` |
| Signed by, a Submitter | [`GDR4RDNQ…LERX3M`](https://stellar.expert/explorer/testnet/account/GDR4RDNQM4EA4ETIBD62E43FRXMBOQN2KV3TVOHYCRG5RKN6TRLERX3M) |
| Milestones approved by | [`GCNBSLXI…LPIRXT`](https://stellar.expert/explorer/testnet/account/GCNBSLXI4BV3TNEOYDC4K2JTXIURFPPJGUJ6H5UOE3UAU3A4T2LPIRXT) |

The ids of the project and its milestones are in [`run-v2-batch.json`](./run-v2-batch.json).

## Steps

The expected results are assertions in `web/integration/self-run/v2-batch.spec.ts`: a run that
doesn't meet one fails.

| Step | Expected | Outcome |
| --- | --- | --- |
| Ten milestones submitted by one person and approved by another | 20 transactions, all ten eligible | Pass |
| The owner, an Approver on chain, tries to batch | Refused before signing, with the reason | Pass: [refused](./screenshots/01-approver-refused.png) |
| The submitter opens the batch | All ten listed before signing | Pass: [the list](./screenshots/02-confirm-the-list.png) |
| The batch is sent, and the server's answer is dropped on purpose | The page finds the batch by itself; Horizon shows one `anchor_batch`, not two | Pass: [recovered](./screenshots/03-batch-recovered.png) |
| A signed-out visitor asks for a proof while the project is private | Not found | Pass |
| The same after publishing | The page shows the batch, and all ten files download | Pass: [public page](./screenshots/04-public-proof.png) |
| Each file checked with `@qdit/verify` | Valid, with the root confirmed on chain, ten out of ten | Pass: [output](./verify-output.json) |
| `/verify`, signed out, given a proof file | Verified | Pass: [accepted](./screenshots/05-verify-accepts.png) |
| `/verify` given the same file with its proof hash changed | Not valid, with the reasons, and none of its claims shown | Pass: [refused](./screenshots/06-verify-refuses-tampered.png) |
| `/verify` given a transaction hash | Works as before | Pass |
| `/verify` at 375 px wide, file chosen by keyboard | Verified, no sideways scrolling | Pass: [phone](./screenshots/07-verify-on-a-phone.png) |

## Check it yourself

The ten files are in [`proofs`](./proofs), exactly as downloaded:

```sh
npx @qdit/verify proof docs/evidence/month-2-week-3/proofs/f7975967-b3a8-4161-a3ef-1cfcd1f62d00.json
```

## The other flows

| Flow | Outcome |
| --- | --- |
| v1 flow with v2 **on** | Pass: [proof page](./screenshots/v1-proof-with-v2-on.png) |
| v1 flow with v2 **off** (`scripts/self-run.sh v1`) | Pass: [proof page](./screenshots/v1-proof-with-v2-off.png) |
| `v2-approvals` | Passed, then failed twice, then passed |
| `v2-batch`, a second time | Pass: [`d8e266cb…864050`](https://stellar.expert/explorer/testnet/tx/d8e266cba2173aaa6a40cb12836415655823c0ffe3af3137e35e4821eb864050) |
| `v2-flow`, threshold 1 | Pass |
| `v2-flow`, 2 of 3 | Failed once, then passed |

Every flow passed on this code, but not every time. None of the three failures was in the batch
flow or in code this week changed:

- `v2-flow`, 2 of 3: the public Testnet RPC refused a read of the roster (`preflight queue full;
  retry later`). The app said it could not read the roster and to reload. The test doesn't reload.
- `v2-approvals`, first failure: the test signed up several accounts within a minute and met the
  app's own limit ("Too many attempts. Wait a minute and try again.").
- `v2-approvals`, second failure: the public Testnet RPC did not answer within 5 seconds. The
  public page said the approvals were unchecked, as designed.

## Event archive

The v2 events of these runs were captured on 2026-12-28 at 10:44:13 and 10:59:34 UTC, ledgers
6485882 to 6486382, in [`event-archive`](../event-archive/README.md).
