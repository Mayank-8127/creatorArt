"use client";

import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PublicKey, Transaction } from "@solana/web3.js";
import { BorshCoder, Idl } from "@coral-xyz/anchor";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import type { CreatorOverview } from "@/app/lib/services/publicData";
import { formatLamports, formatRelativeTime } from "@/app/lib/format";
import { computeTotalPrice, computeTotalPriceBig } from "@/app/lib/pricing";
import { createSubmitPixelsInstruction } from "@/app/lib/transactions";
import { hashLeaf, reconstructRoot, bytesToHex, hexToBytes, hashInternal } from "@/app/lib/merkle-client";
import { deriveGlobalStatePda, deriveInfluencerPda } from "@/app/lib/solana-public";
import creatorArtIdl from "@/idls/creatorart.json";

const DEFAULT_PIXEL_SIZE = 12;
const MIN_CANVAS_SIZE = 64;
const FETCH_PAGE_LIMIT = 2048;

const PROGRAM_ERROR_MAP: Record<number, string> = {
  6000: "Instruction missing required bump seed",
  6001: "Username cannot be empty",
  6002: "Username exceeds maximum length",
  6003: "Influencer wallet remains unchanged",
  6004: "Insufficient escrow balance to release funds",
  6005: "At least one pixel update is required",
  6006: "Pixel updates count mismatch",
  6007: "Submitted price does not match expected pricing",
  6008: "Merkle proof verification failed",
  6009: "Arithmetic overflow encountered",
  6010: "Incorrect wallet account provided",
  6011: "Influencer escrow account mismatch",
  6012: "Invalid withdrawal amount",
  6013: "Treasury has insufficient balance",
  6014: "Lamport transfer failed",
};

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

const accountCoder = new BorshCoder(creatorArtIdl as Idl);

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

type ProofNodeMeta = {
  depth: number;
  index: bigint;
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

function valueToBigInt(value: unknown): bigint {
  if (typeof value === "bigint") {
    return value;
  }
  if (typeof value === "number") {
    return BigInt(value);
  }
  if (value && typeof (value as { toString: () => string }).toString === "function") {
    try {
      return BigInt((value as { toString: () => string }).toString());
    } catch (error) {
      console.warn("Failed to coerce value to bigint", error);
    }
  }
  return BigInt(0);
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

function computeLeafIndex(x: number, y: number, width: number): bigint {
  return BigInt(y) * BigInt(width) + BigInt(x);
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
        map.set(key, {
          leafIndex: computeLeafIndex(x, y, width).toString(),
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

function nodeKey(depth: number, index: bigint): string {
  return `${depth}:${index.toString()}`;
}

function extractErrorMessage(error: unknown): string {
  if (!error) {
    return "Unknown error";
  }
  if (error instanceof Error) {
    if ("cause" in error && error.cause && error.cause instanceof Error && error.cause.message) {
      return `${error.message}: ${error.cause.message}`;
    }
    const richMessage = (error as Error & { error?: string; logs?: string[] }).error;
    const logs = (error as Error & { logs?: string[] }).logs;
    if (richMessage) {
      return `${error.message}: ${richMessage}`;
    }
    if (logs && logs.length > 0) {
      const programErrorLine = logs.find((line) => line.includes("custom program error"));
      if (programErrorLine) {
        const match = programErrorLine.match(/custom program error: 0x([0-9a-f]+)/i);
        if (match) {
          const code = parseInt(match[1], 16);
          const mapped = PROGRAM_ERROR_MAP[code];
          if (mapped) {
            return mapped;
          }
        }
      }
      return `${error.message}: ${logs[logs.length - 1]}`;
    }
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  try {
    return JSON.stringify(error);
  } catch (jsonError) {
    return String(error);
  }
}

function interpretProgramError(logs: string[] | null | undefined): string | null {
  if (!logs || logs.length === 0) {
    return null;
  }
  const programErrorLine = logs.find((line) => line.includes("custom program error"));
  if (programErrorLine) {
    const match = programErrorLine.match(/custom program error: 0x([0-9a-f]+)/i);
    if (match) {
      const code = parseInt(match[1], 16);
      const mapped = PROGRAM_ERROR_MAP[code];
      return mapped ?? `Program error code 0x${match[1]}`;
    }
  }
  const failureLine = logs.find((line) => /error|fail/i.test(line));
  if (failureLine) {
    return failureLine;
  }
  return logs[logs.length - 1] ?? null;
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

  const applyBufferFromSnapshot = useCallback((snapshot: CanvasSnapshot) => {
    const { width, height } = inferCanvasDimensions(snapshot);
    const baseMap = buildBaseMap(snapshot, width, height);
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
      root: snapshot.root,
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
      applyBufferFromSnapshot(snapshot);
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
    try {
      setStatusMessage("Syncing latest canvas before submission...", "info");
      const latest = await fetchCanvasSnapshot(username);
      const inferredLatest = inferCanvasDimensions(latest);
      const latestWidth = Math.max(dimensions.width, inferredLatest.width);
      const latestHeight = Math.max(dimensions.height, inferredLatest.height);
      const latestBase = buildBaseMap(latest, latestWidth, latestHeight);
      const leafByIndex = new Map<string, CanvasPixel>();
      for (const pixel of latestBase.values()) {
        leafByIndex.set(pixel.leafIndex, pixel);
      }

      const orderedDrafts = [...drafts].sort((a, b) => {
        const aIndex = BigInt(a.leafIndex);
        const bIndex = BigInt(b.leafIndex);
        if (aIndex === bIndex) {
          return 0;
        }
        return aIndex > bIndex ? 1 : -1;
      });
      const leafIndices = orderedDrafts.map((draft) => draft.leafIndex);

      setStatusMessage("Fetching Merkle proofs...", "info");
      const proofsResponse = await fetch(`/api/canvas/${username}/proofs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ leafIndices }),
      });
      if (!proofsResponse.ok) {
        throw new Error(`Proof lookup failed: ${proofsResponse.statusText}`);
      }
  const proofData = await proofsResponse.json();
  const proofMap = new Map<string, { proof: string[]; leaf: ApiCanvasLeaf | null }>();
  const proofMetadata = new Map<string, ProofNodeMeta[]>();
  const nodeHashes = new Map<string, string>();

      for (const entry of proofData.proofs ?? []) {
        const proofArray = Array.isArray(entry.proof) ? [...entry.proof] : [];
        proofMap.set(entry.leafIndex, { proof: proofArray, leaf: entry.leaf ?? null });

        const nodes: ProofNodeMeta[] = [];
        let idxCursor = BigInt(entry.leafIndex);
        for (let depth = 0; depth < proofArray.length; depth += 1) {
          const siblingIndex = (idxCursor & BigInt(1)) === BigInt(0) ? idxCursor + BigInt(1) : idxCursor - BigInt(1);
          nodes.push({ depth, index: siblingIndex });
          nodeHashes.set(nodeKey(depth, siblingIndex), proofArray[depth]);
          idxCursor >>= BigInt(1);
        }
        proofMetadata.set(entry.leafIndex, nodes);

        const pixelForLeaf = leafByIndex.get(entry.leafIndex);
        if (entry.leaf?.hash) {
          nodeHashes.set(nodeKey(0, BigInt(entry.leafIndex)), entry.leaf.hash);
        } else if (pixelForLeaf) {
          const computedHash = bytesToHex(
            await hashLeaf({
              x: pixelForLeaf.x,
              y: pixelForLeaf.y,
              color: pixelForLeaf.color,
              changeCount: pixelForLeaf.changeCount,
            }),
          );
          nodeHashes.set(nodeKey(0, BigInt(entry.leafIndex)), computedHash);
        }
      }

      const [globalState] = deriveGlobalStatePda();
      const [influencerPda] = deriveInfluencerPda(globalState, username);

      const onChainAccountInfo = await connection.getAccountInfo(influencerPda, "confirmed");
      if (!onChainAccountInfo || !onChainAccountInfo.data) {
        setStatusMessage("Failed to fetch on-chain creator state. Please retry after syncing.", "error");
        setIsSubmitting(false);
        return;
      }

      let chainRootHex: string | null = null;
      let chainTotalChanges: bigint | null = null;
      try {
        const decoded = accountCoder.accounts.decode("InfluencerState", onChainAccountInfo.data) as Record<string, unknown> & {
          imageRoot?: number[] | Uint8Array;
          image_root?: number[] | Uint8Array;
          totalChanges?: unknown;
          total_changes?: unknown;
        };
        const rootBytesCandidate = decoded.imageRoot ?? decoded.image_root;
        if (rootBytesCandidate instanceof Uint8Array) {
          chainRootHex = bytesToHex(rootBytesCandidate).toLowerCase();
        } else if (Array.isArray(rootBytesCandidate)) {
          chainRootHex = bytesToHex(Uint8Array.from(rootBytesCandidate)).toLowerCase();
        }
        const totalChangesField = decoded.totalChanges ?? decoded.total_changes;
        chainTotalChanges = valueToBigInt(totalChangesField);
      } catch (decodeError) {
        console.error("Failed to decode influencer state", decodeError);
      }

      const rootCandidates: Array<string | null | undefined> = [
        latest.root,
        metadata?.root ?? null,
        latest.profile?.imageRoot ?? null,
        initialProfile.imageRoot ?? null,
      ];
      let baseRootHex: string | null = null;
      for (const candidate of rootCandidates) {
        if (typeof candidate === "string" && candidate.length > 0) {
          baseRootHex = candidate.toLowerCase();
          break;
        }
      }

      if (chainRootHex && baseRootHex && chainRootHex !== baseRootHex) {
        setStatusMessage(
          "Canvas index is stale compared to the on-chain root. Run the indexer sync and reload before submitting.",
          "error",
        );
        setIsSubmitting(false);
        return;
      }

      const initialDepth = metadata?.treeDepth ?? latest.treeDepth ?? 0;
      let runningRootHex: string | null = baseRootHex ?? chainRootHex ?? null;
      let runningRootBytes = runningRootHex ? hexToBytes(runningRootHex) : null;
      if (runningRootHex) {
        nodeHashes.set(nodeKey(initialDepth, BigInt(0)), runningRootHex);
      }

      const updates = [] as Parameters<typeof createSubmitPixelsInstruction>[0]["updates"];

      for (const draft of orderedDrafts) {
        const latestPixel = latestBase.get(draft.key);
        if (!latestPixel) {
          throw new Error(`Pixel ${draft.x},${draft.y} is not indexed yet. Sync the indexer and retry.`);
        }
        const proofEntry = proofMap.get(draft.leafIndex);
        if (!proofEntry) {
          throw new Error(`Missing proof for leaf ${draft.leafIndex}`);
        }
        if (!colorsEqual(latestPixel.color, draft.baseColor)) {
          throw new Error(`Pixel ${draft.x},${draft.y} changed on-chain. Refresh the canvas to resolve conflicts.`);
        }
        const pathNodes = proofMetadata.get(draft.leafIndex) ?? [];
        const workingProof = pathNodes.map((meta, indexPosition) => {
          const key = nodeKey(meta.depth, meta.index);
          let hash = nodeHashes.get(key);
          if (!hash) {
            const fallback = proofEntry.proof?.[indexPosition];
            if (!fallback) {
              throw new Error(`Missing proof node depth ${meta.depth} for leaf ${draft.leafIndex}`);
            }
            hash = fallback;
            nodeHashes.set(key, hash);
          }
          return hash;
        });
        const oldLeafHash = await hashLeaf({
          x: latestPixel.x,
          y: latestPixel.y,
          color: latestPixel.color,
          changeCount: latestPixel.changeCount,
        });
        const expectedRoot = await reconstructRoot(oldLeafHash, BigInt(draft.leafIndex), workingProof);
        if (runningRootBytes && bytesToHex(expectedRoot) !== bytesToHex(runningRootBytes)) {
          throw new Error("Merkle proof mismatch detected. Reload the canvas and try again.");
        }
        const newLeafHash = await hashLeaf({
          x: draft.x,
          y: draft.y,
          color: draft.newColor,
          changeCount: latestPixel.changeCount + BigInt(1),
        });
        const newLeafHex = bytesToHex(newLeafHash);

        updates.push({
          leafIndex: BigInt(draft.leafIndex),
          oldLeaf: {
            x: latestPixel.x,
            y: latestPixel.y,
            color: latestPixel.color,
            changeCount: latestPixel.changeCount,
          },
          newLeaf: {
            x: draft.x,
            y: draft.y,
            color: draft.newColor,
            changeCount: latestPixel.changeCount + BigInt(1),
          },
          proof: workingProof,
        });
        proofEntry.proof = workingProof;

        nodeHashes.set(nodeKey(0, BigInt(draft.leafIndex)), newLeafHex);
        leafByIndex.set(draft.leafIndex, {
          ...latestPixel,
          color: draft.newColor,
          changeCount: latestPixel.changeCount + BigInt(1),
          hash: newLeafHex,
        });
        latestBase.set(draft.key, {
          ...latestPixel,
          color: draft.newColor,
          changeCount: latestPixel.changeCount + BigInt(1),
          hash: newLeafHex,
        });

        let idxCursor = BigInt(draft.leafIndex);
        let rollingHash = newLeafHash;
        for (let depth = 0; depth < workingProof.length; depth += 1) {
          const siblingHex = workingProof[depth];
          const siblingBytes = hexToBytes(siblingHex);
          const isLeft = (idxCursor & BigInt(1)) === BigInt(0);
          if (pathNodes[depth]) {
            nodeHashes.set(nodeKey(pathNodes[depth].depth, pathNodes[depth].index), siblingHex);
          }
          const leftBytes = isLeft ? rollingHash : siblingBytes;
          const rightBytes = isLeft ? siblingBytes : rollingHash;
          const parentBytes = await hashInternal(leftBytes, rightBytes);
          idxCursor >>= BigInt(1);
          rollingHash = parentBytes;
          nodeHashes.set(nodeKey(depth + 1, idxCursor), bytesToHex(parentBytes));
        }

        runningRootBytes = rollingHash;
        runningRootHex = bytesToHex(rollingHash);
      }

      if (!runningRootBytes) {
        throw new Error("Unable to compute new Merkle root. Refresh and retry.");
      }

      const fallbackTotalChangesSource =
        latest.profile?.totalChanges ??
        latest.stats?.totalChanges ??
        metadata?.stats?.totalChanges ??
        initialProfile.metrics?.totalChanges ??
        0;
      const fallbackTotalChanges = BigInt(fallbackTotalChangesSource);
      const startingChangeCount = chainTotalChanges ?? fallbackTotalChanges;
      const expectedTotal = computeTotalPriceBig(startingChangeCount, updates.length);
      const influencerWallet =
        latest.profile?.activeWallet ?? metadata?.profile?.activeWallet ?? initialProfile.activeWallet ?? null;
      const walletKey = influencerWallet ? new PublicKey(influencerWallet) : influencerPda;

      const instruction = createSubmitPixelsInstruction({
        payer: publicKey,
        username,
        pixelCount: updates.length,
        expectedTotalPrice: expectedTotal,
        newImageHash: runningRootBytes,
        updates,
        influencerWallet: walletKey,
      });

      setStatusMessage("Preparing transaction...", "info");
      const blockhash = await connection.getLatestBlockhash("confirmed");
      const tx = new Transaction({
        feePayer: publicKey,
        blockhash: blockhash.blockhash,
        lastValidBlockHeight: blockhash.lastValidBlockHeight,
      }).add(instruction);

      setStatusMessage("Simulating transaction...", "info");
      // @ts-expect-error web3.js typing for simulateTransaction does not yet accept config when using legacy transactions
      const simulation = await connection.simulateTransaction(tx, {
        sigVerify: false,
        commitment: "processed",
      });
      if (simulation.value.err) {
        const message = interpretProgramError(simulation.value.logs) ?? JSON.stringify(simulation.value.err);
        setStatusMessage(`Simulation failed: ${message}`, "error");
        setIsSubmitting(false);
        return;
      }

      setStatusMessage("Awaiting wallet approval...", "info");
      let signature: string;
      try {
        signature = await sendTransaction(tx, connection);
      } catch (sendError) {
        console.error("Transaction rejected", sendError);
        const message = extractErrorMessage(sendError);
        setStatusMessage(`Transaction failed: ${message}`, "error");
        setIsSubmitting(false);
        return;
      }
      setStatusMessage(`Transaction submitted: ${signature.slice(0, 8)}…`, "success");

      await connection.confirmTransaction(
        {
          signature,
          blockhash: blockhash.blockhash,
          lastValidBlockHeight: blockhash.lastValidBlockHeight,
        },
        "confirmed",
      );

      setStatusMessage("Pixels landed on-chain! Reloading canvas...", "success");
      await loadCanvas();
    } catch (error) {
      console.error(error);
      setStatusMessage(error instanceof Error ? error.message : "Failed to submit canvas update", "error");
    } finally {
      setIsSubmitting(false);
    }
  }, [connection, loadCanvas, metadata, publicKey, sendTransaction, setStatusMessage, totalChanges, username, connected, initialProfile.activeWallet, dimensions.height, dimensions.width]);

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
