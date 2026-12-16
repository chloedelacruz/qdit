import { Keypair } from "@stellar/stellar-sdk";
import { expect, type Browser, type Page } from "@playwright/test";

import { fund, giveWallet } from "../../e2e/test-wallet";

/** One person: their own browser context, wallet and qdit account. */
export type Person = { page: Page; keypair: Keypair; username: string };

/**
 * Signs somebody up the way a new user does it: connect a wallet, sign the
 * challenge, fill in the registration form. The wallet is a new Testnet
 * keypair, funded by Friendbot and gone when the run ends.
 */
export async function signUp(browser: Browser, name: string): Promise<Person> {
  const keypair = Keypair.random();
  await fund(keypair.publicKey());

  const page = await (await browser.newContext()).newPage();
  await giveWallet(page, keypair);

  const username = `${name}_${Date.now().toString(36)}`;
  await page.goto("/login");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.locator("li", { hasText: "Hana Wallet" }).click();

  await page.waitForURL(/\/register/);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Email").fill(`${username}@qdit.test`);
  await page.getByLabel("Password").fill("self-run-only-local");
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(/\/dashboard/);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  return { page, keypair, username };
}
