import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeDatabase } from "@/test/fake-supabase";

/**
 * Where a delete leaves the person, and that a status move shows even when
 * its review row could not be saved.
 */
const createClient = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => createClient(),
  getUser: async () => ({ id: "owner" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));

const { deleteMilestone, deleteProject, updateMilestoneStatus } = await import("./actions");

const done = { data: null, error: null };
const denied = { data: null, error: { message: "no", code: "42501" } };
const use = (from: Parameters<typeof fakeDatabase>[0]["from"]) =>
  createClient.mockResolvedValue(fakeDatabase({ from }).client);

afterEach(() => {
  vi.clearAllMocks();
});

describe("deleting", () => {
  it("stays put from a list row", async () => {
    use({ projects: [done] });
    await expect(deleteProject("p")).resolves.toEqual({ ok: true });
  });

  it("goes to the list from the deleted thing's own page", async () => {
    use({ projects: [done], milestones: [done] });
    await expect(deleteProject("p", true)).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT;replace;/projects;"),
    });
    await expect(deleteMilestone("m", "demo")).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT;replace;/projects/demo/milestones;"),
    });
    expect(revalidatePath).toHaveBeenCalledTimes(2);
  });

  it("does not leave when the delete is refused", async () => {
    use({ milestones: [denied] });
    await expect(deleteMilestone("m", "demo")).resolves.toHaveProperty("error");
  });
});

describe("updateMilestoneStatus", () => {
  it("refreshes the page when the move worked but its reason was not saved", async () => {
    use({
      milestones: [
        { data: { status: "submitted", project_id: "p", projects: { owner_id: "owner" } }, error: null },
        done,
      ],
      milestone_reviews: [denied],
    });
    const result = await updateMilestoneStatus("m", "rejected", "Tests are missing.");
    expect(result.error).toContain("The milestone moved");
    expect(revalidatePath).toHaveBeenCalledOnce();
  });
});
