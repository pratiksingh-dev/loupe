import Link from "next/link";
import { cookies } from "next/headers";
import { ArrowRight, BarChart3, FlaskConical, Layers, Sparkles, Waypoints } from "lucide-react";
import { ButtonLink, Logo } from "@/components/ui";
import { ThemeToggle } from "@/components/client";
import { FlowPreview } from "@/components/flow-preview";
import { FigmaIcon } from "@/components/icons";

export const dynamic = "force-dynamic";

const FEATURES = [
  {
    icon: Waypoints,
    title: "Your Figma flows, mapped",
    body: "Connect Figma and Loupe turns prototype links into clear, screen-by-screen journeys. Re-sync whenever the design changes.",
  },
  {
    icon: BarChart3,
    title: "Real numbers on every screen",
    body: "See conversion and drop-off between screens, pulled from the analytics your team already uses.",
    soon: true,
  },
  {
    icon: FlaskConical,
    title: "A/B results, in plain words",
    body: "Variant A next to variant B, with what changed and whether it actually moved the metric.",
    soon: true,
  },
];

const STEPS = [
  { n: 1, title: "Sign in with Figma", body: "One click. Read-only access to your files." },
  { n: 2, title: "Import a file", body: "Paste a link — flows appear in seconds." },
  { n: 3, title: "Design for impact", body: "Spot the screens that lose people, and fix them first." },
];

export default async function Landing({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const jar = await cookies();
  const signedIn = ["better-auth.session_token", "__Secure-better-auth.session_token"].some((n) => jar.has(n));

  return (
    <div className="overflow-x-hidden">
      {/* Nav */}
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <Logo />
        <nav className="flex items-center gap-2">
          <ThemeToggle className="hidden sm:inline-flex" />
          {signedIn ? (
            <ButtonLink href="/home">
              Open Loupe <ArrowRight className="size-4" />
            </ButtonLink>
          ) : (
            <>
              <ButtonLink href="/login" variant="ghost">
                Sign in
              </ButtonLink>
              <ButtonLink href="/signup">Get started</ButtonLink>
            </>
          )}
        </nav>
      </header>

      {params.deleted && (
        <p className="mx-auto max-w-6xl px-6 text-sm text-muted" role="status">
          Your account and data were deleted. Thanks for trying Loupe.
        </p>
      )}

      {/* Hero */}
      <section className="relative mx-auto max-w-6xl px-6 pb-20 pt-14 text-center sm:pt-20">
        <div className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[420px] w-[820px] -translate-x-1/2 rounded-full bg-accent/15 blur-3xl" />
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-muted">
          <Sparkles className="size-3.5 text-accent" /> For product designers
        </span>
        <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-semibold leading-[1.08] tracking-tight sm:text-6xl">
          See how your designs <span className="text-accent">actually perform.</span>
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-base text-muted sm:text-lg">
          Loupe puts live product numbers on your Figma flows — so you design for impact and aesthetics, not guesswork.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <ButtonLink href={signedIn ? "/home" : "/signup"} size="lg">
            {signedIn ? "Open Loupe" : "Start free"} <ArrowRight className="size-4" />
          </ButtonLink>
          {!signedIn && (
            <ButtonLink href="/login" variant="secondary" size="lg">
              <FigmaIcon className="h-4" /> Sign in with Figma
            </ButtonLink>
          )}
        </div>

        {/* Product shot */}
        <div className="mx-auto mt-16 max-w-4xl rounded-3xl border border-border bg-surface p-2 shadow-[var(--shadow-pop)]">
          <div className="flex items-center gap-1.5 px-3 py-2">
            <span className="size-2.5 rounded-full bg-[#ff5f57]" />
            <span className="size-2.5 rounded-full bg-[#febc2e]" />
            <span className="size-2.5 rounded-full bg-[#28c840]" />
            <span className="ml-3 text-xs text-muted">Checkout · 4 screens</span>
          </div>
          <div className="overflow-x-auto rounded-2xl bg-surface-2 px-6 py-10">
            <FlowPreview className="mx-auto w-max" />
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="mx-auto max-w-6xl px-6 py-16">
        <h2 className="text-center text-3xl font-semibold tracking-tight">Close the loop between design and data</h2>
        <p className="mx-auto mt-3 max-w-xl text-center text-muted">
          Designers ship flows into a black box. Loupe shows you what happened next.
        </p>
        <div className="mt-12 grid gap-4 md:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-[var(--radius-card)] border border-border bg-surface p-6 shadow-[var(--shadow-card)]">
              <div className="flex items-center justify-between">
                <span className="flex size-11 items-center justify-center rounded-2xl bg-accent-soft text-accent">
                  <f.icon className="size-5" />
                </span>
                {f.soon && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted">Coming soon</span>}
              </div>
              <h3 className="mt-5 font-semibold">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="mx-auto max-w-6xl px-6 py-16">
        <div className="rounded-3xl border border-border bg-surface p-8 sm:p-12">
          <div className="flex items-center gap-2 text-sm font-medium text-accent">
            <Layers className="size-4" /> How it works
          </div>
          <div className="mt-6 grid gap-8 md:grid-cols-3">
            {STEPS.map((s) => (
              <div key={s.n}>
                <span className="flex size-9 items-center justify-center rounded-full bg-fg text-sm font-semibold text-bg">{s.n}</span>
                <h3 className="mt-4 font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm text-muted">{s.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="mx-auto max-w-6xl px-6 pb-24 pt-8 text-center">
        <h2 className="text-3xl font-semibold tracking-tight">Ready to see your numbers?</h2>
        <p className="mt-3 text-muted">Free while in early access. Set up in under two minutes.</p>
        <ButtonLink href={signedIn ? "/home" : "/signup"} size="lg" className="mt-7">
          {signedIn ? "Open Loupe" : "Create your account"} <ArrowRight className="size-4" />
        </ButtonLink>
      </section>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-6 text-sm text-muted">
          <Logo className="text-fg" />
          <span>© {new Date().getFullYear()} Loupe</span>
          <nav className="flex gap-5">
            <Link href="/privacy" className="hover:text-fg">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-fg">
              Terms
            </Link>
            <Link href="/login" className="hover:text-fg">
              Sign in
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
