import { BN, BorshCoder, Idl } from "@coral-xyz/anchor";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "buffer";
import creatorArtIdl from "@/idls/creatorart.json";
import { PROGRAM_ID } from "./constants";
import { deriveGlobalStatePda, deriveInfluencerPda, deriveTreasuryPda } from "./solana";

type MerkleUpdateInput = {
  leafIndex: bigint;
  oldLeaf: {
    x: number;
    y: number;
    color: [number, number, number, number];
    changeCount: bigint;
  };
  newLeaf: {
    x: number;
    y: number;
    color: [number, number, number, number];
    changeCount: bigint;
  };
  proof: string[];
};

const coder = new BorshCoder(creatorArtIdl as Idl);

export function createSubmitPixelsInstruction(params: {
  payer: PublicKey;
  username: string;
  pixelCount: number;
  expectedTotalPrice: bigint;
  newImageHash: Uint8Array;
  updates: MerkleUpdateInput[];
  influencerWallet: PublicKey;
}): TransactionInstruction {
  if (params.pixelCount !== params.updates.length) {
    throw new Error("pixelCount mismatch with updates length");
  }

  const [globalState] = deriveGlobalStatePda();
  const [influencer] = deriveInfluencerPda(globalState, params.username);
  const [treasuryVault] = deriveTreasuryPda(globalState);

  const data = coder.instruction.encode("submit_pixels", {
    pixelCount: params.pixelCount,
    expectedTotalPrice: new BN(params.expectedTotalPrice.toString()),
    newImageHash: Array.from(params.newImageHash),
    updates: params.updates.map((update) => ({
      leafIndex: new BN(update.leafIndex.toString()),
      oldLeaf: {
        x: update.oldLeaf.x,
        y: update.oldLeaf.y,
        color: update.oldLeaf.color,
        changeCount: new BN(update.oldLeaf.changeCount.toString()),
      },
      newLeaf: {
        x: update.newLeaf.x,
        y: update.newLeaf.y,
        color: update.newLeaf.color,
        changeCount: new BN(update.newLeaf.changeCount.toString()),
      },
      proof: update.proof.map((hex) => Array.from(Buffer.from(hex, "hex"))),
    })),
  });

  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: globalState, isSigner: false, isWritable: false },
      { pubkey: influencer, isSigner: false, isWritable: true },
      { pubkey: treasuryVault, isSigner: false, isWritable: true },
      { pubkey: params.influencerWallet, isSigner: false, isWritable: true },
  { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
}
