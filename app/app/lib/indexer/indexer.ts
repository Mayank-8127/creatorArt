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
import { CANVAS_LEAF_COUNT, DEFAULT_IMAGE_ROOT_HEX, PROGRAM_ID } from "../constants";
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
const DEFAULT_IMAGE_ROOT_BUFFER = Buffer.from(DEFAULT_IMAGE_ROOT_HEX, "hex");
const DEFAULT_TREE_DEPTH = Math.trunc(Math.log2(CANVAS_LEAF_COUNT));

const coder = new BorshCoder(creatorArtIdl as Idl);

interface GlobalStateAccount {
  authority?: unknown;
  treasuryVault?: unknown;
  treasury_vault?: unknown;
  bump?: unknown;
  treasuryBump?: unknown;
  treasury_bump?: unknown;
}

interface InfluencerStateAccount {
  username?: unknown;
  imageRoot?: unknown;
  image_root?: unknown;
  pendingEscrow?: unknown;
  pending_escrow?: unknown;
  totalChanges?: unknown;
  total_changes?: unknown;
  activeWallet?: unknown;
  active_wallet?: unknown;
  activeWalletOption?: unknown;
}

interface SubmitPixelsLeaf {
  x?: unknown;
  y?: unknown;
  color?: unknown;
  changeCount?: unknown;
  change_count?: unknown;
}

interface SubmitPixelsUpdate {
  leafIndex?: unknown;
  leaf_index?: unknown;
  newLeaf?: SubmitPixelsLeaf | null;
  new_leaf?: SubmitPixelsLeaf | null;
  proof?: unknown;
}

interface SubmitPixelsInstructionData {
  pixelCount?: unknown;
  pixel_count?: unknown;
  expectedTotalPrice?: unknown;
  expected_total_price?: unknown;
  newImageHash?: unknown;
  new_image_hash?: unknown;
  updates?: unknown;
}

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
        data: (decoded.data ?? {}) as SubmitPixelsInstructionData,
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
  } catch {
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
  const decoded = coder.accounts.decode("GlobalState", accountInfo.data) as GlobalStateAccount;
  const authority = publicKeyToBase58(decoded.authority);
  const treasuryVault = publicKeyToBase58(decoded.treasuryVault ?? decoded.treasury_vault);
  if (!authority || !treasuryVault) {
    throw new Error(`Failed to decode global state account for signature ${params.signature}`);
  }
  await upsertGlobalState({
    authority,
    treasuryVault,
    bump: numberFrom(decoded.bump),
    treasuryBump: numberFrom(decoded.treasuryBump ?? decoded.treasury_bump),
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
  const decoded = coder.accounts.decode("InfluencerState", accountInfo.data) as InfluencerStateAccount;
  const username = typeof decoded.username === "string" ? decoded.username : null;
  if (!username) {
    throw new Error(`missing username in influencer account ${influencerKey}`);
  }
  const activeWallet = publicKeyToBase58(decoded.activeWallet ?? decoded.active_wallet ?? decoded.activeWalletOption);
  const imageRootBuffer = normalizeImageRoot(bufferFrom(decoded.imageRoot ?? decoded.image_root));
  const pendingEscrow = bigIntFrom(decoded.pendingEscrow ?? decoded.pending_escrow);
  const totalChanges = bigIntFrom(decoded.totalChanges ?? decoded.total_changes);
  await upsertChainInfluencer({
    username,
    imageRoot: imageRootBuffer,
    pendingEscrow,
    totalChanges,
    activeWallet,
    blockTime: params.tx.blockTime,
  });
  await setMetadata({
    influencer: username,
    root: imageRootBuffer,
    treeDepth: DEFAULT_TREE_DEPTH,
    signature: params.info.signature,
    slot: params.info.slot,
  });
  await incrementGlobalCreatorCount();
  await updateCreatorStats({
    influencer: username,
    totalChanges,
    spendDelta: BigInt(0),
    currentPriceLamports: pricePerChangeBig(totalChanges),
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
  const decoded = coder.accounts.decode("InfluencerState", accountInfo.data) as InfluencerStateAccount;
  const username = typeof decoded.username === "string" ? decoded.username : null;
  if (!username) {
    throw new Error(`missing username in influencer account ${influencerKey}`);
  }
  const activeWallet = publicKeyToBase58(
    decoded.activeWallet ?? decoded.active_wallet ?? decoded.activeWalletOption,
  );
  const imageRootBuffer = normalizeImageRoot(bufferFrom(decoded.imageRoot ?? decoded.image_root));
  await upsertChainInfluencer({
    username,
    imageRoot: imageRootBuffer,
    pendingEscrow: bigIntFrom(decoded.pendingEscrow ?? decoded.pending_escrow),
    totalChanges: bigIntFrom(decoded.totalChanges ?? decoded.total_changes),
    activeWallet,
    blockTime: params.tx.blockTime,
  });
}

async function handleSubmitPixels(params: {
  tx: ParsedTransactionWithMeta;
  compiledIx: PartiallyDecodedInstruction;
  info: ConfirmedSignatureInfo;
  data: SubmitPixelsInstructionData;
}): Promise<void> {
  const payer = toBase58Key(params.compiledIx.accounts[0]);
  const influencerKey = toBase58Key(params.compiledIx.accounts[2]);
  const connection = getConnection();
  const accountInfo = await connection.getAccountInfo(new PublicKey(influencerKey));
  if (!accountInfo?.data) {
    return;
  }
  const influencerAccount = coder.accounts.decode("InfluencerState", accountInfo.data) as InfluencerStateAccount;
  const username = typeof influencerAccount.username === "string" ? influencerAccount.username : null;
  if (!username) {
    throw new Error(`missing username in influencer account ${influencerKey}`);
  }

  const pixelCount = numberFrom(params.data.pixelCount ?? params.data.pixel_count);
  const expectedTotal = bigIntFrom(params.data.expectedTotalPrice ?? params.data.expected_total_price);
  const newImageHash = bufferFrom(params.data.newImageHash ?? params.data.new_image_hash);
  const updates = parseUpdates(params.data.updates);

  let computedRoot: Buffer | null = null;
  let treeDepth = 0;

  for (const update of updates) {
    const leafIndex = bigIntFrom(update.leafIndex ?? update.leaf_index);
    const newLeaf = resolveSubmitLeaf(update);
    const proofRaw = parseProof(update.proof);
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
    imageRoot: normalizeImageRoot(bufferFrom(influencerAccount.imageRoot ?? influencerAccount.image_root)),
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

function parseUpdates(value: unknown): SubmitPixelsUpdate[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(isRecord) as SubmitPixelsUpdate[];
}

function resolveSubmitLeaf(update: SubmitPixelsUpdate): SubmitPixelsLeaf {
  const candidate = update.newLeaf ?? update.new_leaf;
  if (isRecord(candidate)) {
    return candidate as SubmitPixelsLeaf;
  }
  return {};
}

function parseProof(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value;
}

function numberFrom(value: unknown): number {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "object" && value !== null) {
    if ("toNumber" in value && typeof (value as { toNumber: () => number }).toNumber === "function") {
      return (value as { toNumber: () => number }).toNumber();
    }
    if ("toString" in value && typeof (value as { toString: () => string }).toString === "function") {
      return Number((value as { toString: () => string }).toString());
    }
  }
  if (typeof value === "string" && value) {
    return Number(value);
  }
  return Number(value ?? 0);
}

function bigIntFrom(value: unknown): bigint {
  if (value === null || value === undefined) {
    return BigInt(0);
  }
  if (typeof value === "boolean") {
    return value ? BigInt(1) : BigInt(0);
  }
  if (typeof value === "bigint") {
    return value;
  }
  if (typeof value === "number") {
    return BigInt(value);
  }
  if (typeof value === "object" && value !== null && "toString" in value && typeof (value as { toString: () => string }).toString === "function") {
    return BigInt((value as { toString: () => string }).toString());
  }
  if (typeof value === "string" && value) {
    return BigInt(value);
  }
  return BigInt(0);
}

function bufferFrom(value: unknown): Buffer {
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
    return Buffer.from(value.map((item) => numberFrom(item)));
  }
  if (typeof value === "string") {
    const normalized = value.startsWith("0x") ? value.slice(2) : value;
    return Buffer.from(normalized, "hex");
  }
  if (isIterable(value)) {
    return Buffer.from(Array.from(value, (item) => numberFrom(item)));
  }
  if (typeof value === "object" && value !== null && "toBuffer" in value && typeof (value as { toBuffer: () => Buffer }).toBuffer === "function") {
    return Buffer.from((value as { toBuffer: () => Buffer }).toBuffer());
  }
  throw new Error("unsupported buffer conversion");
}

function normalizeImageRoot(buffer: Buffer): Buffer {
  if (buffer.length === 32) {
    return buffer;
  }
  if (buffer.length === 0) {
    return Buffer.from(DEFAULT_IMAGE_ROOT_BUFFER);
  }
  if (buffer.length > 32) {
    return Buffer.from(buffer.subarray(0, 32));
  }
  const out = Buffer.alloc(32);
  buffer.copy(out, 0, 0, buffer.length);
  return out;
}

function tupleColor(value: unknown): [number, number, number, number] {
  const components = toArrayLike(value);
  return [
    numberFrom(components[0]),
    numberFrom(components[1]),
    numberFrom(components[2]),
    numberFrom(components[3]),
  ];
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
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    return new PublicKey(value).toBase58();
  }
  if (isRecord(value)) {
    if ("toBase58" in value && typeof (value as { toBase58: () => string }).toBase58 === "function") {
      return (value as { toBase58: () => string }).toBase58();
    }
    if (typeof value.pubkey === "string") {
      return value.pubkey;
    }
    if ("toBuffer" in value && typeof (value as { toBuffer: () => Buffer }).toBuffer === "function") {
      return new PublicKey((value as { toBuffer: () => Buffer }).toBuffer()).toBase58();
    }
    if (Array.isArray(value.data)) {
      const bytes = Uint8Array.from(value.data.map((item: unknown) => numberFrom(item)));
      return new PublicKey(bytes).toBase58();
    }
  }
  return null;
}

function toBase58Key(value: unknown): string {
  const resolved = publicKeyToBase58(value);
  if (resolved) {
    return resolved;
  }
  throw new Error("unable to derive base58 key");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isIterable(value: unknown): value is Iterable<unknown> {
  return isRecord(value) && Symbol.iterator in value;
}

function toArrayLike(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    return Array.from(value);
  }
  if (isIterable(value)) {
    return Array.from(value);
  }
  if (typeof value === "string" && value.length) {
    const normalized = value.startsWith("0x") ? value.slice(2) : value;
    const pairs = normalized.match(/.{1,2}/g);
    if (!pairs) {
      return [];
    }
    return pairs.map((segment) => parseInt(segment, 16));
  }
  return [];
}
