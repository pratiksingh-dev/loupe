"use client";

import { useMemo, useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Loader2, Plus, Sparkles, Trash2, X } from "lucide-react";
import type { ResearchOptions, SourceKind, StudyStatus, StudyType } from "@/lib/api";
import { draftFindingsAction, saveStudyAction } from "@/app/(app)/research/actions";
import { Button, Input, Label } from "@/components/ui";
import { cn } from "@/lib/utils";

/* Plain lists so this file stays client-only (research.tsx holds icons for server pages). */
const TYPES: { id: StudyType; label: string }[] = [
  { id: "interviews", label: "User interviews" },
  { id: "usability", label: "Usability test" },
  { id: "benchmarking", label: "Benchmarking" },
  { id: "survey", label: "Survey / NPS" },
  { id: "field_visit", label: "Field visit" },
  { id: "analytics", label: "Data deep-dive" },
  { id: "other", label: "Other research" },
];
const KINDS: { id: SourceKind; label: string }[] = [
  { id: "video", label: "Video" },
  { id: "audio", label: "Audio" },
  { id: "figjam", label: "FigJam board" },
  { id: "sheet", label: "Sheet" },
  { id: "doc", label: "Document" },
  { id: "slides", label: "Slides" },
  { id: "link", label: "Link" },
  { id: "other", label: "Other" },
];

type Evidence = { sourceId: string | null; label: string; at: string; quote: string };
type Finding = { id: string; statement: string; detail: string; nodeId: string | null; evidence: Evidence[] };
type Source = { id: string; kind: SourceKind; title: string; url: string; note: string };
type Suggestion = { id: string; text: string; findingId: string | null; status: "new" | "in_design" | "shipped" | "dropped" };
type Metric = { id: string; label: string; value: string; note: string };

interface StudyDraft {
  title: string;
  type: StudyType;
  status: StudyStatus;
  objective: string;
  process: string;
  researcherId: string | null;
  startDate: string;
  endDate: string;
  featureName: string;
  links: { flowId: string; nodeId: string | null }[];
  sources: Source[];
  findings: Finding[];
  suggestions: Suggestion[];
  metrics: Metric[];
}

export type StudyIn = {
  title: string;
  type: StudyType;
  status: StudyStatus;
  objective: string | null;
  process: string | null;
  researcherId: string | null;
  startDate: string | null;
  endDate: string | null;
  featureName: string | null;
  links: { flowId: string; nodeId: string | null }[];
  sources: { id: string; kind: SourceKind; title: string; url: string | null; note: string | null }[];
  findings: { id: string; statement: string; detail: string | null; nodeId: string | null; evidence: { sourceId: string | null; label: string | null; at: string | null; quote: string | null }[] }[];
  suggestions: Suggestion[];
  metrics: { id: string; label: string; value: string; note: string | null }[];
};

function toDraft(s: StudyIn): StudyDraft {
  return {
    title: s.title,
    type: s.type,
    status: s.status,
    objective: s.objective ?? "",
    process: s.process ?? "",
    researcherId: s.researcherId,
    startDate: s.startDate ?? "",
    endDate: s.endDate ?? "",
    featureName: s.featureName ?? "",
    links: s.links,
    sources: s.sources.map((x) => ({ ...x, url: x.url ?? "", note: x.note ?? "" })),
    findings: s.findings.map((f) => ({
      id: f.id,
      statement: f.statement,
      detail: f.detail ?? "",
      nodeId: f.nodeId,
      evidence: f.evidence.map((e) => ({ sourceId: e.sourceId, label: e.label ?? "", at: e.at ?? "", quote: e.quote ?? "" })),
    })),
    suggestions: s.suggestions,
    metrics: s.metrics.map((m) => ({ ...m, note: m.note ?? "" })),
  };
}

const uid = () => crypto.randomUUID();
const area = "w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm outline-none placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent/15";
const select = "h-10 rounded-xl border border-border bg-surface px-3 text-sm";

export function StudyEditor({ id, initial, options }: { id: string | null; initial: StudyIn; options: ResearchOptions }) {
  const [s, setS] = useState(() => toDraft(initial));
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const set = <K extends keyof StudyDraft>(k: K, v: StudyDraft[K]) => setS((p) => ({ ...p, [k]: v }));

  const flows = useMemo(() => [...new Map(options.steps.map((x) => [x.flowId, x.flowName])).entries()].map(([fid, name]) => ({ id: fid, name })), [options.steps]);
  const stepById = useMemo(() => new Map(options.steps.map((x) => [x.nodeId, x])), [options.steps]);
  const linkedFlowIds = [...new Set(s.links.map((l) => l.flowId))];
  const stepsForFindings = options.steps.filter((x) => !linkedFlowIds.length || linkedFlowIds.includes(x.flowId));

  function save() {
    setError(null);
    const findings = s.findings.map((f) => ({
      id: f.id,
      statement: f.statement,
      detail: f.detail || null,
      flowId: f.nodeId ? stepById.get(f.nodeId)?.flowId ?? null : null,
      nodeId: f.nodeId,
      evidence: f.evidence.map((e) => ({ sourceId: e.sourceId, label: e.label || null, at: e.at || null, quote: e.quote || null })),
    }));
    start(async () => {
      const res = await saveStudyAction(id, {
        ...s,
        objective: s.objective || null,
        process: s.process || null,
        startDate: s.startDate || null,
        endDate: s.endDate || null,
        featureName: s.featureName || null,
        sources: s.sources.map((x) => ({ ...x, url: x.url || null, note: x.note || null })),
        findings,
        metrics: s.metrics.map((m) => ({ ...m, note: m.note || null })),
      });
      if (res && "error" in res) setError(res.error);
    });
  }

  /* ---- row helpers ---- */
  const patchRow = <K extends "sources" | "findings" | "suggestions" | "metrics">(k: K, i: number, patch: Partial<StudyDraft[K][number]>) =>
    setS((p) => ({ ...p, [k]: p[k].map((row, j) => (j === i ? { ...row, ...patch } : row)) }));
  const removeRow = (k: "sources" | "findings" | "suggestions" | "metrics", i: number) => setS((p) => ({ ...p, [k]: p[k].filter((_, j) => j !== i) }));
  const moveRow = (k: "findings" | "suggestions", i: number, d: -1 | 1) =>
    setS((p) => {
      const rows = [...p[k]] as unknown[];
      const j = i + d;
      if (j < 0 || j >= rows.length) return p;
      [rows[i], rows[j]] = [rows[j], rows[i]];
      return { ...p, [k]: rows };
    });

  return (
    <div className="grid gap-6 pb-24">
      <Block title="The basics">
        <div className="grid gap-4">
          <div>
            <Label htmlFor="title">Title</Label>
            <Input id="title" value={s.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. KYC flow usability, round 2" />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <Label htmlFor="type">Kind of research</Label>
              <select id="type" className={cn(select, "w-full")} value={s.type} onChange={(e) => set("type", e.target.value as StudyType)}>
                {TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="status">Status</Label>
              <select id="status" className={cn(select, "w-full")} value={s.status} onChange={(e) => set("status", e.target.value as StudyStatus)}>
                <option value="planned">Planned</option>
                <option value="in_progress">In progress</option>
                <option value="published">Published</option>
              </select>
            </div>
            <div>
              <Label htmlFor="researcher">Researcher</Label>
              <select id="researcher" className={cn(select, "w-full")} value={s.researcherId ?? ""} onChange={(e) => set("researcherId", e.target.value || null)}>
                <option value="">Not assigned</option>
                {options.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="start">Started</Label>
              <Input id="start" type="date" value={s.startDate} onChange={(e) => set("startDate", e.target.value)} />
            </div>
            <div>
              <Label htmlFor="end">Finished</Label>
              <Input id="end" type="date" value={s.endDate} onChange={(e) => set("endDate", e.target.value)} />
            </div>
          </div>
        </div>
      </Block>

      <Block title="What it's about" hint="The flows and steps this study looked at, or a new feature that doesn't have a flow yet.">
        <div className="grid gap-3">
          {linkedFlowIds.map((fid) => {
            const flowSteps = options.steps.filter((x) => x.flowId === fid);
            const chosen = new Set(s.links.filter((l) => l.flowId === fid && l.nodeId).map((l) => l.nodeId));
            const toggle = (nodeId: string) =>
              set(
                "links",
                chosen.has(nodeId)
                  ? (() => {
                      const rest = s.links.filter((l) => l.nodeId !== nodeId);
                      return rest.some((l) => l.flowId === fid) ? rest : [...rest, { flowId: fid, nodeId: null }];
                    })()
                  : [...s.links.filter((l) => !(l.flowId === fid && !l.nodeId)), { flowId: fid, nodeId }],
              );
            return (
              <div key={fid} className="rounded-xl border border-border p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium">{flows.find((f) => f.id === fid)?.name ?? "Flow"}</span>
                  <button type="button" onClick={() => set("links", s.links.filter((l) => l.flowId !== fid))} className="text-muted hover:text-fg" aria-label="Remove flow">
                    <X className="size-4" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {flowSteps.map((x) => (
                    <button
                      key={x.nodeId}
                      type="button"
                      onClick={() => toggle(x.nodeId)}
                      className={cn("rounded-full border px-2.5 py-1 text-xs", chosen.has(x.nodeId) ? "border-accent/40 bg-accent-soft text-accent" : "border-border hover:bg-surface-2")}
                    >
                      {x.name}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-muted">{chosen.size ? `${chosen.size} step${chosen.size === 1 ? "" : "s"} chosen` : "The whole flow — pick steps to be more specific."}</p>
              </div>
            );
          })}
          <div className="flex flex-wrap gap-3">
            {flows.filter((f) => !linkedFlowIds.includes(f.id)).length > 0 && (
              <select
                aria-label="Add a flow"
                className={select}
                value=""
                onChange={(e) => e.target.value && set("links", [...s.links, { flowId: e.target.value, nodeId: null }])}
              >
                <option value="">+ Add a flow…</option>
                {flows
                  .filter((f) => !linkedFlowIds.includes(f.id))
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </select>
            )}
            <Input className="max-w-xs" value={s.featureName} onChange={(e) => set("featureName", e.target.value)} placeholder="Or a new feature, e.g. Co-applicant loans" aria-label="New feature" />
          </div>
        </div>
      </Block>

      <Block title="Objective" hint="What did you set out to learn, and what decision does it inform?">
        <textarea className={area} rows={3} value={s.objective} onChange={(e) => set("objective", e.target.value)} placeholder="Understand why so many people leave at PAN upload…" />
      </Block>

      <Block title="Process" hint="Method, who took part, how many, how long.">
        <textarea className={area} rows={3} value={s.process} onChange={(e) => set("process", e.target.value)} placeholder="Moderated usability test, 8 participants (5 salaried, 3 self-employed), 45-minute remote sessions…" />
      </Block>

      <Block title="Data points" hint="Links to the real material: recordings, FigJam boards, sheets, docs. Findings can point back to these.">
        <div className="grid gap-2">
          {s.sources.map((src, i) => (
            <div key={src.id} className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-[140px_1fr_1fr_auto]">
              <select aria-label="Kind" className={select} value={src.kind} onChange={(e) => patchRow("sources", i, { kind: e.target.value as SourceKind })}>
                {KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
              <Input aria-label="Title" value={src.title} onChange={(e) => patchRow("sources", i, { title: e.target.value })} placeholder="Session recordings P1–P8" />
              <Input aria-label="Link" value={src.url} onChange={(e) => patchRow("sources", i, { url: e.target.value })} placeholder="https://drive.google.com/…" />
              <button type="button" onClick={() => removeRow("sources", i)} className="justify-self-end text-muted hover:text-danger" aria-label="Remove data point">
                <Trash2 className="size-4" />
              </button>
              <Input aria-label="Note" className="sm:col-span-3 sm:col-start-2" value={src.note} onChange={(e) => patchRow("sources", i, { note: e.target.value })} placeholder="Note, e.g. 8 videos · 5h 40m" />
            </div>
          ))}
          <AddButton onClick={() => set("sources", [...s.sources, { id: uid(), kind: "video", title: "", url: "", note: "" }])}>Add a data point</AddButton>
        </div>
      </Block>

      {options.ai && <AiDraft flowIds={linkedFlowIds} onDraft={(f, g) => setS((p) => ({ ...p, findings: [...p.findings, ...f], suggestions: [...p.suggestions, ...g] }))} />}

      <Block title="Findings" hint="One clear statement each. Back it with a quote or a pointer to the source — a timestamp, a participant, a board cluster.">
        <div className="grid gap-3">
          {s.findings.map((f, i) => (
            <div key={f.id} className="rounded-xl border border-border p-4">
              <div className="flex items-start gap-2">
                <span className="mt-2 flex size-6 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-xs font-semibold text-amber-700 dark:text-amber-300">{i + 1}</span>
                <textarea className={cn(area, "font-medium")} rows={2} value={f.statement} onChange={(e) => patchRow("findings", i, { statement: e.target.value })} placeholder="What did you find?" aria-label={`Finding ${i + 1}`} />
                <RowTools onUp={() => moveRow("findings", i, -1)} onDown={() => moveRow("findings", i, 1)} onRemove={() => removeRow("findings", i)} />
              </div>
              <div className="ml-8 mt-2 grid gap-2">
                <textarea className={area} rows={2} value={f.detail} onChange={(e) => patchRow("findings", i, { detail: e.target.value })} placeholder="More detail (optional)" aria-label="Detail" />
                <select aria-label="Step" className={cn(select, "w-full sm:w-80")} value={f.nodeId ?? ""} onChange={(e) => patchRow("findings", i, { nodeId: e.target.value || null })}>
                  <option value="">Not about one step</option>
                  {stepsForFindings.map((x) => (
                    <option key={x.nodeId} value={x.nodeId}>
                      {x.flowName} → {x.name}
                    </option>
                  ))}
                </select>
                <div className="grid gap-2">
                  {f.evidence.map((e, ei) => {
                    const patchEv = (p: Partial<Evidence>) => patchRow("findings", i, { evidence: f.evidence.map((x, k) => (k === ei ? { ...x, ...p } : x)) });
                    return (
                      <div key={ei} className="grid gap-2 rounded-lg bg-surface-2 p-2.5 sm:grid-cols-[1fr_110px_90px_auto]">
                        <select aria-label="Source" className={cn(select, "h-9")} value={e.sourceId ?? ""} onChange={(ev) => patchEv({ sourceId: ev.target.value || null })}>
                          <option value="">Which data point?</option>
                          {s.sources.map((src) => (
                            <option key={src.id} value={src.id}>
                              {src.title || KINDS.find((k) => k.id === src.kind)?.label}
                            </option>
                          ))}
                        </select>
                        <Input className="h-9" aria-label="Who or where" value={e.label} onChange={(ev) => patchEv({ label: ev.target.value })} placeholder="P4" />
                        <Input className="h-9" aria-label="Time" value={e.at} onChange={(ev) => patchEv({ at: ev.target.value })} placeholder="14:32" />
                        <button type="button" onClick={() => patchRow("findings", i, { evidence: f.evidence.filter((_, k) => k !== ei) })} className="justify-self-end text-muted hover:text-danger" aria-label="Remove evidence">
                          <X className="size-4" />
                        </button>
                        <textarea className={cn(area, "sm:col-span-4")} rows={2} value={e.quote} onChange={(ev) => patchEv({ quote: ev.target.value })} placeholder="Quote, word for word (optional)" aria-label="Quote" />
                      </div>
                    );
                  })}
                  <AddButton small onClick={() => patchRow("findings", i, { evidence: [...f.evidence, { sourceId: s.sources[0]?.id ?? null, label: "", at: "", quote: "" }] })}>
                    Add a quote or source
                  </AddButton>
                </div>
              </div>
            </div>
          ))}
          <AddButton onClick={() => set("findings", [...s.findings, { id: uid(), statement: "", detail: "", nodeId: null, evidence: [] }])}>Add a finding</AddButton>
        </div>
      </Block>

      <Block title="Suggestions" hint="What should change, and which finding it comes from. Keep the status up to date as design picks it up.">
        <div className="grid gap-2">
          {s.suggestions.map((g, i) => (
            <div key={g.id} className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-[1fr_170px_130px_auto]">
              <Input aria-label="Suggestion" value={g.text} onChange={(e) => patchRow("suggestions", i, { text: e.target.value })} placeholder="Say exactly why the upload failed" />
              <select aria-label="From finding" className={select} value={g.findingId ?? ""} onChange={(e) => patchRow("suggestions", i, { findingId: e.target.value || null })}>
                <option value="">No finding</option>
                {s.findings.map((f, fi) => (
                  <option key={f.id} value={f.id}>
                    From finding {fi + 1}
                  </option>
                ))}
              </select>
              <select aria-label="Status" className={select} value={g.status} onChange={(e) => patchRow("suggestions", i, { status: e.target.value as Suggestion["status"] })}>
                <option value="new">New</option>
                <option value="in_design">In design</option>
                <option value="shipped">Shipped</option>
                <option value="dropped">Dropped</option>
              </select>
              <RowTools onUp={() => moveRow("suggestions", i, -1)} onDown={() => moveRow("suggestions", i, 1)} onRemove={() => removeRow("suggestions", i)} />
            </div>
          ))}
          <AddButton onClick={() => set("suggestions", [...s.suggestions, { id: uid(), text: "", findingId: null, status: "new" }])}>Add a suggestion</AddButton>
        </div>
      </Block>

      <Block title="Associated data" hint="Numbers that give context: drop-off, task success, NPS, rage clicks — with where they come from.">
        <div className="grid gap-2">
          {s.metrics.map((m, i) => (
            <div key={m.id} className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-[1fr_120px_1fr_auto]">
              <Input aria-label="Label" value={m.label} onChange={(e) => patchRow("metrics", i, { label: e.target.value })} placeholder="Drop-off at Upload PAN" />
              <Input aria-label="Value" value={m.value} onChange={(e) => patchRow("metrics", i, { value: e.target.value })} placeholder="38%" />
              <Input aria-label="Source" value={m.note} onChange={(e) => patchRow("metrics", i, { note: e.target.value })} placeholder="Funnel sheet, last month" />
              <button type="button" onClick={() => removeRow("metrics", i)} className="justify-self-end text-muted hover:text-danger" aria-label="Remove number">
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          <AddButton onClick={() => set("metrics", [...s.metrics, { id: uid(), label: "", value: "", note: "" }])}>Add a number</AddButton>
        </div>
      </Block>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-end gap-3 px-6 py-3">
          {error && <p className="mr-auto text-sm text-danger" role="alert">{error}</p>}
          <Button type="button" onClick={save} disabled={saving}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            {saving ? "Saving…" : id ? "Save changes" : "Create study"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function AiDraft({ flowIds, onDraft }: { flowIds: string[]; onDraft: (f: Finding[], g: Suggestion[]) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<{ tone: "error" | "ok"; text: string } | null>(null);
  const [busy, start] = useTransition();
  function draft() {
    setMsg(null);
    start(async () => {
      const res = await draftFindingsAction(text, flowIds);
      if (!res.ok) return setMsg({ tone: "error", text: res.error });
      const findings: Finding[] = res.findings.map((f) => ({
        id: uid(),
        statement: f.statement,
        detail: f.detail ?? "",
        nodeId: f.nodeId,
        evidence: f.quotes.map((q) => ({ sourceId: null, label: q.speaker ?? "", at: q.at ?? "", quote: q.quote })),
      }));
      const suggestions: Suggestion[] = res.suggestions.map((g) => ({ id: uid(), text: g.text, findingId: g.finding != null ? findings[g.finding]?.id ?? null : null, status: "new" }));
      onDraft(findings, suggestions);
      setMsg({ tone: "ok", text: `Added ${findings.length} draft finding${findings.length === 1 ? "" : "s"} and ${suggestions.length} suggestion${suggestions.length === 1 ? "" : "s"} below. Check each one and pick the data point for its quotes.` });
    });
  }
  return (
    <section className="rounded-2xl border border-accent/30 bg-accent-soft/40 p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles className="size-4 text-accent" /> Draft findings with AI
          </h2>
          <p className="mt-0.5 text-xs text-muted">Paste notes or a transcript. You get draft findings with word-for-word quotes to check and edit — quotes that aren&apos;t in your text are thrown away.</p>
        </div>
        {!open && (
          <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}>
            Paste material
          </Button>
        )}
      </div>
      {open && (
        <div className="mt-3 grid gap-2">
          <textarea className={area} rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={"P4 (14:32): It just said upload failed. I tried three times…\nP7 (08:15): What's wrong with it?…"} aria-label="Material to draft from" />
          <div className="flex items-center gap-3">
            <Button type="button" size="sm" onClick={draft} disabled={busy || text.trim().length < 40}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {busy ? "Reading…" : "Draft findings"}
            </Button>
            <span className="text-xs text-muted">{text.length.toLocaleString()} / 20,000 characters</span>
          </div>
          {msg && <p className={cn("text-sm", msg.tone === "error" ? "text-danger" : "text-success")}>{msg.text}</p>}
        </div>
      )}
    </section>
  );
}

function Block({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function AddButton({ onClick, children, small }: { onClick: () => void; children: React.ReactNode; small?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={cn("inline-flex w-fit items-center gap-1.5 rounded-lg font-medium text-accent hover:bg-accent-soft", small ? "px-2 py-1 text-xs" : "px-2.5 py-1.5 text-sm")}>
      <Plus className={small ? "size-3.5" : "size-4"} /> {children}
    </button>
  );
}

function RowTools({ onUp, onDown, onRemove }: { onUp: () => void; onDown: () => void; onRemove: () => void }) {
  return (
    <div className="flex shrink-0 items-start gap-0.5 text-muted">
      <button type="button" onClick={onUp} className="rounded p-1 hover:bg-surface-2 hover:text-fg" aria-label="Move up">
        <ArrowUp className="size-4" />
      </button>
      <button type="button" onClick={onDown} className="rounded p-1 hover:bg-surface-2 hover:text-fg" aria-label="Move down">
        <ArrowDown className="size-4" />
      </button>
      <button type="button" onClick={onRemove} className="rounded p-1 hover:bg-surface-2 hover:text-danger" aria-label="Remove">
        <Trash2 className="size-4" />
      </button>
    </div>
  );
}
