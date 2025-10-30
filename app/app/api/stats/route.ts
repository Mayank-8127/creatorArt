import { NextResponse } from "next/server";
import { fetchCreatorsOverview, fetchPlatformOverview } from "@/app/lib/services/publicData";

export async function GET() {
  const [platform, creators] = await Promise.all([
    fetchPlatformOverview(),
    fetchCreatorsOverview(),
  ]);

  return NextResponse.json({
    global: platform.global,
    creators: creators.map((creator) => ({
      influencer: creator.username,
      displayName: creator.displayName,
      totalChanges: creator.metrics?.totalChanges ?? 0,
      totalSpendLamports: creator.metrics?.totalSpendLamports ?? "0",
      currentPriceLamports: creator.metrics?.currentPriceLamports ?? "0",
      lastSignature: creator.metrics?.lastSignature ?? null,
      lastSlot: creator.metrics?.lastSlot ?? null,
      updatedAt: creator.metrics?.updatedAt ?? null,
      pendingEscrowLamports: creator.pendingEscrowLamports,
      leafCount: creator.leafCount,
    })),
    topSpenders: platform.topSpenders,
  });
}
