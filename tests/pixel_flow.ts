import anchorPkg from "@coral-xyz/anchor";
import type { AnchorProvider, Program } from "@coral-xyz/anchor";
import { expect } from "chai";
import { createHash } from "crypto";

const anchor = anchorPkg as typeof import("@coral-xyz/anchor");
const { BN, web3 } = anchor;

anchor.setProvider(anchor.AnchorProvider.env());
const provider = anchor.getProvider() as AnchorProvider;
const program = anchor.workspace.creatorart as Program<any>;
const programAccounts = program.account as Record<string, any>;
const programMethods = program.methods as Record<string, any>;

const GLOBAL_STATE_SEED = "global_state";
const TREASURY_SEED = "treasury";
const INFLUENCER_SEED = "influencer";
const CANVAS_DIMENSION = 64;
const CANVAS_LEAF_COUNT = CANVAS_DIMENSION * CANVAS_DIMENSION;
const DEFAULT_COLOR: PixelColor = [0, 0, 0, 0];
const DEFAULT_IMAGE_ROOT_HEX = "ebb2a859f06bbccbfc0d9d740f3643830bf0ebea0f5d5bb630db22f867954d17";
const PRICE_STEP_CHANGE_COUNT = 100_000;
const MIN_PRICE_LAMPORTS = BigInt(10_000_000);
const MAX_PRICE_LAMPORTS = BigInt(100_000_000);
const TREASURY_BPS = BigInt(2_000);
const BPS_DENOMINATOR = BigInt(10_000);

const [globalStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
  [Buffer.from(GLOBAL_STATE_SEED)],
  program.programId,
);

const [treasuryVaultPda] = anchor.web3.PublicKey.findProgramAddressSync(
  [Buffer.from(TREASURY_SEED), globalStatePda.toBuffer()],
  program.programId,
);

describe("pixel flow sanity", () => {
  before(async () => {
    await ensureInitialized();
  });

  it("creates a fresh influencer and lands two pixel updates", async () => {
    const username = uniqueUsername("frontend-parity");
    const tree = CanvasTestTree.blank();
    const initialRoot = tree.getRoot();

    expect(initialRoot.toString("hex")).to.equal(DEFAULT_IMAGE_ROOT_HEX);

    const influencerPda = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from(INFLUENCER_SEED), globalStatePda.toBuffer(), Buffer.from(username)],
      program.programId,
    )[0];

    await programMethods
      .addInfluencer(username, Array.from(initialRoot))
      .accounts({
        authority: provider.wallet.publicKey,
        globalState: globalStatePda,
        influencer: influencerPda,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    const createdInfluencer = await programAccounts.influencerState.fetch(influencerPda);
    expect(Buffer.from(createdInfluencer.imageRoot as number[]).toString("hex")).to.equal(initialRoot.toString("hex"));
    expect(createdInfluencer.totalChanges.toNumber()).to.equal(0);

    const pixelSequence: Array<{ x: number; y: number; color: PixelColor }> = [
      { x: 1, y: 2, color: [255, 0, 0, 255] },
      { x: 11, y: 7, color: [12, 200, 180, 255] },
    ];

    let totalChanges = 0;
  let expectedEscrow = BigInt(0);

    for (const step of pixelSequence) {
      const prepared = tree.applyPixel(step.x, step.y, step.color);
      const price = computeTotalPrice(totalChanges, 1);
      const splits = splitPayment(price);

      const computeBudgetIx = web3.ComputeBudgetProgram.setComputeUnitLimit({
        units: 600_000,
      });

      const update = {
        leafIndex: new BN(prepared.leafIndex),
        oldLeaf: {
          x: prepared.oldState.x,
          y: prepared.oldState.y,
          color: prepared.oldState.color,
          changeCount: new BN(prepared.oldState.changeCount.toString()),
        },
        newLeaf: {
          x: prepared.newState.x,
          y: prepared.newState.y,
          color: prepared.newState.color,
          changeCount: new BN(prepared.newState.changeCount.toString()),
        },
        proof: prepared.proof.map((node) => Array.from(node)),
      };

      await programMethods
          .submitPixels(1, new BN(price.toString()), Array.from(prepared.newRoot), [update])
        .preInstructions([computeBudgetIx])
        .accounts({
          payer: provider.wallet.publicKey,
          globalState: globalStatePda,
          influencer: influencerPda,
          treasuryVault: treasuryVaultPda,
          influencerWallet: influencerPda,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
          .rpc();

      totalChanges += 1;
      expectedEscrow += splits.influencer;

      const influencerAccount = await programAccounts.influencerState.fetch(influencerPda);
      expect(influencerAccount.totalChanges.toNumber()).to.equal(totalChanges);
      expect(Buffer.from(influencerAccount.imageRoot as number[]).toString("hex")).to.equal(
        prepared.newRoot.toString("hex"),
      );
      expect(BigInt(influencerAccount.pendingEscrow.toString())).to.equal(expectedEscrow);
    }

    const finalInfluencer = await programAccounts.influencerState.fetch(influencerPda);
    expect(
      Buffer.from(finalInfluencer.imageRoot as number[]).equals(tree.getRoot()),
    ).to.be.true;
  });
});

type PixelColor = [number, number, number, number];

type PixelState = {
  x: number;
  y: number;
  color: PixelColor;
  changeCount: bigint;
};

class CanvasTestTree {
  static readonly width = CANVAS_DIMENSION;
  static readonly height = CANVAS_DIMENSION;
  static readonly leafCount = CANVAS_LEAF_COUNT;

  static blank(): CanvasTestTree {
  const states = new Map<number, PixelState>();
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const index = CanvasTestTree.computeLeafIndex(x, y);
        states.set(index, {
          x,
          y,
          color: cloneColor(DEFAULT_COLOR),
          changeCount: BigInt(0),
        });
      }
    }
    return new CanvasTestTree(states);
  }

  static computeLeafIndex(x: number, y: number): number {
    return y * CanvasTestTree.width + x;
  }

  private readonly levels: Buffer[][];
  private readonly states: Map<number, PixelState>;

  private constructor(states: Map<number, PixelState>) {
    this.states = states;
    this.levels = [new Array<Buffer>(CanvasTestTree.leafCount)];

    for (let index = 0; index < CanvasTestTree.leafCount; index += 1) {
      const state = this.states.get(index);
      if (!state) {
        throw new Error(`Missing pixel state for index ${index}`);
      }
      this.levels[0][index] = hashLeafSync(state);
    }

    let currentLevel = this.levels[0];
    while (currentLevel.length > 1) {
      const nextLevel: Buffer[] = [];
      for (let idx = 0; idx < currentLevel.length; idx += 2) {
        const left = currentLevel[idx];
        const right = currentLevel[idx + 1];
        if (!right) {
          throw new Error("Odd number of nodes when building tree");
        }
        nextLevel.push(hashInternalSync(left, right));
      }
      this.levels.push(nextLevel);
      currentLevel = nextLevel;
    }
  }

  getRoot(): Buffer {
    return Buffer.from(this.levels[this.levels.length - 1][0]);
  }

  applyPixel(x: number, y: number, color: PixelColor) {
    const index = CanvasTestTree.computeLeafIndex(x, y);
    const existing = this.states.get(index);
    if (!existing) {
      throw new Error(`No existing pixel found for index ${index}`);
    }

    const proof = this.getProof(index);
    const oldState: PixelState = {
      x: existing.x,
      y: existing.y,
      color: cloneColor(existing.color),
      changeCount: existing.changeCount,
    };

    const updatedState: PixelState = {
      x,
      y,
      color: cloneColor(color),
      changeCount: existing.changeCount + BigInt(1),
    };

    const newHash = hashLeafSync(updatedState);
    this.states.set(index, updatedState);
    this.setLeafHash(index, newHash);
    const newRoot = this.getRoot();

    return {
      leafIndex: index,
      proof,
      oldState,
      newState: updatedState,
      newRoot,
    };
  }

  private getProof(index: number): Buffer[] {
    const nodes: Buffer[] = [];
    let idx = index;
    for (let level = 0; level < this.levels.length - 1; level += 1) {
      const siblingIdx = (idx & 1) === 0 ? idx + 1 : idx - 1;
      nodes.push(Buffer.from(this.levels[level][siblingIdx]));
      idx >>= 1;
    }
    return nodes;
  }

  private setLeafHash(index: number, newHash: Buffer): void {
    this.levels[0][index] = Buffer.from(newHash);
    let idx = index;
  let hash: Buffer = Buffer.from(newHash);

    for (let level = 0; level < this.levels.length - 1; level += 1) {
      const siblingIdx = (idx & 1) === 0 ? idx + 1 : idx - 1;
      const sibling = this.levels[level][siblingIdx];
      const isLeft = (idx & 1) === 0;
      const parentIdx = idx >> 1;
  const parentHash = hashInternalSync(isLeft ? hash : sibling, isLeft ? sibling : hash);
      this.levels[level + 1][parentIdx] = parentHash;
      idx = parentIdx;
  hash = Buffer.from(parentHash);
    }
  }
}

function hashLeafSync(pixel: PixelState): Buffer {
  const buffer = Buffer.alloc(4 + 4 + 8 + 4);
  buffer.writeUInt32LE(pixel.x, 0);
  buffer.writeUInt32LE(pixel.y, 4);
  buffer.writeBigUInt64LE(pixel.changeCount, 8);
  buffer.set(pixel.color, 16);
  return createHash("sha256").update(buffer).digest();
}

function hashInternalSync(left: Buffer, right: Buffer): Buffer {
  return createHash("sha256").update(left).update(right).digest();
}

function cloneColor(color: PixelColor): PixelColor {
  return [color[0], color[1], color[2], color[3]];
}

function computeTotalPrice(startChange: number, pixelCount: number): bigint {
  let total = BigInt(0);
  for (let i = 0; i < pixelCount; i += 1) {
    total += pricePerChange(startChange + i);
  }
  return total;
}

function pricePerChange(changeIndex: number): bigint {
  const tier = Math.min(Math.floor(changeIndex / PRICE_STEP_CHANGE_COUNT), 9);
  const tierFactor = BigInt(tier + 1);
  const price = MIN_PRICE_LAMPORTS * tierFactor;
  return price > MAX_PRICE_LAMPORTS ? MAX_PRICE_LAMPORTS : price;
}

function splitPayment(total: bigint): { treasury: bigint; influencer: bigint } {
  const treasury = (total * TREASURY_BPS) / BPS_DENOMINATOR;
  const influencer = total - treasury;
  return { treasury, influencer };
}

function uniqueUsername(prefix: string): string {
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${suffix}`;
}

async function ensureInitialized(): Promise<void> {
  try {
    await programAccounts.globalState.fetch(globalStatePda);
  } catch (_) {
    await programMethods
      .initialize()
      .accounts({
        authority: provider.wallet.publicKey,
        globalState: globalStatePda,
        treasuryVault: treasuryVaultPda,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();
  }
}
