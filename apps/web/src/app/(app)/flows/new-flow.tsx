"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button, Field, Input } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { cn } from "@/lib/utils";
import { createFlowAction } from "../product-actions";

const textarea =
  "w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm leading-6 text-fg outline-none transition placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent/15";

/**
 * "New flow": list a production journey's steps (the way the team already tracks it as a funnel),
 * or start from a Figma prototype flow and keep editing it in Loupe.
 */
export function NewFlowButton({
  figmaFlows,
  areas,
  open: initiallyOpen = false,
  label = "New flow",
}: {
  figmaFlows: { id: string; name: string; file: string }[];
  areas: string[];
  open?: boolean;
  label?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"blank" | "figma">("blank");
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
        className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-[var(--radius-card)] border border-border bg-surface p-0 text-fg shadow-[var(--shadow-pop)] backdrop:bg-black/40"
        onClick={(e) => e.target === ref.current && ref.current?.close()}
      >
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <h2 className="text-base font-semibold">New flow</h2>
          <button type="button" onClick={() => ref.current?.close()} className="rounded-lg p-1 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        <form action={createFlowAction} className="grid gap-5 px-6 py-5">
          {figmaFlows.length > 0 && (
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1 text-sm" role="tablist">
              {(
                [
                  ["blank", "List the steps"],
                  ["figma", "Start from a Figma flow"],
                ] as const
              ).map(([m, text]) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  onClick={() => setMode(m)}
                  className={cn("rounded-lg px-3 py-1.5 font-medium transition", mode === m ? "bg-surface shadow-sm" : "text-muted hover:text-fg")}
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
              <Field
                label="Steps, one per line, in funnel order"
                htmlFor="steps"
                hint="Use the names in your sheet or dashboard so numbers match up. Next you can show a Figma screen for each step, and add error states, personas and A/B tests."
              >
                <textarea id="steps" name="steps" required rows={6} className={textarea} placeholder={"KYC intro\nPAN details\nAadhaar OTP\nSelfie\nKYC approved"} />
              </Field>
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
