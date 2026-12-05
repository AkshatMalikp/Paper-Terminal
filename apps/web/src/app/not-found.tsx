import Link from "next/link";

export default function NotFound() {
  return (
    <main className="relative flex min-h-screen items-center justify-center px-4">
      <div className="aurora" aria-hidden />
      <div className="glass max-w-md rounded-3xl p-8 text-center">
        <h1 className="text-2xl font-semibold text-white">Not found</h1>
        <p className="mt-2 text-white/55">We couldn&apos;t find that page or ticker.</p>
        <Link href="/" className="mt-6 inline-block rounded-xl bg-white/10 px-4 py-2 text-sm text-white hover:bg-white/15">
          Back to home
        </Link>
      </div>
    </main>
  );
}
