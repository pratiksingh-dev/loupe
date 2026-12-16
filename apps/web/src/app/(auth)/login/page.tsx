import type { Metadata } from "next";
import { AuthForm } from "@/components/auth-form";
import { getServerConfig } from "@/lib/api";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const cfg = await getServerConfig().catch(() => undefined);
  return (
    <AuthForm
      mode="login"
      providers={{ google: !!cfg?.auth.google, figma: !!cfg?.auth.figma, emailVerification: !!cfg?.auth.emailVerification }}
      next={params.next ?? "/home"}
      initialEmail={params.email}
      initialError={params.error ? decodeAuthError(params.error) : cfg ? undefined : "Loupe is waking up — give it a few seconds, then try again."}
    />
  );
}

function decodeAuthError(code: string) {
  if (/forbidden|invite/i.test(code)) return "Sign-ups are invite-only right now.";
  // Better Auth only links Google/Figma to an existing account once that account's email is verified.
  if (/account.?not.?linked/i.test(code)) {
    return "You already have a Loupe account with this email. Sign in with your email and password below, verify your email, and then Continue with Figma or Google will work too.";
  }
  return "Sign-in didn't complete. Please try again.";
}
