import Link from "next/link";
import type { ReactNode } from "react";
import {
  BarChart3,
  ClipboardList,
  ExternalLink,
  File,
  FileText,
  FlaskConical,
  Link2,
  MapPin,
  Mic,
  MousePointerClick,
  Presentation,
  Scale,
  Sheet,
  StickyNote,
  Users,
  Video,
  type LucideIcon,
} from "lucide-react";
import type { RequestStatus, RequestType, SourceKind, StudySource, StudyStatus, StudyType } from "@/lib/api";
import { cn } from "@/lib/utils";

export const STUDY_TYPES: { id: StudyType; label: string; icon: LucideIcon; tone: string }[] = [
  { id: "interviews", label: "User interviews", icon: Users, tone: "bg-violet-500/10 text-violet-700 dark:text-violet-300" },
  { id: "usability", label: "Usability test", icon: MousePointerClick, tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300" },
  { id: "benchmarking", label: "Benchmarking", icon: Scale, tone: "bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  { id: "survey", label: "Survey / NPS", icon: ClipboardList, tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  { id: "field_visit", label: "Field visit", icon: MapPin, tone: "bg-rose-500/10 text-rose-700 dark:text-rose-300" },
  { id: "analytics", label: "Data deep-dive", icon: BarChart3, tone: "bg-teal-500/10 text-teal-700 dark:text-teal-300" },
  { id: "other", label: "Other research", icon: FlaskConical, tone: "bg-zinc-500/10 text-zinc-700 dark:text-zinc-300" },
];
export const studyTypeOf = (t: StudyType) => STUDY_TYPES.find((x) => x.id === t) ?? STUDY_TYPES.at(-1)!;

export function StudyTypeBadge({ type, className }: { type: StudyType; className?: string }) {
  const t = studyTypeOf(type);
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", t.tone, className)}>
      <t.icon className="size-3" /> {t.label}
    </span>
  );
}

const STATUS: Record<StudyStatus, { label: string; tone: string }> = {
  planned: { label: "Planned", tone: "bg-surface-2 text-muted" },
  in_progress: { label: "In progress", tone: "bg-accent-soft text-accent" },
  published: { label: "Published", tone: "bg-success-soft text-success" },
};
export function StudyStatusBadge({ status }: { status: StudyStatus }) {
  return <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS[status].tone)}>{STATUS[status].label}</span>;
}

export const SOURCE_KINDS: { id: SourceKind; label: string; icon: LucideIcon; open: string }[] = [
  { id: "video", label: "Video", icon: Video, open: "Watch" },
  { id: "audio", label: "Audio", icon: Mic, open: "Listen" },
  { id: "figjam", label: "FigJam board", icon: StickyNote, open: "Open board" },
  { id: "sheet", label: "Sheet", icon: Sheet, open: "Open sheet" },
  { id: "doc", label: "Document", icon: FileText, open: "Open doc" },
  { id: "slides", label: "Slides", icon: Presentation, open: "Open slides" },
  { id: "link", label: "Link", icon: Link2, open: "Open" },
  { id: "other", label: "Other", icon: File, open: "Open" },
];
export const sourceKindOf = (k: SourceKind) => SOURCE_KINDS.find((x) => x.id === k) ?? SOURCE_KINDS.at(-1)!;

/** "14:32" → seconds; null if it isn't a timestamp. */
function seconds(at: string | null) {
  const m = at?.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/** Link to a source, jumping to the moment when the host supports it (YouTube, Loom, Drive video). */
export function sourceHref(source: StudySource | undefined, at: string | null = null) {
  if (!source?.url) return null;
  const t = seconds(at);
  if (t == null) return source.url;
  try {
    const u = new URL(source.url);
    if (/youtube\.com|youtu\.be/.test(u.hostname)) u.searchParams.set("t", `${t}s`);
    else if (/loom\.com/.test(u.hostname)) u.searchParams.set("t", String(t));
    else if (/drive\.google\.com/.test(u.hostname)) u.searchParams.set("t", String(t));
    else return source.url;
    return u.toString();
  } catch {
    return source.url;
  }
}

export function SourceLink({ source, at, children, className }: { source: StudySource | undefined; at?: string | null; children: ReactNode; className?: string }) {
  const href = sourceHref(source, at ?? null);
  if (!href) return <span className={className}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn("hover:underline", className)}>
      {children}
    </a>
  );
}

export function ResearchTabs({ active, counts }: { active: "studies" | "requests" | "notes"; counts?: { studies?: number; requests?: number } }) {
  const tabs = [
    { id: "studies", label: "Studies", href: "/research", count: counts?.studies },
    { id: "requests", label: "Requests", href: "/research/requests", count: counts?.requests },
    { id: "notes", label: "Quick notes", href: "/research/notes", count: undefined },
  ] as const;
  return (
    <nav className="mb-6 flex gap-1 border-b border-border" aria-label="Research">
      {tabs.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={active === t.id ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 text-sm",
            active === t.id ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg",
          )}
        >
          {t.label}
          {t.count != null && <span className="ml-1.5 text-xs text-muted">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

export const REQUEST_TYPES: { id: RequestType; label: string; hint: string }[] = [
  { id: "usability", label: "Usability test", hint: "Watch people use a flow or prototype" },
  { id: "interviews", label: "User interviews", hint: "Understand needs, reasons and context" },
  { id: "benchmarking", label: "Benchmarking", hint: "See how other products do it" },
  { id: "survey", label: "Survey", hint: "Hear from many people at once" },
  { id: "field_visit", label: "Field visit", hint: "See it happen in real life" },
  { id: "not_sure", label: "Not sure", hint: "The research team will suggest a method" },
];
export const requestTypeLabel = (t: RequestType) => REQUEST_TYPES.find((x) => x.id === t)?.label ?? t;

export const REQUEST_STATUSES: { id: RequestStatus; label: string }[] = [
  { id: "new", label: "New" },
  { id: "planned", label: "Planned" },
  { id: "in_progress", label: "In progress" },
  { id: "done", label: "Done" },
  { id: "declined", label: "Declined" },
];

export function fmtDate(d: string | null) {
  if (!d) return null;
  return new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
export function fmtRange(a: string | null, b: string | null) {
  if (a && b) return `${fmtDate(a)} – ${fmtDate(b)}`;
  if (a) return `From ${fmtDate(a)}`;
  return b ? fmtDate(b) : null;
}

export function ExternalIcon() {
  return <ExternalLink className="size-3.5" />;
}
