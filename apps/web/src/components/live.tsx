"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Avatar } from "@/components/ui";

interface LiveState {
  version: number;
  by: string | null;
  you: string;
  here: { id: string; name: string; image: string | null }[];
}

const EVERY_MS = 8_000;

/**
 * Keeps the page live: polls the API (through this site, so the session cookie goes along),
 * refreshes the page when a teammate changed something, and shows who else is here.
 */
export function Live() {
  const pathname = usePathname();
  const router = useRouter();
  const [here, setHere] = useState<LiveState["here"]>([]);
  const seen = useRef<number | null>(null);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    seen.current = null;
    async function tick() {
      if (stop) return;
      if (document.visibilityState === "visible") {
        try {
          const res = await fetch(`/api/live?${new URLSearchParams({ where: pathname })}`, { cache: "no-store" });
          if (res.ok) {
            const s = (await res.json()) as LiveState;
            setHere(s.here);
            if (seen.current !== null && s.version > seen.current && s.by && s.by !== s.you) router.refresh();
            seen.current = s.version;
          }
        } catch {
          /* offline for a moment */
        }
      }
      timer = setTimeout(tick, EVERY_MS);
    }
    void tick();
    const onFocus = () => {
      clearTimeout(timer);
      void tick();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      stop = true;
      clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [pathname, router]);

  if (!here.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-30 flex items-center gap-2 rounded-full border border-border bg-surface/95 py-1 pl-1 pr-3 shadow-[var(--shadow-pop)] backdrop-blur animate-in">
      <div className="flex -space-x-2">
        {here.slice(0, 4).map((p) => (
          <span key={p.id} className="rounded-full ring-2 ring-surface" title={p.name}>
            <Avatar name={p.name} image={p.image} size={26} />
          </span>
        ))}
      </div>
      <span className="text-xs text-muted">
        {here.length === 1 ? `${here[0]!.name.split(" ")[0]} is here` : `${here.length} others here`}
      </span>
    </div>
  );
}
