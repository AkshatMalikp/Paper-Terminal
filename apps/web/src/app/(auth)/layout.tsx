import Link from "next/link";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative flex min-h-screen items-center justify-center px-4 py-12">
      <div className="aurora" aria-hidden />
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center justify-center gap-3">
          <span className="glass flex h-10 w-10 items-center justify-center rounded-xl font-mono text-lg font-bold text-accent">
            P
          </span>
          <span className="font-mono text-lg font-semibold tracking-[0.2em] text-white/90">PAPER TERMINAL</span>
        </Link>
        {children}
        <p className="mt-6 text-center text-xs text-white/40">
          Paper trading only. No real money, no real orders.
        </p>
      </div>
    </main>
  );
}
