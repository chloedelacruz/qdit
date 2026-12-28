import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { expect, test, type Page } from "@playwright/test";

import { signUp } from "./people";

/**
 * Month 2 Week 3 (QDIT-95): a batch of 10 approved milestones anchored from
 * the app, with scripted Testnet wallets, on a project that needs 1 approval.
 *
 *   1  each milestone is submitted by the submitter and approved by the owner
 *   2  the owner, an Approver, is refused; the submitter anchors the batch,
 *      and the first answer is lost, so the page has to recover it by itself
 *   3  every proof file is downloaded signed out and checked with @qdit/verify
 *   4  /verify accepts one, refuses a tampered copy, and still checks a hash
 *
 * Screenshots, proof files and `run.json` go to .self-run/evidence/v2-batch/.
 */
const ROOT = path.resolve(__dirname, "../../..");
const EVIDENCE = path.join(ROOT, ".self-run/evidence/v2-batch");
const SIGNED = { timeout: 120_000 };
const SIZE = 10;

const run: Record<string, unknown> = { signedBy: "scripted Testnet wallets" };
let shots = 0;
const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(EVIDENCE, "screenshots", `${String(++shots).padStart(2, "0")}-${name}.png`), fullPage: true });

test.beforeAll(() => {
  fs.rmSync(EVIDENCE, { recursive: true, force: true });
  fs.mkdirSync(path.join(EVIDENCE, "proofs"), { recursive: true });
});
test.afterAll(() => {
  fs.writeFileSync(path.join(EVIDENCE, "run.json"), `${JSON.stringify(run, null, 2)}\n`);
});

test("a batch of 10 from the app, every proof verified", async ({ browser }) => {
  test.setTimeout(30 * 60_000);
  const owner = await signUp(browser, "owner");
  const submitter = await signUp(browser, "submitter");
  const name = `batch ${Date.now()}`;
  const slug = name.replace(/ /g, "-");

  const { page } = owner;
  await page.goto("/projects");
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Team approvals").check();
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("dialog")).toBeHidden(SIGNED);
  await page.waitForURL(new RegExp(`/projects/${slug}$`));
  await page.goto(`/projects/${slug}/members`);
  await page.getByRole("button", { name: "Add member" }).click();
  await page.getByLabel("Username, email or wallet address").fill(submitter.username);
  await page.getByRole("dialog").getByRole("button", { name: "Add member" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.goto(`/projects/${slug}`);
  const chain = page.locator("#chain");
  await expect(chain).toContainText("1 approver, 0 submitters", SIGNED);
  await chain.getByRole("button", { name: /^Add to chain roster: submitter/i }).click();
  await page.getByRole("dialog").getByLabel("Submitter", { exact: true }).check();
  await page.getByRole("button", { name: "Sign and add" }).click();
  await expect(page.getByRole("dialog")).toBeHidden(SIGNED);
  await expect(chain).toContainText("1 approver, 1 submitter", SIGNED);

  // 1. Submitted by one person, approved by the other.
  const milestones: string[] = [];
  for (let n = 1; n <= SIZE; n++) {
    await submitter.page.goto(`/projects/${slug}/milestones`);
    await submitter.page.getByRole("button", { name: "New milestone" }).first().click();
    await submitter.page.getByLabel("Title").fill(`Milestone ${n}`);
    await submitter.page.getByRole("button", { name: "Create milestone" }).click();
    await submitter.page.waitForURL(/\/milestones\/[0-9a-f-]{36}$/);
    const { pathname } = new URL(submitter.page.url());
    milestones.push(pathname.split("/").pop()!);
    await sign(submitter.page, "Anchor proof on chain", "Sign and anchor", "Anchor proof");
    await page.goto(pathname);
    await sign(page, "Approve on chain", "Sign approval", "Approve on chain");
  }

  // 2. The owner approves on chain but can't batch.
  await page.goto(`/projects/${slug}`);
  await page.getByRole("button", { name: "Anchor as a batch" }).click();
  await page.getByRole("button", { name: "Sign and anchor" }).click();
  await expect(page.getByText(/is an Approver on this project's chain roster and can't anchor a batch/)).toBeVisible(SIGNED);
  await shot(page, "approver-refused");

  const s = submitter.page;
  await s.goto(`/projects/${slug}`);
  await expect(s.getByText(`${SIZE} approved milestones not in a batch yet.`)).toBeVisible();
  await s.getByRole("button", { name: "Anchor as a batch" }).click();
  await expect(s.getByRole("list", { name: "Milestones in this batch" }).getByRole("listitem")).toHaveCount(SIZE);
  await shot(s, "confirm-the-list");
  // Only the calls that send or look up a batch carry its leaves. The first is
  // the send: let the server finish it, then drop its answer.
  let dropped = false;
  await s.route(`**/projects/${slug}`, async (route) => {
    if (dropped || !route.request().postData()?.includes("proofHash")) return route.continue();
    dropped = true;
    await route.fetch({ timeout: 120_000 });
    await route.abort();
  });
  await s.getByRole("button", { name: "Sign and anchor" }).click();
  await expect(s.getByText("Batch written to the ledger")).toBeVisible(SIGNED);
  expect(dropped).toBe(true);
  await shot(s, "batch-recovered");
  expect(await batchesSentBy(submitter.keypair.publicKey())).toBe(1);
  await s.reload();
  await expect(s.locator('[data-slot="milestone-batch"]')).toHaveCount(0);

  // 3. Private until published, then every proof downloads signed out.
  const visitor = await (await browser.newContext()).newPage();
  const proofUrl = (id: string) => `/p/${slug}/${id}/inclusion-proof`;
  expect((await visitor.request.get(proofUrl(milestones[0]))).status()).toBe(404);
  await page.reload();
  await page.getByRole("button", { name: "Publish proofs" }).click();
  await expect(page.getByText("Public proofs", { exact: true })).toBeVisible();

  await visitor.goto(`/p/${slug}/${milestones[0]}`);
  await expect(visitor.locator('[data-slot="batch-proof"]')).toContainText(String(SIZE));
  await shot(visitor, "public-proof");
  const [download] = await Promise.all([
    visitor.waitForEvent("download"),
    visitor.getByRole("link", { name: "Download inclusion proof" }).click(),
  ]);
  const first = path.join(EVIDENCE, "proofs", `${milestones[0]}.json`);
  await download.saveAs(first);
  for (const id of milestones.slice(1)) {
    const response = await visitor.request.get(proofUrl(id));
    expect(response.status()).toBe(200);
    fs.writeFileSync(path.join(EVIDENCE, "proofs", `${id}.json`), await response.body());
  }
  const verified = milestones.map((id) => {
    const file = path.join(EVIDENCE, "proofs", `${id}.json`);
    // Exits non-zero, and so throws, when the proof isn't valid.
    return JSON.parse(execFileSync("npx", ["qdit-verify", "proof", file], { cwd: path.join(ROOT, "web"), encoding: "utf8" }));
  });
  fs.writeFileSync(path.join(EVIDENCE, "verify-output.json"), `${JSON.stringify(verified, null, 2)}\n`);
  expect(verified.every((v) => v.ok && v.rootConfirmed)).toBe(true);
  expect(new Set(verified.map((v) => v.root)).size).toBe(1);
  const proof = JSON.parse(fs.readFileSync(first, "utf8"));

  // 4. /verify, signed out.
  await visitor.goto("/verify");
  await visitor.getByLabel("Inclusion proof file").setInputFiles(first);
  await expect(visitor.getByText("Verified: this milestone is in the batch")).toBeVisible({ timeout: 60_000 });
  await expect(visitor.locator('[data-slot="verify-proof-result"]')).toContainText(milestones[0]);
  await shot(visitor, "verify-accepts");
  const tampered = JSON.stringify({ ...proof, proof_hash: "0".repeat(64) });
  await visitor.getByLabel("Inclusion proof file").setInputFiles({ name: "tampered.json", mimeType: "application/json", buffer: Buffer.from(tampered) });
  await expect(visitor.getByText("Not valid: the chain doesn't back this file")).toBeVisible({ timeout: 60_000 });
  await expect(visitor.locator('[data-slot="verify-proof-result"]')).toHaveCount(0);
  await shot(visitor, "verify-refuses-tampered");
  await visitor.getByLabel("Transaction hash").fill(proof.anchor.tx_hash);
  await visitor.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(visitor.locator('[data-slot="verify-result"]')).toContainText("Succeeded", { timeout: 60_000 });

  // The file control on a phone, by keyboard.
  await visitor.setViewportSize({ width: 375, height: 812 });
  await visitor.goto("/verify");
  await visitor.getByRole("button", { name: "Choose a proof file" }).focus();
  const [chooser] = await Promise.all([visitor.waitForEvent("filechooser"), visitor.keyboard.press("Enter")]);
  await chooser.setFiles(first);
  await expect(visitor.getByText("Verified: this milestone is in the batch")).toBeVisible({ timeout: 60_000 });
  expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(visitor, "verify-on-a-phone");

  Object.assign(run, {
    project: slug,
    projectId: proof.project_id,
    contract: proof.contract_id,
    submitter: submitter.keypair.publicKey(),
    approver: owner.keypair.publicKey(),
    batch: { id: proof.batch_id, root: proof.root, leafCount: proof.leaf_count, ...proof.anchor },
    milestones,
  });
});

/** The milestone's anchor dialog: sign, then wait for the ledger. */
async function sign(page: Page, menuItem: string, button: string, verb: string) {
  await page.getByRole("button", { name: "Actions for this milestone" }).click();
  await page.getByRole("menuitem", { name: menuItem }).click();
  const confirm = page.getByRole("dialog").getByRole("button", { name: button });
  await expect(confirm).toBeEnabled({ timeout: 60_000 });
  await confirm.click();
  await expect(page.getByText(`${verb}: written to the ledger`)).toBeVisible({ timeout: 120_000 });
}

/** How many `anchor_batch` calls an account has sent, failed ones included, as Horizon has it. */
async function batchesSentBy(address: string): Promise<number> {
  const response = await fetch(
    `https://horizon-testnet.stellar.org/accounts/${address}/transactions?order=desc&limit=50&include_failed=true`,
  );
  const { _embedded } = (await response.json()) as { _embedded: { records: { envelope_xdr: string }[] } };
  return _embedded.records.filter(({ envelope_xdr }) => {
    const [operation] = TransactionBuilder.fromXDR(envelope_xdr, Networks.TESTNET).operations;
    return (
      operation.type === "invokeHostFunction" &&
      operation.func.invokeContract().functionName().toString() === "anchor_batch"
    );
  }).length;
}
