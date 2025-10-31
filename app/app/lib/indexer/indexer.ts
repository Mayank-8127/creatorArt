import { BorshCoder, Idl } from "@coral-xyz/anchor";
import {
  ConfirmedSignatureInfo,
  ConfirmedSignaturesForAddress2Options,
  ParsedTransactionWithMeta,
  PartiallyDecodedInstruction,
  PublicKey,
  Connection,
} from "@solana/web3.js";
import creatorArtIdl from "@/idls/creatorart.json";
import { PROGRAM_ID, DEFAULT_TREE_DEPTH } from "../constants";
import { getConnection } from "../solana";
import { loadIndexerState, saveIndexerState, hasProcessedSignature, markSignatureProcessed } from "../repositories/indexerState";
import { upsertGlobalState } from "../repositories/globalState";
import { upsertChainInfluencer } from "../repositories/influencers";
import { incrementGlobalCreatorCount, recordSpender, updateCreatorStats, updateGlobalTotals } from "../repositories/stats";
import { setMetadata, setNodeHash, upsertLeaf } from "../repositories/canvas";
import { pricePerChangeBig } from "../pricing";
import { hashLeaf } from "../merkle";
import { createHash } from "crypto";
import { Buffer } from "buffer";
import bs58 from "bs58";

const SIGNATURE_BATCH_LIMIT = 1000;

const coder = new BorshCoder(creatorArtIdl as Idl);

export interface IndexerRunOptions {
  maxBatches?: number;
}

export interface IndexerRunResult {
  processed: number;
  fetched: number;
  lastSignature?: string;
}

export async function runIndexer(options: IndexerRunOptions = {}): Promise<IndexerRunResult> {
  const connection = getConnection();
  const state = await loadIndexerState();
  const signatures = await fetchSignatures(connection, state?.lastSignature, options.maxBatches);
  if (!signatures.length) {
    return {
      processed: 0,
      fetched: 0,
      lastSignature: state?.lastSignature,
    };
  }

  let processed = 0;
  for (const info of signatures) {
    if (await hasProcessedSignature(info.signature)) {
      continue;
    }
    const tx = await connection.getParsedTransaction(info.signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx) {
      continue;
    }
    await processTransaction(tx, info);
    await markSignatureProcessed(info.signature, info.slot);
    processed += 1;
  }

  const newest = signatures[signatures.length - 1]?.signature;
  if (newest) {
    await saveIndexerState(newest);
  }

  return {
    processed,
    fetched: signatures.length,
    lastSignature: newest ?? state?.lastSignature,
  };
}

async function fetchSignatures(
  connection: Connection,
  lastSignature?: string,
  maxBatches?: number,
): Promise<ConfirmedSignatureInfo[]> {
  const collected: ConfirmedSignatureInfo[] = [];
  let before: string | undefined;
  let batches = 0;
  while (true) {
    if (maxBatches !== undefined && batches >= maxBatches) {
      break;
    }
    const options: ConfirmedSignaturesForAddress2Options = {
      limit: SIGNATURE_BATCH_LIMIT,
      before,
    };
    if (lastSignature) {
      options.until = lastSignature;
    }
    const batch = await connection.getSignaturesForAddress(PROGRAM_ID, options);
    if (!batch.length) {
      break;
    }
    collected.push(...batch);
    batches += 1;
    if (batch.length < SIGNATURE_BATCH_LIMIT) {
      break;
    }
    before = batch[batch.length - 1].signature;
    if (lastSignature && batch.some((item) => item.signature === lastSignature)) {
      break;
    }
  }
  collected.reverse();
  return collected;
}

async function processTransaction(tx: ParsedTransactionWithMeta, info: ConfirmedSignatureInfo): Promise<void> {
  const message = tx.transaction.message;
  for (const instruction of message.instructions) {
    if (!isPartiallyDecoded(instruction)) {
      continue;
    }
    if (!instruction.programId.equals(PROGRAM_ID)) {
      continue;
    }
    const decoded = decodeInstruction(instruction);
    if (!decoded) {
      continue;
    }
    if (decoded.name === "initialize") {
      await handleInitialize({ compiledIx: instruction, signature: info.signature, slot: info.slot });
    } else if (decoded.name === "add_influencer") {
      await handleAddInfluencer({
        tx,
        compiledIx: instruction,
        info,
      });
    } else if (decoded.name === "update_influencer_wallet") {
      await handleUpdateInfluencerWallet({
        tx,
        compiledIx: instruction,
        info,
      });
    } else if (decoded.name === "submit_pixels") {
      await handleSubmitPixels({
        tx,
        compiledIx: instruction,
        info,
        data: decoded.data,
      });
    }
  }
}

function isPartiallyDecoded(ix: unknown): ix is PartiallyDecodedInstruction {
  return Boolean(ix && typeof ix === "object" && "programId" in ix && "accounts" in ix && "data" in ix);
}

function decodeInstruction(instruction: PartiallyDecodedInstruction) {
  try {
    const raw = Buffer.from(bs58.decode(instruction.data));
    return coder.instruction.decode(raw);
  } catch (error) {
    return null;
  }
}

async function handleInitialize(params: {
  compiledIx: PartiallyDecodedInstruction;
  signature: string;
  slot: number;
}): Promise<void> {
  const globalStateKey = toBase58Key(params.compiledIx.accounts[1]);
  const connection = getConnection();
  const accountInfo = await connection.getAccountInfo(new PublicKey(globalStateKey));
  if (!accountInfo?.data) {
    return;
  }
  const decoded = coder.accounts.decode("GlobalState", accountInfo.data) as any;
  const authority = publicKeyToBase58(decoded.authority);
  const treasuryVault = publicKeyToBase58(decoded.treasuryVault ?? decoded.treasury_vault);
  if (!authority || !treasuryVault) {
    throw new Error(`Failed to decode global state account for signature ${params.signature}`);
  }
  await upsertGlobalState({
    authority,
    treasuryVault,
    bump: decoded.bump,
    treasuryBump: decoded.treasuryBump ?? decoded.treasury_bump,
  });
}

async function handleAddInfluencer(params: {
  tx: ParsedTransactionWithMeta;
  compiledIx: PartiallyDecodedInstruction;
  info: ConfirmedSignatureInfo;
}): Promise<void> {
  const influencerKey = toBase58Key(params.compiledIx.accounts[2]);
  const connection = getConnection();
  const accountInfo = await connection.getAccountInfo(new PublicKey(influencerKey));
  if (!accountInfo?.data) {
    return;
  }
  const decoded = coder.accounts.decode("InfluencerState", accountInfo.data) as any;
  const imageRootBuf = bufferFrom(decoded.imageRoot ?? decoded.image_root);
  const activeWallet = publicKeyToBase58(decoded.activeWallet ?? decoded.active_wallet);
  await upsertChainInfluencer({
    username: decoded.username,
    imageRoot: imageRootBuf,
    pendingEscrow: bigIntFrom(decoded.pendingEscrow),
    totalChanges: bigIntFrom(decoded.totalChanges),
    activeWallet,
    blockTime: params.tx.blockTime,
  });
  await incrementGlobalCreatorCount();
  await updateCreatorStats({
    influencer: decoded.username,
    totalChanges: bigIntFrom(decoded.totalChanges),
    spendDelta: BigInt(0),
    currentPriceLamports: pricePerChangeBig(bigIntFrom(decoded.totalChanges)),
    signature: params.info.signature,
    slot: params.info.slot,
  });
  await setMetadata({
    influencer: decoded.username,
    root: imageRootBuf,
    treeDepth: DEFAULT_TREE_DEPTH,
    signature: params.info.signature,
    slot: params.info.slot,
  });
}

async function handleUpdateInfluencerWallet(params: {
  tx: ParsedTransactionWithMeta;
  compiledIx: PartiallyDecodedInstruction;
  info: ConfirmedSignatureInfo;
}): Promise<void> {
  const influencerKey = toBase58Key(params.compiledIx.accounts[2]);
  const connection = getConnection();
  const accountInfo = await connection.getAccountInfo(new PublicKey(influencerKey));
  if (!accountInfo?.data) {
    return;
  }
  const decoded = coder.accounts.decode("InfluencerState", accountInfo.data) as any;
  const activeWallet = publicKeyToBase58(
    decoded.activeWallet ?? decoded.active_wallet ?? decoded.activeWalletOption,
  );
  await upsertChainInfluencer({
    username: decoded.username,
    imageRoot: bufferFrom(decoded.imageRoot ?? decoded.image_root),
    pendingEscrow: bigIntFrom(decoded.pendingEscrow),
    totalChanges: bigIntFrom(decoded.totalChanges),
    activeWallet,
    blockTime: params.tx.blockTime,
  });
}

async function handleSubmitPixels(params: {
  tx: ParsedTransactionWithMeta;
  compiledIx: PartiallyDecodedInstruction;
  info: ConfirmedSignatureInfo;
  data: any;
}): Promise<void> {
  const payer = toBase58Key(params.compiledIx.accounts[0]);
  const influencerKey = toBase58Key(params.compiledIx.accounts[2]);
  const connection = getConnection();
  const accountInfo = await connection.getAccountInfo(new PublicKey(influencerKey));
  if (!accountInfo?.data) {
    return;
  }
  const influencerAccount = coder.accounts.decode("InfluencerState", accountInfo.data) as any;
  const username: string = influencerAccount.username;

  const pixelCount = numberFrom(params.data.pixelCount ?? params.data.pixel_count);
  const expectedTotal = bigIntFrom(params.data.expectedTotalPrice ?? params.data.expected_total_price);
  const newImageHash = bufferFrom(params.data.newImageHash ?? params.data.new_image_hash);
  const updates = Array.isArray(params.data.updates) ? params.data.updates : [];

  let computedRoot: Buffer | null = null;
  let treeDepth = 0;

  for (const update of updates) {
    const leafIndex = bigIntFrom(update.leafIndex ?? update.leaf_index);
    const newLeaf = update.newLeaf ?? update.new_leaf;
    const proofRaw = update.proof ?? [];
    const proof = proofRaw.map((segment: unknown) => bufferFrom(segment));
    treeDepth = Math.max(treeDepth, proof.length);

    const color = tupleColor(newLeaf.color);
    const changeCount = bigIntFrom(newLeaf.changeCount ?? newLeaf.change_count);

    const leafHash = hashLeaf({
      x: numberFrom(newLeaf.x),
      y: numberFrom(newLeaf.y),
      color,
      changeCount,
    });

    await upsertLeaf({
      influencer: username,
      leafIndex,
      x: numberFrom(newLeaf.x),
      y: numberFrom(newLeaf.y),
      color,
      changeCount,
      hash: leafHash,
    });
    await setNodeHash({
      influencer: username,
      depth: 0,
      index: leafIndex,
      hash: leafHash,
    });

    let currentHash = leafHash;
    let idx = leafIndex;
    for (let depth = 0; depth < proof.length; depth += 1) {
      const siblingHash = proof[depth];
      const siblingIndex = (idx & BigInt(1)) === BigInt(0) ? idx + BigInt(1) : idx - BigInt(1);
      await setNodeHash({
        influencer: username,
        depth,
        index: siblingIndex,
        hash: siblingHash,
      });
      const isLeft = (idx & BigInt(1)) === BigInt(0);
      const left = isLeft ? currentHash : siblingHash;
      const right = isLeft ? siblingHash : currentHash;
      const parentHash = hashInternal(left, right);
      idx >>= BigInt(1);
      await setNodeHash({
        influencer: username,
        depth: depth + 1,
        index: idx,
        hash: parentHash,
      });
      currentHash = parentHash;
    }
    computedRoot = currentHash;
  }

  if (computedRoot && !computedRoot.equals(newImageHash)) {
    throw new Error(`computed root mismatch for ${username}`);
  }

  if (computedRoot) {
    await setMetadata({
      influencer: username,
      root: computedRoot,
      treeDepth,
      signature: params.info.signature,
      slot: params.info.slot,
    });
  }

  const activeWallet = publicKeyToBase58(
    influencerAccount.activeWallet ?? influencerAccount.active_wallet ?? influencerAccount.activeWalletOption,
  );
  const totalChanges = bigIntFrom(influencerAccount.totalChanges ?? influencerAccount.total_changes);
  const pendingEscrow = bigIntFrom(influencerAccount.pendingEscrow ?? influencerAccount.pending_escrow);

  await upsertChainInfluencer({
    username,
    imageRoot: bufferFrom(influencerAccount.imageRoot ?? influencerAccount.image_root),
    pendingEscrow,
    totalChanges,
    activeWallet,
    blockTime: params.tx.blockTime,
  });

  await updateCreatorStats({
    influencer: username,
    totalChanges,
    spendDelta: expectedTotal,
    currentPriceLamports: pricePerChangeBig(totalChanges),
    signature: params.info.signature,
    slot: params.info.slot,
  });

  await updateGlobalTotals({
    changesDelta: pixelCount,
    spendDelta: expectedTotal,
    signature: params.info.signature,
    slot: params.info.slot,
  });

  await recordSpender({
    scope: "global",
    wallet: payer,
    lamports: expectedTotal,
  });

  await recordSpender({
    scope: "creator",
    influencer: username,
    wallet: payer,
    lamports: expectedTotal,
  });
}

function numberFrom(value: any): number {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (value && typeof value.toNumber === "function") {
    return value.toNumber();
  }
  if (value && typeof value.toString === "function") {
    return Number(value.toString());
  }
  return Number(value ?? 0);
}

function bigIntFrom(value: any): bigint {
  if (typeof value === "bigint") {
    return value;
  }
  if (typeof value === "number") {
    return BigInt(value);
  }
  if (value && typeof value.toString === "function") {
    return BigInt(value.toString());
  }
  return BigInt(value ?? 0);
}

function bufferFrom(value: any): Buffer {
  if (!value) {
    return Buffer.alloc(0);
  }
  if (Buffer.isBuffer(value)) {
    return Buffer.from(value);
  }
  if (value instanceof Uint8Array) {
    return Buffer.from(value);
  }
  if (Array.isArray(value)) {
    return Buffer.from(value);
  }
  if (typeof value === "string") {
    return Buffer.from(value, "hex");
  }
  throw new Error("unsupported buffer conversion");
}

function tupleColor(value: any): [number, number, number, number] {
  const arr = Array.isArray(value) ? value : Array.from(value ?? []);
  return [arr[0] ?? 0, arr[1] ?? 0, arr[2] ?? 0, arr[3] ?? 0];
}

function hashInternal(left: Buffer, right: Buffer): Buffer {
  const hasher = createHash("sha256");
  hasher.update(left);
  hasher.update(right);
  return hasher.digest();
}

function publicKeyToBase58(value: unknown): string | null {
  if (!value) {
    return null;
  }
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof PublicKey) {
    return value.toBase58();
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return new PublicKey(value).toBase58();
  }
  if (Array.isArray(value)) {
    return new PublicKey(Uint8Array.from(value)).toBase58();
  }
  if (typeof value === "object" && value !== null && "toBase58" in value && typeof (value as { toBase58: () => string }).toBase58 === "function") {
    return (value as { toBase58: () => string }).toBase58();
  }
  return null;
}

function toBase58Key(value: any): string {
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof PublicKey) {
    return value.toBase58();
  }
  if (value && typeof value.pubkey === "string") {
    return value.pubkey;
  }
  return new PublicKey(value).toBase58();
}
