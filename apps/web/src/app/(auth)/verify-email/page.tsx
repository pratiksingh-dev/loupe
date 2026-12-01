import type { Metadata } from "next";
import { VerifyEmail } from "@/components/verify-email";

export const metadata: Metadata = { title: "Verify your email" };

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await searchParams;
  // `sent=1` means sign-up/sign-in already emailed a code; otherwise send one when the page opens.
  return <VerifyEmail email={p.email} next={p.next ?? "/home"} sendOnLoad={p.sent !== "1"} />;
}
