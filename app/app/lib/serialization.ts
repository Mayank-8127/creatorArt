import { PublicKey } from "@solana/web3.js";

export function encodeString(value: string): Buffer {
  const bytes = Buffer.from(value, "utf8");
  const length = Buffer.alloc(4);
  length.writeUInt32LE(bytes.length, 0);
  return Buffer.concat([length, bytes]);
}

export function encodeFixedHex(value: string, expectedBytes: number): Buffer {
  const normalized = value.trim().toLowerCase();
  if (normalized.length !== expectedBytes * 2) {
    throw new Error(`expected ${expectedBytes} bytes hex string`);
  }
  const decoded = Buffer.from(normalized, "hex");
  if (decoded.length !== expectedBytes) {
    throw new Error(`failed to decode ${expectedBytes} byte hex string`);
  }
  return decoded;
}

export function encodePubkey(key: PublicKey): Buffer {
  return key.toBuffer();
}

export function encodeU64(value: bigint | number | string): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(BigInt(value));
  return buf;
}
