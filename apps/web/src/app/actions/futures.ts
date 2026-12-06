"use server";

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { cancelFuturesOrder, type FuturesOrderInput, type FuturesOrderResult, placeFuturesOrder } from "@/lib/futures/engine";

async function userId() {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user.id ?? null;
}

export async function placeFuturesOrderAction(input: FuturesOrderInput): Promise<FuturesOrderResult> {
  const id = await userId();
  if (!id) return { ok: false, message: "Sign in to trade." };
  if (input.side !== "buy" && input.side !== "sell") return { ok: false, message: "Invalid side." };
  if (input.type !== "market" && input.type !== "limit") return { ok: false, message: "Invalid order type." };
  try {
    return await placeFuturesOrder(id, input);
  } catch (err) {
    console.error("[futures] placeOrder failed", err);
    return { ok: false, message: "Something went wrong placing that order." };
  }
}

export async function cancelFuturesOrderAction(orderId: string) {
  const id = await userId();
  if (!id) return { ok: false, message: "Sign in to manage orders." };
  return cancelFuturesOrder(id, String(orderId));
}
