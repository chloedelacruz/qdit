import { readFileSync } from "node:fs";
import type * as Verify from "@qdit/verify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_PROOF_FILE_BYTES } from "@/lib/constants";

/**
 * The file is a real one, anchored on Testnet on 2026-11-22. Reading the chain
 * is stubbed; anything the verifier refuses before that runs for real.
 */
const FILE = readFileSync(
  new URL("../../../../../docs/evidence/qa-2026-11-22/batches/qa-1/approved/proofs/00000-milestone-1.json", import.meta.url),
  "utf8",
);
const proof = JSON.parse(FILE);

const getUser = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ getUser: () => getUser() }));

const readChain = vi.fn();
vi.mock("@qdit/verify", async (importOriginal) => {
  const real = await importOriginal<typeof Verify>();
  return {
    ...real,
    verifyInclusion: async (text: string, options: Verify.VerifyInclusionOptions) => {
      expect(options.onChain).toBe(true);
      // Fails on its first read, so only what is refused before one gets past.
      const down = { getNetwork: async () => Promise.reject(new Error("down")) } as unknown as Verify.RpcLike;
      try {
        return await real.verifyInclusion(text, { ...options, server: down });
      } catch (error) {
        if ((error as Verify.VerifyError).code !== "RPC") throw error;
        return readChain();
      }
    },
  };
});

const signedInvocation = vi.fn();
vi.mock("@/lib/chain/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chain/client")>()),
  signedInvocation: (...args: unknown[]) => signedInvocation(...args),
}));

const { ANONYMOUS_LIMIT, POST } = await import("./route");
const { VerifyError } = await import("@qdit/verify");

let nextIp = 0;
const post = (body: string, ip = `192.0.2.${++nextIp}`) =>
  POST(new Request("https://qdit.test/api/verify-proof", { method: "POST", body, headers: { "x-forwarded-for": ip } }));

const VERIFIED = {
  ok: true,
  reasons: [],
  projectId: proof.project_id,
  milestoneId: proof.milestone_id,
  version: proof.version,
  batchId: proof.batch_id,
  contractId: proof.contract_id,
  batch: { root: proof.root, leafCount: proof.leaf_count, ledger: proof.anchor.ledger, timestamp: proof.anchor.timestamp },
  submission: { recorded: true, status: "Approved" },
};
const fetchMock = vi.fn();
const horizon = (tx: object, status = 200) => fetchMock.mockImplementation(async () => Response.json(tx, { status }));
const TX = { successful: true, ledger: proof.anchor.ledger, envelope_xdr: "XDR" };

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK", "testnet");
  vi.stubEnv("NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID", proof.contract_id);
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  getUser.mockResolvedValue(null);
  readChain.mockResolvedValue(VERIFIED);
  signedInvocation.mockReturnValue({ source: "G", args: [proof.project_id, proof.batch_id] });
  horizon(TX);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  fetchMock.mockReset();
});

describe("POST /api/verify-proof", () => {
  it("verifies a real file, signed out, and confirms its transaction", async () => {
    const response = await post(FILE);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      milestoneId: proof.milestone_id,
      batchId: proof.batch_id,
      milestoneStatus: "Approved",
      txHash: proof.anchor.tx_hash,
    });
  });

  it("answers a tampered file with the reasons, and never asks about its transaction", async () => {
    readChain.mockResolvedValue({ ...VERIFIED, ok: false, reasons: ["path does not lead to the root stored on chain"] });
    const body = await (await post(JSON.stringify({ ...proof, version: 9 }))).json();
    expect(body).toMatchObject({ ok: false, reasons: ["path does not lead to the root stored on chain"], txHash: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each<[string, () => void]>([
    ["does not exist", () => horizon({}, 404)],
    ["failed", () => horizon({ ...TX, successful: false })],
    ["is in another ledger", () => horizon({ ...TX, ledger: 1 })],
    ["anchored another batch", () => signedInvocation.mockReturnValue({ source: "G", args: [proof.project_id, "other"] })],
    ["calls something else", () => signedInvocation.mockImplementation(() => { throw new Error("not anchor_batch"); })],
  ])("refuses a file whose transaction %s", async (_, arrange) => {
    arrange();
    const body = await (await post(FILE)).json();
    expect(body).toMatchObject({ ok: false, txHash: null });
    expect(body.reasons[0]).toContain("did not anchor this batch");
  });

  it("refuses an unknown contract, whatever the file says", async () => {
    const contract_id = "CBP3NKXCRUSOJLLUXDF5AIRNPAC6IL7TFJ2KCNL5A2GTKC2MB7M4OHVG";
    const response = await post(JSON.stringify({ ...proof, contract_id }));
    expect(response.status).toBe(422);
    expect((await response.json()).error).toContain("isn't qdit's");
    expect(readChain).not.toHaveBeenCalled();
  });

  it.each(["", "not json", "null", "[]", "{}", JSON.stringify({ ...proof, path: "x" })])(
    "refuses something that isn't a proof: %s",
    async (body) => {
      const response = await post(body);
      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain("not a qdit inclusion proof");
    },
  );

  it("refuses an oversized file without parsing it", async () => {
    expect((await post(`${FILE}${" ".repeat(MAX_PROOF_FILE_BYTES)}`)).status).toBe(413);
    expect(readChain).not.toHaveBeenCalled();
  });

  it.each<[string, () => void]>([
    ["the RPC", () => readChain.mockRejectedValue(new VerifyError("RPC", "down"))],
    ["Horizon, by an error", () => horizon({}, 503)],
    ["Horizon, by a timeout", () => fetchMock.mockRejectedValue(new Error("timeout"))],
  ])("says it could not check when %s fails, not that the file is invalid", async (_, arrange) => {
    arrange();
    const response = await post(FILE);
    expect(response.status).toBe(502);
    expect((await response.json()).error).toMatch(/^Could not check/);
  });

  it("limits signed-out callers per address", async () => {
    for (let i = 0; i < ANONYMOUS_LIMIT.limit; i++) expect((await post(FILE, "198.51.100.9")).status).toBe(200);
    expect((await post(FILE, "198.51.100.9")).status).toBe(429);
  });

  it("is off where v2 is off", async () => {
    vi.stubEnv("NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID", "");
    expect((await post(FILE)).status).toBe(404);
  });
});
