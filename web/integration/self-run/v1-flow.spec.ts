import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

import { rest, service } from "../../e2e/service";
import { signUp } from "./people";

/**
 * One milestone, from two strangers with wallets to a public proof, on the v1
 * contract: both sign up, the owner registers a project on chain and adds the
 * member, the member anchors a milestone, the owner approves it, and a
 * signed-out visitor reads the proof.
 *
 * Every signature lands on Testnet, so each hash is checked against Horizon
 * and not only against qdit's own database. Screenshots and `run.json` go to
 * .self-run/evidence/, apart for a run with milestone_proof_v2 on and one with
 * it off: v1 has to behave the same in both.
 */
const HORIZON = "https://horizon-testnet.stellar.org";
const V2_ON = Boolean(process.env.NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID);
const EVIDENCE = path.resolve(__dirname, `../../../.self-run/evidence/v1-with-v2-${V2_ON ? "on" : "off"}`);

test("two people take a milestone from sign-up to public proof", async ({ browser }) => {
  fs.rmSync(EVIDENCE, { recursive: true, force: true });
  fs.mkdirSync(EVIDENCE, { recursive: true });
  let shots = 0;
  const shot = (page: Page, name: string) =>
    page.screenshot({
      path: path.join(EVIDENCE, `${String(++shots).padStart(2, "0")}-${name}.png`),
      fullPage: true,
    });

  const owner = await signUp(browser, "owner");
  const member = await signUp(browser, "member");
  await shot(owner.page, "owner-signed-up");

  const name = `self run ${Date.now()}`;
  const slug = name.replace(/ /g, "-");
  await owner.page.goto("/projects");
  await owner.page.getByRole("button", { name: "New project" }).first().click();
  await owner.page.getByLabel("Name").fill(name);
  // With v2 off the create dialog is the one v1 always had.
  await expect(owner.page.getByLabel("Team approvals")).toHaveCount(V2_ON ? 1 : 0);
  await owner.page.getByRole("button", { name: "Create project" }).click();
  await expect(owner.page.getByRole("dialog")).toBeHidden({ timeout: 90_000 });

  // The app opens the new project by itself.
  await owner.page.waitForURL(new RegExp(`/projects/${slug}$`));
  await expect(owner.page.locator("#chain").getByText("On chain", { exact: true })).toBeVisible();
  await owner.page.getByRole("button", { name: "Publish proofs" }).click();
  await expect(owner.page.getByText("Public proofs", { exact: true })).toBeVisible();
  await shot(owner.page, "project-registered");

  await owner.page.goto(`/projects/${slug}/members`);
  await owner.page.getByRole("button", { name: "Add member" }).click();
  await owner.page.getByLabel("Username, email or wallet address").fill(member.username);
  await owner.page.getByRole("dialog").getByRole("button", { name: "Add member" }).click();
  await expect(owner.page.getByRole("dialog")).toBeHidden();

  const title = "Ship the first release";
  await member.page.goto(`/projects/${slug}/milestones`);
  await member.page.getByRole("button", { name: "New milestone" }).first().click();
  await member.page.getByLabel("Title").fill(title);
  await member.page.getByRole("button", { name: "Create milestone" }).click();
  await expect(member.page.getByRole("dialog")).toBeHidden();
  await member.page.waitForURL(/\/milestones\/[0-9a-f-]{36}$/);
  const milestonePath = new URL(member.page.url()).pathname;
  const milestoneId = milestonePath.split("/").pop()!;

  await nextStep(member.page).getByRole("button", { name: "Submit for approval" }).click();
  await expect(member.page.getByText("Submitted", { exact: true }).first()).toBeVisible();
  await anchor(member.page, "Anchor proof", "Sign and anchor", "Anchored");
  await shot(member.page, "member-anchored");

  await owner.page.goto(milestonePath);
  await nextStep(owner.page).getByRole("button", { name: "Approve", exact: true }).click();
  await owner.page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(owner.page.getByText("Approved", { exact: true }).first()).toBeVisible();
  await anchor(owner.page, "Approve on chain", "Sign approval", "Approved on chain");
  await shot(owner.page, "owner-approved");

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`/p/${slug}/${milestoneId}`);
  await expect(visitor.getByRole("heading", { name: title })).toBeVisible();
  await expect(visitor.getByText("Approved on chain").first()).toBeVisible();
  await shot(visitor, "public-proof");

  const svc = service()!;
  const [project] = await rest<{ chain_registered_tx: string }[]>(
    svc,
    `projects?slug=eq.${slug}&select=chain_registered_tx`,
  );
  const anchors = await rest<{ action: string; tx_hash: string; signer_address: string }[]>(
    svc,
    `milestone_anchors?milestone_id=eq.${milestoneId}&select=action,tx_hash,signer_address&order=created_at`,
  );
  expect(anchors.map((row) => [row.action, row.signer_address])).toEqual([
    ["submit", member.keypair.publicKey()],
    ["approve", owner.keypair.publicKey()],
  ]);

  const transactions = [
    { action: "register", tx_hash: project.chain_registered_tx, signer_address: owner.keypair.publicKey() },
    ...anchors,
  ];
  for (const { tx_hash, signer_address } of transactions) {
    const tx = await (await fetch(`${HORIZON}/transactions/${tx_hash}`)).json();
    expect(tx).toMatchObject({ successful: true, source_account: signer_address });
  }

  fs.writeFileSync(
    path.join(EVIDENCE, "run.json"),
    `${JSON.stringify({ signedBy: "scripted Testnet wallets", v2: V2_ON ? "on" : "off", slug, milestoneId, transactions }, null, 2)}\n`,
  );
});

const nextStep = (page: Page) => page.getByRole("region", { name: "Next step" });

/** Take the milestone's next step on chain: read the fee quote, sign, wait for the ledger. */
async function anchor(page: Page, step: string, sign: string, result: string) {
  await nextStep(page).getByRole("button", { name: step, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: sign }).click({ timeout: 60_000 });
  await expect(page.getByText(`${step}: written to the ledger`)).toBeVisible({ timeout: 90_000 });
  await page.reload();
  await expect(page.getByText(result, { exact: true }).first()).toBeVisible();
}
