import fs from "node:fs";
import path from "node:path";
import { TransactionBuilder, Networks, scValToNative } from "@stellar/stellar-sdk";
import { expect, test, type Page } from "@playwright/test";

import { signUp, type Person } from "./people";

/**
 * Two projects on `milestone_proof_v2`, set up from the app alone with
 * scripted Testnet wallets: one that needs 1 approval and one that needs 2 of
 * 3. Each way in is used once (the create dialog, the Register button) and
 * each signature is declined once.
 *
 * The transactions are read back from Horizon, not from qdit: the app keeps
 * only the registration's. Screenshots and `run.json` go to
 * .self-run/evidence/v2/.
 */
const HORIZON = "https://horizon-testnet.stellar.org";
const EVIDENCE = path.resolve(__dirname, "../../../.self-run/evidence/v2");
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

test("threshold 1, from the create dialog: the second signature is declined and finished later", async ({ browser }) => {
  const owner = await signUp(browser, "owner");
  const { page } = owner;
  const { name, slug } = project("solo approver");

  await openCreate(page, name);
  await page.getByLabel("Team approvals").check();
  await expect(page.getByText("You sign twice")).toBeVisible();
  await shot(page, "create-team-approvals");
  await declineAfter(page, 1);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText("You are not on the project's chain roster yet")).toBeVisible(SIGNED);
  await shot(page, "second-signature-declined");
  await page.waitForURL(new RegExp(`/projects/${slug}$`));

  await page.goto(`/projects/${slug}`);
  const chain = page.locator("#chain");
  await expect(chain.getByText("On chain", { exact: true })).toBeVisible();
  await expect(chain.getByText("The owner is not on the chain roster yet.")).toBeVisible();
  await expect(chain).toContainText("0 approvers, 0 submitters");
  await shot(page, "registered-not-on-roster");

  await addToRoster(page, "Add yourself to the chain roster", "Approver");
  await expect(chain).toContainText("1 approver, 0 submitters", SIGNED);
  await expect(chain.getByText("The owner is not on the chain roster yet.")).toBeHidden();
  await expect(chain).toContainText("Approvals needed: 1");
  // One approver: nothing above 1 to offer.
  await expect(chain.getByRole("button", { name: "Change approvals needed" })).toHaveCount(0);
  await shot(page, "owner-on-roster");

  const transactions = await ownerTransactions(owner);
  expect(transactions.map((tx) => tx.call)).toEqual(["create_project", "add_member"]);
  run.thresholdOne = { slug, transactions };
});

test("2 of 3, from the Register button: four people, set up entirely in the app", async ({ browser }) => {
  const owner = await signUp(browser, "owner");
  const submitter = await signUp(browser, "submitter");
  const second = await signUp(browser, "approver2");
  const third = await signUp(browser, "approver3");
  const { page } = owner;
  const { name, slug } = project("two of three");

  // The first signature declined: nothing is created, and skipping is offered.
  await openCreate(page, name);
  await declineAfter(page, 0);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText("Signing was cancelled. Nothing was created.")).toBeVisible(SIGNED);
  await page.getByRole("button", { name: "Create without registering" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.waitForURL(new RegExp(`/projects/${slug}$`));

  for (const person of [submitter, second, third]) {
    await page.goto(`/projects/${slug}/members`);
    await page.getByRole("button", { name: "Add member" }).click();
    await page.getByLabel("Username, email or wallet address").fill(person.username);
    await page.getByRole("dialog").getByRole("button", { name: "Add member" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  }

  await page.goto(`/projects/${slug}`);
  const chain = page.locator("#chain");
  await chain.getByRole("button", { name: "Register on chain" }).click();
  await page.getByLabel("Team approvals").check();
  await shot(page, "register-team-approvals");
  await page.getByRole("button", { name: "Sign and register" }).click();
  await expect(chain).toContainText("1 approver, 0 submitters", SIGNED);

  await addToRoster(page, /^Add to chain roster: submitter/i, "Submitter");
  await expect(chain).toContainText("1 approver, 1 submitter", SIGNED);
  await addToRoster(page, /^Add to chain roster: approver2/i, "Approver");
  await expect(chain).toContainText("2 approvers, 1 submitter", SIGNED);
  await addToRoster(page, /^Add to chain roster: approver3/i, "Approver");
  await expect(chain).toContainText("3 approvers, 1 submitter", SIGNED);

  await chain.getByRole("button", { name: "Change approvals needed" }).click();
  await page.getByRole("combobox", { name: "Approvals needed" }).click();
  await expect(page.getByRole("option")).toHaveText(["1 of 3", "2 of 3", "3 of 3"]);
  await page.getByRole("option", { name: "2 of 3" }).click();
  await page.getByRole("button", { name: "Sign and change" }).click();
  await expect(chain).toContainText("Approvals needed: 2", SIGNED);
  await shot(page, "two-of-three-roster");

  // A member sees the roster and has nothing to sign.
  await second.page.goto(`/projects/${slug}`);
  await expect(second.page.locator("#chain")).toContainText("3 approvers, 1 submitter");
  await expect(second.page.locator("#chain").getByRole("button", { name: /roster|approvals needed/i })).toHaveCount(0);

  // Signed out, the proof page reads the same roster from the contract.
  await page.getByRole("button", { name: "Publish proofs" }).click();
  await expect(page.getByText("Public proofs", { exact: true })).toBeVisible();
  await page.goto(`/projects/${slug}/milestones`);
  await page.getByRole("button", { name: "New milestone" }).first().click();
  await page.getByLabel("Title").fill("First release");
  await page.getByRole("button", { name: "Create milestone" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.waitForURL(/\/milestones\/[0-9a-f-]{36}$/);
  const milestoneId = page.url().split("/").pop()!;

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`/p/${slug}/${milestoneId}`);
  const approvals = visitor.locator('[data-slot="chain-approvals"]');
  await expect(approvals).toContainText("2 approvals needed");
  for (const person of [owner, submitter, second, third]) {
    await expect(approvals.locator(`[title="${person.keypair.publicKey()}"]`)).toBeVisible();
  }
  await expect(approvals).toHaveAttribute("data-state", "none");
  await shot(visitor, "public-proof-roster");

  const transactions = await ownerTransactions(owner);
  expect(transactions.map((tx) => tx.call)).toEqual([
    "create_project",
    "add_member",
    "add_member",
    "add_member",
    "add_member",
    "set_threshold",
  ]);
  run.twoOfThree = { slug, milestoneId, transactions };
});

function project(label: string) {
  const name = `${label} ${Date.now()}`;
  return { name, slug: name.replace(/ /g, "-") };
}

async function openCreate(page: Page, name: string) {
  await page.goto("/projects");
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Name").fill(name);
}

async function addToRoster(page: Page, button: string | RegExp, role: "Submitter" | "Approver") {
  await page.locator("#chain").getByRole("button", { name: button }).click();
  await page.getByRole("dialog").getByLabel(role, { exact: true }).check();
  await page.getByRole("button", { name: "Sign and add" }).click();
  await expect(page.getByRole("dialog")).toBeHidden(SIGNED);
}

/** The wallet signs `times` prompts, then its person presses Reject. A page load resets it. */
async function declineAfter(page: Page, times: number) {
  await page.evaluate((left) => {
    const { stellar } = (window as unknown as {
      hanaWallet: { stellar: { signTransaction: (args: unknown) => Promise<string> } };
    }).hanaWallet;
    const sign = stellar.signTransaction;
    stellar.signTransaction = async (args) => {
      if (left-- > 0) return sign(args);
      throw new Error("User rejected the request");
    };
  }, times);
}

/** Every contract call the owner's account sent, oldest first, as Horizon has it. */
async function ownerTransactions({ keypair }: Person) {
  const address = keypair.publicKey();
  const response = await fetch(`${HORIZON}/accounts/${address}/transactions?order=asc&limit=50`);
  const { _embedded } = (await response.json()) as {
    _embedded: { records: { hash: string; successful: boolean; source_account: string; ledger: number; envelope_xdr: string }[] };
  };
  // Friendbot's transaction that opened the account is the one it didn't send.
  return _embedded.records.filter((tx) => tx.source_account === address).map((tx) => {
    expect(tx.successful).toBe(true);
    const parsed = TransactionBuilder.fromXDR(tx.envelope_xdr, Networks.TESTNET);
    const operation = parsed.operations[0];
    if (operation.type !== "invokeHostFunction") throw new Error(`unexpected ${operation.type}`);
    const invocation = operation.func.invokeContract();
    return {
      call: invocation.functionName().toString(),
      project: scValToNative(invocation.args()[0]) as string,
      args: invocation.args().slice(1).map((arg) => scValToNative(arg)),
      tx_hash: tx.hash,
      ledger: tx.ledger,
    };
  });
}
