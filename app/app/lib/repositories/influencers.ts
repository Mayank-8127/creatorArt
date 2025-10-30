import { Collection } from "mongodb";
import { getDb } from "../mongo";
import type { InfluencerDocument, CanvasDiff } from "../types";

const INFLUENCERS_COLLECTION = "influencers";
const DIFFS_COLLECTION = "pixel_diffs";

async function influencersCollection(): Promise<Collection<InfluencerDocument>> {
  const db = await getDb();
  return db.collection<InfluencerDocument>(INFLUENCERS_COLLECTION);
}

async function diffsCollection(): Promise<Collection<CanvasDiff>> {
  const db = await getDb();
  return db.collection<CanvasDiff>(DIFFS_COLLECTION);
}

export async function upsertInfluencer(doc: InfluencerDocument): Promise<void> {
  const col = await influencersCollection();
  await col.updateOne(
    { username: doc.username },
    {
      $set: {
        displayName: doc.displayName,
        description: doc.description,
        activeWallet: doc.activeWallet ?? null,
        pendingEscrowLamports: doc.pendingEscrowLamports,
        totalChanges: doc.totalChanges,
        imageRoot: doc.imageRoot,
        updatedAt: doc.updatedAt,
      },
      $setOnInsert: {
        createdAt: doc.createdAt,
      },
    },
    { upsert: true },
  );
}

export async function upsertChainInfluencer(params: {
  username: string;
  imageRoot: Buffer;
  pendingEscrow: bigint;
  totalChanges: bigint;
  activeWallet: string | null;
  blockTime?: number | null;
}): Promise<void> {
  const col = await influencersCollection();
  const createdAt = params.blockTime ? new Date(params.blockTime * 1000) : new Date();
  await col.updateOne(
    { username: params.username },
    {
      $set: {
        displayName: params.username,
        activeWallet: params.activeWallet,
        pendingEscrowLamports: params.pendingEscrow.toString(),
        totalChanges: Number(params.totalChanges),
        imageRoot: Buffer.from(params.imageRoot).toString("hex"),
        updatedAt: new Date(),
      },
      $setOnInsert: {
        createdAt,
      },
    },
    { upsert: true },
  );
}

export async function setInfluencerWallet(
  username: string,
  wallet: string | null,
  pendingEscrowLamports: string,
): Promise<void> {
  const col = await influencersCollection();
  await col.updateOne(
    { username },
    {
      $set: {
        activeWallet: wallet,
        pendingEscrowLamports,
        updatedAt: new Date(),
      },
    },
  );
}

export async function recordPixelDiff(diff: CanvasDiff): Promise<void> {
  const col = await diffsCollection();
  await col.insertOne(diff);
}

export async function listInfluencers(): Promise<InfluencerDocument[]> {
  const col = await influencersCollection();
  return col.find({}, { sort: { username: 1 } }).toArray();
}

export async function getInfluencer(username: string): Promise<InfluencerDocument | null> {
  const col = await influencersCollection();
  return col.findOne({ username });
}
