import type { ReactNode } from "react";
import { Suspense } from "react";
import { getMe } from "@/lib/api";
import { AppNav } from "@/components/app-nav";
import { UrlToasts } from "@/components/client";
import { Live } from "@/components/live";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const me = await getMe(); // redirects to /login when signed out
  return (
    <div className="min-h-screen md:grid md:grid-cols-[248px_1fr]">
      <AppNav me={me} />
      <main className="min-w-0 px-5 py-8 sm:px-8 lg:px-12 lg:py-10">
        <div className="mx-auto max-w-6xl animate-in">{children}</div>
      </main>
      <Suspense>
        <UrlToasts />
      </Suspense>
      <Live />
    </div>
  );
}
