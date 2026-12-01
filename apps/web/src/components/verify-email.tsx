"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, MailCheck } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui";
import { CodeInput } from "@/components/code-input";

const COOLDOWN = 30;

export function VerifyEmail({ email: initialEmail, next, sendOnLoad }: { email?: string; next: string; sendOnLoad: boolean }) {
  const router = useRouter();
  const session = authClient.useSession();
  const email = initialEmail || session.data?.user.email || "";
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(sendOnLoad ? 0 : COOLDOWN);
  const sent = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function send(quiet = false) {
    if (!email) return;
    setCooldown(COOLDOWN);
    const res = await authClient.emailOtp.sendVerificationOtp({ email, type: "email-verification" });
    if (res.error) {
      setCooldown(0);
      toast.error(res.error.message ?? "Couldn't send the code. Try again.");
    } else if (!quiet) toast.success(`New code sent to ${email}`);
  }

  // Users arriving from an old session (signed up before verification existed) need a code sent now.
  useEffect(() => {
    if (sendOnLoad && email && !sent.current) {
      sent.current = true;
      void send(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendOnLoad, email]);

  async function verify(otp = code) {
    if (otp.length !== 6 || !email) return;
    setError(undefined);
    setVerifying(true);
    const res = await authClient.emailOtp.verifyEmail({ email, otp });
    if (res.error) {
      setVerifying(false);
      setCode("");
      setError(
        /too many/i.test(res.error.message ?? "")
          ? "Too many attempts. Send a new code and try again."
          : /expired/i.test(res.error.message ?? "")
            ? "That code expired. Send a new one below."
            : "That code isn't right. Check the email and try again.",
      );
      return;
    }
    toast.success("Email verified — welcome to Loupe!");
    router.push(next.startsWith("/") ? next : "/home");
    router.refresh();
  }

  async function useAnotherEmail() {
    await authClient.signOut().catch(() => {});
    router.push("/signup");
  }

  return (
    <div>
      <span className="flex size-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
        <MailCheck className="size-6" />
      </span>
      <h1 className="mt-5 text-2xl font-semibold tracking-tight">Check your email</h1>
      <p className="mt-1.5 text-sm text-muted">
        We sent a 6-digit code to <span className="font-medium text-fg">{email || "your email"}</span>. It expires in 10 minutes.
      </p>

      <form
        className="mt-8 grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void verify();
        }}
      >
        <CodeInput value={code} onChange={setCode} onComplete={(v) => void verify(v)} disabled={verifying || !email} invalid={!!error} />
        {error && (
          <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" disabled={verifying || code.length !== 6} className="w-full">
          {verifying && <Loader2 className="size-4 animate-spin" />}
          Verify email
        </Button>
      </form>

      <div className="mt-6 grid gap-2 text-center text-sm text-muted">
        <p>
          Didn&apos;t get it? Check spam, or{" "}
          {cooldown > 0 ? (
            <span>resend in {cooldown}s</span>
          ) : (
            <button type="button" onClick={() => void send()} className="font-medium text-accent hover:underline">
              send a new code
            </button>
          )}
          .
        </p>
        <button type="button" onClick={useAnotherEmail} className="hover:text-fg">
          Use a different email
        </button>
      </div>
    </div>
  );
}
