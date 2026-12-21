import fs from "node:fs";
import path from "node:path";
import { TransactionBuilder, Networks, scValToNative } from "@stellar/stellar-sdk";
import { expect, test, type Page } from "@playwright/test";

import { signUp, type Person } from "./people";

/**
 * Month 2 Week 2 (QDIT-90): M-of-N approval through `milestone_proof_v2`, from
 * the app alone, with scripted Testnet wallets. On a 2-of-3 project:
 *
 *   A  submitted, approved once (1 of 2), approved again (2 of 2)
 *   B  submitted, rejected, resubmitted as version 2 (approvals back to 0)
 *   C  an approval prepared, a resubmission landing, then the old one signed:
 *      the contract refuses it with ProofMismatch, as a failed transaction
 *
 * Transactions are read back from Horizon, failed ones included. Screenshots
 * and `run.json` go to .self-run/evidence/v2-approvals/.
 */
const HORIZON = "https://horizon-testnet.stellar.org";
const EVIDENCE = path.resolve(__dirname, "../../../.self-run/evidence/v2-approvals");
const SIGNED = { timeout: 120_000 };

const run: Record<string, unknown> = { signedBy: "scripted Testnet wallets" };
let shots = 0;
const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(EVIDENCE, `${String(++shots).padStart(2, "0")}-${name}.png`), fullPage: true });

test.beforeAll(() => {
  fs.rmSync(EVIDENCE, { recursive: true, force: true });
  fs.mkdirSync(EVIDENCE, { recursive: true });
});
test.afterAll(() => {
  fs.writeFileSync(path.join(EVIDENCE, "run.json"), `${JSON.stringify(run, null, 2)}\n`);
});

test("2 of 3: approve twice, reject and resubmit, and a stale approval refused", async ({ browser }) => {
  const owner = await signUp(browser, "owner");
  const submitter = await signUp(browser, "submitter");
  const second = await signUp(browser, "approver2");
  const third = await signUp(browser, "approver3");
  const name = `approvals ${Date.now()}`;
  const slug = name.replace(/ /g, "-");

  // Set up as in Week 1: registered with team approvals, 3 approvers, 1 submitter, 2 needed.
  const { page } = owner;
  await page.goto("/projects");
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Team approvals").check();
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("dialog")).toBeHidden(SIGNED);
  for (const person of [submitter, second, third]) {
    await page.goto(`/projects/${slug}/members`);
    await page.getByRole("button", { name: "Add member" }).click();
    await page.getByLabel("Username, email or wallet address").fill(person.username);
    await page.getByRole("dialog").getByRole("button", { name: "Add member" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  await page.goto(`/projects/${slug}`);
  const chain = page.locator("#chain");
  await expect(chain).toContainText("1 approver, 0 submitters", SIGNED);
  await addToRoster(page, /^Add to chain roster: submitter/i, "Submitter");
  await addToRoster(page, /^Add to chain roster: approver2/i, "Approver");
  await addToRoster(page, /^Add to chain roster: approver3/i, "Approver");
  await expect(chain).toContainText("3 approvers, 1 submitter", SIGNED);
  await chain.getByRole("button", { name: "Change approvals needed" }).click();
  await page.getByRole("combobox", { name: "Approvals needed" }).click();
  await page.getByRole("option", { name: "2 of 3" }).click();
  await page.getByRole("button", { name: "Sign and change" }).click();
  await expect(chain).toContainText("Approvals needed: 2", SIGNED);
  await page.getByRole("button", { name: "Publish proofs" }).click();
  await expect(page.getByText("Public proofs", { exact: true })).toBeVisible();

  // A: 0 of 2, 1 of 2, 2 of 2.
  const a = await newMilestone(submitter.page, slug, "Approved by two");
  await anchor(submitter.page, "Anchor proof on chain", "Anchor proof");
  await expect(submitter.page.getByText("0 of 2 approvals").first()).toBeVisible();

  await second.page.goto(a.path);
  const approvals = second.page.locator('[data-slot="chain-approvals"]');
  await expect(approvals.getByText(/^Your turn/)).toBeVisible();
  await expect(approvals.getByRole("list", { name: "Still to sign" }).getByRole("listitem")).toHaveCount(3);
  await shot(second.page, "a-your-turn");
  await anchor(second.page, "Approve on chain", "Approve on chain");
  await expect(second.page.getByText("1 of 2 approvals").first()).toBeVisible();
  await expect(approvals).toContainText("1 of 2 approvals");
  await expect(approvals.getByText(/^Your turn/)).toBeHidden();
  await expect(approvals.getByRole("list", { name: "Still to sign" }).getByRole("listitem")).toHaveCount(2);
  await shot(second.page, "a-one-of-two");

  await third.page.goto(a.path);
  await anchor(third.page, "Approve on chain", "Approve on chain");
  await expect(third.page.getByText("2 of 2 approvals").first()).toBeVisible();
  await expect(third.page.locator('[data-slot="chain-approvals"]')).toHaveAttribute("data-state", "approved");
  // Approved on chain: nothing more to sign.
  await third.page.getByRole("button", { name: "Actions for this milestone" }).click();
  await expect(third.page.getByRole("menuitem", { name: "Approve on chain" })).toHaveCount(0);
  await third.page.keyboard.press("Escape");
  await shot(third.page, "a-two-of-two");

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`/p/${slug}/${a.id}`);
  await expect(visitor.locator('[data-slot="chain-approvals"]')).toHaveAttribute("data-state", "approved");
  await shot(visitor, "a-public-proof");

  // B: rejected, then resubmitted as version 2; the count starts again at 0.
  const b = await newMilestone(submitter.page, slug, "Rejected then resubmitted");
  await anchor(submitter.page, "Anchor proof on chain", "Anchor proof");
  await second.page.goto(b.path);
  await anchor(second.page, "Reject on chain", "Reject on chain");
  await submitter.page.goto(b.path);
  await anchor(submitter.page, "Anchor proof on chain", "Anchor proof", "This replaces version 1 on chain as version 2");
  await expect(submitter.page.getByText("0 of 2 approvals").first()).toBeVisible();
  await shot(submitter.page, "b-resubmitted");

  // C: approver2 prepares an approval of version 1 and waits; a resubmission lands; then they sign.
  const c = await newMilestone(submitter.page, slug, "Stale approval");
  await anchor(submitter.page, "Anchor proof on chain", "Anchor proof");
  await second.page.goto(c.path);
  await second.page.getByRole("button", { name: "Actions for this milestone" }).click();
  await second.page.getByRole("menuitem", { name: "Approve on chain" }).click();
  const stale = second.page.getByRole("dialog");
  await stale.getByRole("button", { name: "Approve on chain", exact: true }).click();
  await expect(stale.getByRole("button", { name: "Sign and submit" })).toBeVisible({ timeout: 60_000 });
  await shot(second.page, "c-approval-prepared");

  await submitter.page.goto(c.path);
  await submitter.page.getByRole("button", { name: "Actions for this milestone" }).click();
  await submitter.page.getByRole("menuitem", { name: "Edit" }).click();
  await submitter.page.getByLabel("Description").fill("Changed after the approver opened it.");
  await submitter.page.getByRole("button", { name: "Save changes" }).click();
  await expect(submitter.page.getByRole("dialog")).toBeHidden();
  await anchor(submitter.page, "Anchor proof on chain", "Anchor proof", "This replaces version 1 on chain as version 2");

  await stale.getByRole("button", { name: "Sign and submit" }).click();
  await expect(stale.getByText("The transaction failed on chain.")).toBeVisible(SIGNED);
  await expect(stale.getByRole("button", { name: "Load the new version" })).toBeVisible();
  await shot(second.page, "c-stale-refused");
  await stale.getByRole("button", { name: "Load the new version" }).click();
  await expect(second.page.getByText("0 of 2 approvals").first()).toBeVisible();

  const people = { owner, submitter, approver2: second, approver3: third };
  const transactions = Object.fromEntries(
    await Promise.all(Object.entries(people).map(async ([role, person]) => [role, await sentBy(person)] as const)),
  );
  // Every write succeeded but the stale approval, which is approver2's only failure.
  const failed = Object.values(transactions).flat().filter((tx) => !tx.successful);
  expect(failed).toHaveLength(1);
  expect(failed[0]).toMatchObject({ call: "approve_milestone", milestone: c.id });
  run.project = slug;
  run.milestones = { a: a.id, b: b.id, c: c.id };
  run.transactions = transactions;
});

async function newMilestone(page: Page, slug: string, title: string) {
  await page.goto(`/projects/${slug}/milestones`);
  await page.getByRole("button", { name: "New milestone" }).first().click();
  await page.getByLabel("Title").fill(title);
  await page.getByRole("button", { name: "Create milestone" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("link", { name: title, exact: true }).click();
  await page.waitForURL(/\/milestones\/[0-9a-f-]{36}$/);
  const pathname = new URL(page.url()).pathname;
  return { path: pathname, id: pathname.split("/").pop()! };
}

async function addToRoster(page: Page, button: RegExp, role: "Submitter" | "Approver") {
  await page.locator("#chain").getByRole("button", { name: button }).click();
  await page.getByRole("dialog").getByLabel(role, { exact: true }).check();
  await page.getByRole("button", { name: "Sign and add" }).click();
  await expect(page.getByRole("dialog")).toBeHidden(SIGNED);
}

/** The milestone's anchor dialog: quote, check the notice if one is expected, sign, wait for the ledger. */
async function anchor(page: Page, menuItem: string, confirm: string, notice?: string) {
  await page.getByRole("button", { name: "Actions for this milestone" }).click();
  await page.getByRole("menuitem", { name: menuItem }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: confirm, exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Sign and submit" })).toBeVisible({ timeout: 60_000 });
  if (notice) {
    await expect(dialog.getByText(notice)).toBeVisible();
    await shot(page, "resubmit-notice");
  }
  await dialog.getByRole("button", { name: "Sign and submit" }).click();
  await expect(page.getByText(`${confirm} — written to the ledger`)).toBeVisible({ timeout: 90_000 });
  await page.reload();
}

/** Every contract call this person's account sent, oldest first, failed ones included, as Horizon has it. */
async function sentBy({ keypair }: Person) {
  const address = keypair.publicKey();
  const response = await fetch(`${HORIZON}/accounts/${address}/transactions?order=asc&limit=50&include_failed=true`);
  const { _embedded } = (await response.json()) as {
    _embedded: { records: { hash: string; successful: boolean; source_account: string; ledger: number; envelope_xdr: string }[] };
  };
  return _embedded.records
    .filter((tx) => tx.source_account === address)
    .map((tx) => {
      const operation = TransactionBuilder.fromXDR(tx.envelope_xdr, Networks.TESTNET).operations[0];
      if (operation.type !== "invokeHostFunction") throw new Error(`unexpected ${operation.type}`);
      const invocation = operation.func.invokeContract();
      const args = invocation.args().map((arg) => scValToNative(arg) as unknown);
      const call = invocation.functionName().toString();
      // submit_milestone_proof, approve_milestone and reject_milestone: (project, milestone, signer, proof hash).
      const decides = ["submit_milestone_proof", "approve_milestone", "reject_milestone"].includes(call);
      return {
        call,
        milestone: decides ? (args[1] as string) : null,
        proof_hash: decides ? (args[3] as Buffer).toString("hex") : null,
        successful: tx.successful,
        tx_hash: tx.hash,
        ledger: tx.ledger,
      };
    });
}
