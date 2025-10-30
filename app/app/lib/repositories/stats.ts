import { Collection } from "mongodb";
import { getDb } from "../mongo";

export interface GlobalStatsDoc {
  _id: string;
  totalChanges: number;
  totalSpendLamports: string;
  numCreators: number;
  lastSignature?: string;
  lastSlot?: number;
  updatedAt: Date;
}

export interface CreatorStatsDoc {
  _id: string;
  totalChanges: number;
  totalSpendLamports: string;
  currentPriceLamports: string;
  lastSignature?: string;
  lastSlot?: number;
  updatedAt: Date;
}

export interface SpenderStatsDoc {
  scope: "global" | "creator";
  influencer?: string;
  wallet: string;
  totalLamports: string;
  updatedAt: Date;
}

const GLOBAL_ID = "global";

async function globalCollection(): Promise<Collection<GlobalStatsDoc>> {
  const db = await getDb();
  return db.collection<GlobalStatsDoc>("stats_global");
}

async function creatorCollection(): Promise<Collection<CreatorStatsDoc>> {
  const db = await getDb();
  return db.collection<CreatorStatsDoc>("stats_creator");
}

async function spenderCollection(): Promise<Collection<SpenderStatsDoc>> {
  const db = await getDb();
  return db.collection<SpenderStatsDoc>("stats_spenders");
}

function addBigints(current: string | undefined, delta: bigint): string {
  const base = current ? BigInt(current) : BigInt(0);
  return (base + delta).toString();
}

export async function incrementGlobalCreatorCount(): Promise<void> {
  const col = await globalCollection();
  await col.updateOne(
    { _id: GLOBAL_ID },
    {
      $setOnInsert: {
        totalChanges: 0,
        totalSpendLamports: "0",
      },
      $inc: {
        numCreators: 1,
      },
      $set: {
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
}

export async function updateGlobalTotals(params: {
  changesDelta: number;
  spendDelta: bigint;
  signature: string;
  slot: number;
}): Promise<void> {
  const col = await globalCollection();
  const doc = await col.findOne({ _id: GLOBAL_ID });
  const totalSpend = addBigints(doc?.totalSpendLamports, params.spendDelta);
  const totalChanges = (doc?.totalChanges ?? 0) + params.changesDelta;
  await col.updateOne(
    { _id: GLOBAL_ID },
    {
      $set: {
        totalChanges,
        totalSpendLamports: totalSpend,
        numCreators: doc?.numCreators ?? 0,
        lastSignature: params.signature,
        lastSlot: params.slot,
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
}

export async function updateCreatorStats(params: {
  influencer: string;
  totalChanges: bigint;
  spendDelta: bigint;
  currentPriceLamports: bigint;
  signature: string;
  slot: number;
}): Promise<void> {
  const col = await creatorCollection();
  const doc = await col.findOne({ _id: params.influencer });
  const totalSpend = addBigints(doc?.totalSpendLamports, params.spendDelta);
  await col.updateOne(
    { _id: params.influencer },
    {
      $set: {
        totalChanges: Number(params.totalChanges),
        totalSpendLamports: totalSpend,
        currentPriceLamports: params.currentPriceLamports.toString(),
        lastSignature: params.signature,
        lastSlot: params.slot,
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
}

export async function recordSpender(params: {
  scope: "global" | "creator";
  influencer?: string;
  wallet: string;
  lamports: bigint;
}): Promise<void> {
  const col = await spenderCollection();
  const filter: Record<string, unknown> = {
    scope: params.scope,
    wallet: params.wallet,
  };
  if (params.scope === "creator" && params.influencer) {
    filter.influencer = params.influencer;
  }
  const doc = await col.findOne(filter);
  const totalLamports = addBigints(doc?.totalLamports, params.lamports);
  await col.updateOne(
    filter,
    {
      $set: {
        scope: params.scope,
        influencer: params.influencer,
        wallet: params.wallet,
        totalLamports,
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
}

export async function getGlobalStats(): Promise<GlobalStatsDoc | null> {
  const col = await globalCollection();
  return col.findOne({ _id: GLOBAL_ID });
}

export async function getCreatorStats(influencer: string): Promise<CreatorStatsDoc | null> {
  const col = await creatorCollection();
  return col.findOne({ _id: influencer });
}

export async function listCreatorStats(): Promise<CreatorStatsDoc[]> {
  const col = await creatorCollection();
  return col.find({}).sort({ updatedAt: -1 }).toArray();
}

export async function topSpenders(params: {
  scope: "global" | "creator";
  influencer?: string;
  limit?: number;
}): Promise<SpenderStatsDoc[]> {
  const col = await spenderCollection();
  const query: Record<string, unknown> = { scope: params.scope };
  if (params.scope === "creator" && params.influencer) {
    query.influencer = params.influencer;
  }
  return col.find(query).sort({ totalLamports: -1 }).limit(params.limit ?? 10).toArray();
}
