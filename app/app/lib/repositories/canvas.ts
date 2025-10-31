import { Collection, Db } from "mongodb";
import { getDb } from "../mongo";

export interface CanvasLeafDoc {
  influencer: string;
  leafIndex: string;
  x: number;
  y: number;
  color: [number, number, number, number];
  changeCount: string;
  hash: string;
  updatedAt: Date;
}

export interface CanvasNodeDoc {
  influencer: string;
  depth: number;
  index: string;
  hash: string;
  updatedAt: Date;
}

export interface CanvasMetadataDoc {
  influencer: string;
  root: string;
  treeDepth: number;
  lastSignature: string;
  lastSlot: number;
  updatedAt: Date;
}

async function leavesCollection(db?: Db): Promise<Collection<CanvasLeafDoc>> {
  const database = db ?? (await getDb());
  return database.collection<CanvasLeafDoc>("canvas_leaves");
}

async function nodesCollection(db?: Db): Promise<Collection<CanvasNodeDoc>> {
  const database = db ?? (await getDb());
  return database.collection<CanvasNodeDoc>("canvas_nodes");
}

async function metadataCollection(db?: Db): Promise<Collection<CanvasMetadataDoc>> {
  const database = db ?? (await getDb());
  return database.collection<CanvasMetadataDoc>("canvas_metadata");
}

export async function upsertLeaf(params: {
  influencer: string;
  leafIndex: bigint;
  x: number;
  y: number;
  color: [number, number, number, number];
  changeCount: bigint;
  hash: Buffer;
}): Promise<void> {
  const col = await leavesCollection();
  await col.updateOne(
    { influencer: params.influencer, leafIndex: params.leafIndex.toString() },
    {
      $set: {
        influencer: params.influencer,
        leafIndex: params.leafIndex.toString(),
        x: params.x,
        y: params.y,
        color: params.color,
        changeCount: params.changeCount.toString(),
        hash: params.hash.toString("hex"),
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
}

export async function setNodeHash(params: {
  influencer: string;
  depth: number;
  index: bigint;
  hash: Buffer;
}): Promise<void> {
  const col = await nodesCollection();
  await col.updateOne(
    { influencer: params.influencer, depth: params.depth, index: params.index.toString() },
    {
      $set: {
        influencer: params.influencer,
        depth: params.depth,
        index: params.index.toString(),
        hash: params.hash.toString("hex"),
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
}

export async function setMetadata(params: {
  influencer: string;
  root: Buffer;
  treeDepth: number;
  signature: string;
  slot: number;
}): Promise<void> {
  const col = await metadataCollection();
  await col.updateOne(
    { influencer: params.influencer },
    {
      $set: {
        influencer: params.influencer,
        root: params.root.toString("hex"),
        treeDepth: params.treeDepth,
        lastSignature: params.signature,
        lastSlot: params.slot,
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
}

export async function getMetadata(influencer: string): Promise<CanvasMetadataDoc | null> {
  const col = await metadataCollection();
  return col.findOne({ influencer });
}

export async function getLeafByCoordinate(params: {
  influencer: string;
  x: number;
  y: number;
}): Promise<CanvasLeafDoc | null> {
  const col = await leavesCollection();
  return col.findOne({ influencer: params.influencer, x: params.x, y: params.y });
}

export async function getLeafByIndex(params: {
  influencer: string;
  leafIndex: bigint;
}): Promise<CanvasLeafDoc | null> {
  const col = await leavesCollection();
  return col.findOne({ influencer: params.influencer, leafIndex: params.leafIndex.toString() });
}

export async function listLeaves(params: {
  influencer: string;
  limit?: number;
  skip?: number;
}): Promise<CanvasLeafDoc[]> {
  const col = await leavesCollection();
  return col
    .find({ influencer: params.influencer })
    .sort({ leafIndex: 1 })
    .skip(params.skip ?? 0)
    .limit(params.limit ?? 1000)
    .toArray();
}

export async function countLeaves(influencer: string): Promise<number> {
  const col = await leavesCollection();
  return col.countDocuments({ influencer });
}

export async function buildProof(params: {
  influencer: string;
  leafIndex: bigint;
  depth: number;
}): Promise<string[]> {
  const hashes: string[] = [];
  let idx = params.leafIndex;
  const col = await nodesCollection();
  for (let level = 0; level < params.depth; level += 1) {
    const siblingIndex = (idx & BigInt(1)) === BigInt(0) ? idx + BigInt(1) : idx - BigInt(1);
    const doc = await col.findOne({
      influencer: params.influencer,
      depth: level,
      index: siblingIndex.toString(),
    });
    if (!doc) {
      throw new Error(`missing sibling node for depth ${level}`);
    }
    hashes.push(doc.hash);
    idx >>= BigInt(1);
  }
  return hashes;
}

export async function getNodeHash(params: {
  influencer: string;
  depth: number;
  index: bigint;
}): Promise<string | null> {
  const col = await nodesCollection();
  const doc = await col.findOne({
    influencer: params.influencer,
    depth: params.depth,
    index: params.index.toString(),
  });
  return doc?.hash ?? null;
}
