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
  if (/account_not_linked/i.test(code)) return "This email is already registered with a different sign-in method.";
  return "Sign-in didn't complete. Please try again.";
}
