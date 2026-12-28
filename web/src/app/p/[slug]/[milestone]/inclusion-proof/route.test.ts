import { describe, expect, it, vi } from "vitest";

const getPublicInclusionProof = vi.fn();
vi.mock("@/lib/queries", () => ({
  getPublicInclusionProof: (...args: unknown[]) => getPublicInclusionProof(...args),
}));

const { GET } = await import("./route");

const params = Promise.resolve({ slug: "payroll", milestone: "m-1" });
const get = () => GET(new Request("https://qdit.test/"), { params });

describe("GET /p/{slug}/{milestone}/inclusion-proof", () => {
  it("downloads the stored file unchanged", async () => {
    const file = { format: "qdit-inclusion-proof/v2", milestone_id: "m-1", path: ["ab"] };
    getPublicInclusionProof.mockResolvedValue(file);
    const response = await get();
    expect(getPublicInclusionProof).toHaveBeenCalledWith("payroll", "m-1");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="qdit-inclusion-proof-m-1.json"');
    expect(await response.json()).toEqual(file);
  });

  it("is not found when the database publishes none", async () => {
    getPublicInclusionProof.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
  });
});
