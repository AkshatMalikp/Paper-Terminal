import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth/auth-form";
import { googleEnabled } from "@/lib/auth";

export const metadata: Metadata = { title: "Create account · Paper Terminal" };

export default function Page() {
  return (
    // useSearchParams in the form needs a Suspense boundary.
    <Suspense fallback={<div className="glass h-[420px] animate-pulse rounded-3xl" />}>
      <AuthForm mode="sign-up" googleEnabled={googleEnabled} />
    </Suspense>
  );
}
