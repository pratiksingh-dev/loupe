"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Search, X } from "lucide-react";
import { Button, Field, Input, ScreenThumb } from "@/components/ui";
import type { FigmaScreen } from "@/lib/api";
import { SubmitButton } from "@/components/client";
import { cn } from "@/lib/utils";
import { createFlowAction } from "../product-actions";

const textarea =
  "w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm leading-6 text-fg outline-none transition placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent/15";

/**
 * "New flow": list a production journey's steps (the way the team already tracks it as a funnel),
 * pick any Figma screens in order (prototype links or not), or start from a Figma prototype
 * flow and keep editing it in Loupe.
 */
export function NewFlowButton({
  figmaFlows,
  screens = [],
  areas,
  open: initiallyOpen = false,
  label = "New flow",
}: {
  figmaFlows: { id: string; name: string; file: string }[];
  screens?: FigmaScreen[];
  areas: string[];
  open?: boolean;
  label?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"blank" | "screens" | "figma">("blank");
  useEffect(() => {
    if (initiallyOpen) ref.current?.showModal();
  }, [initiallyOpen]);

  return (
    <>
      <Button onClick={() => ref.current?.showModal()}>
        <Plus className="size-4" /> {label}
      </Button>
      <dialog
        ref={ref}
        className="m-auto w-[min(640px,calc(100vw-2rem))] rounded-[var(--radius-card)] border border-border bg-surface p-0 text-fg shadow-[var(--shadow-pop)] backdrop:bg-black/40"
        onClick={(e) => e.target === ref.current && ref.current?.close()}
      >
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <h2 className="text-base font-semibold">New flow</h2>
          <button type="button" onClick={() => ref.current?.close()} className="rounded-lg p-1 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        <form action={createFlowAction} className="grid max-h-[calc(100dvh-8rem)] gap-5 overflow-y-auto px-6 py-5">
          {(figmaFlows.length > 0 || screens.length > 0) && (
            <div className="flex gap-1 rounded-xl bg-surface-2 p-1 text-sm" role="tablist">
              {(
                [
                  ["blank", "List the steps", true],
                  ["screens", "Pick Figma screens", screens.length > 0],
                  ["figma", "Copy a prototype flow", figmaFlows.length > 0],
                ] as const
              )
                .filter(([, , show]) => show)
                .map(([m, text]) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={mode === m}
                    onClick={() => setMode(m)}
                    className={cn("flex-1 rounded-lg px-3 py-1.5 font-medium transition", mode === m ? "bg-surface shadow-sm" : "text-muted hover:text-fg")}
                  >
                    {text}
                  </button>
                ))}
            </div>
          )}
          {mode === "figma" ? (
            <Field label="Figma flow" htmlFor="from" hint="Loupe copies its screens as steps. You can then add, reorder, rename and add states, personas and A/B tests. The numbers come along.">
              <select id="from" name="from" required className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm">
                {figmaFlows.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} · {f.file}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <>
              <Field label="Name" htmlFor="name">
                <Input id="name" name="name" required maxLength={120} placeholder="e.g. KYC" autoFocus />
              </Field>
              <Field label="Area" htmlFor="area" hint="Groups flows on the Flows page.">
                <Input id="area" name="area" list="flow-areas" maxLength={80} placeholder="e.g. Onboarding" />
                <datalist id="flow-areas">
                  {areas.map((a) => (
                    <option key={a} value={a} />
                  ))}
                </datalist>
              </Field>
              {mode === "screens" ? (
                <ScreenPicker screens={screens} />
              ) : (
              <Field
                label="Steps, one per line, in funnel order"
                htmlFor="steps"
                hint="Use the names in your sheet or dashboard so numbers match up. Next you can show a Figma screen for each step, and add error states, personas and A/B tests."
              >
                <textarea id="steps" name="steps" required rows={6} className={textarea} placeholder={"KYC intro\nPAN details\nAadhaar OTP\nSelfie\nKYC approved"} />
              </Field>
              )}
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => ref.current?.close()}>
              Cancel
            </Button>
            <SubmitButton pendingText="Creating…">{mode === "figma" ? "Make editable copy" : "Create flow"}</SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}

/**
 * Pick any imported Figma screens, in funnel order. Each becomes a step showing that frame;
 * step names start as the frame names and can be changed to match the numbers sheet.
 */
function ScreenPicker({ screens }: { screens: FigmaScreen[] }) {
  const [picked, setPicked] = useState<{ key: number; screen: FigmaScreen; name: string }[]>([]);
  const [query, setQuery] = useState("");
  const [nextKey, setNextKey] = useState(1);
  const q = query.trim().toLowerCase();
  // Group by file and page. A copy or branch of a file has the same name: number those apart.
  const fileLabel = new Map<string, string>();
  for (const s of screens) {
    if (fileLabel.has(s.sourceId)) continue;
    const n = [...fileLabel.keys()].filter((id) => screens.find((x) => x.sourceId === id)?.sourceName === s.sourceName).length;
    fileLabel.set(s.sourceId, n ? `${s.sourceName} (${n + 1})` : s.sourceName);
  }
  const groups = new Map<string, { label: string; list: FigmaScreen[] }>();
  for (const s of screens) {
    if (q && !`${s.name} ${s.pageName ?? ""} ${s.sourceName}`.toLowerCase().includes(q)) continue;
    const key = `${s.sourceId}\u0000${s.pageName ?? ""}`;
    const g = groups.get(key) ?? { label: `${fileLabel.get(s.sourceId)}${s.pageName ? ` · ${s.pageName}` : ""}`, list: [] };
    g.list.push(s);
    groups.set(key, g);
  }
  const add = (...list: FigmaScreen[]) => {
    setPicked((p) => [...p, ...list.map((screen, i) => ({ key: nextKey + i, screen, name: screen.name }))]);
    setNextKey((k) => k + list.length);
  };
  const move = (i: number, d: -1 | 1) =>
    setPicked((p) => {
      const j = i + d;
      if (j < 0 || j >= p.length) return p;
      const next = [...p];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const count = (id: string) => picked.filter((p) => p.screen.id === id).length;

  return (
    <div className="grid gap-3">
      <div>
        <div className="mb-1.5 text-sm font-medium">Screens from your Figma files</div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search frames, pages, sections…" className="pl-9" aria-label="Search screens" />
        </div>
        <div className="mt-2 max-h-72 overflow-y-auto rounded-xl border border-border px-2 pb-2">
          {groups.size === 0 && <p className="px-1 py-3 text-center text-sm text-muted">No screens match.</p>}
          {[...groups.entries()].map(([key, { label: g, list }]) => (
            <div key={key} className="mb-2 last:mb-0">
              <div className="sticky top-0 z-10 -mx-2 flex items-center gap-2 bg-surface px-3 pb-1.5 pt-1 text-xs font-medium text-muted">
                <span className="min-w-0 flex-1 truncate" title={g}>
                  {g}
                  {list.some((x) => x.position == null) && (
                    <span className="ml-1.5 font-normal text-warning">· sync this file in Files to get canvas order</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => add(...list)}
                  title="Add every screen here as steps, left to right as on the canvas"
                  className="shrink-0 rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-accent/10"
                >
                  Add all {list.length}
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                {list.map((s) => {
                  const n = count(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => add(s)}
                      title={`Add “${s.name}” as a step`}
                      className={cn("group relative rounded-xl p-1 text-left transition hover:bg-surface-2", n > 0 && "ring-2 ring-accent")}
                    >
                      <ScreenThumb name={s.thumbnailUrl ? s.name : ""} src={s.thumbnailUrl} className="aspect-[3/4] w-full rounded-lg" />
                      <div className="mt-1 truncate px-0.5 text-xs">{s.name}</div>
                      {n > 0 && (
                        <span className="absolute right-2 top-2 rounded-full bg-accent px-1.5 text-[10px] font-semibold text-white">{n}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1.5 text-sm font-medium">Steps, in funnel order</div>
        {picked.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-3 py-4 text-center text-sm text-muted">
            Click screens above in the order people see them, or Add all to take a whole section left to right. Prototype links aren&apos;t needed.
          </p>
        ) : (
          <ol className="grid gap-1.5">
            {picked.map((p, i) => (
              <li key={p.key} className="flex items-center gap-2 rounded-xl border border-border p-1.5">
                <span className="w-5 shrink-0 text-center text-xs text-muted">{i + 1}</span>
                <ScreenThumb name="" src={p.screen.thumbnailUrl} className="h-10 w-8 shrink-0 rounded-lg" />
                <input type="hidden" name="stepFrame" value={p.screen.id} />
                <Input
                  name="stepName"
                  value={p.name}
                  required
                  maxLength={120}
                  aria-label={`Step ${i + 1} name`}
                  onChange={(e) => setPicked((all) => all.map((x) => (x.key === p.key ? { ...x, name: e.target.value } : x)))}
                  className="h-8 flex-1"
                />
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="rounded-lg p-1 text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30" aria-label="Move up">
                  <ArrowUp className="size-4" />
                </button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === picked.length - 1} className="rounded-lg p-1 text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30" aria-label="Move down">
                  <ArrowDown className="size-4" />
                </button>
                <button type="button" onClick={() => setPicked((all) => all.filter((x) => x.key !== p.key))} className="rounded-lg p-1 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Remove step">
                  <X className="size-4" />
                </button>
              </li>
            ))}
          </ol>
        )}
        <p className="mt-1.5 text-xs text-muted">Rename steps to match your sheet or dashboard so numbers line up. You can add states, personas and A/B tests next.</p>
      </div>
    </div>
  );
}
