"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Activity, BookOpen, Check, ChevronsUpDown, Files, Home, LogOut, Plug, Settings, Sparkles, Users, Waypoints } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import type { Me } from "@/lib/api";
import { Avatar, Logo } from "@/components/ui";
import { ThemeToggle } from "@/components/client";
import { switchWorkspaceAction } from "@/app/(app)/product-actions";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/home", label: "Home", icon: Home },
  { href: "/ask", label: "Ask Loupe", icon: Sparkles },
  { href: "/flows", label: "Flows", icon: Waypoints },
  { href: "/research", label: "Research", icon: BookOpen },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/files", label: "Files", icon: Files },
  { href: "/integrations", label: "Integrations", icon: Plug },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppNav({ me }: { me: Me }) {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen min-w-0 flex-col border-r border-border bg-surface px-3 py-5 md:flex">
        <Link href="/home" className="px-2.5">
          <Logo />
        </Link>
        <WorkspaceMenu me={me} />
        <nav className="mt-2 grid gap-0.5" aria-label="Main">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={isActive(href) ? "page" : undefined}
              className={cn(
                "flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm transition",
                isActive(href) ? "bg-accent-soft font-medium text-accent" : "text-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              <Icon className="size-[18px]" />
              {label}
              {href === "/activity" && (me.unread ?? 0) > 0 && (
                <span className="ml-auto rounded-full bg-accent px-1.5 text-[10px] font-semibold leading-4 text-accent-fg">{me.unread}</span>
              )}
            </Link>
          ))}
        </nav>
        <div className="mt-auto grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
          <ThemeToggle className="flex w-full" />
          <UserMenu me={me} />
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-20 border-b border-border bg-surface/90 backdrop-blur md:hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <Link href="/home">
            <Logo />
          </Link>
          <UserMenu me={me} compact />
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2" aria-label="Main">
          {NAV.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              className={cn(
                "shrink-0 rounded-lg px-3 py-1.5 text-sm",
                isActive(href) ? "bg-accent-soft font-medium text-accent" : "text-muted",
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
      </header>
    </>
  );
}

function UserMenu({ me, compact }: { me: Me; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  async function signOut() {
    await authClient.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn("flex w-full items-center gap-2.5 rounded-xl text-left transition hover:bg-surface-2", compact ? "p-1" : "p-2")}
      >
        <Avatar name={me.user.name} image={me.user.image} size={compact ? 30 : 32} />
        {!compact && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{me.user.name}</span>
              <span className="block truncate text-xs text-muted">{me.user.email}</span>
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted" />
          </>
        )}
      </button>
      {open && (
        <div
          role="menu"
          className={cn(
            "absolute z-30 w-56 rounded-xl border border-border bg-surface p-1 shadow-[var(--shadow-pop)] animate-in",
            compact ? "right-0 top-full mt-2" : "bottom-full left-0 mb-2",
          )}
        >
          <div className="px-3 py-2 md:hidden">
            <div className="truncate text-sm font-medium">{me.user.name}</div>
            <div className="truncate text-xs text-muted">{me.user.email}</div>
          </div>
          <Link role="menuitem" href="/settings" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-surface-2">
            <Settings className="size-4 text-muted" /> Settings
          </Link>
          <Link role="menuitem" href="/settings/team" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-surface-2">
            <Users className="size-4 text-muted" /> Team
          </Link>
          <button role="menuitem" onClick={signOut} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-surface-2">
            <LogOut className="size-4 text-muted" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/** Current workspace, with a switcher when the user belongs to several. */
function WorkspaceMenu({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const label = (
    <span className="truncate text-[11px] font-medium uppercase tracking-wider text-muted" title={me.workspace.name}>
      {me.workspace.name}
    </span>
  );
  if ((me.workspaces ?? []).length < 2) return <div className="mt-6 px-2.5">{label}</div>;
  return (
    <div ref={ref} className="relative mt-5">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 hover:bg-surface-2"
      >
        {label}
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted" />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-30 mt-1 w-full rounded-xl border border-border bg-surface p-1 shadow-[var(--shadow-pop)] animate-in">
          {(me.workspaces ?? []).map((w) => (
            <form key={w.id} action={switchWorkspaceAction}>
              <input type="hidden" name="id" value={w.id} />
              <button role="menuitem" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2">
                <span className="min-w-0 flex-1 truncate">{w.name}</span>
                <span className="text-[10px] capitalize text-muted">{w.role}</span>
                {w.id === me.workspace.id && <Check className="size-3.5 text-accent" />}
              </button>
            </form>
          ))}
        </div>
      )}
    </div>
  );
}
