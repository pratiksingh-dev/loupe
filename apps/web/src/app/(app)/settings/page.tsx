import type { Metadata } from "next";
import type { ReactNode } from "react";
import { can, getMe } from "@/lib/api";
import { ButtonLink, Card, Field, Input, PageHeader } from "@/components/ui";
import { DeleteAccount, SubmitButton, ThemeToggle } from "@/components/client";
import { updateProfile, updateWorkspace } from "../actions";

export const metadata: Metadata = { title: "Settings" };

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <div className="grid gap-4 border-b border-border py-8 first:pt-0 last:border-0 md:grid-cols-[260px_1fr]">
      <div>
        <h2 className="font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-muted">{description}</p>
      </div>
      <div>{children}</div>
    </div>
  );
}

export default async function SettingsPage() {
  const me = await getMe();
  const admin = can(me.workspace.role, "admin");
  return (
    <>
      <PageHeader title="Settings" />
      <div className="max-w-4xl">
        <Section title="Profile" description="How you appear in Loupe.">
          <Card className="p-5">
            <form action={updateProfile} className="grid gap-4">
              <Field label="Name" htmlFor="name">
                <Input id="name" name="name" defaultValue={me.user.name} required maxLength={80} />
              </Field>
              <Field label="Email" htmlFor="email" hint="Used to sign in. Contact support to change it.">
                <Input id="email" value={me.user.email} disabled readOnly />
              </Field>
              <div>
                <SubmitButton pendingText="Saving…">Save profile</SubmitButton>
              </div>
            </form>
          </Card>
        </Section>

        <Section title="Workspace" description="Your files, flows and connections live here.">
          <Card className="p-5">
            <form action={updateWorkspace} className="grid gap-4">
              <Field label="Workspace name" htmlFor="ws">
                <Input id="ws" name="name" defaultValue={me.workspace.name} required maxLength={80} disabled={!admin} />
              </Field>
              <div>
                <SubmitButton pendingText="Saving…" disabled={!admin}>
                  Save workspace
                </SubmitButton>
              </div>
            </form>
          </Card>
        </Section>

        <Section title="Team" description={`You are ${me.workspace.role === "admin" || me.workspace.role === "owner" ? "an" : "a"} ${me.workspace.role} here.`}>
          <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
            <p className="text-sm text-muted">Invite people with a link and choose what they can do: view, edit or administer.</p>
            <ButtonLink href="/settings/team" variant="secondary">
              Manage team
            </ButtonLink>
          </Card>
        </Section>

        <Section title="Appearance" description="Light, dark, or follow your system.">
          <ThemeToggle />
        </Section>

        <Section title="Delete account" description="Permanently remove your account, workspace and everything in it.">
          <DeleteAccount />
        </Section>
      </div>
    </>
  );
}
