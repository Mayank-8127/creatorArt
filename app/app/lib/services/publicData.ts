import { getInfluencer, listInfluencers } from "../repositories/influencers";
import { countLeaves, getMetadata } from "../repositories/canvas";
import { getCreatorStats, getGlobalStats, listCreatorStats, topSpenders } from "../repositories/stats";
import { DEFAULT_IMAGE_ROOT_HEX } from "../merkle-constants";

export interface CreatorOverview {
  username: string;
  displayName: string;
  description?: string;
  imageRoot: string;
  activeWallet: string | null;
  pendingEscrowLamports: string;
  metrics: {
    totalChanges: number;
    totalSpendLamports: string;
    currentPriceLamports: string;
    lastSignature: string | null;
    lastSlot: number | null;
    updatedAt: string;
  } | null;
  leafCount: number;
}

export interface PlatformOverview {
  global: {
    totalChanges: number;
    totalSpendLamports: string;
    numCreators: number;
    lastSignature: string | null;
    lastSlot: number | null;
    updatedAt: string | null;
  } | null;
  topSpenders: Array<{
    wallet: string;
    totalLamports: string;
    updatedAt: string;
  }>;
}

export async function fetchCreatorsOverview(): Promise<CreatorOverview[]> {
  const [influencers, creatorStats] = await Promise.all([
    listInfluencers(),
    listCreatorStats(),
  ]);

  const statsById = new Map(creatorStats.map((entry) => [entry._id, entry]));
  const creators: CreatorOverview[] = [];

  for (const influencer of influencers) {
    const stats = statsById.get(influencer.username) ?? null;
    const [metadata, leafCount] = await Promise.all([
      getMetadata(influencer.username),
      countLeaves(influencer.username),
    ]);
    creators.push({
      username: influencer.username,
      displayName: influencer.displayName ?? influencer.username,
      description: influencer.description,
  imageRoot: metadata?.root ?? influencer.imageRoot ?? DEFAULT_IMAGE_ROOT_HEX,
      activeWallet: influencer.activeWallet ?? null,
      pendingEscrowLamports: influencer.pendingEscrowLamports,
      metrics: stats
        ? {
            totalChanges: stats.totalChanges,
            totalSpendLamports: stats.totalSpendLamports,
            currentPriceLamports: stats.currentPriceLamports,
            lastSignature: stats.lastSignature ?? null,
            lastSlot: stats.lastSlot ?? null,
            updatedAt: stats.updatedAt.toISOString(),
          }
        : null,
      leafCount,
    });
    statsById.delete(influencer.username);
  }

  for (const leftover of statsById.values()) {
    const leafCount = await countLeaves(leftover._id);
    creators.push({
      username: leftover._id,
      displayName: leftover._id,
      description: undefined,
      imageRoot: "",
      activeWallet: null,
      pendingEscrowLamports: "0",
      metrics: {
        totalChanges: leftover.totalChanges,
        totalSpendLamports: leftover.totalSpendLamports,
        currentPriceLamports: leftover.currentPriceLamports,
        lastSignature: leftover.lastSignature ?? null,
        lastSlot: leftover.lastSlot ?? null,
        updatedAt: leftover.updatedAt.toISOString(),
      },
      leafCount,
    });
  }

  return creators;
}

export async function fetchPlatformOverview(): Promise<PlatformOverview> {
  const [global, spenders] = await Promise.all([
    getGlobalStats(),
    topSpenders({ scope: "global", limit: 10 }),
  ]);

  return {
    global:
      global
        ? {
            totalChanges: global.totalChanges,
            totalSpendLamports: global.totalSpendLamports,
            numCreators: global.numCreators,
            lastSignature: global.lastSignature ?? null,
            lastSlot: global.lastSlot ?? null,
            updatedAt: global.updatedAt.toISOString(),
          }
        : null,
    topSpenders: spenders.map((spender) => ({
      wallet: spender.wallet,
      totalLamports: spender.totalLamports,
      updatedAt: spender.updatedAt.toISOString(),
    })),
  };
}

export async function fetchCreatorOverview(username: string): Promise<CreatorOverview | null> {
  const [influencer, stats, metadata, leafCount] = await Promise.all([
    getInfluencer(username),
    getCreatorStats(username),
    getMetadata(username),
    countLeaves(username),
  ]);

  if (!influencer && !stats) {
    return null;
  }

  return {
    username,
    displayName: influencer?.displayName ?? username,
    description: influencer?.description,
  imageRoot: metadata?.root ?? influencer?.imageRoot ?? DEFAULT_IMAGE_ROOT_HEX,
    activeWallet: influencer?.activeWallet ?? null,
    pendingEscrowLamports: influencer?.pendingEscrowLamports ?? "0",
    metrics: stats
      ? {
          totalChanges: stats.totalChanges,
          totalSpendLamports: stats.totalSpendLamports,
          currentPriceLamports: stats.currentPriceLamports,
          lastSignature: stats.lastSignature ?? null,
          lastSlot: stats.lastSlot ?? null,
          updatedAt: stats.updatedAt.toISOString(),
        }
      : null,
    leafCount,
  };
}
