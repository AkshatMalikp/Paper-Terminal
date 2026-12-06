"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { cancelFuturesOrderAction } from "@/app/actions/futures";

export function CancelFuturesButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      disabled={pending}
      onClick={() =>
        start(async () => {
          await cancelFuturesOrderAction(id);
          router.refresh();
        })
      }
      className="rounded-lg px-2 py-1 text-xs text-white/50 hover:bg-white/10 hover:text-white disabled:opacity-40"
    >
      {pending ? "…" : "Cancel"}
    </button>
  );
}
