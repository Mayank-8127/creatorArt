import { createHash } from "crypto";

export type PixelLeafInput = {
  x: number;
  y: number;
  color: [number, number, number, number];
  changeCount: bigint;
};

export function hashLeaf(leaf: PixelLeafInput): Buffer {
  const xBuf = Buffer.alloc(4);
  xBuf.writeUInt32LE(leaf.x);
  const yBuf = Buffer.alloc(4);
  yBuf.writeUInt32LE(leaf.y);
  const changeBuf = Buffer.alloc(8);
  changeBuf.writeBigUInt64LE(leaf.changeCount);

  const hasher = createHash("sha256");
  hasher.update(xBuf);
  hasher.update(yBuf);
  hasher.update(changeBuf);
  hasher.update(Buffer.from(leaf.color));
  return hasher.digest();
}

export function reconstructRoot(leafHash: Buffer, index: bigint, proof: Buffer[]): Buffer {
  let hash = leafHash;
  let idx = index;
  for (const sibling of proof) {
    const hasher = createHash("sha256");
    if ((idx & BigInt(1)) === BigInt(0)) {
      hasher.update(hash);
      hasher.update(sibling);
    } else {
      hasher.update(sibling);
      hasher.update(hash);
    }
    hash = hasher.digest();
    idx >>= BigInt(1);
  }
  return hash;
}
