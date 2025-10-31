import { NextRequest, NextResponse } from "next/server";
import { hashLeaf, hashInternal } from "@/app/lib/merkle";
import { DEFAULT_CANVAS_SIDE, DEFAULT_TREE_DEPTH } from "@/app/lib/constants";
import { getLeafByIndex, getMetadata, getNodeHash } from "@/app/lib/repositories/canvas";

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

  const depth = metadata.treeDepth ?? DEFAULT_TREE_DEPTH;
  const width = Math.max(DEFAULT_CANVAS_SIDE, Math.pow(2, Math.ceil(depth / 2)));
  const leafCache = new Map<string, Awaited<ReturnType<typeof getLeafByIndex>> | null>();
  const nodeCache = new Map<string, string>();

  function indexToCoord(index: bigint): { x: number; y: number } {
    const bigWidth = BigInt(width);
    const y = index / bigWidth;
    const x = index % bigWidth;
    return { x: Number(x), y: Number(y) };
  }

  async function getLeafHash(leafIndex: bigint, skipDb = false): Promise<string> {
    const cacheKey = `0:${leafIndex.toString()}`;
    const cached = nodeCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    let leafDoc = leafCache.get(leafIndex.toString()) ?? null;
    if (!skipDb && !leafCache.has(leafIndex.toString())) {
      leafDoc = await getLeafByIndex({ influencer: username, leafIndex });
      leafCache.set(leafIndex.toString(), leafDoc);
    }

    if (leafDoc?.hash) {
      nodeCache.set(cacheKey, leafDoc.hash);
      return leafDoc.hash;
    }

    const { x, y } = indexToCoord(leafIndex);
    const defaultHash = hashLeaf({
      x,
      y,
      color: [0, 0, 0, 0],
      changeCount: BigInt(0),
    }).toString("hex");
    nodeCache.set(cacheKey, defaultHash);
    return defaultHash;
  }

  async function getNodeHashRecursive(currentDepth: number, nodeIndex: bigint, forceDefault = false): Promise<string> {
    const cacheKey = `${currentDepth}:${nodeIndex.toString()}`;
    const cached = nodeCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    if (currentDepth === 0) {
      const leafHash = await getLeafHash(nodeIndex, forceDefault);
      nodeCache.set(cacheKey, leafHash);
      return leafHash;
    }

    let stored: string | null = null;
    if (!forceDefault) {
      stored = await getNodeHash({ influencer: username, depth: currentDepth, index: nodeIndex });
    }
    if (stored) {
      nodeCache.set(cacheKey, stored);
      return stored;
    }

    const forceChildren = true;
    const left = await getNodeHashRecursive(currentDepth - 1, nodeIndex * BigInt(2), forceChildren);
    const right = await getNodeHashRecursive(currentDepth - 1, nodeIndex * BigInt(2) + BigInt(1), forceChildren);
    const computed = hashInternal(Buffer.from(left, "hex"), Buffer.from(right, "hex")).toString("hex");
    nodeCache.set(cacheKey, computed);
    return computed;
  }

  const proofs = [];

  for (const rawIndex of indices) {
    const leafIndex = BigInt(typeof rawIndex === "string" ? rawIndex : rawIndex?.toString?.() ?? "0");
    const leafDoc = await getLeafByIndex({ influencer: username, leafIndex });
    leafCache.set(leafIndex.toString(), leafDoc);

    const proof: string[] = [];
    let cursor = leafIndex;
    for (let level = 0; level < depth; level += 1) {
      const isEven = (cursor & BigInt(1)) === BigInt(0);
      const siblingIndex = isEven ? cursor + BigInt(1) : cursor - BigInt(1);
      const siblingHash = await getNodeHashRecursive(level, siblingIndex);
      proof.push(siblingHash);
      cursor >>= BigInt(1);
    }

    proofs.push({
      leafIndex: leafIndex.toString(),
      proof,
      leaf: leafDoc
        ? {
            leafIndex: leafDoc.leafIndex,
            x: leafDoc.x,
            y: leafDoc.y,
            color: leafDoc.color,
            changeCount: leafDoc.changeCount,
            hash: leafDoc.hash,
            updatedAt: leafDoc.updatedAt.toISOString(),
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
