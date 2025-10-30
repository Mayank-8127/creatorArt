"use client";

import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PublicKey, Transaction } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { CreatorOverview } from "@/app/lib/services/publicData";
import { formatLamports, formatRelativeTime } from "@/app/lib/format";
import { computeTotalPrice } from "@/app/lib/pricing";
import { createSubmitPixelsInstruction } from "@/app/lib/transactions";
import { hashLeaf, reconstructRoot, bytesToHex, hexToBytes } from "@/app/lib/merkle-client";
import { deriveGlobalStatePda, deriveInfluencerPda } from "@/app/lib/solana";

const DEFAULT_PIXEL_SIZE = 12;
const MIN_CANVAS_SIZE = 64;
const FETCH_PAGE_LIMIT = 2048;

const PRESET_COLORS = [
  "#00eaff",
  "#2af598",
  "#ff6cf7",
  "#ff8c42",
  "#ffe74c",
  "#6b5bff",
  "#ff4d6d",
  "#21d4fd",
];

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
  const [selectedColor, setSelectedColor] = useState<[number, number, number, number]>(hexToRgba(PRESET_COLORS[0]));
  const [colorHex, setColorHex] = useState(PRESET_COLORS[0]);
  const [tool, setTool] = useState<"brush" | "eyedropper" | "erase">("brush");
  const [brushSize, setBrushSize] = useState(1);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [statusTone, setStatusTone] = useState<"info" | "error" | "success">("info");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);

  const { connection } = useConnection();
  const { publicKey, sendTransaction, connected } = useWallet();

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
    const baseMap = new Map<string, CanvasPixel>();
    let maxX = 0;
    let maxY = 0;
    for (const leaf of snapshot.leaves) {
      const key = keyFromCoord(leaf.x, leaf.y);
      const pixel: CanvasPixel = {
        leafIndex: leaf.leafIndex,
        x: leaf.x,
        y: leaf.y,
        color: leaf.color,
        changeCount: BigInt(leaf.changeCount),
        hash: leaf.hash,
      };
      baseMap.set(key, pixel);
      maxX = Math.max(maxX, leaf.x);
      maxY = Math.max(maxY, leaf.y);
    }
    const width = Math.max(MIN_CANVAS_SIZE, maxX + 1);
    const height = Math.max(MIN_CANVAS_SIZE, maxY + 1);
    const baseBuffer = new Uint8ClampedArray(width * height * 4);
    for (const pixel of baseMap.values()) {
      setPixel(baseBuffer, width, pixel.x, pixel.y, pixel.color);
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
      const latestBase = new Map<string, CanvasPixel>();
      for (const leaf of latest.leaves) {
        latestBase.set(keyFromCoord(leaf.x, leaf.y), {
          leafIndex: leaf.leafIndex,
          x: leaf.x,
          y: leaf.y,
          color: leaf.color,
          changeCount: BigInt(leaf.changeCount),
          hash: leaf.hash,
        });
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
      for (const entry of proofData.proofs ?? []) {
        proofMap.set(entry.leafIndex, { proof: entry.proof, leaf: entry.leaf });
      }

      let runningRootHex: string | null = latest.root;
      let runningRootBytes = runningRootHex ? hexToBytes(runningRootHex) : null;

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
        const oldLeafHash = await hashLeaf({
          x: latestPixel.x,
          y: latestPixel.y,
          color: latestPixel.color,
          changeCount: latestPixel.changeCount,
        });
        const expectedRoot = await reconstructRoot(oldLeafHash, BigInt(draft.leafIndex), proofEntry.proof);
        if (runningRootBytes && bytesToHex(expectedRoot) !== bytesToHex(runningRootBytes)) {
          throw new Error("Merkle proof mismatch detected. Reload the canvas and try again.");
        }
        const newLeafHash = await hashLeaf({
          x: draft.x,
          y: draft.y,
          color: draft.newColor,
          changeCount: latestPixel.changeCount + BigInt(1),
        });
        runningRootBytes = await reconstructRoot(newLeafHash, BigInt(draft.leafIndex), proofEntry.proof);
        runningRootHex = bytesToHex(runningRootBytes);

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
          proof: proofEntry.proof,
        });
      }

      if (!runningRootBytes) {
        throw new Error("Unable to compute new Merkle root. Refresh and retry.");
      }

      const startChanges = latest.stats?.totalChanges ?? totalChanges;
      const expectedTotal = computeTotalPrice(startChanges, updates.length);
      const [globalState] = deriveGlobalStatePda();
      const [influencerPda] = deriveInfluencerPda(globalState, username);
      const influencerWallet =
        latest.profile?.activeWallet ?? metadata.profile?.activeWallet ?? initialProfile.activeWallet ?? null;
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

      const blockhash = await connection.getLatestBlockhash("confirmed");
      const tx = new Transaction({
        feePayer: publicKey,
        blockhash: blockhash.blockhash,
        lastValidBlockHeight: blockhash.lastValidBlockHeight,
      }).add(instruction);

      setStatusMessage("Awaiting wallet approval...", "info");
      const signature = await sendTransaction(tx, connection);
      setStatusMessage(`Transaction submitted: ${signature.slice(0, 8)}…`, "success");

      await connection.confirmTransaction({
        signature,
        blockhash: blockhash.blockhash,
        lastValidBlockHeight: blockhash.lastValidBlockHeight,
      });

      setStatusMessage("Pixels landed on-chain! Reloading canvas...", "success");
      await loadCanvas();
    } catch (error) {
      console.error(error);
      setStatusMessage(error instanceof Error ? error.message : "Failed to submit canvas update", "error");
    } finally {
      setIsSubmitting(false);
    }
  }, [connection, loadCanvas, metadata, publicKey, sendTransaction, setStatusMessage, totalChanges, username, connected, initialProfile.activeWallet]);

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
            <div className="mt-3 grid grid-cols-4 gap-3">
              {PRESET_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => {
                    setSelectedColor(hexToRgba(hex));
                    setColorHex(hex);
                    setTool("brush");
                  }}
                  style={{ background: hex }}
                  className={`h-10 w-10 rounded-xl border transition ${
                    colorHex === hex ? "border-cyan-200 shadow-[0_0_15px_rgba(21,233,255,0.45)]" : "border-cyan-500/30"
                  }`}
                  aria-label={`Use color ${hex}`}
                />
              ))}
            </div>
            <input
              type="color"
              value={colorHex}
              onChange={(event) => {
                setColorHex(event.target.value);
                setSelectedColor(hexToRgba(event.target.value));
              }}
              className="mt-3 h-10 w-full rounded-xl border border-cyan-500/30 bg-black/60"
            />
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
