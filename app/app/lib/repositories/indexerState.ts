import { Collection } from "mongodb";
import { getDb } from "../mongo";

export interface IndexerStateDoc {
  _id: string;
  lastSignature?: string;
  updatedAt: Date;
}

export interface ProcessedSignatureDoc {
  _id: string;
  slot: number;
  processedAt: Date;
}

const STATE_ID = "creatorart-program";

async function stateCollection(): Promise<Collection<IndexerStateDoc>> {
  const db = await getDb();
  return db.collection<IndexerStateDoc>("indexer_state");
}

async function processedCollection(): Promise<Collection<ProcessedSignatureDoc>> {
  const db = await getDb();
  return db.collection<ProcessedSignatureDoc>("indexer_processed_signatures");
}

export async function loadIndexerState(): Promise<IndexerStateDoc | null> {
  const col = await stateCollection();
  return col.findOne({ _id: STATE_ID });
}

export async function saveIndexerState(lastSignature: string | undefined): Promise<void> {
  const col = await stateCollection();
  await col.updateOne(
    { _id: STATE_ID },
    {
      $set: {
        _id: STATE_ID,
        lastSignature,
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
}

export async function hasProcessedSignature(signature: string): Promise<boolean> {
  const col = await processedCollection();
  const doc = await col.findOne({ _id: signature });
  return Boolean(doc);
}

export async function markSignatureProcessed(signature: string, slot: number): Promise<void> {
  const col = await processedCollection();
  await col.updateOne(
    { _id: signature },
    {
      $set: {
        _id: signature,
        slot,
        processedAt: new Date(),
      },
    },
    { upsert: true },
  );
}
