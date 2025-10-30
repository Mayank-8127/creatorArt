import type { ObjectId } from "mongodb";

export interface InfluencerDocument {
  _id?: ObjectId;
  username: string;
  displayName?: string;
  description?: string;
  activeWallet?: string | null;
  pendingEscrowLamports: string;
  totalChanges: number;
  imageRoot: string; // hex encoded 32 bytes
  createdAt: Date;
  updatedAt: Date;
}

export interface CanvasDiff {
  influencer: string;
  pixelCount: number;
  priceLamports: string;
  treasuryCutLamports: string;
  influencerCutLamports: string;
  submittedBy: string;
  newImageRoot: string;
  createdAt: Date;
}
