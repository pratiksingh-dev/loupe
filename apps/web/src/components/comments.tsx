import { CheckCircle2, MessageSquare, RotateCcw, Trash2 } from "lucide-react";
import type { Comment, Role } from "@/lib/api";
import { can } from "@/lib/api";
import { Avatar, Card } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { addCommentAction, deleteCommentAction, resolveCommentAction } from "@/app/(app)/product-actions";
import { timeAgo } from "@/lib/utils";

function Body({ text }: { text: string }) {
  // Highlight @mentions.
  const parts = text.split(/(@[\p{L}\p{N}._-]+(?:\s[\p{Lu}][\p{L}]+)?)/u);
  return (
    <p className="whitespace-pre-wrap break-words text-sm">
      {parts.map((p, i) => (p.startsWith("@") ? <span key={i} className="font-medium text-accent">{p}</span> : p))}
    </p>
  );
}

function One({ c, back, userId, role, small }: { c: Comment; back: string; userId: string; role: Role; small?: boolean }) {
  return (
    <div className="flex gap-2.5">
      <Avatar name={c.author.name ?? "?"} image={c.author.image} size={small ? 24 : 28} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-medium">{c.author.name ?? "Someone who left"}</span>
          <span className="text-muted">{timeAgo(c.createdAt)}</span>
          {(c.author.id === userId || can(role, "admin")) && (
            <form action={deleteCommentAction} className="ml-auto">
              <input type="hidden" name="id" value={c.id} />
              <input type="hidden" name="back" value={back} />
              <button className="text-muted hover:text-danger" aria-label="Delete comment" title="Delete">
                <Trash2 className="size-3.5" />
              </button>
            </form>
          )}
        </div>
        <Body text={c.body} />
      </div>
    </div>
  );
}

/** Discussion on a flow or a step: threads with replies, resolve, and @mentions. */
export function Comments({
  comments,
  targetType,
  targetId,
  back,
  userId,
  role,
}: {
  comments: Comment[];
  targetType: "flow" | "surface";
  targetId: string;
  back: string;
  userId: string;
  role: Role;
}) {
  const open = comments.filter((c) => !c.resolvedAt);
  const resolved = comments.filter((c) => c.resolvedAt);
  const thread = (c: Comment) => (
    <li key={c.id} className={c.resolvedAt ? "opacity-70" : ""}>
      <One c={c} back={back} userId={userId} role={role} />
      {c.replies.length > 0 && (
        <ul className="ml-9 mt-3 grid gap-3 border-l border-border pl-3">
          {c.replies.map((r) => (
            <li key={r.id}>
              <One c={r} back={back} userId={userId} role={role} small />
            </li>
          ))}
        </ul>
      )}
      <div className="ml-9 mt-2 flex flex-wrap items-center gap-2">
        {!c.resolvedAt && (
          <form action={addCommentAction} className="flex min-w-0 flex-1 gap-2">
            <input type="hidden" name="targetType" value={targetType} />
            <input type="hidden" name="targetId" value={targetId} />
            <input type="hidden" name="parentId" value={c.id} />
            <input type="hidden" name="back" value={back} />
            <input
              name="body"
              required
              maxLength={4000}
              placeholder="Reply…"
              aria-label="Reply"
              className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2.5 text-[13px] outline-none focus:border-accent"
            />
            <SubmitButton size="sm" variant="secondary">
              Reply
            </SubmitButton>
          </form>
        )}
        <form action={resolveCommentAction}>
          <input type="hidden" name="id" value={c.id} />
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="resolved" value={c.resolvedAt ? "0" : "1"} />
          <button className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[13px] text-muted hover:bg-surface-2 hover:text-fg">
            {c.resolvedAt ? (
              <>
                <RotateCcw className="size-3.5" /> Reopen
              </>
            ) : (
              <>
                <CheckCircle2 className="size-3.5" /> Resolve
              </>
            )}
          </button>
        </form>
      </div>
    </li>
  );

  return (
    <Card className="p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <MessageSquare className="size-4 text-muted" /> Discussion
        {open.length > 0 && <span className="text-xs font-normal text-muted">{open.length} open</span>}
      </h2>
      <form action={addCommentAction} className="mt-4 grid gap-2">
        <input type="hidden" name="targetType" value={targetType} />
        <input type="hidden" name="targetId" value={targetId} />
        <input type="hidden" name="back" value={back} />
        <textarea
          name="body"
          required
          maxLength={4000}
          rows={2}
          placeholder="Ask or note something. Type @name to mention a teammate."
          aria-label="New comment"
          className="w-full resize-y rounded-xl border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-accent focus:ring-4 focus:ring-accent/15"
        />
        <div>
          <SubmitButton size="sm">Comment</SubmitButton>
        </div>
      </form>
      {open.length > 0 && <ul className="mt-5 grid gap-5">{open.map(thread)}</ul>}
      {resolved.length > 0 && (
        <details className="mt-5">
          <summary className="cursor-pointer text-xs font-medium text-muted">{resolved.length} resolved</summary>
          <ul className="mt-3 grid gap-5">{resolved.map(thread)}</ul>
        </details>
      )}
      {comments.length === 0 && <p className="mt-4 text-sm text-muted">No comments yet.</p>}
    </Card>
  );
}
