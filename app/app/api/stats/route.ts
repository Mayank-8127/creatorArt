import { NextResponse } from "next/server";
import { getGlobalStats, listCreatorStats, topSpenders } from "@/app/lib/repositories/stats";

export async function GET() {
  const [global, creators, spenders] = await Promise.all([
    getGlobalStats(),
    listCreatorStats(),
    topSpenders({ scope: "global", limit: 20 }),
  ]);

  return NextResponse.json({
    global: global
      ? {
          totalChanges: global.totalChanges,
          totalSpendLamports: global.totalSpendLamports,
          numCreators: global.numCreators,
          lastSignature: global.lastSignature ?? null,
          lastSlot: global.lastSlot ?? null,
          updatedAt: global.updatedAt.toISOString(),
        }
      : null,
    creators: creators.map((creator) => ({
      influencer: creator._id,
      totalChanges: creator.totalChanges,
      totalSpendLamports: creator.totalSpendLamports,
      currentPriceLamports: creator.currentPriceLamports,
      lastSignature: creator.lastSignature ?? null,
      lastSlot: creator.lastSlot ?? null,
      updatedAt: creator.updatedAt.toISOString(),
    })),
    topSpenders: spenders.map((spender) => ({
      scope: spender.scope,
      influencer: spender.influencer ?? null,
      wallet: spender.wallet,
      totalLamports: spender.totalLamports,
      updatedAt: spender.updatedAt.toISOString(),
    })),
  });
}
