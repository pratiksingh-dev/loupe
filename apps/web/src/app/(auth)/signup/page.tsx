import type { Metadata } from "next";
import { AuthForm } from "@/components/auth-form";
import { getServerConfig } from "@/lib/api";

export const metadata: Metadata = { title: "Create account" };
export const dynamic = "force-dynamic";

export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const cfg = await getServerConfig().catch(() => undefined);
  return (
    <AuthForm
      mode="signup"
      providers={{ google: !!cfg?.auth.google, figma: !!cfg?.auth.figma, emailVerification: !!cfg?.auth.emailVerification }}
      next={params.next ?? "/home"}
      initialError={params.error ? "Sign-up didn't complete. Please try again." : cfg ? undefined : "Loupe is waking up — give it a few seconds, then try again."}
    />
  );
}
