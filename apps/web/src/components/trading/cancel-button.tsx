"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { cancelOrderAction } from "@/app/actions/trading";

export function CancelButton({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      onClick={() =>
        start(async () => {
          await cancelOrderAction(orderId);
          router.refresh();
        })
      }
      disabled={pending}
      className="rounded-lg border border-white/10 px-2.5 py-1 text-xs text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-40"
    >
      {pending ? "…" : "Cancel"}
    </button>
  );
}
