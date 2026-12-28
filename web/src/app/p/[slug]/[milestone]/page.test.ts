import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DocSourceCheck, MilestoneRead } from "@/lib/chain/doqtri-registry";
import type { V2Approvals } from "@/lib/chain/v2";
import type { PublicProof } from "@/lib/queries";

/**
 * The public milestone page, rendered to markup with its data mocked (WP-3.2).
 *
 * The page is an async server component, so it is called as a function and
 * the element it returns is rendered the way the unit tests render every
 * server component here: to static markup, in Node, without a DOM.
 *
 * The golden file is the markup the page produced for an unlinked milestone
 * before WP-3.2 touched it. A milestone with no doqtri link must render
 * exactly that, byte for byte, and must not ask the registry anything.
 *
 * One deliberate change since (WP-2.12, D-83): "Current proof hash" is a
 * SHA-256 of the milestone content, not a transaction, so it lost its
 * stellar.expert /tx/ link, which only ever opened "not found", and its copy
 * button says "Copy hash". The golden file was edited for exactly that and
 * nothing else; the test below checks both halves. The same deliberate D-83
 * edit, finished in WP-2.14: the intro sentence above it said "Every hash
 * below opens on stellar.expert.", no longer true of the proof hash, and now
 * says "Every transaction and contract below opens on stellar.expert." (the
 * history's signers are not links). Those two sentences are the only other
 * difference from the pre-WP-3.2 markup.
 *
 * QDIT-34 regenerated the file for markup only, no words: the explorer icon is
 * qdit's own glyph instead of lucide's, and the hash buttons grow to a 44px
 * target under a coarse pointer (`pointer-coarse:size-11`). QDIT-35 again for
 * markup only: buttons gained a press state (`active:…:brightness-95`).
 * QDIT-103 too: small buttons gained a 44px hit area under a coarse pointer
 * and library icons a 1.5 stroke.
 */

const stub = vi.hoisted(() => ({
  proof: null as unknown,
  check: vi.fn(),
  milestone: vi.fn(),
  approvals: vi.fn(),
  inclusion: vi.fn(),
}));

vi.mock("@/lib/queries", () => ({
  getPublicProof: async () => stub.proof,
  getPublicInclusionProof: stub.inclusion,
}));

// Only the chain read is stubbed; the pure helpers the block uses stay real.
vi.mock("@/lib/chain/doqtri-registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chain/doqtri-registry")>()),
  checkDocSource: stub.check,
  checkMilestoneRecord: stub.milestone,
}));

vi.mock("@/lib/chain/v2", () => ({ readV2Approvals: stub.approvals }));

const { default: PublicProofPage } = await import("@/app/p/[slug]/[milestone]/page");

const UNLINKED: PublicProof = {
  projectName: "Soroban payroll",
  projectSlug: "soroban-payroll",
  milestoneId: "b81e4f07-6a2c-4d93-8e5f-0c7a9b3d2e61",
  title: "Escrow contract",
  status: "approved",
  dueDate: "2026-11-15",
  network: "testnet",
  contractId: "CBP3NKXCRUSOJLLUXDF5AIRNPAC6IL7TFJ2KCNL5A2GTKC2MB7M4OHVG",
  registeredTx: "1f0c3a9b7d2e4f6a8c0b1d3e5f7a9c2b4d6e8f0a1c3e5b7d9f1a3c5e7b9d0f5e",
  ownerAddress: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  anchors: [
    {
      action: "submit",
      proofHash: "9c56cc51b374c3ba189210d5b6d4bf57790d351c96c47c02190ecf1e430635ab",
      version: 1,
      txHash: "5e1f0c3a9b7d2e4f6a8c0b1d3e5f7a9c2b4d6e8f0a1c3e5b7d9f1a3c5e7b9d0f",
      network: "testnet",
      signerAddress: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
      ledger: 123456,
      createdAt: "2026-10-22T08:11:40.000Z",
    },
    {
      action: "approve",
      proofHash: null,
      version: 2,
      txHash: "6f2a1d4bac8e3f5a7b9d1c2e4f6a8b0c3d5e7f9a1b2c4d6e8f0a2b4c6d8e0f1a",
      network: "testnet",
      signerAddress: "GA6HCMBLTZS5VYYBCATRBRZ3BZJMAFUDKYYF6AH6MVCMGWMRDNSWJPIH",
      ledger: 123999,
      createdAt: "2026-10-23T10:00:00.000Z",
    },
  ],
  reviews: [
    {
      fromStatus: "submitted",
      toStatus: "approved",
      reason: "Escrow audited and deployed.",
      createdAt: "2026-10-23T10:00:05.000Z",
    },
  ],
};

const GOLDEN = new URL("./page.unlinked.golden.html", import.meta.url);

async function render(proof: PublicProof): Promise<string> {
  stub.proof = proof;
  const element = await PublicProofPage({
    params: Promise.resolve({ slug: proof.projectSlug, milestone: proof.milestoneId }),
  });
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  stub.check.mockReset();
  stub.milestone.mockReset();
  stub.approvals.mockReset();
});

afterEach(() => {
  stub.proof = null;
});

describe("public milestone page, unlinked", () => {
  it("renders exactly the pre-WP-3.2 markup and reads no registry", async () => {
    const html = await render(UNLINKED);

    expect(html).toBe(readFileSync(GOLDEN, "utf8"));
    expect(html).not.toContain("doqtri");
    expect(html).not.toContain("Proof chain");
    expect(stub.check).not.toHaveBeenCalled();
    expect(stub.milestone).not.toHaveBeenCalled();
    expect(stub.approvals).not.toHaveBeenCalled();
    expect(stub.inclusion).not.toHaveBeenCalled();
  });

  it("shows the current proof hash copyable, with no transaction link (D-83)", async () => {
    const html = await render(UNLINKED);
    const hash = UNLINKED.anchors[0].proofHash as string;

    expect(html).toContain(`title="${hash}"`);
    expect(html).toContain('aria-label="Copy hash"');
    expect(html).not.toContain(`/tx/${hash}`);
    // The anchoring transactions in the history still link /tx/.
    expect(html).toContain(`/tx/${UNLINKED.anchors[0].txHash}"`);
    expect(html).toContain(`/tx/${UNLINKED.anchors[1].txHash}"`);
    // The intro no longer says every hash opens on stellar.expert.
    expect(html).not.toContain("Every hash below opens on stellar.expert.");
    expect(html).toContain("Every transaction and contract below opens on stellar.expert.");
  });
});

describe("public milestone page, linked to a doqtri heading", () => {
  const LINKED: PublicProof = {
    ...UNLINKED,
    docSource: {
      docId: "c2d1e0f9-8a7b-4c6d-9e5f-4a3b2c1d0e9f",
      nodeId: "h4",
      nodeLabel: "Escrow contract",
      docVersion: 3,
      docLink: "https://www.doqtri.xyz/d/c2d1e0f9-8a7b-4c6d-9e5f-4a3b2c1d0e9f",
      projectId: "3f6c2a1e-8b4d-4c7e-9a10-2d5b7e9f1c34",
    },
  };

  const APPROVED_V2: MilestoneRead = {
    ok: true,
    record: {
      status: "Approved",
      version: 2,
      proofHash: UNLINKED.anchors[0].proofHash as string,
      submitter: UNLINKED.ownerAddress as string,
      timestamp: 1792656700,
    },
  };

  const VERIFIED: DocSourceCheck = {
    state: "verified",
    network: "testnet",
    registryId: "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ",
    chainVersion: 3,
    docUpdatedAt: 1792843200,
    node: { state: "current", status: "Verified", signedVersion: 2, milestoneStatus: "Approved" },
    nodeUpdatedAt: 1792843200,
  };

  it("checks the heading's record against the project's own registration", async () => {
    stub.check.mockResolvedValue(VERIFIED);

    await render(LINKED);

    expect(stub.check).toHaveBeenCalledTimes(1);
    expect(stub.check).toHaveBeenCalledWith(
      LINKED.docSource,
      {
        milestoneId: LINKED.milestoneId,
        project: { id: LINKED.docSource?.projectId, network: "testnet", contractId: LINKED.contractId },
      },
      { freshMilestone: false },
    );
  });

  it("adds the proof chain and the Planned in doqtri block and changes nothing else", async () => {
    stub.check.mockResolvedValue(VERIFIED);
    stub.milestone.mockResolvedValue(APPROVED_V2);

    const html = await render(LINKED);
    const chain = /<section data-slot="proof-chain"[\s\S]*?<\/section>/.exec(html);
    const block = /<section data-slot="planned-in-doqtri"[\s\S]*?<\/section>/.exec(html);

    expect(chain?.[0]).toContain("Proof chain");
    // The chain comes first, then the block, both where the block used to be.
    expect(html.indexOf(chain?.[0] ?? "-")).toBeLessThan(html.indexOf(block?.[0] ?? "-"));
    expect(block?.[0]).toContain("Planned in doqtri");
    expect(block?.[0]).toContain("Verified: planned in node h4, plan at v3");
    expect(html.replace(chain?.[0] ?? "", "").replace(block?.[0] ?? "", "")).toBe(readFileSync(GOLDEN, "utf8"));
  });

  it("reads the milestone's record on the project's contract and shows four steps from it", async () => {
    stub.check.mockResolvedValue(VERIFIED);
    stub.milestone.mockResolvedValue(APPROVED_V2);

    const html = await render(LINKED);

    expect(stub.milestone).toHaveBeenCalledTimes(1);
    expect(stub.milestone).toHaveBeenCalledWith(
      { id: LINKED.docSource?.projectId, network: "testnet", contractId: LINKED.contractId },
      LINKED.milestoneId,
      { fresh: false },
    );
    expect([...html.matchAll(/data-step="([a-z]+)" data-step-state="([a-z]+)"/g)].map((m) => [m[1], m[2]])).toEqual([
      ["plan", "done"],
      ["submitted", "done"],
      ["approved", "done"],
      ["verified", "done"],
    ]);
    // Approved links the approve transaction qdit recorded at v2. The fixture's only submit row is
    // v1, so Submitted links the contract with the event-window note instead.
    expect(html).toContain(`/tx/${UNLINKED.anchors[1].txHash}"`);
    expect(html).toContain("older than that cannot be looked up");
  });

  it("checks a project that never registered with no registration to hold the node to", async () => {
    stub.check.mockResolvedValue({ ...VERIFIED, state: "unreachable", chainVersion: null, node: null });
    const unregistered = { ...LINKED.docSource!, projectId: null };

    const html = await render({ ...LINKED, network: null, contractId: null, docSource: unregistered });

    expect(stub.check).toHaveBeenCalledWith(
      unregistered,
      { milestoneId: LINKED.milestoneId, project: null },
      { freshMilestone: false },
    );
    expect(html).toContain('data-state="unreachable"');
    expect(html).toContain("Could not check");
    // Nothing to read on milestone_proof: the chain says so rather than asking.
    expect(stub.milestone).not.toHaveBeenCalled();
    expect(html).toContain('data-step="submitted" data-step-state="pending"');
    expect(html).toContain('data-step="verified" data-step-state="unchecked"');
  });

  // D-97: a cached Submitted record next to qdit's newer approve anchor.
  const SUBMITTED_V2: MilestoneRead = {
    ok: true,
    record: {
      status: "Submitted",
      version: 2,
      proofHash: UNLINKED.anchors[0].proofHash as string,
      submitter: UNLINKED.ownerAddress as string,
      timestamp: 1792656700,
    },
  };
  const STALE: DocSourceCheck = {
    ...VERIFIED,
    node: { state: "current", status: "Verified", signedVersion: 2, milestoneStatus: "Submitted" },
  };

  it("reads the record again, uncached, before it shows qdit's record contradicting it (D-97)", async () => {
    stub.check.mockImplementation(async (_s, _c, options?: { freshMilestone?: boolean }) =>
      options?.freshMilestone ? VERIFIED : STALE,
    );
    stub.milestone.mockImplementation(async (_p, _m, options?: { fresh?: boolean }) =>
      options?.fresh ? APPROVED_V2 : SUBMITTED_V2,
    );

    const html = await render(LINKED);

    expect(stub.milestone.mock.calls.map((call) => call[2])).toEqual([{ fresh: false }, { fresh: true }]);
    expect(stub.check.mock.calls.map((call) => call[2])).toEqual([{ freshMilestone: false }, { freshMilestone: true }]);
    expect([...html.matchAll(/data-step="([a-z]+)" data-step-state="([a-z]+)"/g)].map((m) => m[2])).toEqual([
      "done",
      "done",
      "done",
      "done",
    ]);
    expect(html).not.toContain("Does not match");
  });

  it("still says Does not match when the fresh read agrees with the cache", async () => {
    stub.check.mockResolvedValue(STALE);
    stub.milestone.mockResolvedValue(SUBMITTED_V2);

    const html = await render(LINKED);

    expect(stub.milestone).toHaveBeenCalledTimes(2);
    expect(html).toContain('data-step="approved" data-step-state="mismatch"');
    expect(html).toContain("qdit recorded an approval of v2, but milestone_proof on Testnet says v2 awaits a decision.");
  });
});

describe("public milestone page, project on milestone_proof_v2 (QDIT-81)", () => {
  const V2: PublicProof = {
    ...UNLINKED,
    contractId: "CAIBMWYDR37HTGITV64BNHWMCFY5Z2UNGA7LTE2JAEKL4PTHGJ7BBFNB",
    chainVersion: 2,
    projectId: "3f6c2a1e-8b4d-4c7e-9a10-2d5b7e9f1c34",
  };
  const HASH = UNLINKED.anchors[0].proofHash as string;
  const [A1, A2, A3, SUBMITTER, LEFT] = ["A1", "A2", "A3", "SUB", "LEFT"].map((name) => `G${name.padEnd(55, "A")}`);
  const members = [
    { address: A1, role: "Approver" as const },
    { address: A2, role: "Approver" as const },
    { address: A3, role: "Approver" as const },
    { address: SUBMITTER, role: "Submitter" as const },
  ];

  type Milestone = (V2Approvals & { ok: true })["milestone"];
  const approvals = (milestone: Partial<Milestone>): V2Approvals => ({
    ok: true,
    members,
    milestone: {
      ok: false,
      network: "testnet",
      contractId: V2.contractId!,
      projectId: V2.projectId!,
      milestoneId: V2.milestoneId,
      status: "Submitted",
      version: 1,
      proofHash: HASH,
      submitter: SUBMITTER,
      submittedAt: 1792656700,
      approvers: [],
      threshold: 2,
      owner: UNLINKED.ownerAddress,
      reasons: [],
      ...milestone,
    },
  });

  it("shows the batch and its proof download, only for a milestone in one (QDIT-93)", async () => {
    stub.proof = V2;
    stub.approvals.mockResolvedValue({ ok: false });
    const render = async () =>
      renderToStaticMarkup(
        await PublicProofPage({ params: Promise.resolve({ slug: V2.projectSlug, milestone: V2.milestoneId }) }),
      );
    stub.inclusion.mockResolvedValue(null);
    expect(await render()).not.toContain("batch");

    stub.inclusion.mockResolvedValue({
      leaf_count: 12,
      root: "a".repeat(64),
      anchor: { tx_hash: "b".repeat(64), ledger: 7, timestamp: 1 },
    });
    const html = await render();
    expect(html).toContain(`href="/p/${V2.projectSlug}/${V2.milestoneId}/inclusion-proof"`);
    expect(html).toContain(`/tx/${"b".repeat(64)}`);
    expect(html).toContain(">12</dd>");
    expect(html).toContain("npx @qdit/verify proof");
  });

  async function block(answer: V2Approvals): Promise<string> {
    stub.approvals.mockResolvedValue(answer);
    const html = await render(V2);
    return /<section data-slot="chain-approvals"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
  }

  it("reads the project's own registration, against the hash the page shows", async () => {
    await block({ ok: false });
    expect(stub.approvals).toHaveBeenCalledWith(
      { id: V2.projectId, network: "testnet", contractId: V2.contractId },
      V2.milestoneId,
      HASH,
    );
  });

  it("approved: says by how many, with the threshold and the whole roster", async () => {
    const html = await block(approvals({ ok: true, status: "Approved", approvers: [A1, A3] }));
    expect(html).toContain('data-state="approved"');
    expect(html).toContain("text-success");
    expect(html).toContain("Approved on chain by 2 approvers");
    expect(html).toContain("2 of 2 approvals");
    for (const { address } of members) expect(html).toContain(`title="${address}"`);
    // One row per person, and only the two who signed are marked.
    expect(html.match(/<li/g)).toHaveLength(members.length);
    expect(html.match(/Approved<\/span>/g)).toHaveLength(2);
    expect(html).not.toContain("Waiting");
  });

  it("an approver who left the roster is still listed", async () => {
    const html = await block(approvals({ ok: true, status: "Approved", approvers: [A1, LEFT] }));
    expect(html).toContain(`title="${LEFT}"`);
    expect(html).toContain("No longer on the roster");
  });

  it.each<[string, V2Approvals, string, string]>([
    ["below the threshold", approvals({ approvers: [A1] }), "waiting", "1 of 2 approvals"],
    ["rejected", approvals({ status: "Rejected" }), "rejected", "Rejected on chain"],
    ["no record", approvals({ status: null, version: null, proofHash: null }), "none", "No proof on the contract yet"],
    ["another hash", approvals({ ok: true, status: "Approved", approvers: [A1, A2], proofHash: "0".repeat(64) }), "mismatch", "Does not match this page"],
    ["a failed read", { ok: false }, "unchecked", "Could not check"],
  ])("%s: never in the success tone", async (_, answer, state, label) => {
    const html = await block(answer);
    expect(html).toContain(`data-state="${state}"`);
    expect(html).toContain(label);
    expect(html).not.toContain("text-success");
    expect(html).not.toContain("Approved on chain");
  });

  it("below the threshold: marks who is still waited on, in the same list", async () => {
    const html = await block(approvals({ approvers: [A1] }));
    expect(html).toContain("Waiting for 1 more approval");
    expect(html.match(/Waiting<\/span>/g)).toHaveLength(2);
    // A visitor is never told it is their turn.
    expect(html).not.toContain("Your turn");
  });

  it("shows the roster before any proof, and no roster when the read failed", async () => {
    expect(await block(approvals({ status: null, version: null, proofHash: null }))).toContain(`title="${A2}"`);
    expect(await block({ ok: false })).not.toContain("approvals needed");
  });
});
