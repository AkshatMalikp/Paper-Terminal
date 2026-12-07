"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { signIn, signUp } from "@/lib/auth-client";
import { startNavigationProgress } from "@/lib/navigation-progress";

type Mode = "sign-in" | "sign-up";

const copy = {
  "sign-in": {
    title: "Welcome back",
    subtitle: "Sign in to your paper trading desk.",
    submit: "Sign in",
    switchText: "New here?",
    switchLink: "Create an account",
    switchHref: "/sign-up",
  },
  "sign-up": {
    title: "Open your desk",
    subtitle: "Start with $100,000 in simulated cash.",
    submit: "Create account",
    switchText: "Already have an account?",
    switchLink: "Sign in",
    switchHref: "/sign-in",
  },
} as const;

/** Only allow same-site relative paths as the post-login destination. */
function safeNext(next: string | null) {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

export function AuthForm({ mode, googleEnabled }: { mode: Mode; googleEnabled: boolean }) {
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const t = copy[mode];

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setPending(true);
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");

    const { error } =
      mode === "sign-up"
        ? await signUp.email({ name: String(form.get("name") ?? "").trim(), email, password })
        : await signIn.email({ email, password });

    if (error) {
      setError(error.message ?? "Something went wrong. Try again.");
      setPending(false);
      return;
    }
    startNavigationProgress(next);
    router.replace(next);
    router.refresh();
  }

  async function onGoogle() {
    setError(null);
    setPending(true);
    const { error } = await signIn.social({ provider: "google", callbackURL: next });
    if (error) {
      setError(error.message ?? "Google sign-in failed.");
      setPending(false);
    }
  }

  return (
    <div className="glass rounded-3xl p-8">
      <h1 className="text-2xl font-semibold text-white">{t.title}</h1>
      <p className="mt-1 text-sm text-white/55">{t.subtitle}</p>

      {googleEnabled && (
        <>
          <button
            type="button"
            onClick={onGoogle}
            disabled={pending}
            className="glass-input mt-6 flex w-full items-center justify-center gap-3 rounded-xl px-4 py-2.5 text-sm font-medium text-white/90 hover:bg-white/10 disabled:opacity-50"
          >
            <GoogleIcon />
            Continue with Google
          </button>
          <div className="my-6 flex items-center gap-3 text-xs uppercase tracking-wider text-white/35">
            <span className="h-px flex-1 bg-white/10" />
            or
            <span className="h-px flex-1 bg-white/10" />
          </div>
        </>
      )}

      <form onSubmit={onSubmit} className={googleEnabled ? "space-y-4" : "mt-6 space-y-4"}>
        {mode === "sign-up" && (
          <Field label="Name" name="name" type="text" autoComplete="name" placeholder="Ada Lovelace" />
        )}
        <Field label="Email" name="email" type="email" autoComplete="email" placeholder="you@example.com" />
        <div>
          <label htmlFor="password" className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-white/50">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              required
              minLength={8}
              autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
              placeholder={mode === "sign-up" ? "At least 8 characters" : "••••••••"}
              className="glass-input w-full rounded-xl px-4 py-2.5 pr-16 text-sm text-white placeholder:text-white/30"
            />
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              className="absolute inset-y-0 right-3 text-xs text-white/45 hover:text-white/80"
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 px-4 py-2.5 text-sm font-semibold text-black shadow-[0_8px_24px_rgb(240_185_11/0.25)] transition hover:brightness-110 disabled:opacity-60"
        >
          {pending ? "One moment…" : t.submit}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-white/50">
        {t.switchText}{" "}
        <Link href={t.switchHref} className="font-medium text-accent hover:underline">
          {t.switchLink}
        </Link>
      </p>
    </div>
  );
}

function Field(props: { label: string; name: string; type: string; autoComplete: string; placeholder: string }) {
  return (
    <div>
      <label htmlFor={props.name} className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-white/50">
        {props.label}
      </label>
      <input
        id={props.name}
        name={props.name}
        type={props.type}
        required
        autoComplete={props.autoComplete}
        placeholder={props.placeholder}
        className="glass-input w-full rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-white/30"
      />
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.3-.4-3.5z" />
    </svg>
  );
}
