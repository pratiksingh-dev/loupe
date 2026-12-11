import type { Metadata } from "next";
import { Users } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { ButtonLink, Card } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { acceptInviteAction } from "../../product-actions";

export const metadata: Metadata = { title: "Join a workspace" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  type InviteInfo = { workspace: string; invitedBy: string | null; role: string };
  let invite: InviteInfo | null = null;
  let error: string | null = null;
  try {
    invite = (await api<{ invite: InviteInfo }>(`/v1/invites/${encodeURIComponent(token)}`)).invite;
  } catch (e) {
    error = e instanceof ApiError ? e.message : "This invite link doesn't work.";
  }
  return (
    <div className="mx-auto mt-10 max-w-md">
      <Card className="p-8 text-center">
        <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <Users className="size-6" />
        </span>
        {invite ? (
          <>
            <h1 className="mt-4 text-xl font-semibold">Join {invite.workspace}</h1>
            <p className="mt-1 text-sm text-muted">
              {invite.invitedBy ? `${invite.invitedBy} invited you` : "You're invited"} as <b className="capitalize">{invite.role}</b>.
            </p>
            <form action={acceptInviteAction} className="mt-6">
              <input type="hidden" name="token" value={token} />
              <SubmitButton pendingText="Joining…">Join workspace</SubmitButton>
            </form>
          </>
        ) : (
          <>
            <h1 className="mt-4 text-xl font-semibold">Invite not found</h1>
            <p className="mt-1 text-sm text-muted">{error}</p>
            <ButtonLink href="/home" variant="secondary" className="mt-6">
              Go home
            </ButtonLink>
          </>
        )}
      </Card>
    </div>
  );
}
