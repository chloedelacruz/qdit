import { expect, test } from "@playwright/test";

import { DEPLOYMENT_ROWS, MILESTONES, PROJECT } from "./seed";
import { NO_SERVICE, service, workspace } from "./service";

const svc = service();
/** `DEFAULT_LIMIT` in src/lib/filters.ts. */
const PAGE = 25;
const showing = (total: number) => `Showing ${Math.min(PAGE, total)} of ${total}`;

/**
 * The cross-project list views. These exist so a workspace can be read whole,
 * but each one is scoped, filtered and paged rather than rendering everything.
 */
test.describe("cross-project lists", () => {
  test("all milestones names its project on every row", async ({ page }) => {
    test.skip(!svc, NO_SERVICE);
    const { milestones } = await workspace(svc!);
    await page.goto("/milestones");

    await expect(page.locator("text=/Showing .* milestones/").first()).toContainText(
      showing(milestones.length),
    );
    // Project name is essential context outside a project scope.
    await page.goto(`/milestones?project=${PROJECT.id}`);
    await expect(page.locator('[data-slot="list-row"]', { hasText: MILESTONES.approved })).toContainText(PROJECT.name);
  });

  test("all deployments shows current state per project, not full history", async ({
    page,
  }) => {
    test.skip(!svc, NO_SERVICE);
    const { deployments } = await workspace(svc!);
    await page.goto("/deployments");

    await expect(page.locator("text=/Showing .* deployments/").first()).toContainText(
      showing(new Set(deployments.map((d) => d.project_id)).size),
    );
  });

  test("a project's own deployments page shows the whole history", async ({ page }) => {
    await page.goto(`/projects/${PROJECT.slug}/deployments`);

    await expect(page.locator("text=/Showing .* deployments/").first()).toContainText(
      `Showing ${DEPLOYMENT_ROWS} of ${DEPLOYMENT_ROWS}`,
    );
    await expect(page.getByText("Current")).toHaveCount(1);
  });

  test("deployment pipeline fills to the current stage and no further", async ({ page }) => {
    await page.goto(`/projects/${PROJECT.slug}/deployments`);

    // The project sits at "testnet" — stage 2 of 4.
    const pipeline = page.getByRole("list", {
      name: `${PROJECT.name} deployment pipeline`,
    });
    await expect(pipeline.locator('[data-reached="true"]')).toHaveCount(2);
    await expect(pipeline.locator('[data-reached="false"]')).toHaveCount(2);

    // Every stage is named for screen readers.
    await expect(pipeline).toContainText("Not Started");
    await expect(pipeline).toContainText("Mainnet Live");
  });

  test("milestone rows carry progress and proof state", async ({ page }) => {
    await page.goto(`/projects/${PROJECT.slug}/milestones`);

    // Every milestone row links to the milestone's own page (QDIT-34), and
    // the overlay link carries the title as its name — so the row is the one
    // holding that link, whatever its layout does at this width.
    const row = page
      .locator('[data-slot="list-row"]')
      .filter({ has: page.getByRole("link", { name: MILESTONES.proposed, exact: true }) });
    await expect(row).toHaveCount(1);
    // "Dashboard MVP" has no tasks and no proof yet.
    await expect(row).toContainText("No proof");
  });

  test("the project index reaches every project the user can see", async ({ page }) => {
    await page.goto("/projects");

    await expect(
      page.getByRole("link", { name: new RegExp(PROJECT.name) }),
    ).toBeVisible();
    await expect(page.locator("text=/Showing .* projects/").first()).toBeVisible();
  });
});
