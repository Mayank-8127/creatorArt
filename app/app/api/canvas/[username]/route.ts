import { NextRequest, NextResponse } from "next/server";
import { countLeaves, getMetadata, listLeaves } from "@/app/lib/repositories/canvas";
import { getCreatorStats, topSpenders } from "@/app/lib/repositories/stats";
import { getInfluencer } from "@/app/lib/repositories/influencers";
import { CANVAS_LEAF_COUNT, DEFAULT_IMAGE_ROOT_HEX } from "@/app/lib/merkle-constants";

const DEFAULT_TREE_DEPTH = Math.trunc(Math.log2(CANVAS_LEAF_COUNT));

function parseNumber(value: string | null, fallback: number): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ username: string }> },
) {
  const { username } = await context.params;
  const searchParams = request.nextUrl.searchParams;
  const limit = Math.max(1, Math.min(5000, parseNumber(searchParams.get("limit"), 1000)));
  const skip = parseNumber(searchParams.get("skip"), 0);

  const [metadata, leaves, stats, influencer, spenders, totalLeaves] = await Promise.all([
    getMetadata(username),
    listLeaves({ influencer: username, limit, skip }),
    getCreatorStats(username),
    getInfluencer(username),
    topSpenders({ scope: "creator", influencer: username, limit: 10 }),
    countLeaves(username),
  ]);

  if (!metadata && !influencer && !stats) {
    return NextResponse.json({ error: "creator not indexed" }, { status: 404 });
  }

  const items = leaves.map((leaf) => ({
    leafIndex: leaf.leafIndex,
    x: leaf.x,
    y: leaf.y,
    color: leaf.color,
    changeCount: leaf.changeCount,
    hash: leaf.hash,
    updatedAt: leaf.updatedAt.toISOString(),
  }));

  return NextResponse.json({
    influencer: username,
    root: metadata?.root ?? DEFAULT_IMAGE_ROOT_HEX,
    treeDepth: metadata?.treeDepth ?? DEFAULT_TREE_DEPTH,
    stats: stats
      ? {
          totalChanges: stats.totalChanges,
          totalSpendLamports: stats.totalSpendLamports,
          currentPriceLamports: stats.currentPriceLamports,
          updatedAt: stats.updatedAt.toISOString(),
        }
      : null,
    profile: influencer
      ? {
          activeWallet: influencer.activeWallet ?? null,
          pendingEscrowLamports: influencer.pendingEscrowLamports,
          imageRoot: influencer.imageRoot,
          totalChanges: influencer.totalChanges,
        }
      : null,
    leaves: items,
    pagination: {
      limit,
      skip,
      count: items.length,
      total: totalLeaves,
      hasMore: skip + items.length < totalLeaves,
    },
    biggestSpenders: spenders.map((spender) => ({
      wallet: spender.wallet,
      totalLamports: spender.totalLamports,
      updatedAt: spender.updatedAt.toISOString(),
    })),
  });
}
