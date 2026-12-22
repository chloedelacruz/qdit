import { Keypair } from "@stellar/stellar-sdk";
import { expect, type Browser, type Page } from "@playwright/test";

import { fund, giveWallet } from "../../e2e/test-wallet";

/** One person: their own browser context, wallet and qdit account. */
export type Person = { page: Page; keypair: Keypair; username: string };

/**
 * Signs somebody up the way a new user does it: connect a wallet, sign the
 * challenge, fill in the registration form. The wallet is a new Testnet
 * keypair, funded by Friendbot and gone when the run ends.
 *
 * With `invite`, they start from a project invite and end back on it.
 */
export async function signUp(
  browser: Browser,
  name: string,
  { invite }: { invite?: string } = {},
): Promise<Person> {
  const keypair = Keypair.random();
  await fund(keypair.publicKey());

  const page = await (await browser.newContext()).newPage();
  await giveWallet(page, keypair);

  const username = `${name}_${Date.now().toString(36)}`;
  if (invite) {
    await page.goto(invite);
    await page.getByRole("link", { name: "Sign in or create an account" }).click();
  } else {
    await page.goto("/login");
  }
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.locator("li", { hasText: "Hana Wallet" }).click();

  await page.waitForURL(/\/register/);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Email").fill(`${username}@qdit.test`);
  await page.getByLabel("Password").fill("self-run-only-local");
  await page.locator('form button[type="submit"]').click();
  if (invite) {
    await page.waitForURL(invite);
    await expect(page.getByRole("button", { name: "Join the project" })).toBeVisible();
  } else {
    await page.waitForURL(/\/dashboard/);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  }

  return { page, keypair, username };
}

/** Creates a project from the dialog and registers it, as anybody with a wallet does. */
export async function createProject(page: Page, prefix: string): Promise<{ name: string; slug: string }> {
  const name = `${prefix} ${Date.now()}`;
  await page.goto("/projects");
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("dialog")).toBeHidden({ timeout: 90_000 });
  const slug = name.replace(/ /g, "-");
  // The app opens the new project by itself.
  await page.waitForURL(new RegExp(`/projects/${slug}$`));
  return { name, slug };
}
