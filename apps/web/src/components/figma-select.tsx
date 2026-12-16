import type { FigmaScreen } from "@/lib/api";
import { cn } from "@/lib/utils";

/** A <select> of every imported Figma frame, grouped by file and page. */
export function FigmaSelect({
  screens,
  name = "figmaNodeId",
  defaultValue,
  emptyLabel = "No Figma screen yet",
  className,
  id,
  required,
}: {
  screens: FigmaScreen[];
  name?: string;
  defaultValue?: string | null;
  emptyLabel?: string;
  className?: string;
  id?: string;
  required?: boolean;
}) {
  // Keyed by file id: a copy or branch of a file has the same name.
  const groups = new Map<string, FigmaScreen[]>();
  for (const s of screens) {
    const g = `${s.sourceName}${s.pageName ? ` · ${s.pageName}` : ""}\u0000${s.sourceId}`;
    groups.set(g, [...(groups.get(g) ?? []), s]);
  }
  return (
    <select
      id={id}
      name={name}
      defaultValue={defaultValue ?? ""}
      required={required}
      className={cn("h-10 w-full min-w-0 rounded-xl border border-border bg-surface px-3 text-sm text-fg", className)}
    >
      <option value="">{emptyLabel}</option>
      {[...groups.entries()].map(([g, list]) => (
        <optgroup key={g} label={g.split("\u0000")[0]}>
          {list.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
