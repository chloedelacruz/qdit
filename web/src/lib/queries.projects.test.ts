import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeDatabase } from "@/test/fake-supabase";

import { EMPTY_FILTERS } from "./filters";

const createClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => createClient(),
  getUser: async () => null,
}));

const { getTask, listDeployments, listProjects, taskProjects } = await import("./queries");

const CONTRACT = `C${"A".repeat(55)}`;

function project(id: string, network: "testnet" | "mainnet", done = 0) {
  return {
    id,
    slug: id,
    name: id,
    tasks: [{ count: 4 }],
    done: [{ count: done }],
    milestones: [],
    open_milestones: [],
    deployments: [
      { status: "testnet", network, contract_id: null, deployed_at: null, created_at: "2026-12-01" },
    ],
  };
}

function database(rows: unknown[], extra: Record<string, { data: unknown; error: null }[]> = {}) {
  const db = fakeDatabase({
    from: {
      projects: [
        { data: null, error: null, count: 9 },
        { data: rows, error: null, count: rows.length },
      ],
      ...extra,
    },
  });
  createClient.mockResolvedValue(db.client);
  return db;
}

const calls = (db: ReturnType<typeof fakeDatabase>, method: string) =>
  db.requests.findLast(({ name }) => name === "projects")!.calls.filter(([name]) => name === method);

afterEach(() => vi.clearAllMocks());

describe("listProjects", () => {
  it("limits in SQL when nothing is derived", async () => {
    const db = database([project("a", "testnet")]);
    await listProjects({ ...EMPTY_FILTERS, limit: 5 });
    expect(calls(db, "limit")).toEqual([["limit", 5]]);
  });

  it("counts and limits after the network filter, not before", async () => {
    const db = database([
      project("a", "testnet"),
      project("b", "mainnet"),
      project("c", "mainnet"),
    ]);
    const page = await listProjects({ ...EMPTY_FILTERS, network: ["mainnet"], limit: 1 });

    expect(calls(db, "limit")).toEqual([]);
    expect(page.rows.map((row) => row.id)).toEqual(["b"]);
    expect(page).toMatchObject({ matched: 2, total: 9 });
  });

  it("sorts by progress before cutting the page", async () => {
    database([project("a", "testnet", 1), project("b", "testnet", 3)]);
    const page = await listProjects({ ...EMPTY_FILTERS, sort: "progress", limit: 1 });
    expect(page.rows.map((row) => row.id)).toEqual(["b"]);
  });

  it("finds a pasted contract ID through the project's deployments", async () => {
    const db = database([project("a", "testnet")], {
      deployments: [{ data: [{ project_id: "a" }, { project_id: "a" }], error: null }],
    });
    await listProjects({ ...EMPTY_FILTERS, q: CONTRACT });

    const request = db.requests.find(({ name }) => name === "deployments")!;
    expect(request.calls).toContainEqual(["eq", "contract_id", CONTRACT]);
    expect(calls(db, "in")).toContainEqual(["in", "id", ["a"]]);
    expect(calls(db, "or")).toEqual([]);
  });
});

describe("getTask", () => {
  function answer(error: { code: string; message: string } | null) {
    const db = fakeDatabase({
      from: { tasks: [{ data: null, error }], profiles: [{ data: [], error: null }] },
    });
    createClient.mockResolvedValue(db.client);
    return db;
  }

  it("looks only inside the given project", async () => {
    const db = answer(null);
    await expect(getTask("p1", "t1")).resolves.toBeNull();
    const { calls: made } = db.requests.find(({ name }) => name === "tasks")!;
    expect(made).toContainEqual(["eq", "project_id", "p1"]);
  });

  it("treats a malformed id as no such task, and an outage as an error", async () => {
    answer({ code: "22P02", message: "invalid uuid" });
    await expect(getTask("p1", "nope")).resolves.toBeNull();
    answer({ code: "57014", message: "timeout" });
    await expect(getTask("p1", "t1")).rejects.toThrow("timeout");
  });
});

describe("taskProjects", () => {
  it("offers only projects the caller can contribute to, with their own lists", () => {
    const milestones = new Map([["a", [{ id: "m", title: "M" }]]]);
    expect(
      taskProjects(
        [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
          { id: "c", name: "C" },
        ],
        new Map([
          ["a", "member"],
          ["b", "viewer"],
        ]),
        milestones,
        new Map(),
      ),
    ).toEqual([{ id: "a", name: "A", milestones: [{ id: "m", title: "M" }], members: [] }]);
  });
});

describe("listDeployments", () => {
  const row = (id: string, projectId: string, status: string, day: string) => ({
    id,
    project_id: projectId,
    status,
    network: "testnet",
    contract_id: null,
    tx_hash: null,
    release_notes: null,
    deployed_at: day,
    created_at: day,
    deployed_by: null,
    projects: { name: projectId, slug: projectId },
  });

  it("filters current deployments, and keeps the unfiltered total", async () => {
    const db = fakeDatabase({
      from: {
        profiles: [{ data: [], error: null }],
        deployments: [
          {
            data: [
              row("3", "a", "mainnet_live", "2026-12-03"),
              row("2", "a", "testnet", "2026-12-02"),
              row("1", "b", "testnet", "2026-12-01"),
            ],
            error: null,
          },
        ],
      },
    });
    createClient.mockResolvedValue(db.client);

    const page = await listDeployments({}, { ...EMPTY_FILTERS, status: ["testnet"] });

    // Project a has moved on from testnet, so only b is on it now.
    expect(page.rows.map(({ id }) => id)).toEqual(["1"]);
    expect(page).toMatchObject({ total: 2, matched: 1 });
  });
});
