"use client";

import { useRouter } from "next/navigation";
import { CalendarDays } from "lucide-react";

/** Period for monthly numbers: one month, or the last few whole months. */
export function MonthPicker({ options, value }: { options: { value: string; label: string; href: string; disabled?: boolean }[]; value: string }) {
  const router = useRouter();
  return (
    <label className="relative inline-flex items-center">
      <CalendarDays className="pointer-events-none absolute left-3 size-4 text-muted" aria-hidden />
      <span className="sr-only">Period</span>
      <select
        value={value}
        onChange={(e) => {
          const o = options.find((x) => x.value === e.target.value);
          if (o) router.push(o.href, { scroll: false });
        }}
        className="h-9 appearance-none rounded-xl border border-border bg-surface py-1 pl-9 pr-8 text-sm font-medium shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      <svg className="pointer-events-none absolute right-3 size-3 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
        <path d="m6 9 6 6 6-6" />
      </svg>
    </label>
  );
}
