"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { ArrowUp, BarChart3, FileText, FlaskConical, Lightbulb, Loader2, Quote, Sparkles, Split, StickyNote, Wand2 } from "lucide-react";
import type { AskAnswer, AskSource, AskSourceKind } from "@/lib/api";
import { askAction } from "@/app/(app)/ask/actions";
import { cn } from "@/lib/utils";

const KIND: Record<AskSourceKind, { label: string; icon: typeof Quote; tone: string }> = {
  finding: { label: "Finding", icon: Lightbulb, tone: "text-amber-600 dark:text-amber-300" },
  study: { label: "Study", icon: FlaskConical, tone: "text-violet-600 dark:text-violet-300" },
  suggestion: { label: "Suggestion", icon: Wand2, tone: "text-accent" },
  note: { label: "Note", icon: StickyNote, tone: "text-sky-600 dark:text-sky-300" },
  idea: { label: "Idea", icon: FileText, tone: "text-emerald-600 dark:text-emerald-300" },
  test: { label: "A/B test", icon: Split, tone: "text-rose-600 dark:text-rose-300" },
  funnel: { label: "Numbers", icon: BarChart3, tone: "text-teal-600 dark:text-teal-300" },
};

type Turn = { id: number; question: string; result?: AskAnswer; error?: string };

export function AskLoupe({ ai, starters, initialQuestion }: { ai: boolean; starters: string[]; initialQuestion: string }) {
  const [text, setText] = useState(initialQuestion);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, start] = useTransition();
  const seq = useRef(0);
  const asked = useRef(false);

  function ask(q: string) {
    const question = q.trim();
    if (question.length < 3 || pending) return;
    const id = ++seq.current;
    setTurns((t) => [{ id, question }, ...t]);
    setText("");
    start(async () => {
      const res = await askAction(question);
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, ...(res.ok ? { result: res.result } : { error: res.error }) } : x)));
    });
  }

  useEffect(() => {
    if (initialQuestion && !asked.current) {
      asked.current = true;
      ask(initialQuestion);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 text-center">
        <div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <Sparkles className="size-5" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Ask Loupe</h1>
        <p className="mt-1 text-sm text-muted">Answers from your team&apos;s research, notes, A/B tests and funnel numbers — every point linked to where it came from.</p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(text);
        }}
        className="relative"
      >
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              ask(text);
            }
          }}
          rows={2}
          maxLength={500}
          aria-label="Your question"
          placeholder="Why do people leave at Upload PAN?"
          className="w-full resize-none rounded-2xl border border-border bg-surface px-4 py-3.5 pr-14 text-[15px] shadow-[var(--shadow-card)] outline-none placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent/15"
        />
        <button
          type="submit"
          disabled={pending || text.trim().length < 3}
          aria-label="Ask"
          className="absolute bottom-3.5 right-3 flex size-9 items-center justify-center rounded-xl bg-accent text-white transition disabled:opacity-40"
        >
          {pending ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
        </button>
      </form>

      {!ai && (
        <p className="mt-3 rounded-xl bg-surface-2 px-4 py-2.5 text-xs text-muted">
          AI answers are off on this server, so Loupe shows the most relevant sources instead. An admin can turn answers on by adding a free AI key (AI_API_KEY).
        </p>
      )}

      {turns.length === 0 && starters.length > 0 && (
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {starters.map((s) => (
            <button key={s} type="button" onClick={() => ask(s)} className="rounded-full border border-border bg-surface px-3.5 py-1.5 text-sm hover:border-accent/40 hover:bg-accent-soft/50">
              {s}
            </button>
          ))}
        </div>
      )}

      <div className="mt-8 grid gap-8">
        {turns.map((t) => (
          <TurnView key={t.id} turn={t} onAsk={ask} />
        ))}
      </div>
    </div>
  );
}

function TurnView({ turn, onAsk }: { turn: Turn; onAsk: (q: string) => void }) {
  const r = turn.result;
  const [hot, setHot] = useState<number | null>(null);
  return (
    <section className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-card)]">
      <h2 className="text-[15px] font-semibold">{turn.question}</h2>

      {!r && !turn.error && (
        <div className="mt-4 grid gap-2" aria-live="polite">
          <p className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" /> Reading your research and numbers…
          </p>
          <div className="h-3 w-11/12 animate-pulse rounded bg-surface-2" />
          <div className="h-3 w-9/12 animate-pulse rounded bg-surface-2" />
          <div className="h-3 w-10/12 animate-pulse rounded bg-surface-2" />
        </div>
      )}

      {turn.error && <p className="mt-3 text-sm text-danger">{turn.error}</p>}

      {r && !r.answer && r.sources.length === 0 && (
        <div className="mt-3 text-sm text-muted">
          <p>Nothing in this workspace talks about that yet.</p>
          <p className="mt-2">
            <Link href="/research/requests/new" className="font-medium text-accent hover:underline">
              Request research
            </Link>{" "}
            to find out, or try other words — the name of a step or a flow works well.
          </p>
        </div>
      )}

      {r?.answer && <Answer text={r.answer} onCite={setHot} />}
      {r && !r.answer && r.sources.length > 0 && <p className="mt-2 text-sm text-muted">The most relevant things your team has recorded:</p>}

      {r && r.sources.length > 0 && (
        <div className="mt-5">
          {r.answer && <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Sources</h3>}
          <ol className="grid gap-2">
            {r.sources.map((s, i) => (
              <SourceCard key={i} n={r.answer ? i + 1 : null} source={s} hot={hot === i + 1} id={`t${turn.id}-s${i + 1}`} />
            ))}
          </ol>
        </div>
      )}

      {r && r.followUps.length > 0 && (
        <div className="mt-5 flex flex-wrap gap-2">
          {r.followUps.map((q) => (
            <button key={q} type="button" onClick={() => onAsk(q)} className="rounded-full border border-border px-3 py-1 text-xs hover:border-accent/40 hover:bg-accent-soft/50">
              {q}
            </button>
          ))}
        </div>
      )}
    </section>
  );

  function Answer({ text, onCite }: { text: string; onCite: (n: number | null) => void }) {
    const blocks = text.split(/\n+/).filter((l) => l.trim());
    const items: { list: boolean; lines: string[] }[] = [];
    for (const l of blocks) {
      const list = /^\s*[-•*]\s+/.test(l);
      const line = l.replace(/^\s*[-•*]\s+/, "");
      const last = items.at(-1);
      if (last && last.list && list) last.lines.push(line);
      else items.push({ list, lines: [line] });
    }
    const inline = (line: string) =>
      line.split(/(\[\d+\])/g).map((part, i) => {
        const m = part.match(/^\[(\d+)\]$/);
        if (!m) return <span key={i}>{part}</span>;
        const n = Number(m[1]);
        return (
          <a
            key={i}
            href={`#t${turn.id}-s${n}`}
            onMouseEnter={() => onCite(n)}
            onMouseLeave={() => onCite(null)}
            onFocus={() => onCite(n)}
            onBlur={() => onCite(null)}
            className="mx-0.5 inline-flex h-[18px] min-w-[18px] -translate-y-px items-center justify-center rounded-md bg-accent-soft px-1 align-middle text-[11px] font-semibold text-accent hover:bg-accent hover:text-white"
          >
            {n}
          </a>
        );
      });
    return (
      <div className="mt-3 grid gap-2.5 text-[15px] leading-relaxed">
        {items.map((b, i) =>
          b.list ? (
            <ul key={i} className="grid list-disc gap-1.5 pl-5">
              {b.lines.map((l, j) => (
                <li key={j}>{inline(l)}</li>
              ))}
            </ul>
          ) : (
            <p key={i}>{inline(b.lines[0]!)}</p>
          ),
        )}
      </div>
    );
  }
}

function SourceCard({ n, source: s, hot, id }: { n: number | null; source: AskSource; hot: boolean; id: string }) {
  const k = KIND[s.kind];
  return (
    <li id={id} className={cn("scroll-mt-24 rounded-xl border p-3 transition", hot ? "border-accent bg-accent-soft/40" : "border-border")}>
      <Link href={s.href} className="group flex gap-3">
        {n != null && <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-accent-soft text-[11px] font-semibold text-accent">{n}</span>}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className={cn("inline-flex items-center gap-1 font-medium", k.tone)}>
              <k.icon className="size-3.5" /> {k.label}
            </span>
            <span className="truncate font-medium text-fg group-hover:text-accent">{s.title}</span>
            {(s.flowName || s.stepName) && <span className="text-muted">{[s.flowName, s.stepName].filter(Boolean).join(" → ")}</span>}
            {s.date && <span className="text-muted">· {s.date}</span>}
          </div>
          <p className="mt-1 line-clamp-3 text-sm text-fg/80">{s.excerpt}</p>
        </div>
      </Link>
    </li>
  );
}
