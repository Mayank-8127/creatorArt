import { Collection } from "mongodb";
import { getDb } from "../mongo";

export interface GlobalStateDoc {
  _id: string;
  authority: string;
  treasuryVault: string;
  bump: number;
  treasuryBump: number;
  updatedAt: Date;
}

const GLOBAL_STATE_ID = "creatorart";

async function globalStateCollection(): Promise<Collection<GlobalStateDoc>> {
  const db = await getDb();
  return db.collection<GlobalStateDoc>("global_state");
}

export async function upsertGlobalState(params: {
  authority: string;
  treasuryVault: string;
  bump: number;
  treasuryBump: number;
}): Promise<void> {
  const col = await globalStateCollection();
  await col.updateOne(
    { _id: GLOBAL_STATE_ID },
    {
      $set: {
        _id: GLOBAL_STATE_ID,
        authority: params.authority,
        treasuryVault: params.treasuryVault,
        bump: params.bump,
        treasuryBump: params.treasuryBump,
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
}

export async function getGlobalState(): Promise<GlobalStateDoc | null> {
  const col = await globalStateCollection();
  return col.findOne({ _id: GLOBAL_STATE_ID });
}
