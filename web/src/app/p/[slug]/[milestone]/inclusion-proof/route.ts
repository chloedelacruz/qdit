import { getPublicInclusionProof } from "@/lib/queries";

/**
 * A published milestone's `qdit-inclusion-proof/v2` file, for somebody with no
 * account (QDIT-93). Private, missing and unbatched are one answer, as on the
 * page beside it.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string; milestone: string }> }) {
  const { slug, milestone } = await params;
  const proof = await getPublicInclusionProof(slug, milestone);
  if (!proof) return new Response("Not found.", { status: 404 });

  return new Response(`${JSON.stringify(proof, null, 2)}\n`, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="qdit-inclusion-proof-${proof.milestone_id}.json"`,
      "cache-control": "no-store",
    },
  });
}
