import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

import type { ProjectMember } from "@/lib/queries";

const chain = vi.hoisted(() => ({ project: vi.fn(), members: vi.fn() }));
vi.mock("@/lib/chain/v2", () => ({ getV2Project: chain.project, getV2Members: chain.members }));
// The buttons open dialogs that sign; here only which ones are offered matters.
vi.mock("@/components/chain-roster-actions", () => ({
  AddToRosterButton: ({ title, member }: { title: string; member?: string }) => `[${title}|${member ?? "self"}]`,
  SetThresholdButton: ({ threshold, approvers }: { threshold: number; approvers: number }) =>
    `[threshold ${threshold} of ${approvers}]`,
}));

const { ChainRoster } = await import("./chain-roster");

const TARGET = { id: "p1", network: "testnet" as const, contractId: "C" };
const person = (id: string, role: ProjectMember["role"], walletAddress: string | null): ProjectMember => ({
  id,
  name: `${id}-name`,
  initials: "X",
  avatarUrl: null,
  walletAddress,
  role,
  joinedAt: "2026-12-16T00:00:00Z",
});
const MEMBERS = [
  // Registered with another wallet than the one on their profile.
  person("owner", "owner", "GPROFILE"),
  person("ana", "member", "GANA"),
  person("ben", "viewer", "GBEN"),
  person("cy", "member", null),
];

async function render(userId: string | null) {
  return renderToStaticMarkup(await ChainRoster({ target: TARGET, ownerId: "owner", members: MEMBERS, userId }));
}
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
/** The words of one person's row. */
const row = (html: string, name: string) =>
  words((html.match(/<li[\s\S]*?<\/li>/g) ?? []).find((li) => li.includes(name)) ?? "");

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  chain.project.mockResolvedValue({ owner: "GOWNER", threshold: 1 });
  chain.members.mockResolvedValue([
    { address: "GOWNER", role: "Approver" },
    { address: "GBEN", role: "Approver" },
    { address: "GSTRANGER", role: "Submitter" },
  ]);
});

it("shows each member's qdit role next to their chain role", async () => {
  const html = await render("ana");
  expect(row(html, "owner-name")).toContain("Owner in qdit · Approver on chain");
  expect(row(html, "ana-name")).toContain("Member in qdit · not on chain");
  expect(row(html, "ben-name")).toContain("Viewer in qdit · Approver on chain");
  expect(row(html, "GSTRANGER")).toContain("Not a member in qdit · Submitter on chain");
  expect(words(html)).toContain("2 approvers, 1 submitter");
});

it("offers the owner only what is left to do", async () => {
  const html = await render("owner");
  expect(row(html, "ana-name")).toContain("[Add to chain roster: ana-name|GANA]");
  expect(row(html, "ben-name")).not.toContain("[Add");
  expect(html).toContain("[threshold 1 of 2]");
});

it("offers anyone else nothing to sign", async () => {
  expect(words(await render("ana"))).not.toContain("[");
});

it("a member with no wallet is told what to do, and can't be added", async () => {
  expect(row(await render("owner"), "cy-name")).toContain("Needs to link a wallet in their Settings first.");
  expect(row(await render("cy"), "cy-name")).toContain("Link a wallet in Settings to be added.");
  expect(row(await render("owner"), "cy-name")).not.toContain("[Add");
});

it("with one approver there is no threshold to change, and an owner off the roster can join", async () => {
  chain.members.mockResolvedValue([{ address: "GBEN", role: "Approver" }]);
  const html = await render("owner");
  expect(html).not.toContain("[threshold");
  expect(html).toContain("The owner is not on the chain roster yet.");
  expect(row(html, "owner-name")).toContain("[Add yourself to the chain roster|self]");
});

it("a failed read shows no roster and no buttons", async () => {
  chain.members.mockRejectedValue(new Error("RPC down"));
  const html = await render("owner");
  expect(html).toContain("Could not read the roster on chain");
  expect(words(html)).not.toContain("[");
  expect(html).not.toContain("<li");
});
