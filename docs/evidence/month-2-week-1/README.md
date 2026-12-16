# Month 2, Week 1: projects on `milestone_proof_v2`, set up from the app

QDIT-84 (WP-4.10). Run on 2026-12-16, 07:58 to 08:03 UTC, on `main` at `804d753`.

**Every step passed.** Two projects were registered on v2 from the app, one that needs 1
approval and one that needs 2 of 3. The v1 flow passed with v2 off and with v2 on.

## How it was run

- **Scripted wallets signed everything.** `scripts/self-run.sh` drove a real browser with a
  stand-in for the Hana wallet, holding a throwaway Testnet key per person. No person clicked
  through it, and no real wallet extension was used.
- **The app ran locally, not on qdit.app.** It was a production build of the merged code with a
  local database. v2 is still off on qdit.app.
- **The transactions are real**, on Stellar Testnet, and open on Stellar Expert below.

Contract: [`CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB`](https://stellar.expert/explorer/testnet/contract/CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB)

## Steps

The expected results are assertions in `web/integration/self-run/`: a run that doesn't meet one
fails.

| Step | Expected | Outcome |
| --- | --- | --- |
| Create a project with "Team approvals", then decline the second signature | Registered on v2 with threshold 1; the app says the owner isn't on the roster yet | Pass: [warning](./screenshots/02-second-signature-declined.png), [project page](./screenshots/03-registered-not-on-roster.png) |
| Finish later with **Add yourself** | 1 approver, 1 approval needed, and nothing higher offered | Pass: [roster](./screenshots/04-owner-on-roster.png) |
| Decline the first signature when creating a project | Nothing is created | Pass |
| Create it unregistered, then **Register on chain** with "Team approvals" | Registered on v2, owner on the roster | Pass: [dialog](./screenshots/05-register-team-approvals.png) |
| Add one Submitter and two more Approvers | 3 approvers, 1 submitter, each shown with their qdit role | Pass |
| Change approvals needed | 1, 2 and 3 of 3 offered, nothing above; set to 2 | Pass: [roster](./screenshots/06-two-of-three-roster.png) |
| Open the project as a member who isn't the owner | Same roster, nothing to sign | Pass |
| Open the public proof page signed out | "Approvals needed: 2 of 3" and all four addresses, read from the contract | Pass: [proof page](./screenshots/07-public-proof-roster.png) |
| v1 flow with v2 **off** | No v2 choice shown; register, submit and approve on the v1 contract; public proof Approved | Pass: [proof page](./screenshots/v1-proof-with-v2-off.png) |
| v1 flow with v2 **on** | The same, with "Just me" picked by default | Pass: [proof page](./screenshots/v1-proof-with-v2-on.png) |

## Transactions

Read back from Horizon, not from qdit.

### 1 approval needed

Project `588cb5ff-a911-4b6f-8365-0741b6f16c68`, owner [`GDFA3SB6…UPYO2A`](https://stellar.expert/explorer/testnet/account/GDFA3SB6PN2HYQPD5UDSCALD2IXPZAXAOXMNXZXM4S5PCUWG6GUPYO2A).

| # | Call | Transaction | Ledger |
| ---: | --- | --- | ---: |
| 1 | `create_project`, threshold 1 | [`d65edb90…7ab3af`](https://stellar.expert/explorer/testnet/tx/d65edb9083aa80e6c1dbd9d97a7b5d5e33a4e8d7405cb8985e43e87b937ab3af) | 6276889 |
| 2 | `add_member` the owner as Approver | [`7e44b588…4391b4`](https://stellar.expert/explorer/testnet/tx/7e44b5882ab791dcbca02879c84139f9ef87fed35093bd43d3a62158344391b4) | 6276891 |

The threshold was set by `create_project`. With one approver there is no other value to set, so
this project has no `set_threshold`.

### 2 of 3 approvals needed

Project `1c15a065-0037-4e1c-86de-05b02d9a49da`, owner [`GA3TB2GA…2HS54O`](https://stellar.expert/explorer/testnet/account/GA3TB2GACOT2YUQBVNJ3HIBEYH7MATDBN5DHI6XZZZQWGMFL7V2HS54O).

| # | Call | Transaction | Ledger |
| ---: | --- | --- | ---: |
| 1 | `create_project`, threshold 1 | [`6ce074af…24a440`](https://stellar.expert/explorer/testnet/tx/6ce074af89069c49e70df11247b7b143904ee56362fbc6dec408c3e73824a440) | 6276898 |
| 2 | `add_member` the owner as Approver | [`46f8335e…bae263`](https://stellar.expert/explorer/testnet/tx/46f8335ee4638a436b0133ffd44881fdff3df52cff9434dd3bd73c3ebebae263) | 6276899 |
| 3 | `add_member` [`GC5W5P5P…E6NMWY`](https://stellar.expert/explorer/testnet/account/GC5W5P5PALZ4LDVA6OV2ZEGORG3K6HAE62YOYHI4GZACEAXVGIE6NMWY) as Submitter | [`99276b66…30a39c`](https://stellar.expert/explorer/testnet/tx/99276b66aa6a0b9cacfdc0778cb06fc1ec8acb0dfb9fc2085c8c3a0b4430a39c) | 6276900 |
| 4 | `add_member` [`GCZLBIK6…QFGDG7`](https://stellar.expert/explorer/testnet/account/GCZLBIK6FCRSWK5YHISD7QVR3GYVCHSJ7IOEAZALMTJ6ZCRFQZQFGDG7) as Approver | [`076c52e0…da13ef`](https://stellar.expert/explorer/testnet/tx/076c52e0accc6bf9f55d34e10350c786fa9b9df41548f8a6f30732a264da13ef) | 6276901 |
| 5 | `add_member` [`GDTO5PFV…RG2SPD`](https://stellar.expert/explorer/testnet/account/GDTO5PFVHGR2LE42WLQOCRMN4WDY5UEI5AGGUJIOEVBJSJSU4DRG2SPD) as Approver | [`bcbcfa46…a61e4b`](https://stellar.expert/explorer/testnet/tx/bcbcfa46056ada85f2af2057084798b19787c68d8c7eecdb94787f4b38a61e4b) | 6276902 |
| 6 | `set_threshold` to 2 | [`d99d6240…25c2f6`](https://stellar.expert/explorer/testnet/tx/d99d62406662492f0167fdfc11a683986807c531f78a53b84562bf1a3725c2f6) | 6276904 |

### v1 regression

| v2 | Transactions |
| --- | --- |
| off | register [`a08abbd3…1f2d84`](https://stellar.expert/explorer/testnet/tx/a08abbd3ff12a7082e7cffc4e828d5f0fac1840c837339654b6af8590c1f2d84) · submit [`3d3c9340…9a9d93`](https://stellar.expert/explorer/testnet/tx/3d3c934092fadfb8a849ac7f4b5fc89c4c2984d8cceda5c73eb8d3149e9a9d93) · approve [`3c1af508…3e4d98`](https://stellar.expert/explorer/testnet/tx/3c1af50812cc5e93b45163d58733f55507fb2e4af5806d8438cc4f31783e4d98) |
| on | register [`8a30dd4c…7ad0c6`](https://stellar.expert/explorer/testnet/tx/8a30dd4cb28d6680cb384dc547400ebf224f9ce4a541414d9fdf7298027ad0c6) · submit [`d5eb3e5d…959207`](https://stellar.expert/explorer/testnet/tx/d5eb3e5d94e9bb8f300e6504212d0f7415b3a07496f6b6388d52bc6725959207) · approve [`e0527a13…47c1d9`](https://stellar.expert/explorer/testnet/tx/e0527a13a313b2625d5e5a4a7942daa400c49b3d655abc0be9369c09cd47c1d9) |

## Checked without the app

`qdit-verify replay` rebuilt every v2 project registered that day from the contract's events
alone and compared them with the contract's getters: 8 projects, 14 roster entries, **0
differences** ([result](./replay-compare.json), [snapshot](./replay-snapshot.json)). It shows
the two projects above with threshold 1 and 2, and the rosters listed. The other 6 are from
earlier test runs that day. The snapshot is marked incomplete because it starts at ledger
6274444, after the deploy.

The [event archive](../event-archive/README.md) was captured after these registrations and
holds every v2 transaction listed here.

## Not covered

- A person signing with the real wallet extension. That is in the Week 4 scenario run (QDIT-101).
- qdit.app itself, with v2 on.
- Submitting or approving a milestone on v2. The app can't do that until Week 2, so the proof
  page above shows a roster and no proof yet.
- The contract's 20-member limit. The app's message for it is tested with the error mocked.

## Run it again

```sh
scripts/self-run.sh v1     # v2 off: the v1 flow
scripts/self-run.sh        # v2 on: the v1 flow and both v2 projects
```

It needs Docker, and makes new wallets and projects each time.
