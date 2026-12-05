import { type NextRequest, NextResponse } from "next/server";
import { searchTickers } from "@/lib/market";

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams.get("q") ?? "";
  return NextResponse.json({ results: await searchTickers(q.slice(0, 40)) });
}
