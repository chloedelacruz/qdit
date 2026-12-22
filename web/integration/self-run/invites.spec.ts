import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

import { rest, service } from "../../e2e/service";
import { createProject, signUp } from "./people";

/**
 * Inviting somebody who has no account, end to end: the owner invites an
 * address, the link takes a stranger through making an account and into the
 * project, and a link that was replaced, used or cancelled lets nobody in.
 *
 * No email is sent: the run sets no mail key, so the owner copies the link, as
 * on any qdit without one.
 */
const EVIDENCE = path.resolve(__dirname, "../../../.self-run/evidence/invites");

test("an invite brings in somebody who had no account", async ({ browser }) => {
  fs.rmSync(EVIDENCE, { recursive: true, force: true });
  fs.mkdirSync(EVIDENCE, { recursive: true });
  let shots = 0;
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: path.join(EVIDENCE, `${String(++shots).padStart(2, "0")}-${name}.png`) });

  const { page: owner } = await signUp(browser, "owner");
  const { name, slug } = await createProject(owner, "invite run");
  await owner.goto(`/projects/${slug}/members`);

  const invite = async (email: string, role: string) => {
    await owner.getByRole("button", { name: "Add member" }).click();
    await owner.getByLabel("Username, email or wallet address").fill(email);
    await owner.getByRole("dialog").getByLabel("Role").click();
    await owner.getByRole("option", { name: role }).click();
    await owner.getByRole("dialog").getByRole("button", { name: "Add member" }).click();
  };
  /** Reads the link out of the dialog that shows it, then closes it. */
  const takeLink = async () => {
    const dialog = owner.getByRole("dialog", { name: "Invite ready to share" });
    const link = await dialog.getByLabel("Invite link").inputValue();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    return link;
  };
  const waiting = owner.getByRole("region", { name: "Waiting to join" });
  const row = (email: string) => waiting.locator('[data-slot="list-row"]').filter({ hasText: email });

  // Two invites: one to accept, one to cancel.
  await invite("new.person@example.com", "Viewer");
  await expect(owner.getByRole("dialog", { name: "Invite ready to share" })).toBeVisible();
  await shot(owner, "link-to-share");
  const replaced = await takeLink();
  await invite("somebody.else@example.com", "Member");
  const cancelled = await takeLink();
  await expect(row("new.person@example.com")).toContainText("Viewer");
  await shot(owner, "waiting-to-join");

  // A second invite to the same address points at the first.
  await invite("new.person@example.com", "Viewer");
  await expect(owner.getByRole("dialog")).toContainText("That address has an open invite");
  await owner.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  // The address is still typed in, so closing asks first.
  await owner.getByRole("dialog").getByRole("button", { name: "Discard", exact: true }).click();

  // Straight away, sending again is refused rather than emailing twice.
  await row("new.person@example.com").getByRole("button", { name: /^Send the invite/ }).click();
  await expect(owner.getByText(/Wait a minute before sending it again/)).toBeVisible();

  // A minute later it works, with a new link.
  await rest(service()!, "project_invites?email=eq.new.person@example.com", {
    method: "PATCH",
    body: { sent_at: new Date(Date.now() - 120_000).toISOString() },
  });
  await row("new.person@example.com").getByRole("button", { name: /^Send the invite/ }).click();
  const link = await takeLink();
  expect(link).not.toBe(replaced);

  await row("somebody.else@example.com").getByRole("button", { name: /^Cancel the invite/ }).click();
  await owner.getByRole("alertdialog").getByRole("button", { name: "Cancel invite" }).click();
  await expect(row("somebody.else@example.com")).toHaveCount(0);

  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(cancelled);
  await expect(stranger.getByRole("heading", { level: 1 })).toHaveText("This invite was cancelled");
  await stranger.goto(replaced);
  await expect(stranger.getByRole("heading", { level: 1 })).toHaveText("This invite link doesn't work");

  // Signed out, the link says what it is before asking for anything.
  await stranger.goto(link);
  await expect(stranger.getByRole("heading", { level: 1 })).toHaveText(`Join ${name}`);
  await expect(stranger.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await shot(stranger, "invite-signed-out");

  // No account: the link leads through making one and back to the invite.
  const { page: guest, username } = await signUp(browser, "guest", { invite: link });
  await expect(guest.getByText(`${username}@qdit.test`)).toBeVisible();
  await shot(guest, "invite-signed-in");
  await guest.getByRole("button", { name: "Join the project" }).click();
  await guest.waitForURL(new RegExp(`/projects/${slug}$`));

  await owner.reload();
  await expect(waiting).toHaveCount(0);
  await expect(owner.getByRole("region", { name: "Team" })).toContainText(username);
  await shot(owner, "joined");

  // Used up.
  await stranger.goto(link);
  await expect(stranger.getByRole("heading", { level: 1 })).toHaveText("This invite was already used");
});
