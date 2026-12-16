import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle2, Layers, Lock, TriangleAlert } from "lucide-react";
import { api, ApiError, type WorkspaceRef } from "@/lib/api";
import { Button, Card } from "@/components/ui";
import { approvePluginAction } from "./actions";

export const metadata: Metadata = { title: "Connect the Figma plugin" };
export const dynamic = "force-dynamic";

interface Pairing {
  approved: boolean;
  workspaces: WorkspaceRef[];
  current: string;
}

export default async function ConnectPluginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const code = (sp.code ?? "").trim().toUpperCase();
  const here = `/figma/connect?${new URLSearchParams({ code })}`;

  if (sp.done === "1") {
    return (
      <div>
        <CheckCircle2 className="size-8 text-success" />
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">You&apos;re connected</h1>
        <p className="mt-2 text-sm text-muted">
          Go back to Figma. Select a section of screens, then click <b>Send to Loupe</b> in the plugin. Loupe opens the flow when it&apos;s ready.
        </p>
        <p className="mt-6 text-sm">
          <Link href="/flows" className="font-medium text-accent hover:underline">
            Or go to your flows
          </Link>
        </p>
      </div>
    );
  }

  let pairing: Pairing;
  try {
    if (!/^[A-Z0-9]{4,20}$/.test(code)) throw new ApiError(400, "This link is incomplete. In Figma, click Connect to Loupe again.");
    pairing = await api<Pairing>(`/v1/plugin/pairings/${code}`, { allowAnonymous: true });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect(`/login?next=${encodeURIComponent(here)}`);
    return (
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Can&apos;t connect the plugin</h1>
        <p className="mt-3 flex gap-2 text-sm text-muted">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" />
          {e instanceof ApiError ? e.message : "Something went wrong. Please try again."}
        </p>
      </div>
    );
  }
  if (pairing.approved) redirect(`/figma/connect?${new URLSearchParams({ code, done: "1" })}`);

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Connect the Figma plugin</h1>
      <p className="mt-2 text-sm text-muted">
        The Loupe plugin in Figma is asking to send screens to your workspace. The plugin shows the code <b className="font-mono text-fg">{code}</b>; only connect if it matches.
      </p>
      {sp.problem && (
        <p className="mt-4 rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger" role="alert">
          {sp.problem}
        </p>
      )}
      <Card className="mt-6 space-y-3 p-4 text-sm">
        <p className="flex gap-2.5">
          <Layers className="mt-0.5 size-4 shrink-0 text-accent" /> Send screens from Figma as a new flow, or onto the steps of a flow
        </p>
        <p className="flex gap-2.5 text-muted">
          <Lock className="mt-0.5 size-4 shrink-0" /> It can also read your flows to list them. Disconnect any time in Integrations.
        </p>
      </Card>
      <form action={approvePluginAction} className="mt-6 space-y-4">
        <input type="hidden" name="code" value={code} />
        {pairing.workspaces.length > 1 ? (
          <label className="block text-sm">
            <span className="font-medium">Workspace</span>
            <select name="orgId" defaultValue={pairing.current} className="mt-1.5 h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm">
              {pairing.workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <input type="hidden" name="orgId" value={pairing.current} />
        )}
        <Button type="submit" className="w-full">
          Connect
        </Button>
      </form>
    </div>
  );
}
