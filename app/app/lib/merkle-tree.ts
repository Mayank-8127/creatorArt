import { hashLeaf, hashInternal, hexToBytes, bytesToHex } from "./merkle-client";
import { CANVAS_LEAF_COUNT } from "./merkle-constants";

type PixelState = {
  x: number;
  y: number;
  color: [number, number, number, number];
  changeCount: bigint;
};

function isPowerOfTwo(value: number): boolean {
  return value > 0 && (value & (value - 1)) === 0;
}

function duplicate(hash: Uint8Array): Uint8Array {
  return new Uint8Array(hash);
}

export class CanvasMerkleTree {
  static async create(params: {
    width: number;
    height: number;
    pixelAt: (x: number, y: number) => PixelState;
  }): Promise<CanvasMerkleTree> {
    const { width, height, pixelAt } = params;
    if (width * height !== CANVAS_LEAF_COUNT) {
      throw new Error(`Canvas must contain exactly ${CANVAS_LEAF_COUNT} leaves`);
    }
    if (!isPowerOfTwo(width * height)) {
      throw new Error("Canvas leaf count must be a power of two");
    }

    const leaves: Uint8Array[] = [];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const pixel = pixelAt(x, y);
        const hash = await hashLeaf({
          x: pixel.x,
          y: pixel.y,
          color: pixel.color,
          changeCount: pixel.changeCount,
        });
        leaves.push(hash);
      }
    }

    const levels: Uint8Array[][] = [leaves.map(duplicate)];
    let current = leaves;
    while (current.length > 1) {
      const next: Uint8Array[] = [];
      for (let index = 0; index < current.length; index += 2) {
        const left = current[index];
        const right = current[index + 1];
        if (!right) {
          throw new Error("Unexpected odd number of nodes when building Merkle tree");
        }
        next.push(await hashInternal(left, right));
      }
      levels.push(next.map(duplicate));
      current = next;
    }

    return new CanvasMerkleTree(width, height, levels);
  }

  static computeLeafIndex(x: number, y: number, width: number): number {
    return y * width + x;
  }

  private readonly width: number;
  private readonly height: number;
  private readonly levels: Uint8Array[][];

  private constructor(width: number, height: number, levels: Uint8Array[][]) {
    this.width = width;
    this.height = height;
    this.levels = levels;
  }

  getRoot(): Uint8Array {
    const top = this.levels[this.levels.length - 1][0];
    return duplicate(top);
  }

  getDepth(): number {
    return this.levels.length - 1;
  }

  getLeafHash(index: number): Uint8Array {
    return duplicate(this.levels[0][index]);
  }

  async setLeafHash(index: number, newHash: Uint8Array): Promise<void> {
    this.levels[0][index] = duplicate(newHash);
    let idx = index;
    let hash = duplicate(newHash);
    for (let level = 0; level < this.levels.length - 1; level += 1) {
      const siblingIdx = (idx & 1) === 0 ? idx + 1 : idx - 1;
      const sibling = this.levels[level][siblingIdx];
      const isLeft = (idx & 1) === 0;
      const parentIdx = idx >> 1;
      const parentHash = await hashInternal(isLeft ? hash : sibling, isLeft ? sibling : hash);
      this.levels[level + 1][parentIdx] = parentHash;
      idx = parentIdx;
      hash = parentHash;
    }
  }

  getProof(index: number): Uint8Array[] {
    const proof: Uint8Array[] = [];
    let idx = index;
    for (let level = 0; level < this.levels.length - 1; level += 1) {
      const siblingIdx = (idx & 1) === 0 ? idx + 1 : idx - 1;
      proof.push(duplicate(this.levels[level][siblingIdx]));
      idx >>= 1;
    }
    return proof;
  }

  async applyPixelUpdate(pixel: PixelState): Promise<{ index: number; hash: Uint8Array; proof: Uint8Array[] }>
  {
    const index = CanvasMerkleTree.computeLeafIndex(pixel.x, pixel.y, this.width);
    const proof = this.getProof(index);
    const hash = await hashLeaf({
      x: pixel.x,
      y: pixel.y,
      color: pixel.color,
      changeCount: pixel.changeCount,
    });
    await this.setLeafHash(index, hash);
    return { index, hash, proof };
  }

  static bytesToHex(bytes: Uint8Array): string {
    return bytesToHex(bytes);
  }

  static hexToBytes(hex: string): Uint8Array {
    return hexToBytes(hex);
  }
}

export function buildDefaultPixelState(x: number, y: number): PixelState {
  return {
    x,
    y,
    color: [0, 0, 0, 0],
  changeCount: BigInt(0),
  };
}

export type { PixelState };
