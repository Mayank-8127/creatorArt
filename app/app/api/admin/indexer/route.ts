import { NextRequest, NextResponse } from "next/server";
import { runIndexer } from "@/app/lib/indexer/indexer";

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const maxBatchesRaw = (body as Record<string, unknown>)?.maxBatches;
  const maxBatches = typeof maxBatchesRaw === "number" && Number.isFinite(maxBatchesRaw) && maxBatchesRaw > 0
    ? Math.floor(maxBatchesRaw)
    : undefined;

  const result = await runIndexer({ maxBatches });
  return NextResponse.json(result);
}

export async function GET() {
  const result = await runIndexer({});
  return NextResponse.json(result);
}
