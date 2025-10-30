type PixelLeafInput = {
  x: number;
  y: number;
  color: [number, number, number, number];
  changeCount: bigint;
};

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const pairs = clean.match(/.{1,2}/g) ?? [];
  return Uint8Array.from(pairs.map((pair) => parseInt(pair, 16)));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const cryptoSubtle = globalThis.crypto?.subtle;
  if (!cryptoSubtle) {
    throw new Error("Web Crypto unavailable for hashing");
  }
  const slice =
    data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
      ? data.buffer
      : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const digest = await cryptoSubtle.digest("SHA-256", slice as ArrayBuffer);
  return new Uint8Array(digest);
}

export async function hashLeaf(leaf: PixelLeafInput): Promise<Uint8Array> {
  const buffer = new Uint8Array(4 + 4 + 8 + 4);
  const view = new DataView(buffer.buffer);
  view.setUint32(0, leaf.x, true);
  view.setUint32(4, leaf.y, true);
  view.setBigUint64(8, leaf.changeCount, true);
  buffer.set(leaf.color, 16);
  return sha256(buffer);
}

export async function hashInternal(left: Uint8Array, right: Uint8Array): Promise<Uint8Array> {
  const combined = new Uint8Array(left.length + right.length);
  combined.set(left, 0);
  combined.set(right, left.length);
  return sha256(combined);
}

export async function reconstructRoot(leafHash: Uint8Array, index: bigint, proof: string[]): Promise<Uint8Array> {
  let current = leafHash;
  let idx = index;
  for (const siblingHex of proof) {
    const sibling = hexToBytes(siblingHex);
    const isLeft = (idx & BigInt(1)) === BigInt(0);
    current = await hashInternal(isLeft ? current : sibling, isLeft ? sibling : current);
    idx >>= BigInt(1);
  }
  return current;
}

export { hexToBytes, bytesToHex };
