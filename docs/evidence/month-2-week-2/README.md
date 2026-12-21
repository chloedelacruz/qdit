# Month 2, Week 2: M-of-N approval through `milestone_proof_v2`

QDIT-90 (WP-4.10, epic QDIT-76). Run on 2026-12-21, 03:25 to 03:27 UTC, on branch
`wp-4.10-week-2` at `18d5539`. Only the local database ports in `scripts/self-run.sh` differed
from that commit, because another local stack held the usual ones.

**Every step passed.** On a project that needs 2 of 3 approvals, one milestone was approved by
two approvers from the app, one was rejected and resubmitted, and an approval signed before a
resubmission was refused on chain with `ProofMismatch`.

## How it was run

- **Scripted wallets signed everything.** `scripts/self-run.sh` drove a real browser with a
  stand-in for the Hana wallet, holding a throwaway Testnet key per person. No person clicked
  through it, and no real wallet extension was used.
- **The app ran locally, not on qdit.app.** It was a production build with a local database. v2
  is still off on qdit.app.
- **The transactions are real**, on Stellar Testnet, and open on Stellar Expert below.

Contract: [`CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB`](https://stellar.expert/explorer/testnet/contract/CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB)

## Steps

The expected results are assertions in `web/integration/self-run/v2-approvals.spec.ts`: a run
that doesn't meet one fails.

| Step | Expected | Outcome |
| --- | --- | --- |
| A: the submitter anchors, an approver opens it | "0 of 2 approvals", everyone still to sign listed by name, "Your turn" for that approver | Pass: [your turn](./screenshots/01-a-your-turn.png) |
| A: first approval | Recorded as "1 of 2"; the milestone stays open for the others | Pass: [1 of 2](./screenshots/02-a-one-of-two.png) |
| A: second approval, by another approver | "2 of 2", approved on chain; the public proof page says so | Pass: [2 of 2](./screenshots/03-a-two-of-two.png), [public proof](./screenshots/04-a-public-proof.png) |
| B: an approver rejects, the submitter resubmits | Before signing, the app says version 1 is replaced as version 2 | Pass: [notice](./screenshots/05-resubmit-notice.png), [resubmitted](./screenshots/06-b-resubmitted.png) |
| C: an approval is prepared on version 1 | The dialog shows the proof hash the approver reviewed | Pass: [prepared](./screenshots/07-c-approval-prepared.png) |
| C: meanwhile the submitter edits the milestone and resubmits | The same replacement notice | Pass: [notice](./screenshots/08-resubmit-notice.png) |
| C: the approver signs the prepared approval | It fails on chain; the app says the milestone changed, offers "Load the new version", and records nothing | Pass: [refused](./screenshots/09-c-stale-refused.png) |
| Horizon, for every account | Exactly one failed `approve_milestone`, the one from C | Pass |
| v1 flow with v2 **on** | Register, submit and approve on the v1 contract as before | Pass: [proof page](./screenshots/v1-proof-with-v2-on.png) |
| v1 flow with v2 **off** (`scripts/self-run.sh v1`) | The same, with no v2 choice shown | Pass, run separately, finished at 03:31 UTC: [proof page](./screenshots/v1-proof-with-v2-off.png) |

The failure in C was read back from Soroban RPC: its diagnostic event is contract error
`{"type":"contract","code":12}`, which is `ProofMismatch` in
`contracts/milestone_proof_v2/src/errors.rs`.

## Transactions

Read back from Horizon, not from qdit. The full list, including the four `add_member` calls,
is in [`run-v2-approvals.json`](./run-v2-approvals.json).

Project `approvals-1797823495731`. People, by the role they hold on chain:

- Owner and Approver: [`GBOERJIN…F6QWCN`](https://stellar.expert/explorer/testnet/account/GBOERJINLEFIPUW737RLICNEMDGML2NKHLYEQBTYAY2FIZPSFAF6QWCN)
- Approver 2: [`GDCCXKGA…L63VHE`](https://stellar.expert/explorer/testnet/account/GDCCXKGAB4AZ7EVWC2BCAMIKIBOGAAMAGQN67ZQWZKSJL562F5L63VHE)
- Approver 3: [`GDMJUDF7…B3GSPR`](https://stellar.expert/explorer/testnet/account/GDMJUDF7GEPDMY3KIFEGPXNK2EG55LNAS7DRYTUSWAU3BQQN6IB3GSPR)
- Submitter: [`GCQYADQN…AOBVCJ`](https://stellar.expert/explorer/testnet/account/GCQYADQNKRPWJKO7W4IGAUBBS54F4IXEAMPH6HUSRSP7GJR7IVAOBVCJ)

### Setup

| Call | Transaction | Ledger |
| --- | --- | ---: |
| `create_project` | [`84c55168…aaad1f`](https://stellar.expert/explorer/testnet/tx/84c55168d5703e32fd898bc8ae87784887db1c6d8d5a27a320e9060c5daaad1f) | 6359969 |
| `set_threshold` 2 | [`05a08b8a…9a49ba`](https://stellar.expert/explorer/testnet/tx/05a08b8ab331fca05090c44e736434932e390df028fa67ce1ee7bb545f9a49ba) | 6359975 |

### A: approved 2 of 2

Milestone `59c64662-5315-42b0-a413-7fe044d38aca`. Both approvals name the hash that was
submitted, `86da41b4dca2ef405e07ff3752dba35258f7bda09c5a2b88b7abaf2d31e3d6ef`.

| Call | By | Transaction | Ledger |
| --- | --- | --- | ---: |
| `submit_milestone_proof` | Submitter | [`e792d1ea…414865`](https://stellar.expert/explorer/testnet/tx/e792d1ead3b1652db554df3dba5b9a571adcad817203606a1d5f30e566414865) | 6359977 |
| `approve_milestone`, 1 of 2 | Approver 2 | [`2770792c…fedac27`](https://stellar.expert/explorer/testnet/tx/2770792c48eecd4a7debf5dac0230545162c385b5219c70558492af93fedac27) | 6359978 |
| `approve_milestone`, 2 of 2 | Approver 3 | [`6486a31b…a864ca`](https://stellar.expert/explorer/testnet/tx/6486a31bdc096335d8fa2c9cbd23be2a26acd217f28ed3715296f4aa13a864ca) | 6359980 |

### B: rejected, then resubmitted

Milestone `89950580-aaa1-4af3-9127-fc455f658550`, hash
`8a0e8fc1bd423a94db65a79a63eaca61e5eb105381819f60f07bffc6ef718f31`. The content didn't change,
so the resubmission carries the same hash as version 2.

| Call | By | Transaction | Ledger |
| --- | --- | --- | ---: |
| `submit_milestone_proof`, version 1 | Submitter | [`3424eb7b…30aadc`](https://stellar.expert/explorer/testnet/tx/3424eb7b2f4da16dac3eb0e8c1af591d94f15a083feda84dec5806d9e330aadc) | 6359982 |
| `reject_milestone` | Approver 2 | [`60e85814…5ea06`](https://stellar.expert/explorer/testnet/tx/60e85814e55d06162a78485a80a33f6e6c922126aaf93bd9478c342f17d5ea06) | 6359984 |
| `submit_milestone_proof`, version 2 | Submitter | [`f93870db…db3`](https://stellar.expert/explorer/testnet/tx/f93870db592893e693711a9fe68daa8413a43e0541f7ebf6027a9413bef03db3) | 6359985 |

### C: a stale approval refused with `ProofMismatch`

Milestone `64260d0d-85dd-444d-8043-70f1d24b7836`.

| Call | By | Hash it names | Transaction | Ledger | Result |
| --- | --- | --- | --- | ---: | --- |
| `submit_milestone_proof`, version 1 | Submitter | `f441e2ed…b231613c` | [`5a474a7d…84332b`](https://stellar.expert/explorer/testnet/tx/5a474a7dc66155e1de6d472e609d377e2ca9fab427993a94b3ba4cff2f84332b) | 6359987 | Success |
| `submit_milestone_proof`, version 2, after an edit | Submitter | `05426536…a16a1402` | [`ebded616…ddb5f0a`](https://stellar.expert/explorer/testnet/tx/ebded616c18d7d37aec9abf03e01abceda3018540c215dd1489edc559ddb5f0a) | 6359989 | Success |
| `approve_milestone`, prepared on version 1 | Approver 2 | `f441e2ed…b231613c` | [`de63bb89…3ea087c6`](https://stellar.expert/explorer/testnet/tx/de63bb897448595d4a5cc5255baa3d4c1844a659aaa76d6eac9d0e9f3ea087c6) | 6359990 | Failed: `ProofMismatch` (#12) |

## Event archive

The v2 events of this run were captured on 2026-12-21 at 03:29:46 UTC, ledgers 6359539 to
6360025, in [`event-archive`](../event-archive/README.md). The failed approval emitted no event.
