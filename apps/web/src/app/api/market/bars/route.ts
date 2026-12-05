import { type NextRequest, NextResponse } from "next/server";
import { getBars } from "@/lib/market";
import { isChartRange } from "@/lib/timeframes";

export async function GET(request: NextRequest) {
  const symbol = request.nextUrl.searchParams.get("symbol") ?? "";
  const range = request.nextUrl.searchParams.get("range") ?? "3M";
  if (!isChartRange(range)) return NextResponse.json({ error: "Unknown range" }, { status: 400 });
  const data = await getBars(symbol, range);
  if (!data) return NextResponse.json({ error: "Unknown symbol" }, { status: 404 });
  return NextResponse.json(data);
}
