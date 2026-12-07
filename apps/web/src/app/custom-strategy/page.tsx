import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { CustomStrategyBuilder } from "@/components/custom-strategy/custom-strategy-builder";
import { AppShell } from "@/components/shell/app-shell";
import { getSession } from "@/lib/session";
import { listCustomStrategies } from "@/app/actions/custom-strategies";

export const metadata = { title: "Custom Strategy · Paper Terminal" };

export default function CustomStrategyPage() {
  return (
    <AppShell>
      <Suspense fallback={<div className="glass h-[520px] animate-pulse rounded-2xl" />}>
        <Body />
      </Suspense>
    </AppShell>
  );
}

async function Body() {
  await connection();
  const session = await getSession();
  if (!session) {
    return (
      <section className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl p-5">
        <div><h1 className="text-xl font-semibold text-white">Custom Strategy</h1><p className="mt-1 text-sm text-white/50">Sign in to build, backtest, and save your own strategies.</p></div>
        <Link href="/sign-in?next=/custom-strategy" className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-black">Sign in</Link>
      </section>
    );
  }
  const saved = await listCustomStrategies();
  return <CustomStrategyBuilder initialSaved={saved} />;
}
