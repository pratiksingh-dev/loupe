import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, CalendarDays, FileSearch, Lightbulb, Pencil, PlayCircle, Route, Sparkles, Trash2, User } from "lucide-react";
import { api, ApiError, can, getMe, type Study, type StudySource } from "@/lib/api";
import { ButtonLink, Card } from "@/components/ui";
import { ConfirmSubmit } from "@/components/client";
import { ExternalIcon, fmtRange, sourceHref, sourceKindOf, SourceLink, StudyStatusBadge, StudyTypeBadge } from "@/components/research";
import { deleteStudyAction } from "../../actions";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Study" };

const SUGGESTION: Record<Study["suggestions"][number]["status"], { label: string; tone: string }> = {
  new: { label: "New", tone: "bg-surface-2 text-muted" },
  in_design: { label: "In design", tone: "bg-accent-soft text-accent" },
  shipped: { label: "Shipped", tone: "bg-success-soft text-success" },
  dropped: { label: "Dropped", tone: "bg-surface-2 text-muted line-through" },
};

function Section({ title, children, count }: { title: string; children: React.ReactNode; count?: number }) {
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-baseline gap-2 text-xs font-semibold uppercase tracking-wider text-muted">
        {title}
        {count != null && <span className="font-normal normal-case tracking-normal">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

export default async function StudyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let study: Study;
  try {
    study = (await api<{ study: Study }>(`/v1/studies/${id}`)).study;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  }
  const me = await getMe();
  const editor = can(me.workspace.role, "editor");
  const sourceById = new Map(study.sources.map((s) => [s.id, s]));
  const findingNo = new Map(study.findings.map((f, i) => [f.id, i + 1]));
  const range = fmtRange(study.startDate, study.endDate);
  const stepLinks = study.linkViews;

  return (
    <>
      <Link href="/research" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Research
      </Link>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_280px]">
        <article className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <StudyTypeBadge type={study.type} />
            <StudyStatusBadge status={study.status} />
            {study.isSample && <span className="text-[11px] text-muted">Sample study</span>}
          </div>
          <h1 className="mt-3 text-[28px] font-semibold leading-tight tracking-tight">{study.title}</h1>

          {study.objective && (
            <Section title="Objective">
              <p className="whitespace-pre-line text-[15px] leading-relaxed">{study.objective}</p>
            </Section>
          )}

          {study.process && (
            <Section title="Process">
              <p className="whitespace-pre-line text-[15px] leading-relaxed text-fg/85">{study.process}</p>
            </Section>
          )}

          <Section title="Data points" count={study.sources.length}>
            {study.sources.length === 0 ? (
              <p className="text-sm text-muted">No material linked yet.</p>
            ) : (
              <ul className="grid gap-2">
                {study.sources.map((s) => (
                  <SourceRow key={s.id} source={s} />
                ))}
              </ul>
            )}
          </Section>

          <Section title="Findings" count={study.findings.length}>
            {study.findings.length === 0 ? (
              <p className="text-sm text-muted">{study.status === "published" ? "No findings recorded." : "Findings will appear here as the study comes together."}</p>
            ) : (
              <ol className="grid gap-4">
                {study.findings.map((f, i) => {
                  const step = study.findingSteps[f.id];
                  const quotes = f.evidence.filter((e) => e.quote);
                  const refs = f.evidence.filter((e) => !e.quote);
                  return (
                    <li key={f.id} id={`finding-${i + 1}`} className="rounded-2xl border border-border bg-surface p-5">
                      <div className="flex gap-3">
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-sm font-semibold text-amber-700 dark:text-amber-300">
                          {i + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[15px] font-semibold leading-snug">{f.statement}</p>
                          {f.detail && <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-muted">{f.detail}</p>}

                          {quotes.map((e, qi) => {
                            const src = e.sourceId ? sourceById.get(e.sourceId) : undefined;
                            return (
                              <figure key={qi} className="mt-3 border-l-2 border-amber-400/70 pl-4">
                                <blockquote className="font-serif text-[15px] italic leading-relaxed text-fg/90">“{e.quote}”</blockquote>
                                <figcaption className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                                  <Evidence label={e.label} at={e.at} source={src} />
                                </figcaption>
                              </figure>
                            );
                          })}

                          {(refs.length > 0 || step) && (
                            <div className="mt-3 flex flex-wrap items-center gap-1.5">
                              {refs.map((e, ri) => {
                                const src = e.sourceId ? sourceById.get(e.sourceId) : undefined;
                                return (
                                  <span key={ri} className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs">
                                    <Evidence label={e.label} at={e.at} source={src} />
                                  </span>
                                );
                              })}
                              {step?.nodeId && (
                                <Link
                                  href={`/flows/${step.flowId}/steps/${step.nodeId}`}
                                  className="inline-flex items-center gap-1 rounded-lg bg-accent-soft px-2 py-1 text-xs font-medium text-accent hover:underline"
                                >
                                  <Route className="size-3.5" /> {step.flowName} → {step.nodeName}
                                </Link>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </Section>

          {study.suggestions.length > 0 && (
            <Section title="Suggestions" count={study.suggestions.length}>
              <ul className="grid gap-2">
                {study.suggestions.map((g) => (
                  <li key={g.id} className="flex items-start gap-3 rounded-xl border border-border bg-surface px-4 py-3">
                    <Sparkles className="mt-0.5 size-4 shrink-0 text-accent" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm">{g.text}</p>
                      {g.findingId && findingNo.has(g.findingId) && (
                        <a href={`#finding-${findingNo.get(g.findingId)}`} className="mt-0.5 inline-block text-xs text-muted hover:text-fg">
                          From finding {findingNo.get(g.findingId)}
                        </a>
                      )}
                    </div>
                    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", SUGGESTION[g.status].tone)}>{SUGGESTION[g.status].label}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {study.metrics.length > 0 && (
            <Section title="Associated data">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {study.metrics.map((m) => (
                  <div key={m.id} className="rounded-xl bg-surface-2 px-4 py-3">
                    <div className="text-xs text-muted">{m.label}</div>
                    <div className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{m.value}</div>
                    {m.note && <div className="mt-0.5 text-xs text-muted">{m.note}</div>}
                  </div>
                ))}
              </div>
            </Section>
          )}
        </article>

        <aside className="grid content-start gap-4 lg:sticky lg:top-8">
          {editor && (
            <div className="flex gap-2">
              <ButtonLink href={`/research/studies/${study.id}/edit`} className="flex-1">
                <Pencil className="size-4" /> Edit study
              </ButtonLink>
              <form action={deleteStudyAction}>
                <input type="hidden" name="id" value={study.id} />
                <ConfirmSubmit message={`Delete “${study.title}”? This can't be undone.`} variant="ghost" label={<Trash2 className="size-4" />} />
              </form>
            </div>
          )}
          <Card className="grid gap-4 p-5 text-sm">
            <Meta icon={<User className="size-4" />} label="Researcher">
              {study.researcher?.name ?? <span className="text-muted">Not assigned</span>}
            </Meta>
            <Meta icon={<CalendarDays className="size-4" />} label="When">
              {range ?? <span className="text-muted">Not set</span>}
            </Meta>
            {study.request && (
              <Meta icon={<FileSearch className="size-4" />} label="Requested">
                <Link href="/research/requests" className="hover:underline">
                  {study.request.requestedBy ? `${study.request.requestedBy}: ` : ""}“{study.request.question}”
                </Link>
              </Meta>
            )}
            <Meta icon={<Route className="size-4" />} label="About">
              {stepLinks.length === 0 && !study.featureName ? (
                <span className="text-muted">No flow linked</span>
              ) : (
                <ul className="grid gap-1">
                  {study.featureName && <li>New feature: {study.featureName}</li>}
                  {stepLinks.map((l, i) => (
                    <li key={i}>
                      <Link href={l.nodeId ? `/flows/${l.flowId}/steps/${l.nodeId}` : `/flows/${l.flowId}`} className="inline-flex items-center gap-1 hover:text-accent">
                        {l.flowName}
                        {l.nodeName && (
                          <>
                            <ArrowRight className="size-3 text-muted" /> {l.nodeName}
                          </>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Meta>
            <Meta icon={<Lightbulb className="size-4" />} label="Outcome">
              {study.findings.length} finding{study.findings.length === 1 ? "" : "s"} · {study.suggestions.filter((g) => g.status === "shipped").length} of{" "}
              {study.suggestions.length} suggestions shipped
            </Meta>
          </Card>
        </aside>
      </div>
    </>
  );
}

function Meta({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 text-muted">{icon}</span>
      <div className="min-w-0">
        <div className="text-xs text-muted">{label}</div>
        <div className="mt-0.5">{children}</div>
      </div>
    </div>
  );
}

function SourceRow({ source }: { source: StudySource }) {
  const kind = sourceKindOf(source.kind);
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-2">
        <kind.icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{source.title}</div>
        <div className="truncate text-xs text-muted">{[kind.label, source.note].filter(Boolean).join(" · ")}</div>
      </div>
      {source.url ? (
        <a href={source.url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-accent hover:underline">
          {kind.open} <ExternalIcon />
        </a>
      ) : (
        <span className="shrink-0 text-xs text-muted">No link</span>
      )}
    </li>
  );
}

function Evidence({ label, at, source }: { label: string | null; at: string | null; source: StudySource | undefined }) {
  const kind = source ? sourceKindOf(source.kind) : null;
  const playable = source && (source.kind === "video" || source.kind === "audio") && at;
  const text = [label, at ? `at ${at}` : null].filter(Boolean).join(" ") || source?.title || "Source";
  return (
    <SourceLink source={source} at={at} className={cn("inline-flex items-center gap-1", sourceHref(source, at) && "text-accent")}>
      {playable ? <PlayCircle className="size-3.5" /> : kind ? <kind.icon className="size-3.5" /> : null}
      <span>{text}</span>
      {source && <span className="text-muted">· {source.title}</span>}
    </SourceLink>
  );
}
