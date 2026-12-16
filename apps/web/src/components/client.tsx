"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
import { Loader2, Monitor, Moon, Sun } from "lucide-react";
import { toast } from "sonner";
import { buttonClass } from "@/components/ui";
import { cn } from "@/lib/utils";
import { deleteAccount } from "@/app/(app)/actions";

/** Submit button that shows a spinner while its form's server action runs. */
export function SubmitButton({
  children,
  pendingText,
  variant = "primary",
  size = "md",
  className,
  disabled,
}: {
  children: ReactNode;
  pendingText?: string;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  className?: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={disabled || pending} className={buttonClass(variant, size, className)}>
      {pending && <Loader2 className="size-4 animate-spin" />}
      {pending && pendingText ? pendingText : children}
    </button>
  );
}

/**
 * Shows a toast from `?toast=…` / `?error=…` (set by server-action redirects
 * and OAuth callbacks), then removes the params from the URL.
 */
export function UrlToasts() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    const ok = params.get("toast");
    const err = params.get("error");
    if (!ok && !err) return;
    if (ok) toast.success(ok);
    if (err) toast.error(err);
    const next = new URLSearchParams(params);
    ["toast", "error", "connected", "adapter"].forEach((k) => next.delete(k));
    router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false });
  }, [params, router, pathname]);
  return null;
}

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const options = [
    { id: "light", icon: Sun, label: "Light" },
    { id: "system", icon: Monitor, label: "System" },
    { id: "dark", icon: Moon, label: "Dark" },
  ] as const;
  return (
    <div role="radiogroup" aria-label="Theme" className={cn("inline-flex rounded-xl border border-border bg-surface p-0.5", className)}>
      {options.map(({ id, icon: Icon, label }) => {
        const active = mounted && theme === id;
        return (
          <button
            key={id}
            role="radio"
            aria-checked={active}
            aria-label={label}
            title={label}
            onClick={() => setTheme(id)}
            className={cn(
              "flex h-8 min-w-8 flex-1 items-center justify-center rounded-[10px] transition",
              active ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
            )}
          >
            <Icon className="size-4" />
          </button>
        );
      })}
    </div>
  );
}

/** Submit button that asks for confirmation first (for destructive actions). */
export function ConfirmSubmit({
  message,
  label,
  variant = "danger",
  size = "md",
  className,
}: {
  message: string;
  label: ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
      className={buttonClass(variant, size, className)}
    >
      {pending ? <Loader2 className="size-4 animate-spin" /> : label}
    </button>
  );
}

/** Account deletion with a typed confirmation. */
export function DeleteAccount() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className={buttonClass("secondary", "md", "text-danger")}>
        Delete my account…
      </button>
    );
  }
  return (
    <form action={deleteAccount} className="rounded-[var(--radius-card)] border border-danger/40 bg-danger-soft/40 p-5">
      <p className="text-sm">
        This deletes your account, your workspace, connected tools and all imported files and flows. <b>This can&apos;t be undone.</b>
      </p>
      <label htmlFor="confirm-delete" className="mt-4 block text-[13px] font-medium">
        Type <span className="font-mono">DELETE</span> to confirm
      </label>
      <input
        id="confirm-delete"
        name="confirm"
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoComplete="off"
        className="mt-1.5 h-10 w-full max-w-xs rounded-xl border border-border bg-surface px-3 text-sm outline-none focus:border-danger"
      />
      <div className="mt-4 flex gap-2">
        <SubmitButton variant="danger" pendingText="Deleting…" disabled={text !== "DELETE"}>
          Delete everything
        </SubmitButton>
        <button type="button" onClick={() => setOpen(false)} className={buttonClass("ghost")}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Read-only text with a copy button (invite links). */
export function CopyField({ value, label = "Invite link" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <input
        readOnly
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        aria-label={label}
        className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-2.5 font-mono text-[11px] text-muted outline-none"
      />
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          toast.success(`${label} copied.`);
          setTimeout(() => setCopied(false), 1500);
        }}
        className={buttonClass("secondary", "sm")}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
