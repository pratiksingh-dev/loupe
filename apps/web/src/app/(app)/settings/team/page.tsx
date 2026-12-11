import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { api, can, getMe, type Invite, type Member } from "@/lib/api";
import { Avatar, Badge, Card, PageHeader } from "@/components/ui";
import { ConfirmSubmit, CopyField, SubmitButton } from "@/components/client";
import { createInviteAction, removeMemberAction, revokeInviteAction, setRoleAction } from "../../product-actions";
import { timeAgo } from "@/lib/utils";
import { headers } from "next/headers";

export const metadata: Metadata = { title: "Team" };

const ROLE_INFO = {
  viewer: "Sees everything and comments.",
  editor: "Also changes flows, numbers, research and ideas.",
  admin: "Also manages people and integrations.",
  owner: "Everything, including owners.",
} as const;

export default async function TeamPage() {
  const [me, { members, invites }] = await Promise.all([getMe(), api<{ members: Member[]; invites: Invite[] }>("/v1/team")]);
  const admin = can(me.workspace.role, "admin");
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const roles: (keyof typeof ROLE_INFO)[] = me.workspace.role === "owner" ? ["viewer", "editor", "admin", "owner"] : ["viewer", "editor", "admin"];

  return (
    <>
      <Link href="/settings" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Settings
      </Link>
      <PageHeader title="Team" description={`People in ${me.workspace.name}.`} />

      <div className="grid max-w-4xl gap-6">
        <Card className="divide-y divide-border">
          {members.map((m) => {
            const self = m.userId === me.user.id;
            const canEdit = admin && !self && (m.role !== "owner" || me.workspace.role === "owner");
            return (
              <div key={m.userId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <Avatar name={m.name} image={m.image} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {m.name} {self && <span className="text-muted">(you)</span>}
                  </div>
                  <div className="truncate text-xs text-muted">
                    {m.email} · joined {timeAgo(m.joinedAt)}
                  </div>
                </div>
                {canEdit ? (
                  <form action={setRoleAction} className="flex items-center gap-1.5">
                    <input type="hidden" name="userId" value={m.userId} />
                    <select name="role" defaultValue={m.role} aria-label={`Role for ${m.name}`} className="h-8 rounded-lg border border-border bg-surface px-2 text-xs capitalize">
                      {roles.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <SubmitButton size="sm" variant="secondary">
                      Save
                    </SubmitButton>
                  </form>
                ) : (
                  <Badge className="capitalize" tone={m.role === "owner" ? "accent" : "neutral"}>
                    {m.role}
                  </Badge>
                )}
                {(canEdit || self) && (
                  <form action={removeMemberAction}>
                    <input type="hidden" name="userId" value={m.userId} />
                    {self && <input type="hidden" name="self" value="1" />}
                    <ConfirmSubmit
                      message={self ? `Leave ${me.workspace.name}?` : `Remove ${m.name} from the workspace?`}
                      variant="ghost"
                      size="sm"
                      label={self ? "Leave" : "Remove"}
                    />
                  </form>
                )}
              </div>
            );
          })}
        </Card>

        {admin && (
          <Card className="p-5">
            <h2 className="font-semibold">Invite people</h2>
            <p className="mt-1 text-sm text-muted">Create a link, copy it and send it. It works once and expires in 14 days.</p>
            <form action={createInviteAction} className="mt-4 flex flex-wrap items-center gap-2">
              <select name="role" defaultValue="editor" aria-label="Role" className="h-10 rounded-xl border border-border bg-surface px-3 text-sm">
                {(["viewer", "editor", "admin"] as const).map((r) => (
                  <option key={r} value={r}>
                    {r[0]!.toUpperCase() + r.slice(1)} — {ROLE_INFO[r]}
                  </option>
                ))}
              </select>
              <SubmitButton>Create invite link</SubmitButton>
            </form>
            {invites.length > 0 && (
              <ul className="mt-5 grid gap-3">
                {invites.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-2">
                    <Badge className="capitalize">{i.role}</Badge>
                    <CopyField value={`${origin}/invite/${i.token}`} />
                    <span className="text-xs text-muted">expires {new Date(i.expiresAt).toLocaleDateString()}</span>
                    <form action={revokeInviteAction}>
                      <input type="hidden" name="id" value={i.id} />
                      <ConfirmSubmit message="Revoke this invite link?" variant="ghost" size="sm" label="Revoke" />
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        <Card className="p-5 text-sm">
          <h2 className="font-semibold">Roles</h2>
          <dl className="mt-2 grid gap-1.5 sm:grid-cols-[100px_1fr]">
            {Object.entries(ROLE_INFO).map(([r, info]) => (
              <div key={r} className="contents">
                <dt className="font-medium capitalize">{r}</dt>
                <dd className="text-muted">{info}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </>
  );
}
