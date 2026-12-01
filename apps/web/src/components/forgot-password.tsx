"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { Button, Field, Input } from "@/components/ui";
import { CodeInput } from "@/components/code-input";

export function ForgotPassword({ initialEmail }: { initialEmail: string }) {
  const router = useRouter();
  const [step, setStep] = useState<"email" | "reset">("email");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function requestCode(e?: FormEvent) {
    e?.preventDefault();
    setError(undefined);
    setPending(true);
    const res = await authClient.emailOtp.requestPasswordReset({ email });
    setPending(false);
    if (res.error) return setError(res.error.message ?? "Couldn't send the code. Try again.");
    // Same response whether or not the account exists (no account enumeration).
    setStep("reset");
  }

  async function reset(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password"));
    setError(undefined);
    setPending(true);
    const res = await authClient.emailOtp.resetPassword({ email, otp: code, password });
    setPending(false);
    if (res.error) {
      setCode("");
      return setError(
        /expired/i.test(res.error.message ?? "")
          ? "That code expired. Request a new one."
          : /password/i.test(res.error.message ?? "") && !/otp/i.test(res.error.message ?? "")
            ? res.error.message
            : "That code isn't right. Check the email and try again.",
      );
    }
    toast.success("Password updated. Sign in with your new password.");
    router.push(`/login?email=${encodeURIComponent(email)}`);
  }

  return (
    <div>
      <span className="flex size-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
        <KeyRound className="size-6" />
      </span>
      <h1 className="mt-5 text-2xl font-semibold tracking-tight">{step === "email" ? "Reset your password" : "Choose a new password"}</h1>
      <p className="mt-1.5 text-sm text-muted">
        {step === "email" ? (
          "Enter your account email and we'll send you a 6-digit code."
        ) : (
          <>
            If an account exists for <span className="font-medium text-fg">{email}</span>, we sent it a code.
          </>
        )}
      </p>

      {step === "email" ? (
        <form onSubmit={requestCode} className="mt-8 grid gap-4">
          <Field label="Email" htmlFor="email">
            <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required autoFocus />
          </Field>
          {error && <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">{error}</p>}
          <Button type="submit" size="lg" disabled={pending} className="w-full">
            {pending && <Loader2 className="size-4 animate-spin" />}
            Send code
          </Button>
        </form>
      ) : (
        <form onSubmit={reset} className="mt-8 grid gap-4">
          <div>
            <span className="mb-1.5 block text-[13px] font-medium">Code</span>
            <CodeInput value={code} onChange={setCode} invalid={!!error} disabled={pending} />
          </div>
          <Field label="New password" htmlFor="password" hint="At least 8 characters.">
            <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
          </Field>
          {error && <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">{error}</p>}
          <Button type="submit" size="lg" disabled={pending || code.length !== 6} className="w-full">
            {pending && <Loader2 className="size-4 animate-spin" />}
            Update password
          </Button>
          <button type="button" onClick={() => void requestCode()} className="text-sm text-muted hover:text-fg">
            Send a new code
          </button>
        </form>
      )}

      <p className="mt-6 text-center text-sm text-muted">
        Remembered it?{" "}
        <Link href="/login" className="font-medium text-accent hover:underline">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
