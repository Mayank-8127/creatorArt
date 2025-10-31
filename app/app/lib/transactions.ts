import { BN, BorshCoder, Idl } from "@coral-xyz/anchor";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "buffer";
import creatorArtIdl from "@/idls/creatorart.json";
import { PROGRAM_ID, deriveGlobalStatePda, deriveInfluencerPda, deriveTreasuryPda } from "./solana-public";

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

type DecodedSubmitPixels = {
  pixelCount: number;
  expectedTotalPrice: string;
  newImageHashHex: string;
  updateCount: number;
  updates: Array<{
    leafIndex: string;
    oldLeaf: {
      x: number;
      y: number;
      color: [number, number, number, number];
      changeCount: string;
    };
    newLeaf: {
      x: number;
      y: number;
      color: [number, number, number, number];
      changeCount: string;
    };
    proofHex: string[];
  }>;
};

function toHex(bytes: number[] | Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function firstDefined<T>(object: Record<string, any> | undefined, candidates: string[]): T | undefined {
  if (!object) {
    return undefined;
  }
  for (const key of candidates) {
    if (Object.prototype.hasOwnProperty.call(object, key)) {
      const value = object[key];
      if (value !== undefined) {
        return value as T;
      }
    }
  }
  return undefined;
}

function normalizeNumber(value: any, fallback = 0): number {
  if (typeof value === "number") {
    return value;
  }
  if (value && typeof value.toNumber === "function") {
    try {
      return value.toNumber();
    } catch (_) {
      return fallback;
    }
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function normalizeString(value: any, fallback = "0"): string {
  if (typeof value === "string") {
    return value;
  }
  if (value && typeof value.toString === "function") {
    return value.toString();
  }
  if (typeof value === "number" || typeof value === "bigint") {
    return value.toString();
  }
  return fallback;
}

function normalizeColor(value: any): [number, number, number, number] {
  if (!value) {
    return [0, 0, 0, 0];
  }
  if (Array.isArray(value)) {
    const arr = value.map((entry) => Number(entry ?? 0));
    return [arr[0] ?? 0, arr[1] ?? 0, arr[2] ?? 0, arr[3] ?? 0];
  }
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    const arr = Array.from(value as Uint8Array);
    return [arr[0] ?? 0, arr[1] ?? 0, arr[2] ?? 0, arr[3] ?? 0];
  }
  return [0, 0, 0, 0];
}

export function decodeSubmitPixelsInstruction(data: Uint8Array): DecodedSubmitPixels | null {
  try {
    const decoded = coder.instruction.decode(Buffer.from(data));
    if (!decoded || decoded.name !== "submit_pixels") {
      return null;
    }
    const payload = decoded.data as any;
    const updatesSource = firstDefined<any>(payload, ["updates"]);
    const updates = Array.isArray(updatesSource)
      ? updatesSource.map((update: any) => {
          const leafIndex = firstDefined<any>(update, ["leafIndex", "leaf_index"]);
          const oldLeafSrc = firstDefined<any>(update, ["oldLeaf", "old_leaf"]);
          const newLeafSrc = firstDefined<any>(update, ["newLeaf", "new_leaf"]);
          const proofSrc = firstDefined<any>(update, ["proof"]);

          const oldLeaf = {
            x: normalizeNumber(firstDefined<any>(oldLeafSrc, ["x"])),
            y: normalizeNumber(firstDefined<any>(oldLeafSrc, ["y"])),
            color: normalizeColor(firstDefined<any>(oldLeafSrc, ["color"])),
            changeCount: normalizeString(firstDefined<any>(oldLeafSrc, ["changeCount", "change_count"])),
          };

          const newLeaf = {
            x: normalizeNumber(firstDefined<any>(newLeafSrc, ["x"])),
            y: normalizeNumber(firstDefined<any>(newLeafSrc, ["y"])),
            color: normalizeColor(firstDefined<any>(newLeafSrc, ["color"])),
            changeCount: normalizeString(firstDefined<any>(newLeafSrc, ["changeCount", "change_count"])),
          };

          const proofHex = Array.isArray(proofSrc)
            ? proofSrc.map((segment: number[] | Uint8Array) => toHex(segment))
            : [];

          return {
            leafIndex: normalizeString(leafIndex),
            oldLeaf,
            newLeaf,
            proofHex,
          };
        })
      : [];

    return {
      pixelCount: normalizeNumber(firstDefined<any>(payload, ["pixelCount", "pixel_count"])),
      expectedTotalPrice: normalizeString(firstDefined<any>(payload, ["expectedTotalPrice", "expected_total_price"])),
      newImageHashHex: toHex(firstDefined<any>(payload, ["newImageHash", "new_image_hash"]) ?? []),
      updateCount: updates.length,
      updates,
    };
  } catch (error) {
    console.warn("Failed to decode submit_pixels instruction", error);
    return null;
  }
}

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
    pixel_count: params.pixelCount,
    expected_total_price: new BN(params.expectedTotalPrice.toString()),
    new_image_hash: Array.from(params.newImageHash),
    updates: params.updates.map((update) => ({
      leaf_index: new BN(update.leafIndex.toString()),
      old_leaf: {
        x: update.oldLeaf.x,
        y: update.oldLeaf.y,
        color: update.oldLeaf.color,
        change_count: new BN(update.oldLeaf.changeCount.toString()),
      },
      new_leaf: {
        x: update.newLeaf.x,
        y: update.newLeaf.y,
        color: update.newLeaf.color,
        change_count: new BN(update.newLeaf.changeCount.toString()),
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
