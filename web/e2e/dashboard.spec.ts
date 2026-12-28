import { expect, test } from "@playwright/test";

import { NO_SERVICE, service, workspace } from "./service";

const svc = service();

/**
 * Signed in as the E2E account, which owns the seeded project and may be in
 * others. The totals span all of them, so they are read from the database.
 */
test.describe("dashboard", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/dashboard");
  });

  test("renders four rollup tiles", async ({ page }) => {
    test.skip(!svc, NO_SERVICE);
    const { userId, tasks, milestones, deployments } = await workspace(svc!);
    const done = tasks.filter((t) => t.status === "done").length;
    const open = milestones.filter((m) => m.status === "proposed" || m.status === "submitted").length;
    const mine = tasks.filter((t) => t.assignee_id === userId && t.status !== "done").length;
    const live = new Set(deployments.filter((d) => d.status === "mainnet_live").map((d) => d.project_id)).size;

    const tiles = page.locator('[data-slot="stat-tile"]');
    await expect(tiles).toHaveCount(4);

    const valueFor = (label: string) =>
      tiles.filter({ hasText: label }).locator('[data-slot="stat-value"]');

    await expect(valueFor("Tasks complete")).toHaveText(`${done}/${tasks.length}`);
    await expect(valueFor("Open milestones")).toHaveText(String(open));
    await expect(valueFor("Live on Mainnet")).toHaveText(String(live));
    await expect(valueFor("Assigned to me")).toHaveText(String(mine));
  });

  test("completion tile reports progress to assistive tech", async ({ page }) => {
    test.skip(!svc, NO_SERVICE);
    const { tasks } = await workspace(svc!);
    const percent = Math.round((tasks.filter((t) => t.status === "done").length / tasks.length) * 100);

    const bar = page.getByRole("progressbar", { name: "Tasks complete" });
    await expect(bar).toHaveAttribute("aria-valuenow", String(percent));
    await expect(bar).toHaveAttribute("aria-valuemin", "0");
    await expect(bar).toHaveAttribute("aria-valuemax", "100");
  });

  /**
   * The dashboard must stay an overview: adding work grows the tile numbers,
   * never the length of the page.
   */
  test("panels are capped rather than listing the whole workspace", async ({ page }) => {
    for (const name of ["My open tasks", "Awaiting approval", "Active projects"]) {
      const panel = page.getByRole("region", { name });
      await expect(panel).toBeVisible();
      expect(await panel.locator("a[href^='/projects/']").count()).toBeLessThanOrEqual(5);
    }
  });

  test("the primary panel is the user's own work", async ({ page }) => {
    // Spec §Visual Priority: exactly one primary object per page.
    const primary = page.locator(".surface-primary");
    await expect(primary).toHaveCount(1);
    await expect(page.getByRole("region", { name: "My open tasks" })).toContainText(
      "Publish the WASM to Testnet",
    );
  });

  test("each panel links to its filtered full view", async ({ page }) => {
    test.skip(!svc, NO_SERVICE);
    const { milestones } = await workspace(svc!);

    // Four panels: my open tasks, awaiting approval, active projects, and the
    // recent proof rollup added for spec §6's "Linked Stellar proof".
    await expect(page.getByRole("link", { name: /^View all/ })).toHaveCount(4);
    await expect(page.getByRole("link", { name: /^View all recent proof/ })).toHaveAttribute(
      "href",
      "/proofs",
    );

    await page.getByRole("link", { name: "View all awaiting approval" }).click();

    await expect(page).toHaveURL(/\/milestones\?status=submitted$/);
    await expect(page.locator("text=/Showing .* milestones/")).toContainText(
      `filtered from ${milestones.length}`,
    );
  });
});
