"use client";

import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ComputeBudgetProgram, Connection, PublicKey, SendTransactionError, Transaction } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { WalletSendTransactionError } from "@solana/wallet-adapter-base";
import type { CreatorOverview } from "@/app/lib/services/publicData";
import { formatLamports, formatRelativeTime } from "@/app/lib/format";
import { computeTotalPrice } from "@/app/lib/pricing";
import { createSubmitPixelsInstruction, decodeSubmitPixelsInstruction } from "@/app/lib/transactions";
import { hashLeaf, reconstructRoot, bytesToHex } from "@/app/lib/merkle-client";
import { CanvasMerkleTree } from "@/app/lib/merkle-tree";
import { CANVAS_DIMENSION, DEFAULT_IMAGE_ROOT_HEX } from "@/app/lib/merkle-constants";
import creatorartIdl from "@/idls/creatorart.json";
import { PROGRAM_ID, deriveGlobalStatePda, deriveInfluencerPda } from "@/app/lib/solana-public";

const DEFAULT_PIXEL_SIZE = 12;
const MIN_CANVAS_SIZE = 64;
const FETCH_PAGE_LIMIT = 2048;

const PALETTE_GROUPS = [
  {
    label: "Signature",
    colors: ["#00eaff", "#15ffc5", "#6b5bff", "#ff6cf7", "#ffe74c", "#ff8c42"],
  },
  {
    label: "Vibrant",
    colors: ["#ff4d6d", "#fe7f2d", "#fcca46", "#a1ff0a", "#2af598", "#21d4fd"],
  },
  {
    label: "Monochrome",
    colors: ["#0f172a", "#1f2937", "#3f3f46", "#94a3b8", "#e2e8f0", "#f8fafc"],
  },
];

const DEFAULT_COLOR_HEX = PALETTE_GROUPS[0]?.colors[0] ?? "#00eaff";

const CREATORART_ERROR_LOOKUP = createErrorLookup();

type ApiCanvasLeaf = {
  leafIndex: string;
  x: number;
  y: number;
  color: [number, number, number, number];
  changeCount: string;
  hash: string;
  updatedAt: string;
};

type ApiCanvasResponse = {
  influencer: string;
  root: string | null;
  treeDepth: number | null;
  stats: {
    totalChanges: number;
    totalSpendLamports: string;
    currentPriceLamports: string;
    updatedAt: string;
  } | null;
  profile: {
    activeWallet: string | null;
    pendingEscrowLamports: string;
    imageRoot: string;
    totalChanges: number;
  } | null;
  leaves: ApiCanvasLeaf[];
  pagination: {
    limit: number;
    skip: number;
    count: number;
    total: number;
    hasMore: boolean;
  };
};

type CanvasPixel = {
  leafIndex: string;
  x: number;
  y: number;
  color: [number, number, number, number];
  changeCount: bigint;
  hash: string;
};

type CanvasSnapshot = {
  leaves: ApiCanvasLeaf[];
  root: string | null;
  treeDepth: number;
  stats: ApiCanvasResponse["stats"];
  profile: ApiCanvasResponse["profile"];
};

type DraftPixel = {
  key: string;
  leafIndex: string;
  x: number;
  y: number;
  baseColor: [number, number, number, number];
  baseChangeCount: bigint;
  newColor: [number, number, number, number];
};

interface CanvasWorkspaceProps {
  username: string;
  initialProfile: CreatorOverview;
}

function keyFromCoord(x: number, y: number): string {
  return `${x}:${y}`;
}

function rgbaToHex(color: [number, number, number, number]): string {
  return `#${Array.from(color)
    .slice(0, 3)
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")}`;
}

function hexToRgba(hex: string): [number, number, number, number] {
  const clean = hex.replace("#", "");
  const values = clean.match(/.{1,2}/g) ?? [];
  const rgb = values.map((value) => parseInt(value, 16));
  return [rgb[0] ?? 0, rgb[1] ?? 0, rgb[2] ?? 0, 255];
}

function colorsEqual(a: [number, number, number, number], b: [number, number, number, number]): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function setPixel(buffer: Uint8ClampedArray, width: number, x: number, y: number, color: [number, number, number, number]) {
  const idx = (y * width + x) * 4;
  buffer[idx] = color[0];
  buffer[idx + 1] = color[1];
  buffer[idx + 2] = color[2];
  buffer[idx + 3] = color[3];
}

function inferCanvasDimensions(snapshot: CanvasSnapshot): { width: number; height: number } {
  let maxX = 0;
  let maxY = 0;
  for (const leaf of snapshot.leaves) {
    maxX = Math.max(maxX, leaf.x);
    maxY = Math.max(maxY, leaf.y);
  }

  const depth = snapshot.treeDepth ?? 0;
  const totalLeaves = depth > 0 ? Math.pow(2, depth) : 0;
  const idealSide = totalLeaves > 0 ? Math.ceil(Math.sqrt(totalLeaves)) : 0;

  const width = Math.max(MIN_CANVAS_SIZE, idealSide, maxX + 1);
  const height = Math.max(MIN_CANVAS_SIZE, idealSide, maxY + 1);

  return { width, height };
}

function buildBaseMap(snapshot: CanvasSnapshot, width: number, height: number): Map<string, CanvasPixel> {
  const map = new Map<string, CanvasPixel>();

  for (const leaf of snapshot.leaves) {
    const key = keyFromCoord(leaf.x, leaf.y);
    map.set(key, {
      leafIndex: leaf.leafIndex,
      x: leaf.x,
      y: leaf.y,
      color: leaf.color,
      changeCount: BigInt(leaf.changeCount),
      hash: leaf.hash,
    });
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const key = keyFromCoord(x, y);
      if (!map.has(key)) {
        const index = CanvasMerkleTree.computeLeafIndex(x, y, width);
        map.set(key, {
          leafIndex: index.toString(),
          x,
          y,
          color: [0, 0, 0, 0],
          changeCount: BigInt(0),
          hash: "",
        });
      }
    }
  }

  return map;
}

async function fetchCanvasSnapshot(username: string): Promise<CanvasSnapshot> {
  const leaves: ApiCanvasLeaf[] = [];
  let root: string | null = null;
  let treeDepth = 0;
  let stats: CanvasSnapshot["stats"] = null;
  let profile: CanvasSnapshot["profile"] = null;

  let skip = 0;
  while (true) {
    const res = await fetch(`/api/canvas/${username}?limit=${FETCH_PAGE_LIMIT}&skip=${skip}`, {
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Failed to load canvas: ${res.statusText}`);
    }
    const data = (await res.json()) as ApiCanvasResponse;
    if (root === null) {
      root = data.root;
      treeDepth = data.treeDepth ?? 0;
      stats = data.stats;
      profile = data.profile;
    }
    leaves.push(...data.leaves);
    if (!data.pagination?.hasMore) {
      break;
    }
    skip += data.leaves.length;
    if (data.leaves.length === 0) {
      break;
    }
  }

  return {
    leaves,
    root,
    treeDepth,
    stats,
    profile,
  };
}

async function simulateTransactionForDiagnostics(connection: Connection, tx: Transaction): Promise<string[] | null> {
  try {
    const simulator = (connection as unknown as {
      simulateTransaction?: (transaction: Transaction, config?: Record<string, unknown>) => Promise<{
        value: { err: unknown; logs: (string | null | undefined)[] | null };
      }>;
    }).simulateTransaction;

    if (!simulator) {
      return null;
    }

    const result = await simulator.call(connection, tx, {
      commitment: "processed",
      sigVerify: false,
    });

    if (!result?.value?.logs) {
      return null;
    }

    return normalizeLogs(result.value.logs);
  } catch (error) {
    console.warn("Transaction simulation for diagnostics failed", error);
    return null;
  }
}

async function triggerIndexerRun(): Promise<void> {
  try {
    const response = await fetch("/api/admin/indexer", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      console.warn("[canvas] indexer returned non-200", { status: response.status, text });
    }
  } catch (error) {
    console.warn("[canvas] indexer request failed", error);
  }
}

function deriveTransactionErrorMessage(error: unknown, diagnosticLogs: string[] | null): string {
  const combinedLogs = new Set<string>();
  appendLogsToSet(combinedLogs, diagnosticLogs);
  appendLogsToSet(combinedLogs, collectLogsDeep(error));

  const logs = Array.from(combinedLogs);
  const programMessage = extractProgramLogMessage(logs);
  const messages = collectMessagesDeep(error);
  const helpfulMessage = selectHelpfulMessage(messages);
  const anchorHint = resolveAnchorErrorHint(error);

  let finalMessage: string | null = null;

  if (programMessage) {
    finalMessage = logs.length > 1 ? `${programMessage}\n\n${formatLogsForDisplay(logs)}` : programMessage;
  } else if (logs.length) {
    if (helpfulMessage) {
      finalMessage = `${helpfulMessage}\n\n${formatLogsForDisplay(logs)}`;
    } else if (messages.length) {
      finalMessage = `${messages.join(" | ")}\n\n${formatLogsForDisplay(logs)}`;
    } else {
      finalMessage = formatLogsForDisplay(logs);
    }
  } else if (helpfulMessage) {
    if (/^unexpected error$/i.test(helpfulMessage) && error instanceof WalletSendTransactionError) {
      finalMessage = "Wallet reported an unexpected error without additional logs. Confirm the approval in your wallet and retry.";
    } else {
      finalMessage = helpfulMessage;
    }
  } else if (messages.length) {
    finalMessage = messages.join(" | ");
  } else if (typeof error === "string") {
    finalMessage = error;
  } else if (error instanceof Error && error.message) {
    finalMessage = error.message;
  } else {
    finalMessage = "Failed to submit canvas update";
  }

  const metadataSummaries = collectErrorMetadataSummaries(error);
  if (metadataSummaries.length && shouldAppendDiagnostics(finalMessage, logs)) {
    finalMessage = `${finalMessage}\n\n${formatDiagnosticsSummary(metadataSummaries)}`;
  }

  const normalizedFinal = finalMessage ?? "Failed to submit canvas update";

  if (anchorHint && !normalizedFinal.toLowerCase().includes(anchorHint.toLowerCase())) {
    return `${anchorHint}\n\n${normalizedFinal}`;
  }

  return normalizedFinal;
}

function collectLogsDeep(value: unknown): string[] | null {
  if (!value) {
    return null;
  }

  const collected = new Set<string>();
  const seen = new Set<unknown>();
  const stack: unknown[] = [value];

  while (stack.length) {
    const current = stack.pop();
    if (!current || seen.has(current)) {
      continue;
    }
    seen.add(current);

    if (current instanceof WalletSendTransactionError) {
      const walletLogs = (current as WalletSendTransactionError & { logs?: unknown }).logs;
      if (Array.isArray(walletLogs)) {
        appendLogsToSet(collected, normalizeLogs(walletLogs as (string | null | undefined)[]));
      }
    }

    if (current instanceof SendTransactionError && current.logs) {
      appendLogsToSet(collected, normalizeLogs(current.logs));
    }

    if (current instanceof Error && "cause" in current && current.cause) {
      stack.push(current.cause);
    }

    if (isRecord(current)) {
      const ownLogs = current.logs;
      if (Array.isArray(ownLogs)) {
        appendLogsToSet(collected, normalizeLogs(ownLogs as (string | null | undefined)[]));
      }
      for (const nested of extractNestedValues(current)) {
        stack.push(nested);
      }
    }
  }

  return collected.size ? Array.from(collected) : null;
}

function collectMessagesDeep(value: unknown): string[] {
  const messages = new Set<string>();
  const seen = new Set<unknown>();
  const stack: unknown[] = [value];

  while (stack.length) {
    const current = stack.pop();
    if (!current || seen.has(current)) {
      continue;
    }
    seen.add(current);

    if (typeof current === "string") {
      addMessage(messages, current);
      continue;
    }

    if (current instanceof Error) {
      addMessage(messages, current.message);
      if ("cause" in current && current.cause) {
        stack.push(current.cause);
      }
      continue;
    }

    if (isRecord(current)) {
      const message = current.message;
      addMessage(messages, typeof message === "string" ? message : undefined);
      for (const nested of extractNestedValues(current)) {
        stack.push(nested);
      }
    }
  }

  return Array.from(messages);
}

function addMessage(target: Set<string>, message: string | null | undefined): void {
  if (!message) {
    return;
  }
  const trimmed = message.trim();
  if (trimmed) {
    target.add(trimmed);
  }
}

function selectHelpfulMessage(messages: string[]): string | null {
  if (!messages.length) {
    return null;
  }

  const normalized = messages
    .map((msg) => msg.trim())
    .filter((msg, index, all) => msg.length > 0 && all.indexOf(msg) === index);

  if (!normalized.length) {
    return null;
  }

  const priorityPatterns = [
    /custom program error/i,
    /anchorerror/i,
    /transaction simulation failed/i,
    /instruction\s+\d+/i,
    /insufficient/i,
    /lamports?/i,
    /blockhash/i,
    /signature/i,
    /account/i,
  ];

  for (const pattern of priorityPatterns) {
    const match = normalized.find((msg) => pattern.test(msg));
    if (match) {
      return match;
    }
  }

  const nonGeneric = normalized.find((msg) => !/^unexpected error$/i.test(msg) && !/^unknown error$/i.test(msg) && !/^error$/i.test(msg));
  if (nonGeneric) {
    return nonGeneric;
  }

  return normalized[0];
}

function shouldAppendDiagnostics(message: string | null, logs: string[]): boolean {
  if (logs.length) {
    return false;
  }
  if (!message) {
    return true;
  }
  const lower = message.toLowerCase();
  return lower.includes("unexpected error") || lower.includes("failed to submit canvas update") || lower.includes("wallet reported");
}

function formatDiagnosticsSummary(lines: string[]): string {
  const limited = lines.slice(0, 5);
  return `Diagnostics:\n- ${limited.join("\n- ")}`;
}

function collectErrorMetadataSummaries(value: unknown): string[] {
  const summaries: string[] = [];
  const seen = new Set<unknown>();
  const stack: Array<{ current: unknown; path: string }> = [{ current: value, path: "error" }];
  const nestedKeys = ["error", "cause", "data", "value", "context", "details", "source", "info", "payload", "originalError"];

  while (stack.length && summaries.length < 8) {
    const { current, path } = stack.pop()!;
    if (!isRecord(current)) {
      continue;
    }
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);

    const summary = describeObjectForDiagnostics(current, path);
    if (summary) {
      summaries.push(summary);
    }

    for (const key of nestedKeys) {
      if (!(key in current)) {
        continue;
      }
      const next = current[key];
      if (!next || typeof next !== "object") {
        continue;
      }
      if (Array.isArray(next)) {
        continue;
      }
      stack.push({ current: next, path: `${path}.${key}` });
    }
  }

  return summaries;
}

function describeObjectForDiagnostics(value: Record<string, unknown>, path: string): string | null {
  const parts: string[] = [];

  const explicitName = typeof value.name === "string" ? value.name.trim() : "";
  const ctorName = value.constructor && typeof value.constructor === "function" && value.constructor !== Object ? value.constructor.name : "";
  const name = explicitName || ctorName;
  if (name) {
    parts.push(name);
  }

  if ("code" in value && value.code !== undefined && value.code !== null) {
    parts.push(`code=${String(value.code)}`);
  }

  if ("status" in value && value.status !== undefined && value.status !== null && typeof value.status !== "function") {
    parts.push(`status=${String(value.status)}`);
  }

  if ("originalMessage" in value && typeof value.originalMessage === "string") {
    const original = value.originalMessage.trim();
    if (original) {
      parts.push(`original=${original}`);
    }
  }

  if ("message" in value && typeof value.message === "string") {
    const message = value.message.trim();
    if (message && !/^unexpected error$/i.test(message)) {
      parts.push(`message=${message}`);
    }
  }

  if ("signature" in value && typeof value.signature === "string" && value.signature) {
    const signature = value.signature.length > 10 ? `${value.signature.slice(0, 8)}…` : value.signature;
    parts.push(`signature=${signature}`);
  }

  if ("cluster" in value && typeof value.cluster === "string" && value.cluster.trim()) {
    parts.push(`cluster=${value.cluster.trim()}`);
  }

  if ("wallet" in value && typeof value.wallet === "string" && value.wallet.trim()) {
    parts.push(`wallet=${value.wallet.trim()}`);
  }

  if ("logs" in value && Array.isArray(value.logs) && value.logs.length) {
    parts.push(`logs=${value.logs.length}`);
  }

  if ("err" in value && value.err !== undefined) {
    const errSummary = formatErrDescriptor(value.err);
    if (errSummary) {
      parts.push(`err=${errSummary}`);
    }
  }

  const excludedKeys = new Set(["name", "code", "status", "message", "originalMessage", "signature", "cluster", "wallet", "logs"]);
  const extraKeys = Object.keys(value).filter((key) => !excludedKeys.has(key));
  if (extraKeys.length) {
    parts.push(`keys=${extraKeys.slice(0, 4).join(",")}${extraKeys.length > 4 ? "…" : ""}`);
  }

  if (!parts.length) {
    return null;
  }

  return `${path}: ${parts.join(" | ")}`;
}

function formatErrDescriptor(err: unknown): string | null {
  if (err === null || err === undefined) {
    return null;
  }
  if (typeof err === "string" || typeof err === "number" || typeof err === "boolean") {
    return String(err);
  }
  if (Array.isArray(err)) {
    const formatted = err.map((entry) => formatErrDescriptor(entry)).filter(Boolean) as string[];
    if (formatted.length) {
      return `[${formatted.join(", ")}]`;
    }
    return "[unknown]";
  }
  if (isRecord(err)) {
    if ("InstructionError" in err && Array.isArray((err as { InstructionError: unknown }).InstructionError)) {
      const instructionError = (err as { InstructionError: unknown[] }).InstructionError;
      const index = instructionError[0];
      const detail = formatErrDescriptor(instructionError[1]);
      const indexLabel = typeof index === "number" ? index : String(index ?? "?");
      return `InstructionError(${indexLabel}${detail ? `, ${detail}` : ""})`;
    }
    if ("Custom" in err && typeof (err as { Custom: unknown }).Custom === "number") {
      return `Custom(${(err as { Custom: number }).Custom})`;
    }
    if ("ProgramError" in err && typeof (err as { ProgramError: unknown }).ProgramError === "number") {
      return `ProgramError(${(err as { ProgramError: number }).ProgramError})`;
    }
    const keys = Object.keys(err);
    if (keys.length === 1) {
      const key = keys[0];
      const valueSummary = formatErrDescriptor((err as Record<string, unknown>)[key]);
      return valueSummary ? `${key}=${valueSummary}` : key;
    }
  }
  try {
    const json = JSON.stringify(err);
    if (json) {
      return truncate(json, 120);
    }
  } catch (jsonError) {
    console.warn("Unable to stringify error descriptor", jsonError);
  }
  return null;
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, maxLength - 1)}…`;
}

type ProgramErrorDetail = {
  instructionIndex: number | null;
  customErrorCode: number | null;
  programErrorCode: number | null;
};

type AnchorIdlErrorEntry = {
  code: number;
  name?: string;
  msg?: string;
};

function createErrorLookup(): Map<number, { name: string; msg?: string }> {
  const map = new Map<number, { name: string; msg?: string }>();
  const errors = (creatorartIdl as { errors?: AnchorIdlErrorEntry[] } | undefined)?.errors;
  if (Array.isArray(errors)) {
    for (const entry of errors) {
      if (typeof entry?.code === "number") {
        map.set(entry.code, { name: entry.name ?? `Error ${entry.code}`, msg: entry.msg });
      }
    }
  }
  return map;
}

function resolveAnchorErrorHint(error: unknown): string | null {
  const detail = extractProgramErrorDetail(error);
  if (!detail) {
    return null;
  }

  const instructionSuffix = typeof detail.instructionIndex === "number" && Number.isFinite(detail.instructionIndex)
    ? ` (instruction ${detail.instructionIndex})`
    : "";

  if (typeof detail.customErrorCode === "number") {
    const hexCode = `0x${detail.customErrorCode.toString(16)}`;
    const lookup = CREATORART_ERROR_LOOKUP.get(detail.customErrorCode);
    if (lookup) {
      const base = `Program error ${lookup.name ?? detail.customErrorCode} (${detail.customErrorCode} / ${hexCode})${instructionSuffix}`;
      return lookup.msg ? `${base}: ${lookup.msg}` : base;
    }
    return `Program returned custom error ${detail.customErrorCode} (${hexCode})${instructionSuffix}.`;
  }

  if (typeof detail.programErrorCode === "number") {
    return `Program returned error code ${detail.programErrorCode}${instructionSuffix}.`;
  }

  return null;
}

function extractProgramErrorDetail(value: unknown): ProgramErrorDetail | null {
  const seen = new Set<unknown>();
  const stack: unknown[] = [value];

  while (stack.length) {
    const current = stack.pop();
    if (!current || seen.has(current)) {
      continue;
    }
    seen.add(current);

    const parsedFromArray = parseInstructionError(current);
    if (parsedFromArray) {
      if (parsedFromArray.customErrorCode !== null || parsedFromArray.programErrorCode !== null) {
        return parsedFromArray;
      }
    }

    if (isRecord(current)) {
      if (typeof current.err === "object" && current.err) {
        stack.push(current.err);
      }
      if (typeof current.error === "object" && current.error) {
        stack.push(current.error);
      }
      if (typeof current.data === "object" && current.data) {
        stack.push(current.data);
      }
      if (typeof current.value === "object" && current.value) {
        stack.push(current.value);
      }
      if (Array.isArray(current.InstructionError)) {
        const parsed = parseInstructionError(current.InstructionError);
        if (parsed && (parsed.customErrorCode !== null || parsed.programErrorCode !== null)) {
          return parsed;
        }
      }
      if (typeof current.Custom === "number") {
        return {
          instructionIndex: null,
          customErrorCode: current.Custom,
          programErrorCode: null,
        };
      }
      if (typeof current.ProgramError === "number") {
        return {
          instructionIndex: null,
          customErrorCode: null,
          programErrorCode: current.ProgramError,
        };
      }
      for (const nested of Object.values(current)) {
        if (nested && (typeof nested === "object" || Array.isArray(nested))) {
          stack.push(nested);
        }
      }
    } else if (Array.isArray(current)) {
      for (const entry of current) {
        if (entry && (typeof entry === "object" || Array.isArray(entry))) {
          stack.push(entry);
        }
      }
    }
  }

  return null;
}

function parseInstructionError(value: unknown): ProgramErrorDetail | null {
  if (!Array.isArray(value) || value.length < 2) {
    return null;
  }
  const [indexRaw, detailRaw] = value as [unknown, unknown];
  const instructionIndex = typeof indexRaw === "number" && Number.isFinite(indexRaw) ? indexRaw : Number(indexRaw);
  const descriptor = parseProgramErrorDescriptor(detailRaw);
  return {
    instructionIndex: Number.isFinite(instructionIndex) ? Number(instructionIndex) : null,
    customErrorCode: descriptor.customErrorCode,
    programErrorCode: descriptor.programErrorCode,
  };
}

function parseProgramErrorDescriptor(value: unknown): Pick<ProgramErrorDetail, "customErrorCode" | "programErrorCode"> {
  if (!value) {
    return { customErrorCode: null, programErrorCode: null };
  }
  if (isRecord(value)) {
    if (typeof value.Custom === "number") {
      return { customErrorCode: value.Custom, programErrorCode: null };
    }
    if (typeof value.ProgramError === "number") {
      return { customErrorCode: null, programErrorCode: value.ProgramError };
    }
    if (Array.isArray(value.InstructionError)) {
      return parseProgramErrorDescriptor(value.InstructionError);
    }
  }
  if (Array.isArray(value)) {
    const parsed = parseInstructionError(value);
    if (parsed) {
      return { customErrorCode: parsed.customErrorCode, programErrorCode: parsed.programErrorCode };
    }
  }
  return { customErrorCode: null, programErrorCode: null };
}

function extractNestedValues(record: Record<string, unknown>): unknown[] {
  const nested: unknown[] = [];
  for (const key of ["error", "cause", "data", "value", "source", "detail"]) {
    if (key in record) {
      nested.push(record[key]);
    }
  }
  return nested;
}

function appendLogsToSet(target: Set<string>, source: string[] | null): void {
  if (!source) {
    return;
  }
  for (const entry of source) {
    target.add(entry);
  }
}

function normalizeLogs(logs: ReadonlyArray<string | null | undefined>): string[] {
  const normalized: string[] = [];
  for (const entry of logs) {
    const clean = normalizeProgramLogEntry(entry);
    if (clean && !normalized.includes(clean)) {
      normalized.push(clean);
    }
  }
  return normalized;
}

function normalizeProgramLogEntry(entry: unknown): string | null {
  if (typeof entry !== "string") {
    return null;
  }
  const trimmed = entry.trim();
  if (!trimmed) {
    return null;
  }
  const prefix = "Program log:";
  return trimmed.startsWith(prefix) ? trimmed.slice(prefix.length).trim() : trimmed;
}

function extractProgramLogMessage(logs: ReadonlyArray<string>): string | null {
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const entry = logs[i];
    const lower = entry.toLowerCase();
    if (lower.includes("anchorerror")) {
      return entry;
    }
    if (lower.includes("custom program error")) {
      return entry;
    }
  }

  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const entry = logs[i];
    if (entry) {
      return entry;
    }
  }

  return null;
}

function formatLogsForDisplay(logs: string[]): string {
  const recent = logs.slice(-8);
  return ["Transaction failed. Recent logs:", ...recent].join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function CanvasWorkspace({ username, initialProfile }: CanvasWorkspaceProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseBufferRef = useRef<Uint8ClampedArray | null>(null);
  const workingBufferRef = useRef<Uint8ClampedArray | null>(null);
  const draftRef = useRef<Map<string, DraftPixel>>(new Map());

  const [canvasReady, setCanvasReady] = useState(false);
  const [dimensions, setDimensions] = useState({ width: MIN_CANVAS_SIZE, height: MIN_CANVAS_SIZE });
  const [metadata, setMetadata] = useState<{ root: string | null; treeDepth: number; stats: CanvasSnapshot["stats"]; profile: CanvasSnapshot["profile"]; baseMap: Map<string, CanvasPixel> } | null>(
    null,
  );
  const [pixelSize, setPixelSize] = useState(DEFAULT_PIXEL_SIZE);
  const [draftVersion, setDraftVersion] = useState(0);
  const [selectedColor, setSelectedColor] = useState<[number, number, number, number]>(hexToRgba(DEFAULT_COLOR_HEX));
  const [colorHex, setColorHex] = useState(DEFAULT_COLOR_HEX);
  const [tool, setTool] = useState<"brush" | "eyedropper" | "erase">("brush");
  const [brushSize, setBrushSize] = useState(1);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [statusTone, setStatusTone] = useState<"info" | "error" | "success">("info");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);

  const { connection } = useConnection();
  const { publicKey, sendTransaction, connected } = useWallet();

  const walletPreview = useMemo(() => {
    if (!publicKey) {
      return "Not connected";
    }
    const base58 = publicKey.toBase58();
    return `${base58.slice(0, 4)}…${base58.slice(-4)}`;
  }, [publicKey]);

  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const buffer = workingBufferRef.current;
    if (!canvas || !buffer) {
      return;
    }
    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }
    const imageData = new ImageData(dimensions.width, dimensions.height);
    imageData.data.set(buffer);
    context.putImageData(imageData, 0, 0);
  }, [dimensions.height, dimensions.width]);

  const resetStatus = useCallback(() => {
    setStatus(null);
    setStatusTone("info");
  }, []);

  const setStatusMessage = useCallback((message: string, tone: "info" | "error" | "success" = "info") => {
    setStatus(message);
    setStatusTone(tone);
  }, []);

  const recomputePixelSize = useCallback((width: number, height: number) => {
    const maxDimension = Math.max(width, height);
    if (maxDimension > 256) {
      setPixelSize(3);
    } else if (maxDimension > 128) {
      setPixelSize(6);
    } else if (maxDimension > 96) {
      setPixelSize(8);
    } else {
      setPixelSize(DEFAULT_PIXEL_SIZE);
    }
  }, []);

  const applyBufferFromSnapshot = useCallback(async (snapshot: CanvasSnapshot) => {
    const { width, height } = inferCanvasDimensions(snapshot);
    const baseMap = buildBaseMap(snapshot, width, height);

    const tree = await CanvasMerkleTree.create({
      width,
      height,
      pixelAt: (x: number, y: number) => {
        const key = keyFromCoord(x, y);
        const pixel = baseMap.get(key);
        if (!pixel) {
          return {
            x,
            y,
            color: [0, 0, 0, 0] as [number, number, number, number],
            changeCount: BigInt(0),
          };
        }
        return {
          x: pixel.x,
          y: pixel.y,
          color: pixel.color,
          changeCount: pixel.changeCount,
        };
      },
    });

    for (const pixel of baseMap.values()) {
      const index = CanvasMerkleTree.computeLeafIndex(pixel.x, pixel.y, width);
      pixel.hash = bytesToHex(tree.getLeafHash(index));
    }

    const baseBuffer = new Uint8ClampedArray(width * height * 4);
    for (const pixel of baseMap.values()) {
      if (pixel.x < width && pixel.y < height) {
        setPixel(baseBuffer, width, pixel.x, pixel.y, pixel.color);
      }
    }

    baseBufferRef.current = baseBuffer;
    workingBufferRef.current = new Uint8ClampedArray(baseBuffer);
    setDimensions({ width, height });
    setMetadata({
      root: snapshot.root ?? DEFAULT_IMAGE_ROOT_HEX,
      treeDepth: snapshot.treeDepth,
      stats: snapshot.stats,
      profile: snapshot.profile,
      baseMap,
    });
    draftRef.current.clear();
    setDraftVersion((value) => value + 1);
    recomputePixelSize(width, height);
    setCanvasReady(true);
    requestAnimationFrame(renderCanvas);
  }, [recomputePixelSize, renderCanvas]);

  const loadCanvas = useCallback(async () => {
    try {
      setLoading(true);
      const snapshot = await fetchCanvasSnapshot(username);
      await applyBufferFromSnapshot(snapshot);
      setStatusMessage("Canvas synchronized with latest on-chain replay", "success");
    } catch (error) {
      console.error(error);
      setStatusMessage(error instanceof Error ? error.message : "Failed to load canvas", "error");
    } finally {
      setLoading(false);
    }
  }, [applyBufferFromSnapshot, setStatusMessage, username]);

  useEffect(() => {
    loadCanvas().catch((error) => {
      console.error(error);
    });
  }, [loadCanvas]);

  useEffect(() => {
    if (!canvasReady) {
      return;
    }
    renderCanvas();
  }, [canvasReady, dimensions.height, dimensions.width, draftVersion, renderCanvas]);

  const currentDraft = Array.from(draftRef.current.values());

  const currentStats = metadata?.stats ?? null;
  const totalChanges = currentStats?.totalChanges ?? initialProfile.metrics?.totalChanges ?? 0;
  const pendingPixels = currentDraft.length;
  const estimatedPrice = pendingPixels
    ? computeTotalPrice(totalChanges, pendingPixels)
    : BigInt(0);

  const baseMap = metadata?.baseMap ?? null;

  const getCurrentPixelColor = useCallback(
    (x: number, y: number): [number, number, number, number] | null => {
      const map = baseMap;
      if (!map) {
        return null;
      }
      const key = keyFromCoord(x, y);
      const draft = draftRef.current.get(key);
      if (draft) {
        return draft.newColor;
      }
      const base = map.get(key);
      return base ? base.color : null;
    },
    [baseMap],
  );

  const applyColorToPixel = useCallback(
    (x: number, y: number, color: [number, number, number, number]) => {
      const map = baseMap;
      if (!map) {
        return;
      }
      const key = keyFromCoord(x, y);
      const base = map.get(key);
      if (!base) {
        return;
      }
      const buffer = workingBufferRef.current;
      if (!buffer) {
        return;
      }
      const draftEntry = draftRef.current.get(key);
      if (draftEntry) {
        if (colorsEqual(draftEntry.newColor, color)) {
          return;
        }
        draftRef.current.set(key, {
          ...draftEntry,
          newColor: color,
        });
      } else if (!colorsEqual(base.color, color)) {
        draftRef.current.set(key, {
          key,
          leafIndex: base.leafIndex,
          x,
          y,
          baseColor: base.color,
          baseChangeCount: base.changeCount,
          newColor: color,
        });
      } else {
        return;
      }

      if (colorsEqual(color, base.color)) {
        draftRef.current.delete(key);
      }

      setPixel(buffer, dimensions.width, x, y, color);
      setDraftVersion((value) => value + 1);
      requestAnimationFrame(renderCanvas);
    },
    [baseMap, dimensions.width, renderCanvas],
  );

  const pointerToCanvas = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) {
        return null;
      }
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      const x = Math.floor((event.clientX - rect.left) * scaleX);
      const y = Math.floor((event.clientY - rect.top) * scaleY);
      if (x < 0 || y < 0 || x >= dimensions.width || y >= dimensions.height) {
        return null;
      }
      return { x, y };
    },
    [dimensions.height, dimensions.width],
  );

  const paintAtPoint = useCallback(
    (x: number, y: number) => {
      const color: [number, number, number, number] = tool === "erase" ? [0, 0, 0, 0] : selectedColor;
      const map = baseMap;
      if (!map) {
        setStatusMessage("Canvas state still loading. Please wait.", "info");
        return;
      }
      const base = map.get(keyFromCoord(x, y));
      if (!base) {
        setStatusMessage("Selected pixel has not been indexed yet. Run the indexer to pull it in.", "error");
        return;
      }
      applyColorToPixel(x, y, color);
    },
    [applyColorToPixel, baseMap, selectedColor, setStatusMessage, tool],
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      resetStatus();
      const point = pointerToCanvas(event);
      if (!point) {
        return;
      }
      if (tool === "eyedropper") {
        const color = getCurrentPixelColor(point.x, point.y);
        if (color) {
          setSelectedColor(color);
          setColorHex(rgbaToHex(color));
        }
        return;
      }
      event.preventDefault();
      paintAtPoint(point.x, point.y);
      setIsDrawing(true);
    },
    [getCurrentPixelColor, paintAtPoint, pointerToCanvas, resetStatus, tool],
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      if (!isDrawing) {
        return;
      }
      const point = pointerToCanvas(event);
      if (!point) {
        return;
      }
      const half = Math.floor(brushSize / 2);
      for (let dx = 0; dx < brushSize; dx += 1) {
        for (let dy = 0; dy < brushSize; dy += 1) {
          const px = point.x + dx - half;
          const py = point.y + dy - half;
          if (px < 0 || py < 0 || px >= dimensions.width || py >= dimensions.height) {
            continue;
          }
          paintAtPoint(px, py);
        }
      }
    },
    [brushSize, dimensions.height, dimensions.width, isDrawing, paintAtPoint, pointerToCanvas],
  );

  const handlePointerUp = useCallback(() => {
    setIsDrawing(false);
  }, []);

  const clearDraft = useCallback(() => {
    const baseBuffer = baseBufferRef.current;
    if (!baseBuffer) {
      return;
    }
    draftRef.current.clear();
    workingBufferRef.current = new Uint8ClampedArray(baseBuffer);
    setDraftVersion((value) => value + 1);
    requestAnimationFrame(renderCanvas);
  }, [renderCanvas]);

  const handleSubmit = useCallback(async () => {
    if (!metadata) {
      setStatusMessage("Canvas metadata missing", "error");
      return;
    }
    if (!connected || !publicKey) {
      setStatusMessage("Connect a Solana wallet to submit updates", "error");
      return;
    }
    const drafts = Array.from(draftRef.current.values());
    if (!drafts.length) {
      setStatusMessage("No pixel changes staged", "error");
      return;
    }

  setIsSubmitting(true);
  let lastPreparedTx: Transaction | null = null;
  let indexerTriggered = false;
    try {
      setStatusMessage("Syncing latest canvas before submission...", "info");
      const latestSnapshot = await fetchCanvasSnapshot(username);
      const targetWidth = CANVAS_DIMENSION;
      const targetHeight = CANVAS_DIMENSION;
      const latestBase = buildBaseMap(latestSnapshot, targetWidth, targetHeight);

      const workingTree = await CanvasMerkleTree.create({
        width: targetWidth,
        height: targetHeight,
        pixelAt: (x: number, y: number) => {
          const key = keyFromCoord(x, y);
          const pixel = latestBase.get(key);
          if (!pixel) {
            return {
              x,
              y,
              color: [0, 0, 0, 0] as [number, number, number, number],
              changeCount: BigInt(0),
            };
          }
          return {
            x: pixel.x,
            y: pixel.y,
            color: pixel.color,
            changeCount: pixel.changeCount,
          };
        },
      });

      const rebuiltRootHex = bytesToHex(workingTree.getRoot());
      const expectedRootHex = latestSnapshot.profile?.imageRoot ?? latestSnapshot.root ?? DEFAULT_IMAGE_ROOT_HEX;
      if (rebuiltRootHex !== expectedRootHex) {
        throw new Error(
          `Canvas snapshot is stale. Expected root ${expectedRootHex}, rebuilt ${rebuiltRootHex}. Run the indexer and reload.`,
        );
      }

      const orderedDrafts = [...drafts]
        .map((draft) => ({
          draft,
          index: CanvasMerkleTree.computeLeafIndex(draft.x, draft.y, targetWidth),
        }))
        .sort((a, b) => a.index - b.index);

      let runningChanges = latestSnapshot.stats?.totalChanges ?? totalChanges;
      const [globalState] = deriveGlobalStatePda();
      const [influencerPda] = deriveInfluencerPda(globalState, username);
      const influencerWallet =
        latestSnapshot.profile?.activeWallet ?? metadata.profile?.activeWallet ?? initialProfile.activeWallet ?? null;
      const walletKey = influencerWallet ? new PublicKey(influencerWallet) : influencerPda;
      for (let i = 0; i < orderedDrafts.length; i += 1) {
        const { draft, index } = orderedDrafts[i];
        const key = draft.key;
        const latestPixel = latestBase.get(key);
        if (!latestPixel) {
          throw new Error(`Pixel ${draft.x},${draft.y} is not indexed yet. Sync the indexer and retry.`);
        }
        if (!colorsEqual(latestPixel.color, draft.baseColor)) {
          throw new Error(`Pixel ${draft.x},${draft.y} changed on-chain. Refresh the canvas to resolve conflicts.`);
        }
        if (latestPixel.changeCount !== draft.baseChangeCount) {
          throw new Error(`Pixel ${draft.x},${draft.y} has a conflicting change count. Reload and try again.`);
        }

        const proofBuffers = workingTree.getProof(index);
        const proofHex = proofBuffers.map((segment) => bytesToHex(segment));

        const oldLeaf = {
          x: latestPixel.x,
          y: latestPixel.y,
          color: latestPixel.color,
          changeCount: latestPixel.changeCount,
        } as const;
        const newChangeCount = latestPixel.changeCount + BigInt(1);
        const newLeaf = {
          x: draft.x,
          y: draft.y,
          color: draft.newColor,
          changeCount: newChangeCount,
        } as const;

        const newLeafHash = await hashLeaf(newLeaf);
        const newRootBytes = await reconstructRoot(newLeafHash, BigInt(index), proofHex);
        const expectedPrice = computeTotalPrice(runningChanges, 1);

        const instruction = createSubmitPixelsInstruction({
          payer: publicKey,
          username,
          pixelCount: 1,
          expectedTotalPrice: expectedPrice,
          newImageHash: newRootBytes,
          updates: [
            {
              leafIndex: BigInt(index),
              oldLeaf,
              newLeaf,
              proof: proofHex,
            },
          ],
          influencerWallet: walletKey,
        });

        const blockhash = await connection.getLatestBlockhash("confirmed");
        const computeBudgetIx = ComputeBudgetProgram.setComputeUnitLimit({
          units: 600_000,
        });

        const tx = new Transaction({
          feePayer: publicKey,
          blockhash: blockhash.blockhash,
          lastValidBlockHeight: blockhash.lastValidBlockHeight,
        })
          .add(computeBudgetIx)
          .add(instruction);
        lastPreparedTx = tx;

        logTransactionSummary(tx, `pixel-${i + 1}-of-${orderedDrafts.length}`);

        setStatusMessage(`Awaiting approval for pixel ${i + 1} of ${orderedDrafts.length}...`, "info");
        const signature = await sendTransaction(tx, connection);
        setStatusMessage(`Pixel ${i + 1} submitted: ${signature.slice(0, 8)}…`, "success");

        await connection.confirmTransaction({
          signature,
          blockhash: blockhash.blockhash,
          lastValidBlockHeight: blockhash.lastValidBlockHeight,
        });

        await workingTree.setLeafHash(index, newLeafHash);
        latestPixel.color = draft.newColor;
        latestPixel.changeCount = newChangeCount;
        latestPixel.hash = bytesToHex(newLeafHash);

        runningChanges += 1;
      }

      setStatusMessage("Pixels landed on-chain! Reloading canvas...", "success");
      await triggerIndexerRun();
      indexerTriggered = true;
      await loadCanvas();
    } catch (error) {
      console.error("Failed to submit canvas update", error);
      const diagnosticLogs = lastPreparedTx ? await simulateTransactionForDiagnostics(connection, lastPreparedTx) : null;
      const friendlyMessage = deriveTransactionErrorMessage(error, diagnosticLogs);
      setStatusMessage(friendlyMessage, "error");
      if (!indexerTriggered) {
        await triggerIndexerRun();
        indexerTriggered = true;
      }
    } finally {
      setIsSubmitting(false);
      if (!indexerTriggered) {
        triggerIndexerRun().catch((indexerError) => {
          console.warn("[canvas] indexer trigger failed", indexerError);
        });
      }
    }
  }, [
    connection,
    loadCanvas,
    metadata,
    publicKey,
    sendTransaction,
    setStatusMessage,
    totalChanges,
    username,
    connected,
    initialProfile.activeWallet,
  ]);

  const topRowStats = useMemo(() => {
    const mintPrice = metadata?.stats?.currentPriceLamports ?? initialProfile.metrics?.currentPriceLamports ?? "0";
    const totalSpend = metadata?.stats?.totalSpendLamports ?? initialProfile.metrics?.totalSpendLamports ?? "0";
    return { mintPrice, totalSpend };
  }, [initialProfile.metrics?.currentPriceLamports, initialProfile.metrics?.totalSpendLamports, metadata?.stats?.currentPriceLamports, metadata?.stats?.totalSpendLamports]);

  return (
    <section className="relative z-10 flex flex-col gap-10">
      <div className="grid gap-6 lg:grid-cols-[2fr,1fr]">
        <div className="rounded-3xl border border-cyan-500/30 bg-black/70 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-white">Live canvas</h2>
              <p className="text-xs uppercase tracking-wide text-cyan-100/60">
                Root {metadata?.root ? metadata.root.slice(0, 16) + "…" : "—"}
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-cyan-100/70">
              <button
                type="button"
                onClick={() => loadCanvas()}
                className="rounded-full border border-cyan-400/40 px-4 py-2 font-semibold text-cyan-100 transition hover:border-cyan-300"
                disabled={loading}
              >
                Sync from chain
              </button>
              <button
                type="button"
                onClick={clearDraft}
                className="rounded-full border border-white/20 px-4 py-2 font-semibold text-white transition hover:border-white/40"
              >
                Clear edits
              </button>
            </div>
          </div>

          <div className="mt-6 flex flex-col items-center justify-center">
            <div className="flex flex-col items-center gap-4">
              <canvas
                ref={canvasRef}
                width={dimensions.width}
                height={dimensions.height}
                style={{
                  width: dimensions.width * pixelSize,
                  height: dimensions.height * pixelSize,
                  imageRendering: "pixelated",
                  borderRadius: "24px",
                  border: "1px solid rgba(34,211,238,0.4)",
                  background: "rgba(3,7,18,0.6)",
                  cursor: tool === "brush" ? "crosshair" : tool === "erase" ? "cell" : "pointer",
                }}
                className="touch-none"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerUp}
              />
              <p className="text-xs uppercase tracking-wide text-cyan-100/60">
                {dimensions.width} × {dimensions.height} px · {metadata?.treeDepth ?? 0} levels
              </p>
            </div>
          </div>
        </div>

        <aside className="flex flex-col gap-6 rounded-3xl border border-cyan-500/30 bg-black/70 p-6">
          <div className="rounded-2xl border border-cyan-500/30 bg-cyan-500/10 p-4 shadow-[0_0_30px_rgba(21,233,255,0.18)]">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold uppercase tracking-wide text-cyan-100/80">Wallet</h3>
                <p className="mt-1 text-xs text-cyan-100/60">
                  {connected ? `Connected as ${walletPreview}` : "Connect a wallet to mint pixel updates."}
                </p>
              </div>
              <span
                className={`h-2 w-2 rounded-full ${connected ? "bg-emerald-400" : "bg-rose-400"}`}
                aria-hidden="true"
              />
            </div>
            <div className="mt-4">
              <WalletMultiButton className="w-full justify-center rounded-xl border border-cyan-400/40 bg-black/40 px-4 py-2 text-sm font-semibold text-cyan-100 hover:border-cyan-300/70 hover:bg-cyan-500/30" />
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-cyan-100/70">Tools</h3>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setTool("brush")}
                className={`rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                  tool === "brush"
                    ? "border-cyan-400 bg-cyan-500/20 text-cyan-50"
                    : "border-cyan-500/30 bg-black/60 text-cyan-100/70 hover:border-cyan-300/50"
                }`}
              >
                Brush
              </button>
              <button
                type="button"
                onClick={() => setTool("eyedropper")}
                className={`rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                  tool === "eyedropper"
                    ? "border-cyan-400 bg-cyan-500/20 text-cyan-50"
                    : "border-cyan-500/30 bg-black/60 text-cyan-100/70 hover:border-cyan-300/50"
                }`}
              >
                Eyedropper
              </button>
              <button
                type="button"
                onClick={() => setTool("erase")}
                className={`rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                  tool === "erase"
                    ? "border-cyan-400 bg-cyan-500/20 text-cyan-50"
                    : "border-cyan-500/30 bg-black/60 text-cyan-100/70 hover:border-cyan-300/50"
                }`}
              >
                Erase
              </button>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-cyan-100/70">Brush</h3>
            <div className="mt-3 flex items-center gap-3">
              <input
                type="range"
                min={1}
                max={6}
                value={brushSize}
                onChange={(event) => setBrushSize(Number(event.target.value))}
                className="accent-cyan-400"
              />
              <span className="text-sm text-cyan-100/70">{brushSize} px</span>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-cyan-100/70">Palette</h3>
            <div className="mt-4 space-y-4">
              {PALETTE_GROUPS.map((group) => (
                <div key={group.label} className="space-y-2">
                  <div className="flex items-center justify-between text-xs uppercase tracking-wide text-cyan-100/50">
                    <span>{group.label}</span>
                    <span>{group.colors.length} hues</span>
                  </div>
                  <div className="grid grid-cols-6 gap-3">
                    {group.colors.map((hex) => (
                      <button
                        key={`${group.label}-${hex}`}
                        type="button"
                        onClick={() => {
                          setSelectedColor(hexToRgba(hex));
                          setColorHex(hex);
                          setTool("brush");
                        }}
                        style={{ background: hex }}
                        className={`h-10 w-10 rounded-xl border transition ${
                          colorHex === hex
                            ? "border-cyan-200 shadow-[0_0_18px_rgba(16,227,255,0.4)]"
                            : "border-cyan-500/30 hover:border-cyan-200/60"
                        }`}
                        aria-label={`Use color ${hex}`}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4 rounded-xl border border-cyan-500/30 bg-black/60 p-3">
              <div className="flex items-center justify-between text-xs uppercase tracking-wide text-cyan-100/50">
                <span>Custom</span>
                <span className="font-mono text-cyan-100/80">{colorHex.toUpperCase()}</span>
              </div>
              <input
                type="color"
                value={colorHex}
                onChange={(event) => {
                  setColorHex(event.target.value);
                  setSelectedColor(hexToRgba(event.target.value));
                  setTool("brush");
                }}
                className="mt-3 h-12 w-full cursor-pointer rounded-lg border border-cyan-400/40 bg-transparent"
              />
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-cyan-100/70">Staged diff</h3>
            <ul className="mt-4 space-y-2 text-sm text-cyan-100/70">
              <li className="flex items-center justify-between">
                <span>Pixels queued</span>
                <span className="font-semibold text-white">{pendingPixels}</span>
              </li>
              <li className="flex items-center justify-between">
                <span>Estimated spend</span>
                <span className="font-semibold text-white">{formatLamports(estimatedPrice, 3)} ◎</span>
              </li>
              <li className="flex items-center justify-between">
                <span>Current mint price</span>
                <span className="font-semibold text-white">{formatLamports(topRowStats.mintPrice ?? "0", 3)} ◎</span>
              </li>
              <li className="flex items-center justify-between">
                <span>Lifetime volume</span>
                <span className="font-semibold text-white">{formatLamports(topRowStats.totalSpend ?? "0", 2)} ◎</span>
              </li>
              <li className="flex items-center justify-between">
                <span>Canvas refreshed</span>
                <span className="font-semibold text-white">{formatRelativeTime(metadata?.stats?.updatedAt ?? null)}</span>
              </li>
            </ul>
          </div>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting || !connected || pendingPixels === 0}
            className="mt-2 w-full rounded-full border border-cyan-400/60 bg-cyan-500/20 px-5 py-3 text-sm font-semibold text-cyan-50 transition hover:bg-cyan-400/30 disabled:cursor-not-allowed disabled:border-cyan-400/30 disabled:bg-cyan-500/10 disabled:text-cyan-200/40"
          >
            {isSubmitting ? "Submitting..." : pendingPixels ? "Commit pixels to Solana" : "Stage some pixels"}
          </button>
          {!connected && (
            <p className="text-xs text-rose-300/80">Connect a wallet to submit changes.</p>
          )}
        </aside>
      </div>

      {status && (
        <div
          className={`rounded-2xl border px-6 py-4 text-sm ${
            statusTone === "error"
              ? "border-rose-400/60 bg-rose-500/20 text-rose-100"
              : statusTone === "success"
                ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-50"
                : "border-cyan-500/40 bg-cyan-500/10 text-cyan-100"
          }`}
        >
          {status}
        </div>
      )}
    </section>
  );
}

function logTransactionSummary(tx: Transaction, label: string) {
  const feePayer = tx.feePayer?.toBase58() ?? null;
  const rawInstructions = tx.instructions.map((ix, index) => ({
    index,
    programId: ix.programId.toBase58(),
    keys: ix.keys.map((key) => ({
      pubkey: key.pubkey.toBase58(),
      isSigner: key.isSigner,
      isWritable: key.isWritable,
    })),
    data: Array.from(ix.data ?? []),
    decoded: ix.programId.equals(PROGRAM_ID) ? decodeSubmitPixelsInstruction(ix.data) : null,
  }));

  const rawSummary = {
    label,
    feePayer,
    recentBlockhash: tx.recentBlockhash ?? null,
    lastValidBlockHeight: tx.lastValidBlockHeight ?? null,
    instructions: rawInstructions,
  };

  console.debug("[canvas] transaction (raw)", JSON.parse(JSON.stringify(rawSummary)));

  try {
    const message = tx.compileMessage();
    const summary = {
      label,
      recentBlockhash: message.recentBlockhash,
      feePayer,
      accountKeys: message.accountKeys.map((key, index) => ({
        index,
        address: key.toBase58(),
        signer: message.isAccountSigner(index),
        writable: message.isAccountWritable(index),
      })),
      instructions: message.instructions.map((ix, instructionIndex) => ({
        index: instructionIndex,
        program: message.accountKeys[ix.programIdIndex]?.toBase58() ?? null,
        accounts: ix.accounts.map((accountIndex) => message.accountKeys[accountIndex]?.toBase58() ?? null),
        dataBase58: ix.data,
      })),
    };
    console.debug("[canvas] transaction (compiled)", JSON.parse(JSON.stringify(summary)));
  } catch (error) {
    console.warn("[canvas] failed to compile transaction for summary", { label, error });
  }
}
