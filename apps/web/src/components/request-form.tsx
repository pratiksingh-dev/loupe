"use client";

import { useState } from "react";
import type { StepChoice } from "@/lib/api";
import { createRequestAction } from "@/app/(app)/research/actions";
import { Input, Label } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { cn } from "@/lib/utils";

const TYPES = [
  { id: "usability", label: "Usability test", hint: "Watch people use a flow or prototype" },
  { id: "interviews", label: "User interviews", hint: "Understand needs, reasons and context" },
  { id: "benchmarking", label: "Benchmarking", hint: "See how other products do it" },
  { id: "survey", label: "Survey", hint: "Hear from many people at once" },
  { id: "field_visit", label: "Field visit", hint: "See it happen in real life" },
  { id: "not_sure", label: "Not sure", hint: "The research team will suggest a method" },
];
const area = "w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm outline-none placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent/15";

export function RequestForm({ steps, flowId: initialFlow }: { steps: StepChoice[]; flowId?: string }) {
  const flows = [...new Map(steps.map((s) => [s.flowId, s.flowName])).entries()];
  const [about, setAbout] = useState<"flow" | "feature">(flows.length ? "flow" : "feature");
  const [flowId, setFlowId] = useState(initialFlow ?? flows[0]?.[0] ?? "");
  const [type, setType] = useState("usability");
  return (
    <form action={createRequestAction} className="grid gap-6">
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">What kind of research?</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {TYPES.map((t) => (
            <label key={t.id} className={cn("cursor-pointer rounded-xl border p-3 transition", type === t.id ? "border-accent bg-accent-soft/60" : "border-border hover:bg-surface-2")}>
              <input type="radio" name="type" value={t.id} checked={type === t.id} onChange={() => setType(t.id)} className="sr-only" />
              <div className="text-sm font-medium">{t.label}</div>
              <div className="mt-0.5 text-xs text-muted">{t.hint}</div>
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <Label htmlFor="question">What do you want to find out?</Label>
        <textarea id="question" name="question" required maxLength={500} rows={2} className={area} placeholder="Why do self-employed people drop at Employment?" />
      </div>
      <div>
        <Label htmlFor="decision">What decision will it help you make?</Label>
        <textarea id="decision" name="decision" maxLength={1000} rows={2} className={area} placeholder="Whether to redesign the income question this quarter" />
      </div>

      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">What is it about?</legend>
        <div className="mb-3 inline-flex rounded-xl border border-border p-1 text-sm">
          {(["flow", "feature"] as const).map((a) => (
            <label key={a} className={cn("cursor-pointer rounded-lg px-3 py-1.5", about === a ? "bg-surface-2 font-medium" : "text-muted")}>
              <input type="radio" name="about" value={a} checked={about === a} onChange={() => setAbout(a)} className="sr-only" />
              {a === "flow" ? "An existing flow" : "A new feature"}
            </label>
          ))}
        </div>
        {about === "flow" ? (
          flows.length === 0 ? (
            <p className="text-sm text-muted">There are no flows yet — describe it as a new feature instead.</p>
          ) : (
            <div className="grid gap-3">
              <select name="flowId" value={flowId} onChange={(e) => setFlowId(e.target.value)} aria-label="Flow" className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm sm:w-80">
                {flows.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <div>
                <div className="mb-1.5 text-xs text-muted">Which steps? (optional)</div>
                <div className="flex flex-wrap gap-1.5">
                  {steps
                    .filter((s) => s.flowId === flowId)
                    .map((s) => (
                      <label key={s.nodeId} className="cursor-pointer">
                        <input type="checkbox" name="nodeIds" value={s.nodeId} className="peer sr-only" />
                        <span className="inline-block rounded-full border border-border px-2.5 py-1 text-xs peer-checked:border-accent/40 peer-checked:bg-accent-soft peer-checked:text-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent/40">
                          {s.name}
                        </span>
                      </label>
                    ))}
                </div>
              </div>
            </div>
          )
        ) : (
          <Input name="featureName" maxLength={120} placeholder="e.g. Co-applicant loans" aria-label="Feature name" required />
        )}
      </fieldset>

      <div>
        <Label htmlFor="context">Anything the researcher should know?</Label>
        <textarea id="context" name="context" maxLength={3000} rows={3} className={area} placeholder="Links to the design, data you've seen, people to talk to…" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="neededBy">Needed by</Label>
          <Input id="neededBy" name="neededBy" type="date" />
        </div>
        <div>
          <Label htmlFor="priority">Priority</Label>
          <select id="priority" name="priority" defaultValue="normal" className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm">
            <option value="low">Low — when there's time</option>
            <option value="normal">Normal</option>
            <option value="high">High — blocks a decision</option>
          </select>
        </div>
      </div>

      <div className="flex justify-end">
        <SubmitButton pendingText="Sending…">Send request</SubmitButton>
      </div>
    </form>
  );
}
