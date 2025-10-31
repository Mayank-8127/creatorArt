import anchorPkg from "@coral-xyz/anchor";
import type { Program, BN as BNType, AnchorProvider } from "@coral-xyz/anchor";
import { expect } from "chai";
import { createHash } from "crypto";

type AnchorNamespace = typeof import("@coral-xyz/anchor");
const anchor = anchorPkg as AnchorNamespace;
const { BN } = anchor;

type LeafInput = {
  x: number;
  y: number;
  color: [number, number, number, number];
  changeCount: BNType;
};

const GLOBAL_STATE_SEED = "global_state";
const TREASURY_SEED = "treasury";
const INFLUENCER_SEED = "influencer";
const PRICE_STEP_CHANGE_COUNT = 100_000;
const MIN_PRICE_LAMPORTS = BigInt(10_000_000);
const MAX_PRICE_LAMPORTS = BigInt(100_000_000);
const TREASURY_BPS = BigInt(2000);
const BPS_DENOMINATOR = BigInt(10_000);
const DEFAULT_IMAGE_ROOT_HEX = "ebb2a859f06bbccbfc0d9d740f3643830bf0ebea0f5d5bb630db22f867954d17";

anchor.setProvider(anchor.AnchorProvider.env());
const provider = anchor.getProvider() as AnchorProvider;
const program = anchor.workspace.creatorart as Program<any>;
const programAccounts = program.account as Record<string, any>;
const programMethods = program.methods as Record<string, any>;

const [globalStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
  [Buffer.from(GLOBAL_STATE_SEED)],
  program.programId,
);

const [treasuryVaultPda] = anchor.web3.PublicKey.findProgramAddressSync(
  [Buffer.from(TREASURY_SEED), globalStatePda.toBuffer()],
  program.programId,
);

describe("creatorart", () => {
  before(async () => {
    await ensureInitialized();
  });

  it("initializes and stores global configuration", async () => {
    const globalState = await programAccounts.globalState.fetch(globalStatePda);
    expect(globalState.authority.toBase58()).to.equal(provider.wallet.publicKey.toBase58());
    expect(globalState.treasuryVault.toBase58()).to.equal(treasuryVaultPda.toBase58());
  });

  it("registers an influencer with a deterministic starting image hash", async () => {
    const username = uniqueUsername("reg");
    const initialLeaf = baseLeaf();
    const { influencerPda, initialRoot } = await createInfluencer(username, initialLeaf);

    const influencerAccount = await programAccounts.influencerState.fetch(influencerPda);
    expect(influencerAccount.username).to.equal(username);
    expect(influencerAccount.activeWallet).to.be.null;
  expect(Buffer.from(influencerAccount.imageRoot as number[])).to.deep.equal(initialRoot);
  it("applies the default merkle root when none is supplied", async () => {
    const username = uniqueUsername("def");
    const { influencerPda, initialRoot } = await createInfluencer(username, null);

    expect(Buffer.from(initialRoot).toString("hex")).to.equal(DEFAULT_IMAGE_ROOT_HEX);

    const influencerAccount = await programAccounts.influencerState.fetch(influencerPda);
    expect(Buffer.from(influencerAccount.imageRoot as number[]).toString("hex")).to.equal(DEFAULT_IMAGE_ROOT_HEX);
    expect(influencerAccount.totalChanges.toNumber()).to.equal(0);
  });
    expect(influencerAccount.pendingEscrow.toNumber()).to.equal(0);
    expect(influencerAccount.totalChanges.toNumber()).to.equal(0);
  });

  it("collects influencer escrow when no wallet is registered", async () => {
    const username = uniqueUsername("esc");
    const initialLeaf = baseLeaf();
    const { influencerPda, initialRoot } = await createInfluencer(username, initialLeaf);
    expect(initialRoot.length).to.equal(32);

    let influencerAccount = await programAccounts.influencerState.fetch(influencerPda);
    const startingChanges = influencerAccount.totalChanges.toNumber();
    const pixelCount = 1;
    const totalPrice = computeTotalPrice(startingChanges, pixelCount);
    const { treasury: treasuryShare, influencer: influencerShare } = splitPayment(totalPrice);

    const newLeaf: LeafInput = {
      x: initialLeaf.x,
      y: initialLeaf.y,
      color: [255, 0, 0, 255],
      changeCount: new BN(startingChanges + 1),
    };
    const newRoot = hashLeaf(newLeaf);

    const update = {
      leafIndex: new BN(0),
      oldLeaf: serializeLeafForIx(initialLeaf),
      newLeaf: serializeLeafForIx(newLeaf),
      proof: [] as number[][],
    };

    const treasuryBefore = BigInt(await provider.connection.getBalance(treasuryVaultPda));
    const influencerBefore = BigInt(await provider.connection.getBalance(influencerPda));

    await programMethods
      .submitPixels(pixelCount, totalPrice, Array.from(newRoot), [update])
      .accounts({
        payer: provider.wallet.publicKey,
        globalState: globalStatePda,
        influencer: influencerPda,
        treasuryVault: treasuryVaultPda,
        influencerWallet: influencerPda,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

  influencerAccount = await programAccounts.influencerState.fetch(influencerPda);
    expect(influencerAccount.pendingEscrow.toString()).to.equal(influencerShare.toString());
    expect(influencerAccount.totalChanges.toNumber()).to.equal(startingChanges + pixelCount);
    expect(Buffer.from(influencerAccount.imageRoot as number[])).to.deep.equal(newRoot);

    const treasuryAfter = BigInt(await provider.connection.getBalance(treasuryVaultPda));
    const influencerAfter = BigInt(await provider.connection.getBalance(influencerPda));
    expect(treasuryAfter - treasuryBefore).to.equal(BigInt(treasuryShare.toString()));
    expect(influencerAfter - influencerBefore).to.equal(BigInt(influencerShare.toString()));
  });

  it("settles pending escrow and routes future payments to the influencer wallet", async () => {
    const username = uniqueUsername("flow");
    const initialLeaf = baseLeaf();
    const { influencerPda } = await createInfluencer(username, initialLeaf);

    // First pixel update accrues escrow.
    const firstPrice = computeTotalPrice(0, 1);
    const firstSplits = splitPayment(firstPrice);
    const firstLeaf: LeafInput = {
      x: initialLeaf.x,
      y: initialLeaf.y,
      color: [0, 255, 0, 255],
      changeCount: new BN(1),
    };
    const firstRoot = hashLeaf(firstLeaf);
    const firstUpdate = {
      leafIndex: new BN(0),
      oldLeaf: serializeLeafForIx(initialLeaf),
      newLeaf: serializeLeafForIx(firstLeaf),
      proof: [] as number[][],
    };

    await programMethods
      .submitPixels(1, firstPrice, Array.from(firstRoot), [firstUpdate])
      .accounts({
        payer: provider.wallet.publicKey,
        globalState: globalStatePda,
        influencer: influencerPda,
        treasuryVault: treasuryVaultPda,
        influencerWallet: influencerPda,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    // Register influencer wallet and release escrow.
    const influencerWallet = anchor.web3.Keypair.generate();
    const airdropSignature = await provider.connection.requestAirdrop(
      influencerWallet.publicKey,
      1_000_000,
    );
    await provider.connection.confirmTransaction(airdropSignature, "confirmed");

    const walletBefore = BigInt(await provider.connection.getBalance(influencerWallet.publicKey));

    await programMethods
      .updateInfluencerWallet(influencerWallet.publicKey)
      .accounts({
        authority: provider.wallet.publicKey,
        globalState: globalStatePda,
        influencer: influencerPda,
        destinationWallet: influencerWallet.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    let influencerAccount = await programAccounts.influencerState.fetch(influencerPda);
    expect(influencerAccount.pendingEscrow.toNumber()).to.equal(0);
    expect(influencerAccount.activeWallet?.toBase58()).to.equal(
      influencerWallet.publicKey.toBase58(),
    );

    const walletAfterEscrow = BigInt(await provider.connection.getBalance(influencerWallet.publicKey));
    expect(walletAfterEscrow - walletBefore).to.equal(BigInt(firstSplits.influencer.toString()));

    // Second pixel update should pay wallet directly.
    const secondPrice = computeTotalPrice(influencerAccount.totalChanges.toNumber(), 1);
    const secondSplits = splitPayment(secondPrice);
    const secondLeaf: LeafInput = {
      x: firstLeaf.x,
      y: firstLeaf.y,
      color: [0, 0, 255, 255],
      changeCount: new BN(2),
    };
    const secondRoot = hashLeaf(secondLeaf);
    const secondUpdate = {
      leafIndex: new BN(0),
      oldLeaf: serializeLeafForIx(firstLeaf),
      newLeaf: serializeLeafForIx(secondLeaf),
      proof: [] as number[][],
    };

    const treasuryBefore = BigInt(await provider.connection.getBalance(treasuryVaultPda));
    const walletBeforeSecond = BigInt(await provider.connection.getBalance(influencerWallet.publicKey));

    await programMethods
      .submitPixels(1, secondPrice, Array.from(secondRoot), [secondUpdate])
      .accounts({
        payer: provider.wallet.publicKey,
        globalState: globalStatePda,
        influencer: influencerPda,
        treasuryVault: treasuryVaultPda,
        influencerWallet: influencerWallet.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    influencerAccount = await programAccounts.influencerState.fetch(influencerPda);
    expect(influencerAccount.pendingEscrow.toNumber()).to.equal(0);
    expect(influencerAccount.totalChanges.toNumber()).to.equal(2);
    expect(Buffer.from(influencerAccount.imageRoot as number[])).to.deep.equal(secondRoot);

    const walletAfterSecond = BigInt(await provider.connection.getBalance(influencerWallet.publicKey));
    const treasuryAfter = BigInt(await provider.connection.getBalance(treasuryVaultPda));
    expect(walletAfterSecond - walletBeforeSecond).to.equal(BigInt(secondSplits.influencer.toString()));
    expect(treasuryAfter - treasuryBefore).to.equal(BigInt(secondSplits.treasury.toString()));
  });

  it("lets the authority withdraw accumulated treasury proceeds", async () => {
    const rent = await provider.connection.getMinimumBalanceForRentExemption(8);
    const preBalance = await provider.connection.getBalance(treasuryVaultPda);
    expect(preBalance).to.be.greaterThan(rent);

    const withdrawAmount = BigInt(preBalance - rent);
    expect(Number(withdrawAmount)).to.be.greaterThan(0);

    await programMethods
      .withdrawTreasury(new BN(withdrawAmount.toString()))
      .accounts({
        authority: provider.wallet.publicKey,
        globalState: globalStatePda,
        treasuryVault: treasuryVaultPda,
        recipient: provider.wallet.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    const postBalance = await provider.connection.getBalance(treasuryVaultPda);
    expect(postBalance).to.equal(rent);
  });
});

function baseLeaf(): LeafInput {
  return {
    x: 0,
    y: 0,
    color: [0, 0, 0, 0],
    changeCount: new BN(0),
  };
}

function hashLeaf(leaf: LeafInput): Buffer {
  const xBuf = Buffer.alloc(4);
  xBuf.writeUInt32LE(leaf.x);
  const yBuf = Buffer.alloc(4);
  yBuf.writeUInt32LE(leaf.y);
  const changeBuf = Buffer.alloc(8);
  changeBuf.writeBigUInt64LE(BigInt(leaf.changeCount.toString()));

  const hasher = createHash("sha256");
  hasher.update(xBuf);
  hasher.update(yBuf);
  hasher.update(changeBuf);
  hasher.update(Buffer.from(leaf.color));
  return hasher.digest();
}

function serializeLeafForIx(leaf: LeafInput) {
  return {
    x: leaf.x,
    y: leaf.y,
    color: leaf.color,
    changeCount: leaf.changeCount,
  };
}

function computeTotalPrice(startChange: number, pixelCount: number): BNType {
  let total = BigInt(0);
  for (let i = 0; i < pixelCount; i += 1) {
    total += pricePerChange(startChange + i);
  }
  return new BN(total.toString());
}

function pricePerChange(changeIndex: number): bigint {
  const tier = Math.min(Math.floor(changeIndex / PRICE_STEP_CHANGE_COUNT), 9);
  const tierFactor = BigInt(tier + 1);
  const price = MIN_PRICE_LAMPORTS * tierFactor;
  return price > MAX_PRICE_LAMPORTS ? MAX_PRICE_LAMPORTS : price;
}

function splitPayment(total: BNType) {
  const totalBig = BigInt(total.toString());
  const treasury = (totalBig * TREASURY_BPS) / BPS_DENOMINATOR;
  const influencer = totalBig - treasury;
  return {
    treasury: new BN(treasury.toString()),
    influencer: new BN(influencer.toString()),
  };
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

async function createInfluencer(username: string, initialLeaf: LeafInput | null) {
  const influencerPda = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from(INFLUENCER_SEED), globalStatePda.toBuffer(), Buffer.from(username)],
    program.programId,
  )[0];

  const imageRoot = initialLeaf ? hashLeaf(initialLeaf) : Buffer.alloc(32);

  await programMethods
    .addInfluencer(username, Array.from(imageRoot))
    .accounts({
      authority: provider.wallet.publicKey,
      globalState: globalStatePda,
      influencer: influencerPda,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();

  const influencerAccount = await programAccounts.influencerState.fetch(influencerPda);
  return {
    influencerPda,
    initialRoot: Buffer.from(influencerAccount.imageRoot as number[]),
  };
}
