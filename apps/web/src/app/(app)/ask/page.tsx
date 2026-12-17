import type { Metadata } from "next";
import { api } from "@/lib/api";
import { AskLoupe } from "@/components/ask";

export const metadata: Metadata = { title: "Ask Loupe" };

export default async function AskPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [{ ai, starters }, sp] = await Promise.all([api<{ ai: boolean; starters: string[] }>("/v1/ask"), searchParams]);
  return <AskLoupe ai={ai} starters={starters} initialQuestion={sp.q?.slice(0, 500) ?? ""} />;
}
