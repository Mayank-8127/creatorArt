import { NextResponse } from "next/server";
import { fetchCreatorsOverview } from "@/app/lib/services/publicData";

export async function GET() {
  const creators = await fetchCreatorsOverview();
  return NextResponse.json({ creators });
}
