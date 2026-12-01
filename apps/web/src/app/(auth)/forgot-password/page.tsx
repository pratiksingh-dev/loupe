import type { Metadata } from "next";
import { ForgotPassword } from "@/components/forgot-password";

export const metadata: Metadata = { title: "Reset password" };

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await searchParams;
  return <ForgotPassword initialEmail={p.email ?? ""} />;
}
