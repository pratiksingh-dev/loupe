import { Archive, ArchiveRestore, MoreHorizontal, Trash2 } from "lucide-react";
import { ConfirmSubmit, SubmitButton } from "@/components/client";
import { archiveFlowAction, deleteFlowAction } from "@/app/(app)/product-actions";

/** The flow's "…" menu: archive or restore, and delete. */
export function FlowMenu({ flow, back }: { flow: { id: string; name: string; built: boolean; archivedAt: string | null }; back: string }) {
  const deleteMessage = flow.built
    ? `Delete “${flow.name}”? Its steps, states and A/B tests go. Numbers stay with screens of the same name. Archive it instead to keep everything.`
    : `Delete “${flow.name}”? It won't come back when the Figma file syncs. Its paths and A/B tests go; numbers stay on the screens. Archive it instead to keep everything.`;
  return (
    <details className="group relative">
      <summary
        aria-label="More actions"
        title="More actions"
        className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-xl border border-border bg-surface text-muted hover:text-fg [&::-webkit-details-marker]:hidden"
      >
        <MoreHorizontal className="size-4" />
      </summary>
      <div className="absolute right-0 z-20 mt-2 grid w-64 gap-1 rounded-xl border border-border bg-surface p-2 shadow-lg">
        <form action={archiveFlowAction}>
          <input type="hidden" name="flowId" value={flow.id} />
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="archived" value={flow.archivedAt ? "0" : "1"} />
          <SubmitButton variant="ghost" size="sm" className="w-full justify-start" pendingText={flow.archivedAt ? "Restoring…" : "Archiving…"}>
            {flow.archivedAt ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
            {flow.archivedAt ? "Restore flow" : "Archive flow"}
          </SubmitButton>
        </form>
        <p className="px-3 pb-1 text-[11px] leading-snug text-muted">
          {flow.archivedAt ? "Puts it back on the Flows page and Home." : "Hides it from Flows and Home and stops its sheet syncing. Nothing is lost; restore any time."}
        </p>
        <div className="my-1 border-t border-border" />
        <form action={deleteFlowAction}>
          <input type="hidden" name="flowId" value={flow.id} />
          <input type="hidden" name="back" value={back} />
          <ConfirmSubmit
            message={deleteMessage}
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            label={
              <span className="inline-flex items-center gap-2 text-danger">
                <Trash2 className="size-4" /> Delete flow
              </span>
            }
          />
        </form>
      </div>
    </details>
  );
}
