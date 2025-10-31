import { NextRequest, NextResponse } from "next/server";
import { buildProof, getLeafByIndex, getMetadata } from "@/app/lib/repositories/canvas";

export async function POST(request: NextRequest, context: { params: Promise<{ username: string }> }) {
  const { username } = await context.params;
  const body = await request.json().catch(() => null);
  const indices = Array.isArray(body?.leafIndices) ? body.leafIndices : [];

  if (!indices.length) {
    return NextResponse.json({ error: "leafIndices array required" }, { status: 400 });
  }

  const metadata = await getMetadata(username);
  if (!metadata) {
    return NextResponse.json({ error: "creator not indexed" }, { status: 404 });
  }

  const depth = metadata.treeDepth ?? 0;
  const proofs = [];

  for (const rawIndex of indices) {
    const leafIndex = BigInt(typeof rawIndex === "string" ? rawIndex : rawIndex?.toString?.() ?? "0");
    const [leaf, proof] = await Promise.all([
      getLeafByIndex({ influencer: username, leafIndex }),
      buildProof({ influencer: username, leafIndex, depth }),
    ]);
    proofs.push({
      leafIndex: leafIndex.toString(),
      proof,
      leaf: leaf
        ? {
            leafIndex: leaf.leafIndex,
            x: leaf.x,
            y: leaf.y,
            color: leaf.color,
            changeCount: leaf.changeCount,
            hash: leaf.hash,
            updatedAt: leaf.updatedAt.toISOString(),
          }
        : null,
    });
  }

  return NextResponse.json({
    root: metadata.root,
    treeDepth: depth,
    proofs,
  });
}
