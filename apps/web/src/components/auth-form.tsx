"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { Button, Field, Input, buttonClass } from "@/components/ui";
import { FigmaIcon, GoogleIcon } from "@/components/icons";

type Mode = "login" | "signup";

export function AuthForm({
  mode,
  providers,
  next,
  initialError,
  initialEmail,
}: {
  mode: Mode;
  providers: { google: boolean; figma: boolean; emailVerification?: boolean };
  next: string;
  initialError?: string;
  initialEmail?: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | undefined>(initialError);
  const [pending, setPending] = useState<null | "email" | "google" | "figma">(null);
  const [showPassword, setShowPassword] = useState(false);
  const dest = next.startsWith("/") ? next : "/home";

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(undefined);
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    setPending("email");
    const res =
      mode === "signup"
        ? await authClient.signUp.email({ email, password, name: String(form.get("name") || email.split("@")[0]) })
        : await authClient.signIn.email({ email, password });
    const verifyUrl = `/verify-email?${new URLSearchParams({ email, sent: "1", next: dest })}`;
    if (res.error) {
      // Unverified account: sign-in just emailed a fresh code.
      if (res.error.status === 403 && /verif/i.test(res.error.message ?? res.error.code ?? "")) return router.push(verifyUrl);
      setPending(null);
      setError(friendly(res.error.status, res.error.message, mode));
      return;
    }
    if (mode === "signup" && providers.emailVerification) return router.push(verifyUrl);
    router.push(dest);
    router.refresh();
  }

  async function social(provider: "google" | "figma") {
    setError(undefined);
    setPending(provider);
    const origin = window.location.origin;
    const res = await authClient.signIn.social({
      provider,
      callbackURL: `${origin}${dest}`,
      errorCallbackURL: `${origin}/${mode === "signup" ? "signup" : "login"}`,
    });
    if (res?.error) {
      setPending(null);
      setError(res.error.message ?? "Couldn't start sign-in. Please try again.");
    }
  }

  const hasSocial = providers.google || providers.figma;

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{mode === "signup" ? "Create your account" : "Welcome back"}</h1>
      <p className="mt-1.5 text-sm text-muted">
        {mode === "signup" ? "Start seeing how your designs perform." : "Sign in to your Loupe workspace."}
      </p>

      {hasSocial && (
        <div className="mt-8 grid gap-2.5">
          {providers.figma && (
            <button type="button" onClick={() => social("figma")} disabled={!!pending} className={buttonClass("secondary", "lg", "w-full")}>
              {pending === "figma" ? <Loader2 className="size-4 animate-spin" /> : <FigmaIcon className="size-4" />}
              Continue with Figma
            </button>
          )}
          {providers.google && (
            <button type="button" onClick={() => social("google")} disabled={!!pending} className={buttonClass("secondary", "lg", "w-full")}>
              {pending === "google" ? <Loader2 className="size-4 animate-spin" /> : <GoogleIcon className="size-4" />}
              Continue with Google
            </button>
          )}
        </div>
      )}

      {hasSocial && (
        <div className="my-6 flex items-center gap-3 text-xs text-muted">
          <div className="h-px flex-1 bg-border" />
          or with email
          <div className="h-px flex-1 bg-border" />
        </div>
      )}

      <form onSubmit={onSubmit} className={hasSocial ? "grid gap-4" : "mt-8 grid gap-4"}>
        {mode === "signup" && (
          <Field label="Your name" htmlFor="name">
            <Input id="name" name="name" autoComplete="name" placeholder="Ada Lovelace" required maxLength={80} />
          </Field>
        )}
        <Field label="Work email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" placeholder="you@company.com" defaultValue={initialEmail} required />
        </Field>
        <Field
          label="Password"
          htmlFor="password"
          hint={
            mode === "signup" ? (
              "At least 8 characters."
            ) : providers.emailVerification ? (
              <Link href="/forgot-password" className="font-medium text-accent hover:underline">
                Forgot password?
              </Link>
            ) : undefined
          }
        >
          <div className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              minLength={8}
              required
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted hover:text-fg"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </Field>

        {error && (
          <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">
            {error}
          </p>
        )}

        <Button type="submit" size="lg" disabled={!!pending} className="w-full">
          {pending === "email" && <Loader2 className="size-4 animate-spin" />}
          {mode === "signup" ? "Create account" : "Sign in"}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted">
        {mode === "signup" ? (
          <>
            Already have an account?{" "}
            <Link href={`/login${next !== "/home" ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-accent hover:underline">
              Sign in
            </Link>
          </>
        ) : (
          <>
            New to Loupe?{" "}
            <Link href={`/signup${next !== "/home" ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-accent hover:underline">
              Create an account
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

function friendly(status: number, message: string | undefined, mode: Mode) {
  if (status === 401 || /invalid (email or )?password/i.test(message ?? "")) return "That email and password don't match. Try again.";
  if (status === 422 || /already exists/i.test(message ?? "")) return "An account with this email already exists. Sign in instead.";
  if (status === 403) return message ?? "Sign-ups are invite-only right now.";
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  return message ?? (mode === "signup" ? "Couldn't create your account." : "Couldn't sign you in.");
}
