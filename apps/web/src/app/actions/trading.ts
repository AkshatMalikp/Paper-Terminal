"use server";

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { cancelOrder, type OrderInput, type OrderResult, placeOrder } from "@/lib/trading";

async function userId() {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user.id ?? null;
}

export async function placeOrderAction(input: OrderInput): Promise<OrderResult> {
  const id = await userId();
  if (!id) return { ok: false, message: "Sign in to trade." };
  if (input.side !== "buy" && input.side !== "sell") return { ok: false, message: "Invalid side." };
  if (input.type !== "market" && input.type !== "limit") return { ok: false, message: "Invalid order type." };
  try {
    return await placeOrder(id, input);
  } catch (err) {
    console.error("[trading] placeOrder failed", err);
    return { ok: false, message: "Something went wrong placing that order." };
  }
}

export async function cancelOrderAction(orderId: string) {
  const id = await userId();
  if (!id) return { ok: false, message: "Sign in to manage orders." };
  return cancelOrder(id, String(orderId));
}
