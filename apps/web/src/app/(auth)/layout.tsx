import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui";
import { FlowPreview } from "@/components/flow-preview";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Link href="/" aria-label="Loupe home">
          <Logo />
        </Link>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-sm animate-in">{children}</div>
        </div>
        <p className="text-center text-xs text-muted">
          © {new Date().getFullYear()} Loupe ·{" "}
          <Link href="/privacy" className="hover:text-fg">
            Privacy
          </Link>{" "}
          ·{" "}
          <Link href="/terms" className="hover:text-fg">
            Terms
          </Link>
        </p>
      </div>
      <aside className="relative hidden overflow-hidden border-l border-border bg-surface-2 lg:flex lg:flex-col lg:justify-center lg:px-14">
        <div className="pointer-events-none absolute -right-32 -top-32 size-96 rounded-full bg-accent/20 blur-3xl" />
        <div className="relative">
          <p className="text-sm font-medium text-accent">Design for impact</p>
          <h2 className="mt-2 max-w-md text-3xl font-semibold leading-tight tracking-tight">
            Every screen you ship, with the numbers to prove it worked.
          </h2>
          <div className="mt-10">
            <FlowPreview />
          </div>
        </div>
      </aside>
    </div>
  );
}
